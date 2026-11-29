# Development

```bash
npm install
npm run dev          # frontend on :13338, backend (wrangler) on :13337
npm run test:all     # frontend and backend tests
```

- `front/`: React 19, Vite, Tailwind CSS 4.
- `back/`: Hono. Runs on Node and on Cloudflare Workers.
- `docs/`: this documentation, built with VitePress (`npm run docs:dev`). See [Translating](./translating.md).
- Storage adapters are held to one contract test suite (`back/tests/contract/`), run against every adapter.

[`ARCHITECTURE.md`](https://github.com/PabloAlaniz/github-control/blob/main/ARCHITECTURE.md) explains the layers and how to add a storage adapter or a schema migration. See [`CONTRIBUTING.md`](https://github.com/PabloAlaniz/github-control/blob/main/CONTRIBUTING.md) and the [`ROADMAP.md`](https://github.com/PabloAlaniz/github-control/blob/main/ROADMAP.md).
