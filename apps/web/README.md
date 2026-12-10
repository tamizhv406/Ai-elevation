# AI Elevation Studio — web app

Next.js 16 (App Router) client for designers, customers and administrators. See the [root README](../../README.md) for setup.

```bash
npm install
npm run dev        # http://localhost:3000, forwards /api/* to BACKEND_URL (default http://127.0.0.1:8000)
npm run typecheck && npm run lint && npm test && npm run build
npm run test:e2e   # Playwright browser suite (see below)
```

### Browser tests (`e2e/`)

`npm run test:e2e` drives the installed Google Chrome (no browser download). Playwright starts an isolated backend on port 8100 (fresh SQLite in `e2e/.tmp`, demo seed, relaxed rate limits, synthetic upload fixtures) and `next dev` on port 3100, so it does not touch your development database. Specs run in order: `01-auth`, `02-designer` (creates the project and designs), `03-customer`, `04-admin`, then `05-responsive` on a Pixel 7 viewport. The shared fixture in `e2e/helpers.ts` fails a test on any page error, console error or API 5xx. Reports: `npx playwright show-report`.

* `src/app/` routes (auth pages, `(app)` shell with dashboard, projects, customers, materials, notifications, settings, support, admin)
* `src/components/project` project pages (overview, inputs, structure review, discussion)
* `src/components/elevation` gallery, 3D workspace, comparison, customer presentation, decisions, comments
* `src/components/account` customers, Material Studio, notifications, settings, support
* `src/components/three` three.js scene builder and the React Three Fiber viewer
* `src/lib` API client instance (cookie mode), auth context, hooks, uploads

This project uses Next.js 16 conventions; read `node_modules/next/dist/docs` before changing framework-level code (see `AGENTS.md`).
