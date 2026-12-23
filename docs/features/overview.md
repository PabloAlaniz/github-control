# Features overview

- **Every repo in one table**: stars, size, lines of code, language, last activity, visibility, with search, filters and sorting.
- **Health at a glance**: README, CI, tests, coverage, roadmap, docs quality and a composite health score per repo; latest CI run status.
- **Saved views and shareable filters**: the tab and filters live in the URL; name a combination and get back to it in one click. The filter panel can be hidden to give a page its full width; the button that brings it back counts the filters still applied.
- **Keyboard first**: a command palette (`Cmd/Ctrl+K`) to jump to a repo, group, view or action, and `j`/`k`/`x`/`o` to move through the table.
- **Light and dark**: follows your system, or pick one from the navigation.
- **Works on a phone**: the same pages, with the navigation and the filters behind a menu.
- **Signals from GitHub** per repo, refreshed by every sync:
  - a *standards* checklist (description, topics, protected default branch, CODEOWNERS and, for public repos, license, security policy and contributing guide) that also counts toward the health score;
  - open *security alerts* (dependencies, code scanning, secrets) by severity;
  - the latest *release* and how many commits are still unreleased;
  - *branch hygiene*: merged-but-not-deleted and stale branches and idle pull requests, with a guarded cleanup;
  - *CI reliability*: success rate, duration and flaky commits per workflow;
  - *settings drift* against a baseline you define, fixable per repo or in bulk.
- **Dependency inventory** (npm, PyPI, Go, Cargo, RubyGems, Maven, NuGet, Composer): which repos use each package and at what version, declared and resolved from lockfiles, diverging major versions and how many distinct versions the lockfiles pin, the packages you publish yourself marked apart, how many source files really import each package (JavaScript, TypeScript, Python and PHP), telling the ones only tests import and the tooling nobody imports from the ones a repo declares and never uses, how many packages each dependency brings into a repo's tree and how many of them nothing else needs, with a simulation of removing it, a list per repo of what it declares and never imports with what dropping all of it would save, the runtime release each repo really runs (from version files, Dockerfiles and workflows) next to the range it declares, the ones past their end of life, and a finder that tells you every repo a package is in, even as a transitive dependency. It follows the repo filters of the sidebar, like Metrics and Growth.
- **Latest versions** (opt-in): what npm, PyPI and Packagist serve for each declared package, how many major versions behind each repo is, and which packages their maintainers deprecated or abandoned.
- **Known vulnerabilities** (opt-in): the versions your lockfiles pin, looked up in the OSV database, with the fix and the repos affected.
- **Organize your way**: groups with colors, priorities (high / medium / low / paused), status, notes, next action and blockers, with bulk actions.
- **Traffic history**: GitHub only keeps 14 days of views, clones, referrers and popular paths; every sync saves them, so your history keeps growing. The metrics page charts how views, unique visitors, clones, unique cloners, stars, forks and watchers evolve, with a 7-day average and the change against the previous week; star history goes back to each repo's first star.
- **History**: a daily snapshot per repo (LOC, files, stars, issues, health) with charts and date-to-date comparison.
- **Growth and delivery**: who writes the code across repos, and the four DORA keys (changes per week, lead time, change failure rate, time to restore) from the same history.
- **Monorepo aware**: detects apps inside a repo and tracks each one's health and coverage.
- **Services**: the deployed URLs behind your repos, health-checked every 15 minutes (configurable), with uptime, latency and incident history.
- **Code search**: look for a word, a function or a config key in the code of all your repos at once.
- **Inbox**: the open pull requests and issues of every repo in one list, with sections (needs my review, mine, assigned to me, dependency updates, stale), filters you can save, keyboard navigation, guarded bulk merge, and review or comment without leaving the page.
- **Report**: what changed in the last week (or 14 or 30 days) in a few sentences, then the detail: growth, releases, alerts, pull requests, CI and services.
- **Public surface** (opt-in): badges and cards for your READMEs, a summary card of your open source work, and a status page for your services.
- **Real time** (optional): with a GitHub webhook, a failed build, a new pull request or a security alert shows up as it happens instead of at the next sync.
- **Alerts**: know when CI breaks, a service goes down, a serious security alert appears, a repo you care about goes stale or a health score drops, in Slack, Discord, Telegram, ntfy or any webhook, with an optional daily or weekly digest.
- **Coverage from CI**: a workflow step reports coverage per repo or per app.
- **AI summaries** (optional): a structured summary of a repo's README using the Claude API.
- **Policy as code**: the settings baseline, what counts for the health score, checks of your own and the alert thresholds in one YAML document, with a dry run that shows what a change would do before you apply it.
- **Fix with a pull request**: a missing security policy, contributing guide, CODEOWNERS, license or file of your own checks, added by one pull request per repo from a template of the policy.
- **API and MCP for agents and CI**: everything in the UI is available over HTTP with an API key, the dashboard is an MCP server your coding agent can use as tools, and an activity log records who changed what.
- **Your data, your storage**: SQLite, JSON files, CSV files or PostgreSQL. Switch between them with one command.

![The dashboard in the dark theme, with one repo's signals open](../images/dark.png)

![Traffic history of a repository](../images/traffic.png)
