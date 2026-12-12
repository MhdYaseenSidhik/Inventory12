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
| `public/data/` | Dashboard data files (contract v5, `SCHEMA.md`, `manifest.json`); all simulated |
| `docs/data-profile.md` | Profile of the simulated source data |
| `scripts/` | `validate-data.mjs`, `lint.mjs`, `build.mjs`, `serve.mjs`, `build-t1*-data.mjs` (data builders) |
| `tests/` | Node test runner tests for the data files |
| `Dockerfile`, `docker-compose.yml` | Static serving of the build output |
| `docs/ci/ci.yml` | CI workflow (install, build, type-check, lint, test, data validation). **Not active yet:** it has to be moved to `.github/workflows/ci.yml` (see [CI](#ci)) |

## Commands (Node 20+)

Install once with `npm ci` (dev dependencies only: `typescript` and `@types/node` for the type-check; nothing ships at runtime).

```bash
npm ci                 # install from package-lock.json
npm run build          # validate the data, then copy public/ to dist/
npm run typecheck      # tsc --noEmit over scripts/ and tests/ (checkJs)
npm run lint           # syntax-check scripts and tests with node --check
npm test               # node --test tests/ (data tests and validator tests)
npm run validate:data  # the data validation gate, see below
npm run ci             # all of the above in CI order: lint, typecheck, test, build, validate:data
PORT=8080 npm start    # serve dist/ (or public/) ; GET /health answers "ok"
docker compose up --build   # same, in a container
```

## Data validation

`npm run validate:data` (`scripts/validate-data.mjs`, exit code 1 on any problem; `DATA_DIR` overrides `public/data`) checks:

1. **Manifest:** every file in `public/data` is listed in `manifest.json` and the other way round, row counts match, each entry has a sync (`syncId`, `assetId`, `sql`) or a script as its source, `schemaVersion` is 5 and `asOf` is a data date, not the run date.
2. **SCHEMA.md:** each file has a `### <file>` section that names every field the file publishes, and all rows of a set share one shape.
3. **Plants:** real plants only (`HZL_DEMO_01`, `HZL_DEMO_02`); `ALL_PLANTS` appears only in `kpis.json` and in totals blocks.
4. **All Plants = sum of plants:** every additive `ALL_PLANTS` figure equals the sum of the plant rows, every plant group has an `ALL_PLANTS` row, percentages are recomputed from totals, distinct counts (initiatives) are re-derived from rows, never added.
5. **Units of measure:** a quantity field always comes with a `uom` (or a per-unit split), a material has one unit across files, per-unit totals reconcile with the rows behind them, `consumption_daily.json` has no single unit and is a dense daily spine.
6. **Simulated label:** every data file and manifest entry has `simulated: true` and a label starting `Simulated`; `SCHEMA.md` and this README say so; any alert channel reads `Simulated - not connected`.
7. **Source-system names:** the repository text (data, scripts, docs, workflows) is scanned for names of the systems the data came from; the banned list is in the script.

`npm test` includes `tests/validate.test.mjs`, which breaks a copy of the data in ten ways and expects the gate to catch each one.

## CI

The workflow is `docs/ci/ci.yml` (Node 20, `ubuntu-latest`, on every pull request and on pushes to `main`). Each step runs a real `package.json` script and a failure in any step fails the check:

| Step | Command |
|---|---|
| Install | `npm ci` |
| Build | `npm run build` (validates the data, then copies `public/` to `dist/`) |
| Type-check | `npm run typecheck` |
| Lint | `npm run lint` |
| Test | `npm test` |
| Data validation | `npm run validate:data` |

`npm run ci` runs the same gates locally (lint, typecheck, test, build, validate:data); run it before opening a pull request.

**CI is not yet active.** The workflow is not under `.github/workflows/`, because the automation token lacks the `workflow` scope: GitHub rejects a pushed branch that adds a workflow file ("refusing to allow an OAuth App to create or update workflow ... without `workflow` scope"), and the contents API answers 404. Someone with a workflow-scoped credential has to move it:

```bash
mkdir -p .github/workflows && git mv docs/ci/ci.yml .github/workflows/ci.yml
```

## Configuration

Environment variables only (see `.env.example`): `PORT` and `DATA_DIR`.

## Workflow

One ticket, one branch (`feature/s-<n>-...`), one pull request into `main`. Run `npm run ci` before review; the same gates will run on every pull request once the CI workflow is moved into `.github/workflows/` (see [CI](#ci)).
