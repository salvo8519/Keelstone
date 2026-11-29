# Transactional outbox

Some changes must be followed by an action outside the database: the account e-mails are the
first case. If the action were started by the process that made the change, a crash, a deploy
or an out-of-memory kill between the commit and the action would lose it, and the change would
stay without its consequence. The notices of an address change are the only signal the owner of
an account gets that a session was used to move it, so they must not be lost.

The project writes such actions as events of a transactional outbox: rows of the table
`outbox_events`, written in the transaction of the change. If the transaction rolls back, the
event is gone with it. Once the transaction commits, the event is stored and will be delivered.

## How events are delivered

The worker delivers the events; the API never calls an e-mail provider. There is one delivery
path, the drain of `app/services/outbox.py`, started in three ways:

| Start | When | What it delivers |
| --- | --- | --- |
| Request | Right after the commit and the answer of a request that wrote events | Those events: the request queues a drain of them on the task broker, so a sign-in link does not wait |
| Schedule | Every minute, on the scheduler of the task backend | Every due event, retries included |
| `cmd outbox-drain` | On demand | Every due event, for a machine without a worker or to deliver a backlog now |

The request only queues a job (Taskiq `kiq`, Celery `delay`, ARQ `enqueue_job`), with a short
timeout. If the broker cannot take it, or the process stops before, the scheduled drain delivers
the events within a minute. The schedule runs on the scheduler the project already uses: the
Taskiq scheduler, Celery beat, or the cron jobs of the ARQ worker. A second daily task deletes
finished events.

Each attempt takes a lease, in short transactions:

1. The drain claims the next due event with `SELECT ... FOR UPDATE SKIP LOCKED`, counts the
   attempt and moves its next attempt to the end of the lease (three handler timeouts), then
   commits. A second drainer skips a row being claimed instead of waiting for it, and does not
   see a leased event as due.
2. The handler prepares the message in a session of its own, closed before sending, and sends
   it within the handler timeout (60 seconds). No row lock and no transaction are held while the
   provider answers. A drain run uses one database engine for all its sessions, created in the
   worker's event loop and disposed at the end of the run.
3. The outcome is recorded in a new transaction, only if the event still carries the attempt
   number of the lease. A failure of any kind, a timeout or a handler that raises a
   cancellation included, is recorded as a failed attempt and the drain goes on with the next
   event.

If the drain itself is stopped during an attempt (a job timeout, a shutdown), nothing more is
written: the attempt is already counted, and the event is due again when its lease ends. A
drain stops claiming new events after four minutes, so it ends before the job timeout of every
backend (ARQ stops jobs after five).

Delivery is at least once, not exactly once. If a process stops after the provider accepted a
message and before its outcome is recorded, the message is sent again at the next attempt. Each
message carries the id of its event, the same at every attempt: it is the idempotency key of the
Resend API, and the `Message-ID` of a message sent by SMTP (`<event id@sender domain>`), so the
provider or the recipient's mail system can recognise a message sent twice. Every attempt
builds the same message: the expiry of a link is fixed at the first attempt, by the database's
clock, and passed to the token as an absolute time, so Resend answers
a repeat of an accepted message with the original result instead of a conflict. The Resend
client waits 20 seconds at most for an answer, less than the handler timeout, because its call
runs in a thread that the timeout cannot stop. Each event also has
an idempotency key of its own, unique in the table: an event written twice for the same logical
change (the notice of one confirmed address change) is stored once.

## Failures

A delivery that fails (an exception, or a message the provider does not accept) is retried
later. The delay doubles at each failure: 30 seconds, 1 minute, 2 minutes, and so on, up to one
hour. Each kind of event has a give-up horizon: the security notices of an address change are
retried for three days, the other e-mails for eight hours (a link expires within the hour after
it is sent). After the last attempt the event is abandoned: it is no longer tried and an error is
logged (`outbox_event_abandoned`). Each failure is logged as a warning (`outbox_delivery_failed`)
and its error is kept on the row (`last_error`), with e-mail addresses and tokens redacted as in
the logs.

At every run, before anything else, the drain logs as a warning how many pending events were
written more than 15 minutes ago and the age of the oldest (`outbox_events_delayed`). An alert on
this record detects a worker that does not run or a provider that refuses everything.

