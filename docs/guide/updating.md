# Updating

Your configuration and data live in the `/data` volume, so updating only replaces the app. Schema migrations are applied on start.

```bash
# published image
docker compose -f docker-compose.image.yml pull && docker compose -f docker-compose.image.yml up -d

# built from source
git pull && docker compose up -d --build
```

Images are published for every release tag. `latest` follows the newest release; set `GITHUB_CONTROL_VERSION` (for example `1.2.0`) to pin one. To update unattended, run the two commands from cron or a systemd timer on the server itself; nothing has to reach your server from outside.
