# Architecture

GitHub Control is a React frontend (`front/`) and a Hono backend (`back/`). The backend is written so the same application code runs on two runtimes and on several storage engines.

```mermaid
flowchart LR
    Browser([Browser]) --> Http
    Agents([Agents / CI]) --> Http
    subgraph Backend
      Http[HTTP routes] --> Services[Application services]
      Services --> Ports{{Storage ports}}
      Http --> Ports
      Services --> GitHub[GitHub client]
    end
    Ports --> Sql[SQL adapter<br/>Postgres / SQLite]
    Ports --> Memory[Memory adapter]
    Memory --> Files[JSON / CSV files]
    GitHub --> GH[(GitHub API)]
```

## Layers

```
back/src/
  config.ts                 AppConfig: settings, whatever their source
  domain/                   Pure rules: repo views, activity vocabulary, service derivation, repo settings baseline, alert rules
  application/
    ports/storage.ts        What the app needs from persistence (interfaces only)
    context.ts              AppContext = { config, storage }
  services/                 Use cases: GitHub refresh, health sync, full sync, signals, service checks, coverage, summaries
  routes/                   HTTP handlers (Hono); read storage from c.var.storage
  http/context.ts           Hono typing and the route -> service bridge
  lib/                      GitHub client, analyzers, signal collectors, metrics helpers, password hashing
  infrastructure/storage/   Storage adapters (see below)
  node/                     Node-only: config resolution, setup wizard API, server composition
  index.ts                  The app. Entry point for Cloudflare Workers
  server.ts                 Entry point for Node / Docker
  cli.ts                    Admin commands (migrate, storage copy/export/import)
```

**Dependency rule.** Routes, services, domain and application never import from `infrastructure/`. They see storage only through the ports. `back/tests/architecture.test.ts` enforces it.

**Composition.** `index.ts` creates the storage once per configuration (`createStorage(config)`) and exposes it as `c.var.storage`. Services receive an `AppContext`.

## Storage

`application/ports/storage.ts` defines sixteen stores (repos, groups, meta, health, apps, coverage, metrics, services, activity, traffic, savedViews, signals, serviceChecks, alerts, alertChannels, admin) grouped in `Storage`.

| Adapter | Location | Used by drivers |
|---|---|---|
| SQL | `infrastructure/storage/sql/` | `postgres`, `sqlite` |
| Memory | `infrastructure/storage/memory/` | `memory` (tests), and the engine of the file stores |
| Files | `infrastructure/storage/file/` | `json`, `csv` |

### One schema definition

`infrastructure/storage/schema.ts` lists every collection, its columns, their defaults and types. Everything else derives from it:

- the SQL tables of both engines (`sql/ddl.ts`),
- complete records in the memory and file stores,
- CSV headers and cell types,
- whole-storage export and import.

### SQL adapter

Each `sql/*.repository.ts` holds the SQL of one store as functions taking a `SqlClient`. The SQL is written once, in standard syntax with `$1` placeholders. The few engine differences (current time, date arithmetic, list aggregation, list parameters) go through `db.dialect`.

Clients (`SqlClient` implementations):

| Client | Engine | Runtime |
|---|---|---|
| `neon-client.ts` | PostgreSQL over Neon's HTTP driver | Cloudflare Workers |
| `pg-client.ts` | PostgreSQL over node-postgres | Node |
| `sqlite-client.ts` | SQLite via `node:sqlite` | Node 22.13+ |

SQLite stores booleans as integers and lists/objects as JSON text; its client converts them on the way in and out, so stores never notice.

### Migrations

`sql/migrate.ts` holds an ordered list of migrations, each with the statements for each engine. On Node they run automatically on first use of the storage; for a Workers deployment run `node dist/cli.mjs migrate` against the database. A database created before migrations existed is adopted at version 1 without being touched.

To change the schema: update `schema.ts`, append a migration (never edit a released one), and extend the contract tests.

### Memory and file adapters

The memory adapter implements every port over arrays, enforcing what a database would (defaults, ids, unique keys, allowed values, `updated_at`). Its whole state is one JSON-serializable object.

The file adapter is the memory adapter plus loading at startup and saving after each write: one file per collection and a `_meta.json`, written atomically (temp file + rename) and one save at a time. It is single-process by design.

### The contract

`back/tests/contract/storage-contract.ts` is one test suite run unchanged against every adapter:

- memory, JSON files, CSV files, SQLite;
- PostgreSQL through the Neon client on a legacy-schema database brought up to date by the migrations;
- PostgreSQL through node-postgres on a database created by the migrations.

