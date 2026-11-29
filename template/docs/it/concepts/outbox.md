---
source: concepts/outbox.md
source_hash: 03ae3ca79362
---
# Outbox transazionale

Alcune modifiche devono essere seguite da un'azione fuori dal database: le e-mail dell'account
sono il primo caso. Se l'azione partisse dal processo che ha fatto la modifica, un crash, un
deploy o un arresto per memoria esaurita tra il commit e l'azione la farebbe perdere, e la
modifica resterebbe senza la sua conseguenza. Gli avvisi di un cambio di indirizzo sono l'unico
segnale che il titolare di un account riceve quando una sessione viene usata per spostarlo,
quindi non devono andare persi.

Il progetto scrive queste azioni come eventi di una outbox transazionale: righe della tabella
`outbox_events`, scritte nella transazione della modifica. Se la transazione viene annullata,
l'evento sparisce con lei. Una volta confermata la transazione, l'evento è salvato e verrà
consegnato.

## Come vengono consegnati gli eventi

Gli eventi li consegna il worker; le API non chiamano mai un provider di e-mail. Il percorso di
consegna è uno solo, il drain di `app/services/outbox.py`, avviato in tre modi:

| Avvio | Quando | Che cosa consegna |
| --- | --- | --- |
| Richiesta | Subito dopo il commit e la risposta di una richiesta che ha scritto eventi | Quegli eventi: la richiesta accoda un drain sul broker dei task, così un link di accesso non aspetta |
| Pianificazione | Ogni minuto, sullo scheduler del backend dei task | Ogni evento dovuto, compresi i nuovi tentativi |
| `cmd outbox-drain` | Su richiesta | Ogni evento dovuto, per una macchina senza worker o per consegnare subito un arretrato |

La richiesta si limita ad accodare un job (`kiq` di Taskiq, `delay` di Celery, `enqueue_job` di
ARQ), con un timeout breve. Se il broker non può accettarlo, o il processo si ferma prima, il
drain pianificato consegna gli eventi entro un minuto. La pianificazione gira sullo scheduler
che il progetto usa già: lo scheduler di Taskiq, Celery beat o i cron job del worker ARQ. Un
secondo task giornaliero elimina gli eventi conclusi.

Ogni tentativo prende un lease, con transazioni brevi:

