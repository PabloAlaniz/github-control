# Configuration

Every setting can also be given as an environment variable. Variables win over the wizard's answers, and the wizard does not ask for what the environment already provides. With `GITHUB_TOKEN`, `AUTH_USERNAME` and `AUTH_PASSWORD` set, the wizard never appears.

Settings that describe what you expect of your repos (the baseline, health weights, alert thresholds) are better kept in the [policy](../features/policy.md).

| Variable | Purpose | Default |
|---|---|---|
| `STORAGE_DRIVER` | `sqlite`, `json`, `csv` or `postgres` | `json` (`postgres` if `DATABASE_URL` is set) |
| `STORAGE_PATH` | SQLite file, or directory for JSON/CSV | inside `DATA_DIR` |
| `DATABASE_URL` | PostgreSQL connection string | |
| `GITHUB_TOKEN` | Classic personal access token with the `repo`, `read:org` and `workflow` scopes (see [GitHub token](#github-token)) | asked by the wizard |
| `GITHUB_ORGS` | Comma-separated organizations to add to the sync. Only needed for organizations you are not a member of: yours are synced already | none |
| `GITHUB_EXCLUDED_OWNERS` | Comma-separated accounts (users or organizations) whose repos are left out of the sync | none |
| `AUTH_USERNAME`, `AUTH_PASSWORD` | Sign-in credentials | asked by the wizard (stored hashed) |
| `JWT_SECRET`, `API_KEY` | Session signing secret and API key | generated and saved |
| `SYNC_INTERVAL_HOURS` | Hours between automatic full syncs; `0` disables | `24` |
| `GITHUB_WEBHOOK_SECRET` | Secret GitHub signs webhook deliveries with (20+ characters). Turns on `/api/webhooks/github` | off |
| `SERVICE_CHECK_MINUTES` | Minutes between service health checks (1 to 1440) | `15` |
| `ALERT_STALE_DAYS` | Days without commits before a high or medium priority repo raises an alert; `0` turns it off | `90` |
| `ALERT_HEALTH_BELOW` | Health score under which a repo raises an alert; `0` turns it off | `40` |
| `PUBLIC_BADGES` | `true` serves public SVG badges and cards for public repos | off |
| `PUBLIC_STATUS` | `true` serves the public status page of your services at `/status` | off |
| `POLICY_FILE` | Path to the policy document (YAML). The file is then the source of truth | none |
| `POLICY` | The policy document itself (YAML or JSON) | none |
| `REPO_BASELINE` | JSON object `{ "setting": true/false }`: the repo settings every repo is expected to have. Superseded by the policy's `baseline` | a small default set |
| `ANTHROPIC_API_KEY` | Enables AI summaries | off |
| `CI_COVERAGE_TOKEN` | Token CI uses to report coverage | off |
| `DATA_DIR`, `PORT`, `HOST` | Where data lives and where to listen | `./data`, `13337`, `0.0.0.0` |
| `TRUST_PROXY` | `true` to take the client address from `X-Forwarded-For` | off |
| `PUBLIC_URL` | Address people open the app at, used for the setup link printed in the log | `http://localhost:<PORT>` |
| `DISABLE_AUTH` | `true` turns sign-in off. Local use only. | off |

The GitHub token, the accounts to sync, the sync interval, the webhook secret, badges, the status page, the repo settings baseline and your password can also be changed later from the **Settings** page (settings given as environment variables appear there as locked).

See [`.env.example`](https://github.com/PabloAlaniz/github-control/blob/main/.env.example).

## GitHub token

Use a classic personal access token. [This link](https://github.com/settings/tokens/new?scopes=repo,read:org,workflow&description=github-control) opens GitHub's form with the scopes already ticked:

| Scope | Why |
|---|---|
| `repo` | Read your repositories, including private ones, and act on them from the dashboard (reviews, comments) |
| `read:org` | List your organizations even when your membership in them is private |
| `workflow` | Add the coverage report workflow to a repo. Leave it out if you do not use coverage reports |

Give the token an expiration date and replace it from the **Settings** page before it runs out. To revoke it, delete it under GitHub's *Settings → Developer settings → Personal access tokens*.

A fine-grained token also works, but each one covers a single account (you or one organization), so only that account's repos are synced.
