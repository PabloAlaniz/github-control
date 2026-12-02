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

The log prints the setup code and a link that fills it in, such as `http://localhost:13337/setup?code=…`. Open that link (or open http://localhost:13337 and type the code) and follow the wizard:

![Setup wizard](../images/setup-wizard.png)

1. **Verify the server**: the setup code proves you run this server. A restart prints a new one. After 10 wrong codes from the same address, the wizard makes you wait 15 minutes.
2. **Connect GitHub**: a classic personal access token with the `repo`, `read:org` and `workflow` scopes. The wizard's *Create a token on GitHub* link opens [GitHub's form](https://github.com/settings/tokens/new?scopes=repo,read:org,workflow&description=github-control) with them already ticked; give the token an expiration date. *Check token* shows who the token belongs to, which of those scopes it lacks and what that costs, and when it expires. It also lists every account the token can see (yours, the repos you collaborate on and your organizations'), so you can uncheck the ones to leave out. A token without `repo` is refused.
3. **Create your account**: the username and password you will sign in with.
4. **Review and finish**: check the answers, and change where data is kept if you want to: a SQLite database (recommended), JSON files or CSV files.

Steps you already answered with environment variables are shown as done and skipped. The wizard remembers how far you got if you reload the tab, but never the token or the password.

When the wizard finishes, the first sync starts on its own and the dashboard shows its progress. Configuration and data live in the `/data` volume.

### Node (no Docker)

Requires Node.js 22.13 or newer.

```bash
npm install
npm start          # builds the frontend and the server, then serves http://localhost:13337
```

Data is kept in `back/data/` (change it with `DATA_DIR`).
