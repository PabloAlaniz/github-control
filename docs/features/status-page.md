# Status page

![The public status page: overall state and 90 days of history per service](../images/status.png)

With `PUBLIC_STATUS=true`, `/status` is a page anyone can open, without signing in: whether everything is up, and for each active service its current state and 90 days of history. It shows names and states only, never URLs, providers or repos. Deactivate a service to keep it off the page.

```markdown
[![status](https://your-server.example/api/status/badge.svg)](https://your-server.example/status)
![uptime](https://your-server.example/api/status/badge.svg?service=SLUG)
```

`GET /api/status` returns the same data as JSON. Both switches are also on the **Settings** page.
