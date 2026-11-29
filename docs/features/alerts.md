# Alerts

![Open alerts and the channels they are sent to](../images/alerts.png)

After every sync and every round of service checks, GitHub Control compares what it knows with the alerts that are open. An alert opens when one of these starts to hold, and is resolved when it stops:

| Alert | Opens when |
|---|---|
| CI failing | the latest workflow run on the default branch failed |
| Service down | a service's health check found it down |
| Security alerts | a repo has open alerts of critical or high severity; it speaks again when there are more |
| Repo went stale | a repo with high or medium priority has had no commits for `ALERT_STALE_DAYS` days (default 90) |
| Low health score | a repo's health score is under `ALERT_HEALTH_BELOW` (default 40) |

Archived and paused repos never raise alerts. Open and recently resolved alerts are listed on the **Alerts** page (the bell in the header) whether or not anything is sent anywhere.

To be told, add a **channel** on that page: Slack, Discord, Telegram, ntfy, email over SMTP, or a generic webhook that receives JSON. Each channel chooses which kinds of alert it gets, and can also get a daily or weekly digest of what is open. A channel hears when an alert opens or gets worse, and when CI or a service recovers. What was already wrong when you add a channel is not sent: only what changes from then on.

```json
{ "source": "github-control", "event": "opened", "kind": "ci_failing", "entity": "acme/api",
  "title": "CI is failing on acme/api", "url": "https://github.com/acme/api/actions/runs/1",
  "level": 0, "detail": { "branch": "main" }, "at": "2026-01-01T00:00:00.000Z", "text": "..." }
```

`event` is `opened`, `worsened`, `resolved`, `digest` or `test`.

Email needs an SMTP server: host, port (587 by default, 465 for implicit TLS), an optional username and password, a sender and up to 20 recipients. It is available on the Node server and Docker, not on Cloudflare Workers, which cannot open SMTP connections.

Service checks run every 15 minutes; set `SERVICE_CHECK_MINUTES` to check more often (an outage shorter than the interval can go unnoticed). On Cloudflare Workers the interval is the Cron Trigger in `back/wrangler.toml`, which also drives alerts and digests.
