# Storage

| Driver | Runs on | Notes |
|---|---|---|
| `sqlite` | Node / Docker | One database file. Recommended for self-hosting. Uses Node's built-in SQLite: nothing to compile. |
| `json` | Node / Docker | One readable `.json` file per collection. |
| `csv` | Node / Docker | One `.csv` file per collection; opens in any spreadsheet. |
| `postgres` | Node / Docker, Cloudflare Workers | Any PostgreSQL. On Node the schema is created and migrated automatically. |

The JSON and CSV stores are meant for a single running instance and rewrite a collection's file when it changes; for long histories or many repos prefer SQLite or PostgreSQL.

## Moving between storages, backups

```bash
cd back
node dist/cli.mjs storage copy --from json:./data/storage --to sqlite:./data/github-control.db
node dist/cli.mjs storage export --out backup.json
node dist/cli.mjs storage import --in backup.json
node dist/cli.mjs migrate          # apply pending schema migrations (SQL drivers)
```

A target is `current` (the configured storage), `sqlite:<file>`, `json:<dir>`, `csv:<dir>` or `postgres:<url>`. In Docker: `docker exec github-control node back/dist/cli.mjs ...`.
