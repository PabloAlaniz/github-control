# Getting started

## Try it in 30 seconds

No GitHub token and nothing to set up: this starts the dashboard on a fictional dataset, kept in memory.

```bash
docker run --rm -p 13337:13337 -e DEMO=true ghcr.io/pabloalaniz/github-control
```

Open http://localhost:13337. From a clone, without Docker: `DEMO=true npm start`.

## Install

No environment variables and no database to set up: the first time you open the app, a setup wizard asks for what it needs.

### Docker

With the published image (amd64 and arm64, so it runs on a Raspberry Pi with a 64-bit OS):

```bash
docker run -d --name github-control --restart unless-stopped \
  -p 13337:13337 -v github-control-data:/data ghcr.io/pabloalaniz/github-control
docker logs github-control      # prints the one-time setup code
```

Or with Docker Compose, which also reads a `.env` file:

```bash
mkdir github-control && cd github-control
curl -fsSLO https://raw.githubusercontent.com/PabloAlaniz/github-control/main/docker-compose.image.yml
docker compose -f docker-compose.image.yml up -d
docker logs github-control      # prints the one-time setup code
```

Or building from source:

```bash
git clone https://github.com/PabloAlaniz/github-control.git
cd github-control
docker compose up -d
docker logs github-control      # prints the one-time setup code
```

Open http://localhost:13337, enter the setup code and follow the wizard:

![Setup wizard](../images/setup-wizard.png)

1. **Where to keep your data**: a SQLite database (recommended), JSON files or CSV files.
2. **GitHub access**: a personal access token with the `repo` scope. Every account the token can see is synced: yours, the repos you collaborate on and your organizations'. *Check token* lists those accounts, so you can untick the ones to leave out.
3. **Your account**: the username and password you will sign in with.

When the wizard finishes, the first sync starts on its own. Configuration and data live in the `/data` volume.

### Node (no Docker)

Requires Node.js 22.13 or newer.

```bash
npm install
npm start          # builds the frontend and the server, then serves http://localhost:13337
```

Data is kept in `back/data/` (change it with `DATA_DIR`).