1. Il drain prende il prossimo evento dovuto con `SELECT ... FOR UPDATE SKIP LOCKED`, conta il
   tentativo e sposta il tentativo successivo alla fine del lease (tre volte il timeout
   dell'handler), poi fa il commit. Un secondo drain salta una riga in corso di presa invece di
   aspettarla, e non vede come dovuto un evento in lease.
2. L'handler prepara il messaggio in una sessione propria, chiusa prima dell'invio, e lo invia
   entro il timeout dell'handler (60 secondi). Mentre il provider risponde non resta aperto
   alcun lock di riga né alcuna transazione. Un'esecuzione del drain usa un solo engine del
   database per tutte le sue sessioni, creato nell'event loop del worker e chiuso alla fine
   dell'esecuzione.
3. L'esito viene registrato in una nuova transazione, solo se l'evento porta ancora il numero di
   tentativo del lease. Un errore di qualunque tipo, compresi un timeout o un handler che solleva
   una cancellazione, viene registrato come tentativo fallito e il drain prosegue con l'evento
   successivo.

Se è il drain stesso a essere fermato durante un tentativo (il timeout di un job, uno
spegnimento), non viene scritto altro: il tentativo è già contato, e l'evento torna dovuto alla
fine del suo lease. Un drain smette di prendere nuovi eventi dopo quattro minuti, così finisce
prima del timeout dei job di ogni backend (ARQ ferma i job dopo cinque).

La consegna avviene almeno una volta, non esattamente una volta. Se un processo si ferma dopo
che il provider ha accettato un messaggio e prima che il suo esito sia registrato, il messaggio
viene inviato di nuovo al tentativo successivo. Ogni messaggio porta l'id del suo evento, lo
stesso a ogni tentativo: è la chiave di idempotenza dell'API di Resend e il `Message-ID` di un
messaggio inviato via SMTP (`<id evento@dominio del mittente>`), così il provider o il sistema di
posta del destinatario possono riconoscere un messaggio inviato due volte. Ogni tentativo
costruisce lo stesso messaggio: la scadenza di un link viene fissata al primo tentativo,
secondo l'orologio del database, e passata al token come istante assoluto, così
Resend risponde alla ripetizione di un messaggio accettato con il risultato originale invece che
con un conflitto. Il client di Resend attende al massimo 20 secondi una risposta, meno del
timeout dell'handler, perché la sua chiamata gira in un thread che il timeout non può fermare.
Ogni evento ha anche
una propria chiave di idempotenza, unica nella tabella: un evento scritto due volte per la
stessa modifica logica (l'avviso di un cambio di indirizzo confermato) viene salvato una volta
sola.

## Errori

Una consegna che fallisce (un'eccezione, o un messaggio che il provider non accetta) viene
ritentata più tardi. L'attesa raddoppia a ogni errore: 30 secondi, 1 minuto, 2 minuti e così
via, fino a un'ora. Ogni tipo di evento ha un orizzonte oltre il quale si rinuncia: gli avvisi
di sicurezza di un cambio di indirizzo vengono ritentati per tre giorni, le altre e-mail per
otto ore (un link scade entro l'ora successiva all'invio). Dopo l'ultimo tentativo l'evento viene
abbandonato: non viene più tentato e viene registrato un errore (`outbox_event_abandoned`). Ogni
errore viene registrato come avviso (`outbox_delivery_failed`) e il suo testo resta sulla riga
(`last_error`), con indirizzi e-mail e token oscurati come nei log.

A ogni esecuzione, prima di ogni altra cosa, il drain registra come avviso quanti eventi in
attesa sono stati scritti più di 15 minuti prima e l'età del più vecchio
(`outbox_events_delayed`). Un allarme su questo record rileva un worker che non gira o un
provider che rifiuta tutto.

Un evento può anche essere scartato: il suo handler trova che non vale più, per esempio un link
di reset della password per un indirizzo che l'account non ha più. Un evento scartato non viene
inviato né ritentato; `last_error` inizia con `discarded`, e il suo payload viene svuotato.

## Nessun token utilizzabile a riposo

Il payload di un evento contiene ciò che serve al suo handler e nessun segreto. Per le e-mail
con un link (reset della password, accesso, conferma dell'indirizzo), il payload registra chi ha
fatto la richiesta e lo stato a cui il link è legato (l'indirizzo, la versione della sessione,
l'epoca dei link di accesso). Il link viene creato al momento dell'invio. Se nel frattempo
quello stato è cambiato, il link sarebbe stato comunque annullato, e l'evento viene scartato:
una disconnessione da tutti i dispositivi prima del drain annulla un link di conferma in attesa,
un link di accesso usato nel frattempo annulla gli altri in attesa, e un cambio di password, una
disattivazione o una disconnessione da tutti i dispositivi annullano un link di reset in attesa
(legato alla versione della sessione al momento della richiesta). Gli avvisi all'indirizzo in uso
vengono inviati qualunque cosa sia cambiata.

L'alternativa, salvare il link cifrato con le chiavi di cifratura dei dati, non è stata scelta:
chi può leggere il database e le chiavi potrebbe comunque usarlo per entrare in un account, e un
link salvato al momento della richiesta scadrebbe mentre attende un nuovo tentativo. Un link vale
per la sua durata contata dal primo tentativo di invio, giudicata con l'orologio del database. Un
link a cui resterebbero meno di cinque minuti alla fine possibile del tentativo, cioè la presa
più il timeout dell'handler (`MIN_LINK_LIFETIME`, un terzo del link più breve), viene scartato invece che inviato, e il suo utente ne chiede uno nuovo; il testo dell'e-mail
continua a indicare la durata piena.

Una richiesta di link di reset o di accesso scrive un evento sia che l'indirizzo abbia un
account attivo sia che non lo abbia, così la richiesta fa lo stesso lavoro nei due casi e i suoi
tempi non rivelano quali indirizzi hanno un account. Il worker scarta l'evento di un indirizzo
sconosciuto senza inviare nulla e ne svuota il payload: l'indirizzo digitato da chi ha fatto la
richiesta non viene conservato.

## Chi può leggere la tabella

La tabella è chiusa al login dell'applicazione: non ha alcun privilegio su di essa, nemmeno in
lettura (`CLOSED_TABLES` in `app/db/tenancy.py`), e la row level security senza policy, così un
privilegio concesso per errore non gli mostra comunque alcuna riga. Gli eventi vengono scritti e
consegnati solo
da sessioni di sistema. Una richiesta che gira con il login dell'applicazione e non ha una
modifica propria da salvare, come la richiesta di un cambio di indirizzo, scrive i suoi eventi
in una sessione di sistema dichiarata. Scrivere un evento in una sessione di richiesta solleva
un errore.

Le migrazioni devono girare con il login proprietario (`POSTGRES_USER`), che possiede le
tabelle. La row level security non si applica al proprietario di una tabella (non è forzata),
quindi le migrazioni e le sessioni di sistema leggono e scrivono le tabelle chiuse; qualunque
altro ruolo, compreso il login dell'applicazione, non vede alcuna riga anche con un privilegio
concesso per errore.

## Conservazione

Gli eventi conclusi (inviati, scartati o abbandonati) vengono eliminati `OUTBOX_RETENTION_DAYS`
giorni (7 per impostazione predefinita) dopo la loro conclusione, dal task giornaliero o da
`cmd outbox-drain --prune`: un evento abbandonato oggi viene conservato per tutto il periodo,
per quanto tempo prima sia stato scritto. I loro payload contengono indirizzi e-mail, quindi l'impostazione è
un parametro di privacy: va tenuta breve quanto lo consente l'indagine su una consegna. Gli
eventi in attesa vengono conservati finché non sono inviati o abbandonati.

## Senza un worker

`make dev` avvia un worker e il suo scheduler insieme alle API, per ogni backend dei task (worker
e scheduler di Taskiq, worker e beat di Celery, worker ARQ). Quando le API girano da sole (per
esempio `uvicorn` sulla macchina), gli eventi attendono nella tabella: nulla va perso, e
`cmd outbox-drain` li consegna. In sviluppo, `EMAIL_PROVIDER=log` scrive le e-mail, con
un'anteprima del testo, nei log; staging e produzione rifiutano quel provider all'avvio.

## Aggiungere un tipo di evento

1. Scrivere un handler in due passi: `prepare(session, delivery)` legge ciò che serve, solleva
   `Discard` quando l'evento non vale più, e restituisce `send()`, che comunica con l'esterno
   senza una sessione del database e solleva un'eccezione per essere ritentata. Passare
   `delivery.id` al provider come chiave di idempotenza quando ne accetta una.
2. Aggiungerlo come `EventKind` (con il suo massimo di tentativi, da `attempts_within(horizon)`)
   a una mappa dei tipi, e aggiungere quella mappa a `event_kinds()` in `app/services/outbox.py`.
3. Scrivere l'evento con `outbox.enqueue(session, kind, payload)` nella transazione della
   modifica, in una sessione di sistema, e chiederne la consegna dopo il commit
   (`outbox.request_delivery`). Indicare una chiave di idempotenza quando la stessa modifica
   potrebbe scriverlo due volte.
4. Tenere segreti e link fuori dal payload: calcolarli in `prepare`.

`app/services/account_emails.py` è l'esempio da seguire.

L'eliminazione di un account scrive il suo avviso nella transazione della richiesta. La
cancellazione definitiva elimina gli eventi dell'account, compresi quelli conclusi e quelli
abbandonati, tranne l'avviso dell'eliminazione ancora in attesa, che viene comunque inviato
([Ciclo di vita dei dati](data-lifecycle.md)).
