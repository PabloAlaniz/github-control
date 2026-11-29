---
layout: home

hero:
  name: GitHub Control
  text: All your GitHub repositories in one place
  tagline: A self-hosted dashboard to see, organize and keep healthy your repos, your collaborations and your organizations'.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: View on GitHub
      link: https://github.com/PabloAlaniz/github-control

features:
  - title: Every repo in one table
    details: Stars, size, lines of code, language, last activity and a composite health score, with search, filters, saved views and a command palette.
  - title: Signals from GitHub
    details: Standards, security alerts, releases, branch hygiene, CI reliability and settings drift per repo, refreshed by every sync.
  - title: Policy as code
    details: The settings baseline, health weights, checks of your own and alert thresholds in one YAML document, with a dry run before you apply it.
    link: /features/policy
  - title: Inbox
    details: The open pull requests and issues of every repo in one list, with guarded bulk merge and review without leaving the page.
    link: /features/inbox
  - title: Alerts
    details: Know when CI breaks, a service goes down or a health score drops, in Slack, Discord, Telegram, ntfy, email or any webhook.
    link: /features/alerts
  - title: API and MCP
    details: Everything in the UI is available over HTTP, and the dashboard is an MCP server your coding agent can use as tools.
    link: /reference/mcp
  - title: History that keeps growing
    details: Daily snapshots per repo and the traffic GitHub only keeps for 14 days, saved by every sync.
  - title: Dependency inventory
    details: Which repos use each package and at what version, diverging majors, end-of-life runtimes and known vulnerabilities.
  - title: Your data, your storage
    details: SQLite, JSON files, CSV files or PostgreSQL. Switch between them with one command.
    link: /guide/storage
---

![A tour of GitHub Control: the repo table, a repo's signals, services uptime, the dependency inventory and the dark theme](./images/demo.gif)

GitHub shows you one repository at a time. GitHub Control answers the questions that span all of them: which repos have no CI or tests, which ones are stale, how each one has grown, what is deployed where, and what you decided to do next with each.

## Try it in 30 seconds

No GitHub token and nothing to set up: this starts the dashboard on a fictional dataset, kept in memory.

```bash
docker run --rm -p 13337:13337 -e DEMO=true ghcr.io/pabloalaniz/github-control
```

Open http://localhost:13337, then follow [Getting started](./guide/getting-started.md) to run it on your own repositories.
