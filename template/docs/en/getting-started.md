# Getting started

## Requirements

- Docker, to run the stack
- Python 3.13 and [uv](https://docs.astral.sh/uv/), to work on the backend
- [Bun](https://bun.sh/), when the project has the React frontend

## Run the stack

```bash
cp backend/.env.example backend/.env
make dev
```

`make dev` builds the backend image and starts the services with Docker Compose. `make help`
lists every command.

## Reach the stack from another machine

The stacks of a developer's machine (`docker-compose.yml`, `docker-compose.dev.yml`,
`docker-compose.frontend.yml`, `docker-compose.prod-local.yml`) publish every port on
`127.0.0.1` only, and `make run` serves the API on the same address. Nothing is reachable from
the network: Docker publishes ports past host firewalls such as ufw and firewalld, and
development databases often hold real documents loaded for testing.

When the stack runs on a remote development machine, forward the ports you need through SSH
and open them on your own machine as `localhost`:

```bash
ssh -N -L 8000:localhost:8000 -L 3000:localhost:3000 you@dev-machine
```

This forwards the API (8000) and the frontend (3000); add `-L 5432:localhost:5432` for a
database client. The browser loads the frontend and calls the API on `localhost`, so the
default API address of the frontend and the allowed origins of the API work unchanged.

## Work on the backend

```bash
make install   # backend dependencies and pre-commit hooks
make test      # backend test suite
make lint      # lint and type checks
```

The tests that need PostgreSQL (row level security, API keys, migrations) run against the
database of `backend/.env` and skip themselves when it is not reachable.

## Work on the frontend

```bash
cd frontend
bun install
bun run dev         # development server
bun run test:unit   # unit tests, also run in CI
bun run lint        # Biome
```

`bun run test` runs the Playwright tests against a running stack; the tests that read e-mails
also need a Mailpit server (`MAILPIT_HOST`). They are not part of CI.

## Translations

The API, the emails and the interface follow the [languages](concepts/languages.md) of the
project. `make i18n-check` fails on any backend message without a translation; in the
frontend, `bun run i18n:check` does the same.

## Documentation

This site is built with [Zensical](https://zensical.org) from `docs/`: English pages in
`docs/en`, translations in `docs/<language>`.

```bash
make docs          # every edition, strict, with the API and settings reference
make docs-serve    # live preview; DOCS_LANG=it make docs-serve for the Italian edition
make docs-check    # translations missing or out of date
```

The [API](reference/api.md) and [settings](reference/settings.md) reference pages are generated
from the code at every build, so they cannot fall behind it. A translated page records the
version of the English page it was translated from: after translating, run
`python scripts/i18n.py stamp docs/<language>/<page>.md`. CI builds the site, fails on broken
links and stale translations, and publishes it from the main branch.
