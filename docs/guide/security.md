# Security notes

- Sign-in passwords set through the wizard are stored hashed (PBKDF2-SHA256). Repeated failed sign-ins are rate limited per client.
- `config.json` holds your GitHub token in plain text with owner-only permissions. Protect the data directory like any other secret.
- Alert channel destinations (webhook URLs, bot tokens) are kept in the storage. The API and the UI only show their last characters, but they are in the database and in `storage export` files: treat both as secrets.
- An unconfigured instance can be claimed by whoever reaches it first, which is why setup requires the code printed in the server log. Finish setup before exposing the server.
- Put a TLS-terminating reverse proxy in front of the server for anything beyond localhost.