An event can also be discarded: its handler finds that it no longer applies, for example a
password reset link for an address that the account no longer has. A discarded event is not
sent and not retried; `last_error` starts with `discarded`, and its payload is emptied.

## No usable token at rest

The payload of an event holds what its handler needs and no secret. For the e-mails with a link
(password reset, sign-in, address confirmation), the payload records who asked and the state
the link is bound to (the address, the session version, the sign-in link epoch). The link is
made when the e-mail is sent. When that state has changed in the meantime, the link would have
been void anyway, and the event is discarded: a sign-out from every device before the drain
voids a pending confirmation link, a sign-in link used in the meantime voids the other pending
ones, and a password change, a deactivation or a sign-out from every device voids a pending
reset link (it is bound to the session version of the request). The notices to the address in
force are sent whatever changed since.

The alternative, storing the link encrypted with the data encryption keys, was not chosen: a
person who can read the database and the keys could still open an account with it, and a link
stored at request time would expire while it waits for a retry. A link is valid for its
lifetime counted from the first attempt to send it, judged by the database's clock. A link that
would have less than five minutes left when the attempt may end, its claim plus the handler
timeout (`MIN_LINK_LIFETIME`, a third of the shortest link), is discarded rather than sent, and its user asks for a new one; the text of the e-mail keeps stating the full
lifetime.

A request for a reset or sign-in link writes an event whether or not the address has an active
account, so the request does the same work in both cases and its timing does not tell which
addresses have an account. The worker discards the event of an unknown address without sending
anything, and empties its payload: the address the requester typed is not kept.

## Who can read the table

The table is closed to the application login: it has no privilege on it, not even to read
(`CLOSED_TABLES` in `app/db/tenancy.py`), and row level security without a policy, so a
privilege granted by mistake still shows it no row. Events are written and delivered by system sessions
only. A request that runs under the application login and has no change of its own to store,
such as the request for an address change, writes its events in a declared system session.
Writing an event in a request session raises an error.

Migrations must run as the owner login (`POSTGRES_USER`), which owns the tables. Row level
security does not apply to the owner of a table (it is not forced), so the migrations and the
system sessions read and write the closed tables; any other role, the application login
included, sees no row even with a privilege granted by mistake.

## Retention

Finished events (sent, discarded or abandoned) are deleted `OUTBOX_RETENTION_DAYS` days (7 by
default) after they finished, by the daily task or by `cmd outbox-drain --prune`: an event
abandoned today is kept for the whole retention, however long ago it was written. Their payloads name
e-mail addresses, so the setting is a privacy parameter: keep it as short as the investigation
of a delivery allows. Pending events are kept until they are sent or abandoned.

## Without a worker

`make dev` starts a worker and its scheduler with the API, for every task backend (Taskiq
worker and scheduler, Celery worker and beat, ARQ worker). When the API runs alone (for example
`uvicorn` on the host), the events wait in the table: nothing is lost, and `cmd outbox-drain`
delivers them. In development, `EMAIL_PROVIDER=log` writes the e-mails, with a preview of their
text, to the logs; staging and production refuse that provider at start.

## Adding a kind of event

1. Write a handler in two steps: `prepare(session, delivery)` reads what it needs, raises
   `Discard` when the event no longer applies, and returns `send()`, which talks to the outside
   world without a database session and raises to be retried. Pass `delivery.id` to the
   provider as its idempotency key when it accepts one.
2. Add it as an `EventKind` (with its maximum of attempts, from `attempts_within(horizon)`) to a
   mapping of kinds, and add that mapping to `event_kinds()` in `app/services/outbox.py`.
3. Write the event with `outbox.enqueue(session, kind, payload)` in the transaction of the
   change, in a system session, and ask for its delivery once committed
   (`outbox.request_delivery`). Give an idempotency key when the same change could write it
   twice.
4. Keep secrets and links out of the payload: compute them in `prepare`.

`app/services/account_emails.py` is the example to follow.

The deletion of an account writes its notice in the transaction of the request. The purge
deletes the events of the account, finished and abandoned ones included, except the pending
notice of the deletion, which is still sent ([Data lifecycle](data-lifecycle.md)).
