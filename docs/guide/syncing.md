# Syncing

A **full sync** refreshes the repository list from GitHub and then updates health, code metrics, the daily snapshot, monorepo apps, CI status, traffic and signals for every active repo. Traffic is only available for repositories your token has push access to.

Signals degrade gracefully with the token's permissions: security alerts need read access to them, deleting branches and merging pull requests need write access to the repository, and reading or changing repo settings needs admin access. Without a permission, that signal is shown as not available instead of failing the sync.

- On the Node server it runs automatically every `SYNC_INTERVAL_HOURS`, and right after setup.
- Start one by hand with `POST /api/sync`; follow it with `GET /api/sync/status`.
- The **Sync all** button in the dashboard does the same and shows progress; **Refresh** only refreshes the repository list.
- The signals of one repo (or of the selected repos) can be refreshed on their own from the dashboard, or with `POST /api/repos/:owner/:repo/signals/sync`.

## Real time with a GitHub webhook

Between syncs the dashboard does not know what happens on GitHub. A webhook closes that gap: GitHub tells the server about each event and the affected repo is updated at once, alerts included.

1. In **Settings**, under *Real time*, press **Generate** and copy the secret (or set `GITHUB_WEBHOOK_SECRET` yourself, 20 characters or more), then save.
2. On GitHub, open the settings of your organization (or of a repo), then *Webhooks*, *Add webhook*.
3. Payload URL: `https://your-server.example/api/webhooks/github`. Content type: `application/json`. Secret: the one from step 1.
4. Select individual events: Workflow runs, Pull requests, Pull request reviews, Issues, Check suites, Releases, Dependabot alerts, Code scanning alerts, Secret scanning alerts, Repositories, Branch protection rules.

| Event | What it updates |
|---|---|
| Workflow run on the default branch | CI status (straight from the delivery) and CI reliability |
| Pull request, review, issue, check suite of a pull request | The inbox |
| Release | Latest release and downloads |
| Dependabot, code scanning and secret scanning alerts | Security alerts |
| Repository and branch protection changes | Standards and settings drift |

The endpoint takes no API key, because GitHub cannot send one. Instead every delivery must be signed with the secret; without a secret configured the endpoint answers 404. Deliveries for repos the dashboard does not track are acknowledged and ignored. The server must be reachable from GitHub, so this does not work on a machine behind a firewall; the scheduled sync keeps working either way.

## What changes on GitHub

Almost everything is read-only. Four actions write to GitHub, all only when you ask and all recorded in the activity log:

- **Branch cleanup** deletes the branches you select. The server re-checks each one first and never deletes the default branch, a protected branch, or a branch that moved since it was listed.
- **Merging pull requests** from the inbox. The server re-checks each one first and skips it if it is closed, a draft, has new commits since it was listed, or has failing or running checks. GitHub's own rules (required reviews, conflicts, branch protection) still apply.
- **Reviewing and commenting** from the inbox: approve, request changes or comment on a pull request, and comment on an issue, as the account the token belongs to. A review is refused if the pull request was closed or got new commits since you opened it.
- **Applying the settings baseline** changes only the settings that differ. Review the baseline in **Settings** before applying it in bulk.
