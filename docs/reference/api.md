# API

Everything the UI does goes through the HTTP API. Authenticate with `Authorization: Bearer <API_KEY>` (the key is in `config.json`, or set `API_KEY` yourself), or with the token returned by `POST /api/auth/login`.

```bash
curl -H "Authorization: Bearer $API_KEY" "http://localhost:13337/api/repos/filter?has_ci=false"
curl -H "Authorization: Bearer $API_KEY" http://localhost:13337/api/views/backlog
curl -X POST -H "Authorization: Bearer $API_KEY" http://localhost:13337/api/sync
```

| Area | Endpoints |
|---|---|
| Repos | `GET /api/repos`, `/api/repos/filter`, `/api/repos/:owner/:repo`, `POST /api/repos/refresh`, priority / status / blockers / archive |
| Views | `GET /api/views/{backlog,health,needs-ci,needs-tests,needs-docs,needs-roadmap,almost-done}` |
| Groups | `GET/POST /api/groups`, `PUT/DELETE /api/groups/:id`, `POST/DELETE /api/groups/:id/repos` |
| Meta | `GET/PATCH /api/meta/:owner/:repo`, `POST /api/meta/bulk` |
| Health & docs | `POST /api/repos/:owner/:repo/health/sync`, `/ci-status/sync`, `GET .../readme`, `POST .../generate-summary` |
| Coverage | `GET/POST /api/repos/:owner/:repo/coverage` |
| Metrics | `GET /api/metrics/{aggregate,latest,compare}`, `/api/metrics/repo/:owner/:repo`, `/api/metrics/snapshot/:date` |
| Traffic | `GET /api/traffic/summary`, `/api/traffic/repo/:owner/:repo`, `POST /api/traffic/repo/:owner/:repo/sync` |
| Signals | `GET /api/repos/:owner/:repo/signals`, `POST .../signals/sync?kinds=`, `POST .../branches/delete`, `POST .../config/apply` |
| Dependencies | `GET/POST /api/dependencies`, `GET /api/dependencies/locate?name=`, `POST /api/dependencies/locate`, `GET/POST /api/dependencies/unused`, `GET /api/dependencies/removal?repo=&package=` (repeat `package` to remove several at once; `pypi:redis` names the package of one ecosystem), `GET/POST /api/dependencies/vulnerabilities` (the `POST` forms take `repos`, a list of full names, to cover only those) |
| Webhooks | `POST /api/webhooks/github` (signed by GitHub, no API key), `GET /api/webhooks` |
| Public (no sign-in, opt-in) | `GET /api/badges/:owner/:repo/:metric.svg`, `.../card.svg`, `/api/badges/summary.svg`, `GET /api/status`, `/api/status/badge.svg` |
| Growth and delivery | `GET/POST /api/growth`, `GET /api/growth/repo/:owner/:repo`, `GET/POST /api/delivery`, `GET /api/delivery/repo/:owner/:repo` |
| Search | `GET /api/search/code?q=&repo=&language=` |
| Policy | `GET /api/policy`, `POST /api/policy/plan`, `PUT /api/policy` |
| Fix with a pull request | `GET /api/remediation`, `POST /api/remediation/plan` (dry run), `POST /api/remediation/apply` |
| MCP | `POST /api/mcp` |
| Inbox | `GET /api/inbox`, `POST /api/inbox/refresh`, `POST /api/inbox/merge`, `GET /api/inbox/item?repo=&number=`, `POST /api/inbox/review`, `POST /api/inbox/comment` |
| Report | `GET /api/report?days=` |
| Alerts | `GET /api/alerts?status={open,resolved,all}`, `POST /api/alerts/evaluate`, `GET/POST /api/alerts/channels`, `PUT/DELETE /api/alerts/channels/:id`, `POST /api/alerts/channels/:id/test` |
| Saved views | `GET/POST /api/saved-views`, `DELETE /api/saved-views/:id` |
| Services & apps | `/api/services`, `GET /api/services/uptime`, `/api/repo-apps` |
| Activity | `GET /api/activity`, `/api/activity/stats/by-actor`, `/api/activity/stats/by-day` |
| Sync & backup | `POST /api/sync`, `GET /api/sync/status`, `GET /api/export`, `POST /api/import` |
| Settings | `GET/PATCH /api/settings` (Node server) |

Reporting coverage from a workflow is described in [Coverage from CI](../features/coverage.md).
