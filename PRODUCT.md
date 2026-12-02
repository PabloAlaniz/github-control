# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A developer or maintainer who owns many GitHub repositories: their own, their collaborations and their organizations'. They self-host GitHub Control (Docker, Node or Cloudflare Workers) to see the health of all of them in one place. They are comfortable with a terminal, Docker logs and GitHub tokens, but they do not want to spend time configuring a tool before it shows them something useful.

## Product Purpose

GitHub shows one repository at a time. GitHub Control answers the questions that span all of them: which repos have no CI or tests, which are stale, how each has grown, what is deployed where, and what the owner decided to do next with each. Success is a clear, trustworthy picture of every repo, with alerts, a report and an inbox that save the owner from checking repos one by one.

## Positioning

Self-hosted and owned by the user: the GitHub token and all data stay on their server, in the storage they choose (SQLite, JSON, CSV or PostgreSQL). It is not a SaaS and does not send data elsewhere.

## Operating Context

- Installed with `docker run` or Compose, from source, or on Cloudflare Workers. A one-time setup code is printed in the server log; the first-run wizard at `/setup` asks for storage, a GitHub token and an admin account, then the first full sync starts on its own.
- Settings can also come from environment variables; the wizard only asks for what the environment does not provide.
- Day-to-day: the repo table, signals, policy as code, inbox, alerts, report, dependencies, services and status page, an HTTP API and an MCP server.

## Capabilities and Constraints

- Needs a classic GitHub personal access token with `repo`, `read:org` and `workflow`. A fine-grained token covers a single account.
- Sync cost grows with the number of repos (several GitHub calls per repo).
- The UI is in English. Light and dark themes.
- Demo mode (`DEMO=true`) runs on a fictional in-memory dataset.

## Brand Commitments

Name: GitHub Control. Voice in UI and docs: plain, concrete, honest about what is stored where (for example "It proves you run this server").

## Evidence on Hand

README, docs site in `docs/`, screenshots and `docs/images/demo.gif`. No testimonials, customer logos or usage numbers exist; do not invent them.

## Product Principles

1. Useful before configured: ask only for what is needed, with sensible defaults.
2. The user's data and token stay on the user's server, and the UI says so plainly.
3. One view across all repos beats perfect detail on one.
4. Never get in the way of a working instance.

## Accessibility & Inclusion

WCAG 2.2 AA for the app UI: keyboard-operable flows, labelled controls, announced async states.
