# Roadmap

Where GitHub Control is heading. Nothing here is a promise; priorities follow what people actually use. Ideas and votes are welcome in the issues.

## Done

- Dashboard with groups, priorities, notes, health score, CI status, bulk actions
- Daily metrics history with charts and comparison
- Monorepo app detection, services with health checks, coverage from CI
- AI summaries of READMEs
- Pluggable storage: SQLite, JSON, CSV, PostgreSQL, with a shared contract test suite
- Self-hosting without configuration: setup wizard, Docker image, built-in scheduled sync
- Admin CLI: migrations, copying data between storages, backups
- Traffic history: views, clones, referrers and popular paths kept beyond GitHub's 14 days, per repo and across repos
- Embeddable SVG badges for public repos
- Full sync from the dashboard, with progress
- Settings page: GitHub token, organizations, sync interval, badges, password
- Saved views, filters in the URL, command palette and keyboard navigation
- Signals per repo: standards checklist, security alerts, releases, branch hygiene with cleanup, CI reliability, settings drift with a configurable baseline
- Cross-repo dependency inventory with end-of-life runtimes
- Uptime history for services, checked on a schedule
- Demo mode: one variable starts the app on a fictional dataset, editable or read-only
- Dark theme, following the system or chosen by hand
- Inbox: open pull requests and issues across repos, with sections, saved filters, keyboard navigation and guarded bulk merge
- Release download counts, CI and release badges, repo and summary cards with themes, and a page with the Markdown to copy
- Public status page for services, with a status badge
- Policy as code: baseline, health weights, custom checks and alert thresholds in one YAML document, from the app or a versioned file, with a dry run
- OpenSSF Scorecard as an optional signal for public repos
- MCP server: the dashboard as tools for coding agents
- Alerts for failing CI, services down, serious security alerts, stale repos and low health, sent to Slack, Discord, Telegram, ntfy, email or a webhook, with daily or weekly digests
- One navigation for every page, and a layout that works on a phone
- Real-time updates from GitHub webhooks, verified by signature
- Dependencies resolved from lockfiles, and a finder for any package across repos, transitive ones included
- Code search across all tracked repos
- Alert rules of your own in the policy (coverage, CI reliability, unreleased commits, settings drift, Scorecard, end-of-life runtimes, custom checks)
- Check and review state of each pull request in the inbox, and a "ready to merge" section
- Review and comment on a pull request, or comment on an issue, from the inbox
- Report: what changed in the last 7, 14 or 30 days
- Known vulnerabilities of the versions pinned in lockfiles, from the OSV database (opt-in), per repo and across repos
- Ruby, Java (Maven and Gradle) and .NET in the dependency inventory, lockfiles and vulnerability lookup
- Growth: who writes the code (autonomous agents, AI-assisted people, people by hand, bots) across repos, with attribution rules in the policy
- Delivery metrics in the style of DORA (changes per week, lead time, change failure rate, time to restore) from the stored history, with alert rules
- Fix with a pull request: a missing community file or file of a custom check, added across repos from templates in the policy
- Your own packages marked apart in the dependency inventory (name patterns in the policy), and the distinct versions the lockfiles pin for each package
- Latest versions from npm, PyPI and Packagist (opt-in): major versions behind per repo, and deprecated packages
- How much each dependency is really used: the source files that import it, per repo and across repos, read along with the line count
- What each dependency brings into a repo's tree and how much of it nothing else needs, from the lockfiles, with a simulation of removing one or several packages
- The runtime release each repo really runs (version files, Dockerfiles, CI workflows), told apart from the range its manifest supports
- Per repo, the dependencies it declares and never imports, with what removing all of them at once would take off its tree

## Next

- **AI cost attribution**: put a cost on the AI-written work the Growth page already attributes.
- Growth per area of a repo, and excluding generated files and lockfiles (needs per-file stats).

## Later

- GitHub App / OAuth sign-in, multiple users.
- Dependency inventory for Swift.

## Known limitations

