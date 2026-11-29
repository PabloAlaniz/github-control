# Deploying to Cloudflare Workers

The same app runs as a Cloudflare Worker with PostgreSQL (for example Neon). In that setup configuration comes from Worker secrets (there is no wizard), and the schema is migrated from your machine:

```bash
cd back
DATABASE_URL=postgresql://... STORAGE_DRIVER=postgres node dist/cli.mjs migrate
wrangler secret put DATABASE_URL      # plus GITHUB_TOKEN, API_KEY, AUTH_USERNAME, AUTH_PASSWORD, JWT_SECRET
npm run deploy                        # from the repo root
```

Workers cannot run a full sync within their time limits; schedule `back/scripts/unified-sync.ts` externally (PostgreSQL only). The service health checks do run on Workers, from a Cron Trigger declared in `back/wrangler.toml`; triggers are applied by `wrangler deploy` or `wrangler triggers deploy`, not by `wrangler versions upload`. See [`ARCHITECTURE.md`](https://github.com/PabloAlaniz/github-control/blob/main/ARCHITECTURE.md).