PostgreSQL runs embedded in the tests (PGlite), so the SQL is really executed. A new adapter is done when it passes the suite; behaviour not asserted there is not part of the contract.

### Adding an adapter

1. Implement the interfaces of `application/ports/storage.ts`.
2. Register a driver name with `registerStorageDriver` (from `infrastructure/storage/node.ts` if it needs Node).
3. Add a `*.contract.test.ts` that passes a harness to `describeStorageContract`.

## Runtimes

| | Node / Docker (`server.ts`) | Cloudflare Workers (`index.ts`) |
|---|---|---|
| Storage | sqlite, json, csv, postgres | postgres (Neon) |
| Configuration | env vars, then `<DATA_DIR>/config.json`, then the setup wizard | Worker vars and secrets |
| Migrations | automatic | `cli migrate` |
| Full sync | built in, scheduled | external script |
| Service checks | every 15 minutes, on a timer | every 15 minutes, from a Cron Trigger (`scheduled` handler) |
| Frontend | served from `front/dist` | Workers static assets |

### Configuration and first-run setup (Node)

`node/config-store.ts` resolves each setting from the environment first and `<DATA_DIR>/config.json` second. If the GitHub token or the sign-in credentials are missing, `node/server-app.ts` serves the setup API (`node/setup-app.ts`) instead of the app: it requires the one-time code printed in the log, asks only for what is missing, validates the GitHub token, stores a password hash and generated secrets, and then switches to the app without a restart.

### Demo mode (Node)

With `DEMO` set, `node/server-app.ts` skips all of the above: `node/demo.ts` builds a complete configuration (memory storage, sign-in off, a placeholder GitHub token), loads `docs/demo/demo-data.json` with its dates moved to end today, and reloads it on a timer. Nothing touches the data directory. `middleware/demo.ts` then answers 403 to every write except edits of the instance's own data (none at all when `DEMO=readonly`), and to the few reads that call GitHub. `/api/setup/status` reports `demo`, which the frontend shows as a banner.

### Runtime settings

The repo settings baseline is one of these settings: `domain/repo-baseline.ts` holds the catalog of repo settings the app can check and the defaults, and `REPO_BASELINE` (a JSON object) selects which ones are enforced.

`node/settings.ts` implements the `SettingsStore` port (`application/ports/settings.ts`): it validates a change, writes it to `config.json` and updates the live configuration object in place, so nothing restarts. Settings given by an environment variable are reported as locked. The Worker has no such store, and `/api/settings` answers `editable: false` there.

### Syncing

`services/full-sync.service.ts` refreshes the repo list and then syncs each active repo (health analyzers over the file tree, daily snapshot, monorepo apps, latest CI run, traffic, signals), a few repos at a time. It counts no lines: it records the tree it read, and the line counter below recounts what changed. It only uses the ports, so it works on every storage. The Node server starts it when the data is older than `SYNC_INTERVAL_HOURS`.

`back/scripts/unified-sync.ts` (and the Rust clone-based snapshot next to it) is the older, standalone sync that writes to PostgreSQL directly. It remains for Workers deployments, where a full sync does not fit in a request.

### Lines of code

`services/loc-sync.service.ts` counts lines in the background, apart from the sync. Git names every file content by its blob id, and a content always has the same lines, so counts are cached by blob id (and comment syntax) in `blob_line_counts`: a file is counted once ever. To count a repo it reads the tree (one request), looks the blob ids up in the cache and reads only the contents it has not seen, one by one, or through one tarball download when many are new (the first count of a repo). The repos to count are those never counted or whose tree, as the last sync saw it, is not the one counted, so the work survives restarts and a pass that runs out of budget leaves its progress in the cache. The Node server runs a pass every few minutes and after each sync; the Worker cron runs a small one.

