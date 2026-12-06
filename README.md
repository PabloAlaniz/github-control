# GitHub Control

A self-hosted dashboard to see, organize and keep healthy **all** your GitHub repositories: yours, your collaborations and your organizations', in one place.

**[Documentation](https://pabloalaniz.github.io/github-control/)** · [Getting started](https://pabloalaniz.github.io/github-control/guide/getting-started) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

![A tour of GitHub Control: the repo table, a repo's signals, services uptime, the dependency inventory and the dark theme](docs/images/demo.gif)

GitHub shows you one repository at a time. GitHub Control answers the questions that span all of them: which repos have no CI or tests, which ones are stale, how each one has grown, what is deployed where, and what you decided to do next with each.

## Try it in 30 seconds

No GitHub token and nothing to set up: this starts the dashboard on a fictional dataset, kept in memory.

```bash
docker run --rm -p 13337:13337 -e DEMO=true ghcr.io/pabloalaniz/github-control
```

Open http://localhost:13337. From a clone, without Docker: `DEMO=true npm start`.

## Features

- **Every repo in one table**: stars, size, lines of code, language, last activity and a composite health score, with search, filters, saved views and a command palette.
- **Signals from GitHub** per repo: standards, security alerts, releases, branch hygiene, CI reliability and settings drift.
- **[Policy as code](https://pabloalaniz.github.io/github-control/features/policy)**: the settings baseline, health weights, checks of your own and alert thresholds in one YAML document, with a dry run, and a **pull request that fixes** a missing file across repos.
- **[Inbox](https://pabloalaniz.github.io/github-control/features/inbox)**: the open pull requests and issues of every repo in one list, with guarded bulk merge and review in place.
- **[Alerts](https://pabloalaniz.github.io/github-control/features/alerts)** in Slack, Discord, Telegram, ntfy, email or any webhook, and a **[report](https://pabloalaniz.github.io/github-control/features/report)** of what changed while you were not looking.
- **Dependency inventory** across repos, with diverging versions, end-of-life runtimes and known vulnerabilities.
- **History**: daily snapshots per repo, and the traffic GitHub only keeps for 14 days.
- **[Growth and delivery](https://pabloalaniz.github.io/github-control/features/growth)**: who writes the code (agents, AI-assisted people, people, bots), and DORA-style delivery metrics: changes per week, lead time, change failure rate and time to restore.
- **Services**: the deployed URLs behind your repos, health-checked, with uptime and a public [status page](https://pabloalaniz.github.io/github-control/features/status-page).
- **[Code search](https://pabloalaniz.github.io/github-control/features/code-search)** in all your repos at once, and [badges and cards](https://pabloalaniz.github.io/github-control/features/badges-and-cards) for your READMEs.
- **[API](https://pabloalaniz.github.io/github-control/reference/api) and [MCP server](https://pabloalaniz.github.io/github-control/reference/mcp)**: everything in the UI over HTTP, and as tools for your coding agent.
- **[Your data, your storage](https://pabloalaniz.github.io/github-control/guide/storage)**: SQLite, JSON files, CSV files or PostgreSQL.

The [features overview](https://pabloalaniz.github.io/github-control/features/overview) has the full list.

![The dashboard in the dark theme, with one repo's signals open](docs/images/dark.png)

## Quick start

No environment variables and no database to set up: the first time you open the app, a setup wizard asks for what it needs.

```bash
docker run -d --name github-control --restart unless-stopped \
  -p 13337:13337 -v github-control-data:/data ghcr.io/pabloalaniz/github-control
docker logs github-control      # prints the one-time setup code
```

Open http://localhost:13337, enter the setup code and follow the wizard. The first sync starts on its own; configuration and data live in the `/data` volume.

Docker Compose, building from source, running on Node without Docker and deploying to Cloudflare Workers are covered in [Getting started](https://pabloalaniz.github.io/github-control/guide/getting-started).

## Documentation

The documentation lives in [`docs/`](docs/) and is published at **https://pabloalaniz.github.io/github-control/**.

| | |
|---|---|
| Guide | [Getting started](docs/guide/getting-started.md) · [Updating](docs/guide/updating.md) · [Demo mode](docs/guide/demo-mode.md) · [Configuration](docs/guide/configuration.md) · [Storage](docs/guide/storage.md) · [Syncing](docs/guide/syncing.md) · [Cloudflare Workers](docs/guide/cloudflare-workers.md) · [Security notes](docs/guide/security.md) |
| Features | [Overview](docs/features/overview.md) · [Policy](docs/features/policy.md) · [Inbox](docs/features/inbox.md) · [Report](docs/features/report.md) · [Growth](docs/features/growth.md) · [Alerts](docs/features/alerts.md) · [Code search](docs/features/code-search.md) · [Coverage from CI](docs/features/coverage.md) · [Badges and cards](docs/features/badges-and-cards.md) · [Status page](docs/features/status-page.md) |
| Reference | [API](docs/reference/api.md) · [MCP server](docs/reference/mcp.md) |
| Contributing | [Development](docs/contributing/development.md) · [Translating](docs/contributing/translating.md) · [Architecture](ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) |

## Development

```bash
npm install
npm run dev          # frontend on :13338, backend (wrangler) on :13337
npm run test:all     # frontend and backend tests
npm run docs:dev     # the documentation site
```

Requires Node.js 22.13 or newer. See [`ARCHITECTURE.md`](ARCHITECTURE.md), [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE)
