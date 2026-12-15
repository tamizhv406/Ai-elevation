# AI Elevation Studio

**Your house. Your structure. Unlimited designs.**

A platform for designers and architects to turn an existing or planned building (floor plans, photos or a 3D model) into a confirmed, measured building structure, and then generate, refine, compare and get customer approval on facade elevation concepts that stay faithful to that structure.

| Part | Stack | Folder |
| --- | --- | --- |
| REST + Realtime API & worker | Python 3.13, FastAPI, SQLAlchemy 2, Alembic, OpenCV, ReportLab | `backend/` |
| Web app (designer, customer, admin) | Next.js 16 (App Router), React 19, TypeScript, Tailwind 4, three.js / React Three Fiber / Drei, Lucide | `apps/web/` |
| Mobile app (designer + customer) | Expo SDK 58, React Native 0.88, Expo Router, three.js on expo-gl | `apps/mobile/` |
| Shared code | TypeScript types, API client, parametric 3D model, shared Three.js scene builder, procedural textures | `packages/shared/` |

The web and mobile apps share the same API, types, client, `HomeScene` v1.0 contract, and Three.js scene-building core (`packages/shared/src/three-scene.ts`), so a project, design version, comment or approval made on one platform appears on the other.

---

## What works today

| Area | Status |
| --- | --- |
| Auth: register, login, logout (and logout of all devices), email verification, forgot/reset password, change password, invitations | ✅ Argon2id hashing, rotating refresh tokens with reuse detection, httpOnly cookies (web) or bearer tokens in the keychain (mobile) |
| Roles: designer, customer (house owner), admin | ✅ Enforced in the backend on every route. Customers only see projects shared with them, and never see uploaded source files |
| Dashboard with real statistics, recent projects and activity; search, filter, sort, pagination | ✅ |
| Customer management + invitation to the customer portal | ✅ |
| Project creation (plot/building dimensions, floors, type, location) | ✅ with plan quotas and plot-bound validation on create & update |
| Exterior Studio hub | ✅ Guided entry from project references through structure confirmation to elevation concepts |
| Building inputs: PDF (multi-page selector)/JPG/PNG floor plans, JPG/PNG photos per view, GLB/glTF/OBJ/STL models | ✅ Drag & drop, progress, size limits, magic-byte and structural validation, previews, detection overlays, interactive `ImportedModelViewer` |
| Structure analysis | ✅ OpenCV floor-plan polygon/courtyard/opening/wall detection, `opencv_photo_v4` perspective-rectified photo analysis, exact bounding dimensions from 3D models. Every value carries provenance: *measured*, *inferred*, *imported from model* or *user confirmed* |
| Structure review & confirmation | ✅ 2D CAD workbench (scale calibration, snapping, vertex/opening drag, undo/redo) + live 3D preview (`HomeScene` v1.0). Confirmed versions are immutable; edits create new versions |
| Elevation generator (13 styles, 2,160 unique composition recipes, 4 style packs) | ✅ Geometry-aware, rule-based design engine (see [Honest limitations](#honest-limitations)) with preference ranking, Like/Dislike learning, and reusable My Templates across plot sizes. Each saved design is verified against the confirmed structure; batch generation and regeneration skip previously saved compositions |
| 3D workspace & AI Studio | ✅ Shared Three.js scene builder, 3D site plot & setbacks overlay, PMREM reflections + configurable SSAO, 6 views + orthographic toggle, lighting moods (`Daylight`, `Golden Hour`, `Dusk`), 22-symbol Canva drag-and-drop library, 8-handle 3D resize gizmo, floating mini-toolbar, drag-to-trash, Roof & Parapet Studio, AI Design Copilot (`$0`), Style DNA Transfer (`$0`), Smart Indian-Climate Facade Advisor (`$0`), undo/redo, versions with restore |
| Beginner guide | ✅ [English 75-page step-by-step PDF](docs/guides/AI_ELEVATION_BEGINNER_GUIDE.pdf) with 72 small lessons, expected results, and recovery tips; [source and PDF builder](docs/guides/build_ai_elevation_guide.py) |
| Material Studio | ✅ **50 materials in 10 categories** (`paint`, `texture`, `stone`, `wood`, `glass`, `metal`, `concrete`, `tile`, `cladding`, `roofing`) with procedural textures, bounded LRU cache, per-zone & per-facade selection, colour tints, editable facade elements |
| Comparison | ✅ Side-by-side synchronised 3D views with material differences highlighted and comparison PDF export |
| Collaboration & realtime | ✅ Comments, customer modification requests, designer responses linked to versions, approval/rejection, notifications, plus authenticated SSE (`/api/realtime/jobs/stream`, `/api/realtime/notifications/stream`) and WebSocket (`WS /api/realtime/ws`) streams |
| Export | ✅ Combined & Structure-only **GLB**, **Wavefront OBJ**, **Binary STL**, **2D & 3D DXF**, **2D Elevation/Section SVG**, **PDF** presentation (marked *Concept design — not for construction*), and **PNG** snapshots up to 3× |
| Photoreal Studio | ✅ 3D-locked photoreal render from live viewport snapshot + optional depth/normal conditioning maps: runs `$0` local `studio_photoreal_local_v1` always, or Stability AI *Control: Structure* when `STABILITY_API_KEY` is configured |
| Admin console | ✅ Users (roles, activation, plans, limit overrides), projects, background jobs (retry/cancel), plans, support reports, audit log |
| Mobile app | ✅ Registration, sign-in, dashboard, projects, details, Structure Review, multi-page PDF upload selector, `ImportedModelViewer` (GLB/glTF/OBJ/STL), native `expo-gl` 3D viewer (`HomeScene` v1.0 + directional shadows + snapshot capture), Elevation Generation & AI Studio (Copilot, Climate Advisor, Photoreal Render), realtime SSE notification/job hooks, comments, change requests, approvals, PDF sharing, notifications, profile |
| Observability & ops | ✅ Structured JSON logs with `X-Request-ID`, optional Sentry & OpenTelemetry (`observability.py`), periodic worker purge of expired tokens & orphaned blobs, Render (`render.yaml` / `start_render.py`), Vercel (`apps/web/vercel.json` + runtime `BACKEND_URL` proxy), GitHub Actions CI (`.github/workflows/ci.yml`) |

---

## Quick start (local development)

Requirements: **Python 3.11+** (Docker/Render/CI target **3.13**; also verified on 3.15), **Node.js 22+**. No Docker, PostgreSQL or Redis is needed for local development: it uses SQLite and a database-backed job queue processed inside the API process.

```bash
# 1. Backend API (http://127.0.0.1:8000, docs at /api/docs)
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows; on macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
alembic upgrade head              # creates SQLite dev.db (34 tables)
python -m app.seed --demo         # reference data (50 materials) + demo accounts
uvicorn app.main:app --port 8000

# 2. Web app (http://localhost:3000)
cd apps/web
npm install
npm run dev
```

Demo accounts created by `--demo` (development only), all with password `Elevation123`:

| Role | Email |
| --- | --- |
| Designer (Pro plan) | `designer@demo.example.com` |
| Customer (linked to the designer's customer "Ravi Kumar") | `customer@demo.example.com` |
| Admin | `admin@demo.example.com` |

The web app calls `/api/*` on its own origin; Next.js proxies those requests at runtime via `apps/web/src/app/api/[...path]/route.ts` to `BACKEND_URL` (default `http://127.0.0.1:8000`), streaming SSE, multipart uploads, binary files, and `Set-Cookie` headers without needing a rebuild when `BACKEND_URL` changes. Session cookies therefore stay first-party, and no API key or backend secret is ever shipped to the browser.

Without SMTP configured, emails are written to `backend/storage/outbox/*.eml`. In development the verification/reset token is also shown in the UI, so the flows can be tested end to end.

### Mobile app

```bash
cd apps/mobile
npm install
cp .env.example .env              # set EXPO_PUBLIC_API_URL to your computer's LAN address, e.g. http://192.168.1.20:8000
npx expo start
```

Start the backend with `uvicorn app.main:app --host 0.0.0.0 --port 8000` so the phone can reach it. The 3D viewer uses `expo-gl`, which is included in Expo Go. See [`apps/mobile/README.md`](apps/mobile/README.md).

### Production-like stack (Docker) & Cloud (Render + Vercel)

```bash
SECRET_KEY=$(python -c "import secrets;print(secrets.token_urlsafe(48))") docker compose up --build
docker compose exec -e ADMIN_PASSWORD='choose-a-strong-one' backend python -m app.seed --create-admin you@company.com "Your Name"
```

This runs PostgreSQL, the API (migrations are applied on start), a separate background worker (`python -m app.worker`), and the web app on `http://localhost:3000`. Cloud deployment manifests are also included for Render (`render.yaml` + `backend/start_render.py`) and Vercel (`apps/web/vercel.json` + `.vercelignore`). See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#8-deployment-architecture).

---

## Tests and checks

```bash
cd backend && .venv/Scripts/python -m pytest -q && .venv/Scripts/ruff check app tests alembic start_render.py
node apps/web/node_modules/typescript/bin/tsc --noEmit -p packages/shared/tsconfig.json
cd apps/web && npm run typecheck && npm run lint && npm test && npm run build
cd apps/web && npm run test:e2e   # Playwright in installed Chrome; starts backend (:8100, fresh SQLite) and web (:3100)
cd apps/mobile && npx tsc --noEmit && npx expo lint && npm test
```

| Suite | Verified result (2026-12-14) & coverage |
| --- | --- |
| Backend (`pytest` + `ruff`) | **170 passed, 3 skipped** (`3 skipped when sample PDF absent` in `backend/tests/data/` or `SAMPLE_BLUEPRINT_DIR`); `ruff check app tests alembic start_render.py` passes with 0 errors. Covers auth, RBAC, isolation, R2.1–R2.6, Phase 3.1–4.1, Copilot, Style DNA, Advisor, Photoreal depth/normal conditioning, RTFP/OccFacade/SegFormer photo upgrades, `RETR_CCOMP` floorplan rings, JSON logging/`X-Request-ID`, Sentry/OTel guards, purge jobs, and SSE/WS realtime streams |
| Shared + web (`tsc`, `eslint`, `vitest`, `next build`) | `packages/shared` `tsc` exit 0; `apps/web` `typecheck` exit 0, `lint` exit 0 (0 errors, 0 warnings), `vitest` **23 test files / 101 tests passed**, `next build` **30/30 routes** compiled cleanly |
| Web E2E (Playwright, `apps/web/e2e/`) | **46 passed, 0 failed** (42 desktop across `01`–`04`, `06`–`16` + 4 mobile Pixel 7 in `05-responsive.spec.ts`), exercising every designer/customer/admin workflow, CAD workbench, 3D workspace, Canva drag-and-drop/resize/delete, GLB export, AI Copilot, Photoreal Studio, Style DNA & Advisor, and mobile responsive checks with zero console/page/5xx errors |
| Mobile (`tsc`, `expo lint`, `node --test`) | `tsc --noEmit` exit 0; `expo lint` exit 0; `npm test` **11 passed, 0 failed across 3 suites** (`realtime`, `model-loader`, `screens-smoke`) |

---

## Environment variables

**Backend** (`backend/.env`; every entry is documented in [`backend/.env.example`](backend/.env.example)):

| Variable | Default | Purpose |
| --- | --- | --- |
| `ENV` | `development` | `production` refuses weak secrets and SQLite |
| `SECRET_KEY` | dev placeholder | JWT signing key (32+ random characters in production) |
| `DATABASE_URL` | SQLite `backend/dev.db` | e.g. `postgresql+psycopg://user:pass@host:5432/aes` |
| `ACCESS_TOKEN_MINUTES` / `REFRESH_TOKEN_DAYS` | 15 / 30 | Session lifetimes |
| `REQUIRE_EMAIL_VERIFICATION` | `false` | Block sign-in until the email is verified |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS |
| `CORS_ORIGINS` | `localhost:3000`, `127.0.0.1:3000` | JSON array or comma-separated list for direct cross-origin requests |
| `PUBLIC_WEB_URL` | `http://localhost:3000` | Base of links in emails |
| `STORAGE_DIR`, `MAX_UPLOAD_MB`, `MAX_IMAGE_MB` | `./storage`, 50, 20 | Private file storage and upload limits |
| `RUN_INLINE_WORKER` | `true` | Process jobs in the API process; set `false` and run `python -m app.worker` in production |
| `RATE_LIMIT_AUTH_PER_MINUTE` / `RATE_LIMIT_GENERAL_PER_MINUTE` | 20 / 600 | Per-IP bounded LRU limits |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | unset | Outgoing email |
| `STABILITY_API_KEY` | unset | Enables external Stability AI photoreal concept previews (server-side only) |
| `SENTRY_DSN` / `OTEL_EXPORTER_OTLP_ENDPOINT` | unset | Optional Sentry & OpenTelemetry tracing (see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)) |
| `AUTO_SEED_DEMO` | unset | Used by `backend/start_render.py` to pass `--demo` to `python -m app.seed` |

**Web**: `BACKEND_URL` (runtime proxy target in `apps/web/src/app/api/[...path]/route.ts`, default `http://127.0.0.1:8000`). **Mobile**: `EXPO_PUBLIC_API_URL` (public by design; never put secrets in `EXPO_PUBLIC_*`).

---

## Honest limitations

- **Elevation generation is a deterministic, rule-based design engine, not a generative ML model.** It reads the confirmed structure, finds the free wall strips between openings and places style-specific elements, materials, palettes and lighting. Results are fully editable 3D models that are guaranteed to respect the structure. Photoreal *images* come from `$0` local `studio_photoreal_local_v1` or the optional Stability AI provider and are labelled as concept previews.
- **Optional LLM Copilot intent parsing (`LLM_COPILOT_ENABLED`)** converts English, Tamil, or Tanglish requests into strict JSON `DesignIntent` choices limited exclusively to server-provided materials, styles, and symbol IDs. The LLM never outputs 3D coordinates or geometry — all placement remains deterministic and offline-capable via the rules fallback when disabled or without API keys.
- **External AI image rendering needs `STABILITY_API_KEY`.** The integration is implemented and tested with mocks, but was not exercised against the live Stability AI service in this environment (no key available).
- **CAD formats** (DWG, DXF, IFC, SKP, RVT, FBX, 3DS, BLEND, 3DM) are **not parsed** on upload. Uploads are rejected with instructions to export GLB/glTF/OBJ/STL (though the web workspace exports OBJ, STL, 2D/3D DXF, and 2D SVG). Blender is not used in the pipeline.
- **3D model imports** provide exact overall dimensions (bounding box, with unit heuristics marked *inferred*) and can be previewed interactively via `ImportedModelViewer`, but meshes are not converted into editable wall/opening geometry.
- **Photo analysis** gives proportions, floor bands and opening positions. Absolute sizes are only computed when a known dimension (front width) is available, and stay *inferred* until confirmed.
- **Floor-plan analysis** works best on clean drawings; full raster OCR requires `tesseract` on the host, and accuracy on real-world drawings has not been benchmarked on a labelled dataset.
- **Storage** is a local, private filesystem adapter. An S3-compatible adapter is not implemented; the storage interface is isolated in `app/services/storage.py` for that purpose.
- **Rate limiting and the inline worker are per process.** For multiple API instances, put the limiter behind a shared store (e.g. Redis) and run dedicated workers. The DB job queue already supports several workers safely.
- **Payments** are not integrated; plans and limits are managed by administrators.
- **The mobile app was type-checked, linted, unit-tested and bundled, but not run on a physical device or emulator here.** The 3D viewer relies on three.js over `expo-gl`, which should be checked on target devices.
- **The web UI is browser-tested in Chrome only** (desktop and Pixel 7 viewports, via Playwright). Firefox and Safari, real phones and tablets, and pixel-level visual diffs have not been checked.

More detail: [`PROJECT_PLAN`](docs/PROJECT_PLAN.md) · [`ARCHITECTURE`](docs/ARCHITECTURE.md) · [`DATABASE_DESIGN`](docs/DATABASE_DESIGN.md) · [`API_DESIGN`](docs/API_DESIGN.md) · [`AI_PIPELINE`](docs/AI_PIPELINE.md) · [`SECURITY`](docs/SECURITY.md) · [`DEPLOYMENT`](docs/DEPLOYMENT.md) · [`DEVELOPMENT_STATUS`](docs/DEVELOPMENT_STATUS.md)
