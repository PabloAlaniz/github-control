# Policy

![The policy document on the left and, on the right, the preview of a change: what changes and how scores move](../images/policy.png)

What you expect of every repo lives in one YAML document, on the **Policy** page:

```yaml
version: 1

baseline:                 # repo settings every repo must have (drift is shown per repo and can be fixed in bulk)
  delete_branch_on_merge: true
  allow_merge_commit: false
  has_wiki: false

health:
  weights:                # how much each category counts; relative to each other
    tests: 35             # ci, tests, docs, quality, hygiene, freshness, custom
    freshness: 10
  checks:                 # checks of your own, counted in the health score
    - id: codeowners
      label: CODEOWNERS file
      weight: 6
      files: [CODEOWNERS, .github/CODEOWNERS]     # passes when one exists
    - id: no-env-file
      label: No .env file committed
      weight: 6
      forbidden: ['.env', '**/.env']              # passes when none exists
      only: public                                # or: private

alerts:
  stale_days: 90
  health_below: 40
  rules:                    # alerts of your own: one per repo where the condition holds
    - id: low-coverage
      label: Coverage under 70%
      when: { coverage_below: 70 }
      priority: [high]      # optional: high, medium, low, none
    - id: missing-codeowners
      label: No CODEOWNERS
      when: { check: codeowners }
      only: public          # optional: public or private

activity:                   # the Status of a repo, by days since its last commit
  active_days: 30           # under this: Active
  abandoned_days: 180       # from this on: Abandoned (Inactive in between)

attribution:                # who wrote each change, on the Growth page
  agent_trailers: [Agent]   # trailer keys that name the agent: "Agent: reviewer"
  branch_agents:            # branch prefix -> agent, for agents that do not sign
    intel/: scout
  ai_markers: []            # extra patterns (regular expressions) for AI-assisted work

growth:
  backfill_days: 365        # commit and pull request history fetched the first time

delivery:                   # the delivery metrics, on the Growth page
  failure_patterns: ['^Revert\b', '^hotfix']   # a change that undoes or patches another

signals:
  openssf_scorecard: true   # fetch the OpenSSF Scorecard of public repos
  known_vulnerabilities: true   # look the versions pinned in lockfiles up in the OSV database
  latest_versions: true         # ask npm, PyPI and Packagist for the latest version of each declared package

dependencies:
  own: ['@acme/*', 'acme-*']    # the packages you publish yourself, by name
  private: ['@acme/internal-*'] # packages never asked about in a public registry
  modules:                      # Python packages imported under another name
    acme-toolkit-lib: [acme_toolkit]

templates:                  # the file that fixes a check, opened as a pull request
  codeowners:               # a standards check, or a custom check with `files`
    path: .github/CODEOWNERS
    content: |
      * @{{owner}}
```

A rule watches exactly one condition:

| Condition | Holds when |
|---|---|
| `check: <id>` | that custom check fails |
| `coverage_below: N` | test coverage is under N % |
| `ci_success_below: N` | CI passes less than N % of the time |
| `unreleased_commits_over: N` | more than N commits are not in the latest release |
| `settings_drift_over: N` | more than N settings differ from the baseline |
| `scorecard_below: N` | the OpenSSF Scorecard is under N (0 to 10) |
| `vulnerabilities_over: N` | more than N known vulnerabilities in the pinned dependencies (needs `known_vulnerabilities`) |
| `eol_runtime: true` | every release of a runtime the repo runs is past its end of life, as read from version files, Dockerfiles and workflows; when the repo does not say what runs, the release it declares is, or every release of the range (a minimum such as `>=20` sets no upper limit, and does not count) |
| `change_failure_rate_over: N` | more than N % of the changes of the last 30 days were reverts or hotfixes |
| `lead_time_over_hours: N` | pull requests merged in the last 30 days took more than N hours, median, from opening to merge |

`activity` sets what the **Status** filter of the sidebar and the dot on each repo card mean: a repo is Active under `active_days` since its last commit, Abandoned from `abandoned_days` on (or when it has no commit date) and Inactive in between. The **Only stale** checkbox and the Stale badge follow it too: they mark repos with commits that are no longer Active. `active_days` must be less than `abandoned_days`.

`attribution`, `growth` and `delivery` drive the [Growth](growth.md) page. Changing `attribution` re-attributes the stored history at once; raising `backfill_days` makes the next syncs fetch the older history.

## Fix with a pull request