- The JSON and CSV stores rewrite a whole collection file on each change and support one running instance.
- On Cloudflare Workers the full sync must be run by an external script.
- The dependency inventory covers npm, PyPI, Go, Cargo, RubyGems, Maven, NuGet and Composer: manifests for what is declared (`package.json`, `requirements*.txt` and `requirements*.in`, also in a `requirements/` folder, `pyproject.toml`, `go.mod`, `Cargo.toml`, `Gemfile`, `composer.json`, `pom.xml`, `build.gradle(.kts)`, `.csproj`/`.fsproj`/`.vbproj`, `Directory.Packages.props`), and lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `poetry.lock`, `uv.lock`, `Cargo.lock`, `go.sum`, `Gemfile.lock`, `composer.lock`, `gradle.lockfile`, `packages.lock.json`, and a requirements file that pins every package it lists) for what is pinned, up to 6 lockfiles of at most 10 MB and 5000 packages per repo. `go.sum` lists every module version Go recorded, which can be more than the build uses. A requirements file compiled by pip-compile or uv declares only what its `# via` annotations say the project asked for, and one next to a `.in` file of the same name is left to that file; one written by `pip freeze`, or compiled without annotations, says nothing of where each package comes from, so every line counts as declared, unless it sits next to a `poetry.lock`, `uv.lock`, `pdm.lock` or `Pipfile.lock`: then it is taken as written out of that lockfile, and declares nothing. Maven has no lockfile, so a `pom.xml` project shows what it declares but not what it resolves; Gradle and .NET only when the project commits `gradle.lockfile` or `packages.lock.json`. `pom.xml`, Gradle and MSBuild files are read as text: versions set by a parent POM, a version catalog or a variable are not resolved. End-of-life dates for Node (from 4), Python (from 2.6) and PHP (from 5.3) are a table in the code that has to be updated by hand. A runtime is judged by what the repo runs when it says so: a version file (`.nvmrc`, `.node-version`, `.python-version`, `.php-version`, `.tool-versions`), `volta` in `package.json`, `toolchain` in `go.mod`, `config.platform.php` in `composer.json`, the images of up to 2 Dockerfiles (the official `node`, `python`, `golang` and `php` images and the usual ones built on them, with `ARG` defaults filled in) and what `actions/setup-node`, `setup-python`, `setup-go` and `shivammathur/setup-php` set up in the first 5 workflows by name, the versions of a matrix or an `env` included. It is past its end of life when every release it runs is; one among several shows as a note. A version that comes from an input, a variable, a reusable workflow or `node-version-file` is not known, and `lts/*` or `latest` name no release. A version file or Dockerfile deeper in the tree than another is left to that part of the repo, also when the shallower one names no release. When nothing says what runs, the declaration is judged: `20` or `>=18 <21` can be past its end of life, `>=20` cannot, being a minimum (the page notes that it still allows a release past its end of life).
- Imports are read from JavaScript, TypeScript, Python and PHP files, as text: one built at run time is not seen, and one inside a string or a block comment is counted. A package that is used without being imported (a CLI, a plugin, a type package, a database driver, one named in a config file) shows as tooling when its name is on a list of such packages or the repo only declares it for development; one the list misses shows as not imported. Tests are told by their path. A Composer package is matched by the namespaces its `composer.lock` entry declares, so without a lockfile, or for a package that declares none (`phpunit/phpunit`), nothing is said of its use; one that another package suggests, a Composer plugin, one Laravel discovers by itself or one with global functions shows as tooling when the code does not name it, even if it is a leftover. Code that uses what a package brings along, and not the package, does not count as using it. On PyPI the module is matched to the package by name, a table of known exceptions (`pyyaml` is `yaml`), its place in a namespace other packages share (`google-cloud-bigquery-storage` is `google.cloud.bigquery_storage`), what the repo that publishes the package holds (a `pyproject.toml` with a name, and folders with an `__init__.py`, which add to what the name says unless one of them is that) and `dependencies.modules` in the policy; a package imported under a name none of them gives shows no imports. They are as fresh as the last line count, and keep the 3000 most imported modules of a repo: past that, a package with none of them is shown as not known instead of not imported.
- What a dependency brings along is read from the lockfiles that record what each package requires: `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `poetry.lock`, `uv.lock`, `Cargo.lock`, `Gemfile.lock`, `composer.lock`, `packages.lock.json` and a requirements file compiled with `# via` annotations; `go.sum`, `gradle.lockfile` and a `pip freeze` list record none, so those repos show no figure. It counts packages, not bytes or install time. Optional and peer dependencies the lockfile resolved count as required. Where the lockfile does not say which packages the project asks for itself (`package-lock.json` version 1, a classic `yarn.lock`, `poetry.lock`, `composer.lock`), the ones declared by the manifests in its folder and below are taken: of several versions of a name, the one a classic `yarn.lock` resolved for the declared range, and never one `package-lock.json` version 1 only nests under another package. There, what the project lists as optional is not counted as asked for. A Composer requirement on a package another one replaces or provides counts as required from that one, and from all of them when several provide it. An extra in `uv.lock` (`httpx[http2]`) counts as required by the package once anything asks for it with that extra. A package installed under an alias is the package it stands for, and asking to remove it by the alias finds nothing. A simulation says what the lockfile would stop pinning, not whether the code still runs without the package: read it next to the imports. The list of what a repo declares and never imports is a list to check, for the reasons given under imports below: nothing is removed from it by itself. In a repo past 5000 pinned packages the per-package figures are complete and nothing can be simulated: a tree cut short would say a package leaves when one past the cut still requires it. A repo with the same name in two ecosystems (`redis` on npm and on PyPI) is asked about one of them with `pypi:redis`.
- Latest versions cover npm, PyPI and Packagist (the newest stable version), the first 400 packages a repo declares, and are as fresh as the last sync. "Behind" compares the major version a repo declares, not the one its lockfile pins, with the registry's default version; a package that keeps several majors alive shows as behind on an older, supported one. npm's date is when the package last changed in any way, not the release date of the latest version.
- Known vulnerabilities are as fresh as the last sync, cover the first 5000 pinned packages of a repo and describe up to 150 advisories per repo. Severity is the one the advisory's source assigned; advisories without one show as unknown. The "fixed in" version is the nearest fix after the pinned one, compared number by number.
- Signals look at one page of results: the latest 100 workflow runs, 100 branches, 100 alerts per source and the 100 most recently updated open pull requests and issues.
- The inbox is as fresh as the last sync or Refresh, including the check and review state it shows; checks are verified again when merging.
- Code search goes through GitHub's code search: default branches only, about 10 searches a minute, the first 50 files, and at most 15 repo owners per search.
- Email alerts need the Node server or Docker; Cloudflare Workers cannot open SMTP connections.
- Custom checks look at file paths only (does a file exist, or not), not at file contents.
- The MCP server is stateless: one JSON answer per request, no streaming or server-initiated messages.
- Uptime is computed from periodic checks (every 15 minutes unless `SERVICE_CHECK_MINUTES` says otherwise), so an outage shorter than the interval can go unnoticed.
- Without a GitHub webhook, alerts are evaluated after a sync or a round of service checks: a broken build is noticed at the next sync. With one, pushes still do not update a repo (last commit, code metrics) until the next sync. A failed delivery to a channel is recorded but not retried.
- The standalone sync scripts under `back/scripts/` support PostgreSQL only.
