# Inventory12

AI-based inventory control and management for stores and spares (material types ZSPR and ZSPN) at two demo plants, `HZL_DEMO_01` and `HZL_DEMO_02`, plus the All Plants view.

> **The data is simulated.** Nothing here is actual company performance or a claim of realised savings. See [docs/data-profile.md](docs/data-profile.md).

## How it fits together

- Source: Neon PostgreSQL `neondb` (schema `public`), read only, through the Context Flow connector. No connection string lives in this repository.
- Data agent: writes static JSON to `public/data/` (contract in `public/data/SCHEMA.md`, `manifest.json` last).
- Dashboard: reads those files. It never queries the database.

## Layout

| Path | Purpose |
|---|---|
| `public/data/` | Dashboard data files (empty until the data refresh ticket) |
| `docs/data-profile.md` | Profile of the simulated source data |
| `scripts/` | `validate-data.mjs`, `lint.mjs`, `build.mjs`, `serve.mjs` |
| `tests/` | Node test runner tests for the data files |
| `Dockerfile`, `docker-compose.yml` | Static serving of the build output |
| `docs/ci/ci.yml.template` | CI workflow (lint, test, build). Copy to `.github/workflows/ci.yml`; the automation token lacks the `workflow` scope, so a maintainer must add it |

## Commands (Node 20+, no dependencies to install)

```bash
npm run lint           # syntax-check scripts and tests
npm test               # node --test tests/
npm run validate:data  # parse every public/data/*.json, check manifest row counts
npm run build          # validate, then copy public/ to dist/
PORT=8080 npm start    # serve dist/ (or public/) ; GET /health answers "ok"
docker compose up --build   # same, in a container
```

## Configuration

Environment variables only (see `.env.example`): `PORT` and `DATA_DIR`.

## Workflow

One ticket, one branch (`feature/s-<n>-...`), one pull request into `main`. Run `npm run lint && npm test && npm run build` before review. Until a maintainer installs the CI template, no automatic checks run on pull requests.
