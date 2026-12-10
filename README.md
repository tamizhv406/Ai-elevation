# AI Elevation Studio

**Your house. Your structure. Unlimited designs.**

A platform for designers and architects to turn an existing or planned building (floor plans, photos or a 3D model) into a confirmed, measured building structure, and then generate, refine, compare and get customer approval on facade elevation concepts that stay faithful to that structure.

| Part | Stack | Folder |
| --- | --- | --- |
| REST API + background worker | Python, FastAPI, SQLAlchemy 2, Alembic, OpenCV, ReportLab | `backend/` |
| Web app (designer, customer, admin) | Next.js 16 (App Router), React 19, TypeScript, Tailwind 4, three.js / React Three Fiber / Drei, Lucide | `apps/web/` |
| Mobile app (designer + customer) | Expo SDK 58, React Native 0.88, Expo Router, three.js on expo-gl | `apps/mobile/` |
| Shared code | TypeScript types, API client, parametric 3D scene builder, procedural textures | `packages/shared/` |

The web and mobile apps share the same API, types, client and 3D model code, so a project, design version, comment or approval made on one platform appears on the other.

---

## What works today

| Area | Status |
| --- | --- |
| Auth: register, login, logout (and logout of all devices), email verification, forgot/reset password, change password, invitations | ✅ Argon2id hashing, rotating refresh tokens with reuse detection, httpOnly cookies (web) or bearer tokens in the keychain (mobile) |
| Roles: designer, customer (house owner), admin | ✅ Enforced in the backend on every route. Customers only see projects shared with them, and never see uploaded source files |
| Dashboard with real statistics, recent projects and activity; search, filter, sort, pagination | ✅ |
| Customer management + invitation to the customer portal | ✅ |
| Project creation (plot/building dimensions, floors, type, location) | ✅ with plan quotas |
| Exterior Studio hub | ✅ Guided entry from project references through structure confirmation to elevation concepts |
| Building inputs: PDF/JPG/PNG floor plans, JPG/PNG photos per view, GLB/glTF/OBJ/STL models | ✅ Drag & drop, progress, size limits, magic-byte and structural validation, previews, detection overlays |
| Structure analysis | ✅ OpenCV floor-plan outline and opening detection, photo facade/opening/floor-band detection, exact bounding dimensions from 3D models. Every value carries provenance: *measured*, *inferred*, *imported from model* or *user confirmed* |
| Structure review & confirmation | ✅ Editable dimensions, floors, roof, openings and balconies with a live 3D preview. Confirmed versions are immutable; edits create new versions |
| Elevation generator (13 styles, 512 unique composition recipes) | ✅ Geometry-aware, rule-based design engine (see [Limitations](#honest-limitations)). Each saved design is checked against the confirmed structure; batch generation and regeneration skip previously saved compositions |
| 3D workspace | ✅ Rotate/pan/zoom, front/back/left/right/top/perspective views, orthographic toggle, fullscreen, lighting, dimensions, 22-symbol drag-and-drop library, 8-handle element resizing, undo/redo, versions with restore |
| Beginner guide | ✅ [English 75-page step-by-step PDF](docs/guides/AI_ELEVATION_BEGINNER_GUIDE.pdf) with 72 small lessons, expected results, and recovery tips; [source and PDF builder](docs/guides/build_ai_elevation_guide.py) |
| Material Studio | ✅ 41 materials in 10 categories (paint, texture, stone, wood, glass, metal, concrete, tile, cladding, roofing) with procedural textures, per-zone selection, colour tints, editable facade elements |
| Comparison | ✅ Side-by-side synchronised 3D views with material differences highlighted |
| Collaboration | ✅ Comments, customer modification requests, designer responses linked to versions, approval/rejection, notifications |
| Export | ✅ PDF presentation (snapshots, material schedule, dimensions) marked *Concept design — not for construction*; PNG images |
| AI photoreal concept preview | ⚙️ Implemented against Stability AI's structure-control endpoint; shows a clear "not configured" message when `STABILITY_API_KEY` is unset |
| Admin console | ✅ Users (roles, activation, plans, limit overrides), projects, background jobs (retry/cancel), plans, support reports, audit log |
| Mobile app | ✅ Sign-in, dashboard, projects, project details, uploads (camera, photos, files), 3D design viewer, comments, change requests, approvals, PDF sharing, notifications, profile |

---

## Quick start (local development)

Requirements: **Python 3.11+** (verified on 3.15), **Node.js 22+**. No Docker, PostgreSQL or Redis is needed for local development: it uses SQLite and a database-backed job queue processed inside the API process.

```bash
# 1. Backend API (http://127.0.0.1:8000, docs at /api/docs)
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows;  source .venv/bin/activate on macOS/Linux
pip install -r requirements-dev.txt
cp .env.example .env              # optional for local dev, required for production
alembic upgrade head
python -m app.seed --demo         # reference data + demo accounts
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

The web app calls `/api/*` on its own origin; Next.js forwards those requests to `BACKEND_URL` (default `http://127.0.0.1:8000`). Session cookies therefore stay first-party, and no API key or backend secret is ever shipped to the browser.

Without SMTP configured, emails are written to `backend/storage/outbox/*.eml`. In development the verification/reset token is also shown in the UI, so the flows can be tested end to end.

### Mobile app

```bash
cd apps/mobile
npm install
cp .env.example .env              # set EXPO_PUBLIC_API_URL to your computer's LAN address, e.g. http://192.168.1.20:8000
npx expo start
```

Start the backend with `uvicorn app.main:app --host 0.0.0.0 --port 8000` so the phone can reach it. The 3D viewer uses `expo-gl`, which is included in Expo Go. See [`apps/mobile/README.md`](apps/mobile/README.md).

### Production-like stack (Docker)

```bash
SECRET_KEY=$(python -c "import secrets;print(secrets.token_urlsafe(48))") docker compose up --build
docker compose exec -e ADMIN_PASSWORD='choose-a-strong-one' backend python -m app.seed --create-admin you@company.com "Your Name"
```

This runs PostgreSQL, the API (migrations are applied on start), a separate background worker and the web app on http://localhost:3000. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#8-deployment-architecture).

---

## Tests and checks

```bash
cd backend && .venv/Scripts/python -m pytest -q && .venv/Scripts/ruff check app tests alembic
cd apps/web && npm run typecheck && npm run lint && npm test && npm run build
cd apps/web && npm run test:e2e   # Playwright in the installed Chrome; starts its own backend (:8100, fresh SQLite) and web dev server (:3100)
cd apps/mobile && npx tsc --noEmit && npx expo lint
```

| Suite | Coverage |
| --- | --- |
| Backend (pytest, 71 tests) | Auth (refresh-token rotation and reuse detection, CSRF, verification, reset, rate limiting), RBAC and customer isolation, uploads and validation, plan/photo/model analysis on synthetic fixtures, structure provenance and immutability, elevation engine invariants (no opaque element over a confirmed opening, for every style), the full designer → customer approval workflow, quotas, admin |
| Shared + web (Vitest, 22 tests) | Rectangle subtraction, 3D scene geometry (real wall holes at openings, roofs, bounds), client-side design checks, textures, API client (CSRF header, token refresh, unauthorised handling, quiet session probe), the Material Studio sample model |
| Web E2E (Playwright, 34 tests) | Every page and its interactions for designer, customer and administrator, in a real browser: auth flows, customers, projects, uploads, structure review, generation, gallery, comparison, 3D workspace, presentation, Material Studio, notifications, settings, support, admin console; role restrictions; every route on a phone viewport (no horizontal overflow, named controls, image alt text). Any page error, console error or API 5xx fails a test |
| Web | Strict TypeScript, ESLint (incl. React Compiler rules), production build |
| Mobile | Strict TypeScript, Expo lint, `expo-doctor` (20/20), Android bundle export |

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
| `CORS_ORIGINS` | localhost:3000 | JSON list; only needed for direct browser→API calls |
| `PUBLIC_WEB_URL` | `http://localhost:3000` | Base of links in emails |
| `STORAGE_DIR`, `MAX_UPLOAD_MB`, `MAX_IMAGE_MB` | `./storage`, 50, 20 | Private file storage and upload limits |
| `RUN_INLINE_WORKER` | `true` | Process jobs in the API process; set `false` and run `python -m app.worker` in production |
| `RATE_LIMIT_AUTH_PER_MINUTE` / `RATE_LIMIT_GENERAL_PER_MINUTE` | 20 / 600 | Per-IP limits |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | unset | Outgoing email |
| `STABILITY_API_KEY` | unset | Enables AI photoreal concept previews (server-side only) |

**Web**: `BACKEND_URL` (where `/api/*` is forwarded). **Mobile**: `EXPO_PUBLIC_API_URL` (public by design; never put secrets in `EXPO_PUBLIC_*`).

---

## Honest limitations

- **Elevation generation is a deterministic, rule-based design engine, not a generative ML model.** It reads the confirmed structure, finds the free wall strips between openings and places style-specific elements, materials, palettes and lighting. Results are fully editable 3D models that are guaranteed to respect the structure. Photoreal *images* come from the optional AI provider and are labelled as concept previews.
- **AI image rendering needs `STABILITY_API_KEY`.** The integration is implemented but was not exercised against the live service in this environment (no key available).
- **CAD formats** (DWG, DXF, IFC, SKP, RVT, FBX, 3DS, BLEND, 3DM) are **not parsed**. Uploads are rejected with instructions to export GLB/glTF/OBJ/STL. Blender is not used in the pipeline.
- **3D model imports** provide exact overall dimensions (bounding box, with unit heuristics marked *inferred*), not individual openings.
- **Photo analysis** gives proportions, floor bands and opening positions. Absolute sizes are only computed when a known dimension (front width) is available, and stay *inferred* until confirmed.
- **Floor-plan analysis** works best on clean, high-contrast drawings; it detects the outline and front-wall openings, not room labels or dimensions text (no OCR).
- **Storage** is a local, private filesystem adapter. An S3-compatible adapter is not implemented; the storage interface is isolated in `app/services/storage.py` for that purpose.
- **Rate limiting and the inline worker are per process.** For multiple API instances, put the limiter behind a shared store (e.g. Redis) and run dedicated workers. The DB job queue already supports several workers safely.
- **Payments** are not integrated; plans and limits are managed by administrators.
- **The mobile app was type-checked, linted, health-checked and bundled, but not run on a physical device or emulator here.** The 3D viewer relies on three.js over `expo-gl`, which should be checked on target devices.
- **The web UI is browser-tested in Chrome only** (desktop and Pixel 7 viewports, via Playwright). Firefox and Safari, real phones and tablets, and visual quality have not been checked; 3D rendering is exercised but rendered pixels are not compared.

More detail: [`PROJECT_PLAN`](docs/PROJECT_PLAN.md) · [`ARCHITECTURE`](docs/ARCHITECTURE.md) · [`DATABASE_DESIGN`](docs/DATABASE_DESIGN.md) · [`API_DESIGN`](docs/API_DESIGN.md) · [`AI_PIPELINE`](docs/AI_PIPELINE.md) · [`SECURITY`](docs/SECURITY.md) · [`DEVELOPMENT_STATUS`](docs/DEVELOPMENT_STATUS.md)
#   A i - e l e v a t i o n  
 