`lib/loc` holds the rules, all pure: `languages.ts` (language, kind and comment syntax by file name), `classify.ts` (GitHub Linguist's split: code against data, docs, lockfiles, minified files and what `.gitattributes` marks `linguist-generated`, `linguist-vendored` or `linguist-documentation`), `count.ts` (code, comment and blank lines, tokei-style, minding strings) and `tally.ts` (totals per repo, app, language and kind). A repo gets two figures: `loc`, the code lines of its own source files, and `total_lines`, every line of every counted text file. Snapshots carry the counting method (`loc_method`), and no line delta is taken between snapshots counted differently.

The same pass reads what each JavaScript, TypeScript and Python file imports (`lib/usage/imports.ts`), cached by blob id in `blob_imports`, and stores the repo's total as a `usage` record among its signals: per module, the files and statements that import it, tests apart. It is not a signal a sync collects, so it stays out of the repo's signals; the dependency inventory matches it with the declared packages (`lib/usage/resolve.ts`). A repo counted before this existed is counted again once, reading only its source files.

### Growth history

`services/growth-sync.service.ts` keeps each repo's commits on the default branch and its pull requests in the `repo_commits` and `repo_pull_requests` collections, through GitHub's GraphQL API (`lib/github/history.ts`: one page carries line counts and the pull request of every commit). The first syncs walk back `growth.backfill_days`, a bounded number of pages per sync, saving a cursor in `growth_sync_state` after every page; later syncs fetch only what is new. It is not a signal: signals hold one page of data in one record, this is paged history.

The stored records are raw facts (message, branch, pull request text, author). `domain/authorship.ts` decides who wrote each one, with the policy's `attribution` rules, when `services/growth.service.ts` builds the report, so a change of the rules applies to the whole history without fetching it again.

### Signals

A signal is data about one repo that is fetched from GitHub and cached: one record per repo and kind in the `repo_signals` collection, with the processed result as JSON. Each kind has a collector in `lib/signals/` (a function from a `SignalContext` to plain data) registered in `SIGNAL_COLLECTORS`; adding a kind is adding an entry there and the UI for it. The context memoizes the repo metadata and file tree, so the collectors of one sync share those calls.

Current kinds: `standards`, `dependencies`, `security`, `release`, `branches`, `ci`, `config`, `inbox`, `policy`, `scorecard`, `lockfile`, `vulnerabilities`.

The `lockfile` signal can hold thousands of entries per repo, so its `items` are compact `[ecosystem, name, version]` rows rather than objects. `services/dependency.service.ts` joins them with the declared dependencies to show resolved versions, and scans them to locate a package across repos. Where the lockfiles record what requires what, the signal also keeps the tree they form under `graph` (`lib/signals/lockgraph.ts`): per package the positions of the ones it requires, the ones the project asks for itself, and what each of those brings along. A lockfile that does not say what the project asks for is settled when it is read, against the manifests of its own folder. The inventory reads its per-dependency figures from there, and simulating a removal is a walk over it; past the limit of packages kept, only the figures are stored. No endpoint returns `graph` itself.

The `dependencies` signal reads the manifests for what a repo declares. For runtimes it also reads the files that choose the version in use (`lib/signals/runtime-files.ts`: Dockerfiles, workflows, `.tool-versions`), kept apart from the range a manifest supports. Its `provides` names the Python packages the repo publishes with the modules its tree holds, which is how the imports of the repos that depend on them are matched. Runtimes are stored as read and worked out again each time signals are grouped for a response (`refreshRuntimes`), so the list, the repo page, the alerts and the inventory agree between syncs.

`services/signal.service.ts` runs the collectors and stores the results; kinds fail independently, so a missing permission on one does not lose the others. By convention a signal keeps its long detail under `items`: `GET /api/repos` attaches only the summary of each signal to a repo, and `GET /api/repos/:owner/:repo/signals` returns everything but a `graph`. Cross-repo questions (`services/dependency.service.ts`) are answered in application code from the stored signals, so they work the same on every storage.

The inbox is a signal like the others: each repo's open pull requests and issues are one `inbox` record, and `services/inbox.service.ts` flattens the records of the active repos into one list. Sections and filters are the frontend's (`front/src/lib/inbox.js`); a saved inbox view is a saved view whose query starts with `inbox=1`.

Three routes act on GitHub from what a signal showed: `routes/branches.ts` (delete branches), `routes/config.ts` (apply the settings baseline) and `routes/inbox.ts` (merge pull requests, submit reviews, post comments). All re-read the current state from GitHub before changing anything and log every change.

### Service checks

`services/service-check.service.ts` probes a service, updates its latest status and appends the result to the `service_checks` collection. The same function serves the manual check, the Node timer and the Worker's `scheduled` handler. `GET /api/services/uptime` turns that history into uptime, mean latency, incidents (transitions into "down") and a per-day series.

### Policy

`domain/policy.ts` turns one YAML document into the `Policy` everything else reads: the settings baseline, the health score weights and custom checks, the alert thresholds and optional signals. Sections a document leaves out fall back to the defaults (or the older single-purpose settings), and a document that does not parse is ignored rather than fatal. The document reaches the configuration as `POLICY` from one of three places: a file followed by `node/policy-file.ts` (`POLICY_FILE`), the environment, or the settings store when it is applied from the app.

`services/policy.service.ts` plans a change without making it: it builds the candidate policy and recomputes scores, settings drift and alert conditions from stored data under both policies. For that the `config` signal keeps the actual value of every setting the baseline could enforce, not only those it enforces today. Custom checks run in the `policy` signal collector against the repo's file tree, so their results are stored like any other signal.

### MCP

`routes/mcp.ts` implements the stateless part of MCP's Streamable HTTP transport by hand (JSON-RPC over POST, JSON answers). A tool does not touch storage: it sends a request to the app's own routes with the caller's credentials. Authentication, validation, the activity log and the demo restrictions therefore apply to an agent exactly as to any other client, and a tool can never do more than the HTTP API allows.

### Webhooks

`routes/webhooks.ts` receives GitHub deliveries. It is mounted before the auth middleware and trusts nothing but the HMAC signature of the raw body under `GITHUB_WEBHOOK_SECRET` (`lib/github/webhook.ts`, Web Crypto, so it runs on both runtimes). `planWebhook` is a pure function from an event to what it makes stale: the CI status it carries and the signals to read again. `services/webhook.service.ts` applies that for tracked repos only, reads each signal at most once per burst of deliveries, and evaluates the alerts.

### Code search

`services/report.service.ts` builds the report from stored data only (metric trends, the `release` and `inbox` signals, alerts, service checks, traffic); it never calls GitHub.

Two places ask GitHub at request time rather than reading stored data: `services/search.service.ts`, and the inbox when it opens one pull request or issue (`getItemDetail`). The search service scopes the query to the owners of the tracked repos (qualifiers in the user's text that would move the search elsewhere are dropped) and keeps only results from repos the dashboard tracks.

### Public surface

Two groups of routes answer without authentication, each behind its own switch and mounted before the auth middleware: `routes/badges.ts` (`PUBLIC_BADGES`: badges and cards, public repos only) and `routes/status.ts` (`PUBLIC_STATUS`: the names, states and uptime of active services). Both render from stored data, so a request never reaches GitHub. `lib/badge.ts` and `lib/cards.ts` build the SVG by hand; anything a caller can supply (`label`, `title`) is escaped and length-limited.

### Alerts

`domain/alerts.ts` is the rule book: a pure function from the stored state (repos, services, signals) to the conditions that hold right now, each with a stable key such as `ci_failing:acme/api`. `services/alert.service.ts` compares them with the open records of the `alerts` collection and opens, updates or resolves accordingly, so there is no event to miss: whatever changed the data, the next evaluation sees the result. It runs at the end of a full sync and of every round of service checks, one evaluation at a time per storage. The policy's own rules are evaluated in the same pass: each is one condition over a repo's stored fields and signals, and opens alerts of the kind `custom`.

What changed is sent to the `alert_channels` that asked for that kind. A channel type (`lib/alerts/channels.ts`) is a function from a message to one HTTP request, which is why the same code delivers from Node and from the Worker; adding a type is adding an entry to `CHANNEL_TYPES`. Email is the exception: SMTP needs a socket, so `node/email-channel.ts` implements `send` and registers the type from the Node entry only, the same way Node-only storage drivers are registered. Destinations are secrets: the API returns them masked, and an edit that leaves a secret empty keeps the stored one. Digests are sent by the same scheduler that runs the service checks.

## Authentication

- `POST /api/auth/login` checks the username and the password (hash from the wizard, or plain `AUTH_PASSWORD` from the environment) in constant time and returns a 24-hour JWT. Failed attempts are rate limited per client.
- Every other `/api/*` route accepts that JWT or the `API_KEY` as a Bearer token. `CI_COVERAGE_TOKEN` is accepted too, for CI coverage reports.
- `GET /api/health`, `/api/health/ready` and `/api/setup/status` are public.

## Frontend

React 18 with React Router, organized as atomic design (`components/atoms|molecules|organisms|templates`), pages under `pages/`, data hooks under `hooks/`, and the API client in `lib/api.ts`. On load it asks `/api/setup/status` and routes to the wizard when the server is not configured.

## Testing

- `back/`: Vitest. Route tests, service tests, the storage contract, the Node server and CLI. Coverage thresholds are enforced in CI.
- `front/`: Vitest + Testing Library; Playwright specs under `front/e2e/`.