A check that a single file makes pass can be fixed from the dashboard: **Fix with PR** next to the failing check in a repo's signals, or in the bar that appears when repos are selected. It opens one pull request per repo adding the file, from the check's template; nothing is merged, and the pull requests show up in the [Inbox](inbox.md) like any other.

`templates` maps a check id to the file: `codeowners`, `license`, `security` and `contributing` from the standards checklist, or the id of a custom check with `files` (the path must match one of them). `security` and `contributing` have a built-in template that the policy can replace; `codeowners` and `license` have none, because only you know who owns the code and under which license it is. The content can use `{{owner}}`, `{{repo}}`, `{{full_name}}`, `{{default_branch}}` and `{{year}}`.

The window first shows a dry run, from what the last sync stored: the repos that lack the file and the file each would get. Opening the pull requests asks for confirmation, needs write access to the repos, and checks every repo on GitHub again before writing: it skips one that is archived, already has the file, or where the check does not apply. Each fix uses the branch `github-control/add-<check>`, so running it twice opens nothing new; if you close a pull request without merging it, the branch left behind keeps that repo from being asked again until you delete it. Every pull request opened is logged in the activity log.

Rule alerts show up with the others, as the kind "Policy rule", and go to the same channels.

Every section is optional; what you leave out keeps its default. A complete example is in [`docs/demo/policy.yml`](https://github.com/PabloAlaniz/github-control/blob/main/docs/demo/policy.yml).

**Preview changes** is a dry run: it validates the document and shows what it changes, how the health score of each repo would move, how many settings would be out of line and how many alerts would be open, all computed from what the last sync stored. Nothing changes until you press **Apply**. New checks and newly enforced settings are read from GitHub at the next sync.

To keep the policy **under version control**, put it in a file and point `POLICY_FILE` at it (for example a file from a repo, mounted into the container). The file is then the only way to change the policy: the server re-reads it within seconds of a change, ignores an edit that is not valid, and the page becomes preview-only. `POLICY` takes the document itself as an environment variable (the way to set it on Cloudflare Workers).

The OpenSSF Scorecard is off unless the policy turns it on. When on, each sync asks `api.securityscorecards.dev` about your **public** repos (their names are sent to that service; private repos are never asked about) and shows the score and its weakest checks on the repo.

Known vulnerabilities are off unless the policy turns them on too. When on, each sync sends the name and version of every package pinned in a repo's lockfiles to `api.osv.dev` (the OSV database; the name of the repo is never sent, and this covers private repos) and keeps what comes back: advisory, severity and the version that fixes it. The repo shows its worst findings, and the **Dependencies** page lists them across repos with the repos each one is in. It adds one request per 1000 pinned packages and one per advisory not seen before.

Latest versions are off unless the policy turns them on as well. When on, each sync asks `registry.npmjs.org`, `pypi.org` and `repo.packagist.org` about the npm, PyPI and Composer packages a repo declares: the name of each package is sent (never the name of the repo, nor a version), and this covers private repos. What comes back is the latest version, when a release was last seen, and whether the maintainers deprecated it, yanked it, abandoned it or marked it inactive. The **Dependencies** page then shows how many major versions behind each repo declares it. A package is asked about once per sync, however many repos declare it. List in `dependencies.private` the names or patterns of packages that must never be asked about, such as the ones in a private registry; a package declared from a workspace, a path, a git repo or a URL is never asked about either. When a `composer.json` has `repositories` of its own, only the packages its `composer.lock` records as coming from Packagist are asked about, and none if there is no lockfile.

`dependencies.own` tells the **Dependencies** page which packages are yours: names or patterns (`*` matches anything but `/`, so `@acme/*` is a whole scope). They get an **own** mark and a filter of their own, to see which repos are behind on what you publish. It changes nothing else, and applies at once, without a sync.

`dependencies.modules` tells it what a Python package is imported as when its name does not say: `acme-toolkit-lib` imported as `acme_toolkit`. Without it, a package is matched with the imports that carry its own name (`-` read as `_`, or as `.` for a package of a shared namespace), several dozen well-known exceptions aside (`pyyaml` is `yaml`), so one with another module name shows as never imported. A repo of yours that publishes the package says it on its own: the name in its `pyproject.toml` and the folders with an `__init__.py` next to it, or under `src/`, are read at each sync, and add to what the name says. The policy is for the rest (a `setup.py` project, a package from somewhere else), and wins over what the repos say. It applies at once, without a sync.
