# Technical architecture

Companion documents: [PROJECT_PLAN](PROJECT_PLAN.md) · [DATABASE_DESIGN](DATABASE_DESIGN.md) · [API_DESIGN](API_DESIGN.md) · [AI_PIPELINE](AI_PIPELINE.md) · [SECURITY](SECURITY.md) · [DEVELOPMENT_STATUS](DEVELOPMENT_STATUS.md)

The master specification is the "MASTER PROMPT – AI ELEVATION STUDIO" brief. It is not stored in the repository; this document records how it is realised and where the implementation deliberately deviates.

## 1. System overview

```
 ┌──────────────────┐  same-origin /api/*   ┌──────────────────────────┐       ┌───────────────────────┐
 │ Web (Next.js 16) │ ────────────────────▶ │ FastAPI REST API         │ ────▶ │ PostgreSQL (prod)     │
 │ httpOnly cookies │   rewrites() proxy    │  auth · RBAC · validation│       │ SQLite (dev / tests)  │
 └──────────────────┘                       │  enqueue jobs            │       └───────────────────────┘
 ┌──────────────────┐  Bearer tokens        │                          │       ┌───────────────────────┐
 │ Mobile (Expo 58) │ ────────────────────▶ │                          │ ────▶ │ Private file storage  │
 │ keychain tokens  │                       └────────────┬─────────────┘       │ (local FS adapter)    │
 └──────────────────┘                                    │ generation_jobs     └───────────────────────┘
          ▲                                              ▼
          │ packages/shared                ┌──────────────────────────┐ optional ┌──────────────────────┐
          │  types · API client ·          │ Worker (python -m        │ ───────▶ │ Stability AI image   │
          └─ scene builder · textures      │ app.worker or inline)    │          │ API (concept images) │
                                           │ CV analysis · design     │          └──────────────────────┘
                                           │ engine · AI render       │
                                           └──────────────────────────┘
```

Principles:

1. **One backend, two clients.** Web and mobile use the same REST API, the same TypeScript types and the same API client. No WebView.
2. **The confirmed building structure is the source of truth.** Every design is bound to an immutable, confirmed structure version. Nothing changes confirmed geometry silently.
3. **Provenance everywhere.** Every extracted value is tagged `measured`, `model_import`, `inferred` or `user_confirmed`.
4. **Honest AI.** Classical computer vision and a rule-based, geometry-aware design engine produce editable results. External image generation is optional, server-side only, and labelled *concept preview*.
5. **Secrets never reach clients.** The browser talks only to its own origin. The AI provider key exists only in the worker's environment.

## 2. Repository structure

```
elevation/
├── backend/                      Python 3.11+ (verified 3.15) FastAPI service
│   ├── app/
│   │   ├── main.py               app factory, middleware, routers, /api/health, /api/docs
│   │   ├── worker.py             background job worker (standalone or inline thread)
│   │   ├── seed.py               reference data, demo accounts, --create-admin
│   │   ├── core/                 config · security · deps (RBAC) · errors · ratelimit · logging
│   │   ├── db/                   Base, mixins (id, timestamps, soft delete), session
│   │   ├── models/               SQLAlchemy 2 models (22 tables)
│   │   ├── schemas/              Pydantic API schemas; geometry.py (StructureGeometry, ElevationDesign)
│   │   ├── api/routes/           auth, customers, projects, uploads, structures, elevations,
│   │   │                         collaboration, jobs, materials, exports, admin
│   │   └── services/             analysis/ (floorplan, photo, model3d), structure, elevation_engine,
│   │                             image_provider, jobs, storage, export_pdf, email, usage, catalog, activity
│   ├── alembic/                  migrations (0001_initial_schema)
│   ├── tests/                    pytest suite + synthetic fixtures (plans, photos, GLB/OBJ/STL)
│   ├── requirements*.txt · ruff.toml · Dockerfile · .env.example
├── apps/
│   ├── web/                      Next.js 16 App Router, Tailwind 4, R3F/Drei
│   │   └── src/{app,components/{ui,layout,project,elevation,three,account,admin},lib}
│   └── mobile/                   Expo SDK 58, Expo Router (src/app), three.js on expo-gl
│       └── src/{app,components,lib}
├── packages/shared/              @aes/shared (pure TypeScript, no runtime deps)
│   ├── src/{types,api,model,textures,format}.ts
│   └── test/                     Vitest specs (run from apps/web)
├── docs/                         this documentation
├── docker-compose.yml · .dockerignore · .gitignore · README.md
```

The shared package is linked into both apps with a `file:` dependency rather than npm workspaces. Workspaces would hoist one React version for both apps, but web (React 19.3.1, Next) and mobile (React 19.3.0, pinned by Expo SDK 58) must keep their own.

## 3. Technology choices and pinned versions

| Layer | Choice | Version | Notes |
| --- | --- | --- | --- |
| API | FastAPI / Uvicorn | 0.165.2 / 0.55.0 | OpenAPI docs at `/api/docs` |
| ORM / migrations | SQLAlchemy / Alembic | 2.1.10 / 1.20.1 | portable types (UUID as `VARCHAR(36)`, JSON) |
| Validation / settings | Pydantic / pydantic-settings | 2.14.4 / 2.16.4 | |
| Auth | argon2-cffi / PyJWT | 25.1.0 / 2.15.1 | |
| Computer vision | OpenCV headless / NumPy / Pillow / pypdfium2 | 5.1.0.95 / 2.5.5 / 13.0.0 / 5.15.2 | |
| PDF export | ReportLab | 5.1.3 | |
| PostgreSQL driver | psycopg[binary] | 3.3.9 | |
| HTTP (AI provider) | httpx | 0.29.0 | |
| Tests / lint | pytest / ruff | 9.2.0 / 0.17.6 | |
| Web | Next.js / React | 16.5.0 / 19.3.1 | Cache Components + Partial Prerendering |
| Styling / icons | Tailwind CSS / lucide-react | 4.3.3 / 1.88 | palette tokens in `globals.css` |
| 3D (web) | three / @react-three/fiber / @react-three/drei | 0.187 / 9.8.2 / 10.7.9 | |
| Web tests | Vitest | 5.1.2 | |
| Mobile | Expo / React Native / Expo Router | 58.1.1 / 0.88.1 / 58.0.34 | expo-gl, secure-store, image/document picker, file-system, sharing |
| Runtime | Python / Node.js | 3.15.0 / 26.13.0 (dev machine) | Docker images: python:3.15-slim, node:24-slim |

## 4. Backend architecture

**Request path:** CORS → rate limiter (per IP; stricter on auth endpoints) → security headers and access log → router → dependencies (`get_db`, `get_current_user` with the cookie CSRF check, role guard, project visibility) → service → response or uniform error envelope `{"error": {code, message, details}}`.

**Authorisation** is centralised in `core/deps.py`:
* `require_designer` and `require_admin` are role guards.
* `load_project(db, id, user, edit=)` applies the visibility rules. Designers see their own projects, customers see linked *and* shared projects, admins see all. Anything inaccessible returns 404.

**Transactions:** one SQLAlchemy session per request, committed explicitly by the route after all writes; errors roll back. Workers use their own sessions per job step.

**Background jobs** (`services/jobs.py`):
* Job kinds: `structure_analysis`, `elevation_batch`, `concept_render`.
* Rows in `generation_jobs` are claimed with a conditional `UPDATE … WHERE status='queued'`, so multiple workers are safe.
* Each job reports progress and gets up to three attempts. Jobs stuck in `running` are requeued, and jobs can be cancelled or retried.
* Redis is *not* required. The spec allows Redis "where required"; a DB queue meets the current throughput and keeps deployment simple. See the risk register in PROJECT_PLAN.

**Storage** (`services/storage.py`):
* Interface: `save_bytes`, `read_bytes`, `exists`, `delete`, `new_key`.
* Files go under random keys in a private directory, protected against path traversal, and are served only through authorised routes.
* Only the local filesystem adapter exists. A cloud object storage adapter (S3-compatible) is a planned addition behind the same interface.

**Email** (`services/email.py`): SMTP when configured, otherwise `.eml` files in `storage/outbox`.

## 5. Web architecture

* **Routing:**
  * `(auth)` group: login, register, forgot/reset password, verify email.
  * `(app)` group: authenticated shell with a role-aware sidebar.
  * Project sub-routes share a layout that loads the project once (`ProjectProvider`).
* **Data:** client components call the shared `ApiClient` in cookie mode. `useAsync` handles loading/error/reload.
* **API proxy:** `next.config.ts` `rewrites()` forwards `/api/:path*` to `BACKEND_URL`. Middleware is not used, so uploads stream instead of being buffered.
* **3D:**
  * `components/three/scene-builder.ts` converts shared `buildScene()` output to three.js. Static parts are merged per material; design elements stay separate meshes so they can be selected.
  * `building-viewer.tsx` (R3F + Drei) adds view presets, orthographic projection, lighting/night mode, dimension overlays and PNG capture.
* **UI kit:** `components/ui/index.tsx` contains buttons, fields, modals, toasts, tabs, pagination, skeletons and empty/error states, all following the spec palette.

## 6. Mobile architecture

* **Routes:** Expo Router under `src/app`. A root Stack holds the `(tabs)` group (Home, Projects, Notifications, Profile) plus project, upload and design screens.
* **Auth:** bearer tokens stored in `expo-secure-store`. The shared client refreshes on 401.
* **3D:** three.js renders directly on an `expo-gl` context, using a copy of the web scene builder (`src/components/scene-builder.ts`). The shared package deliberately has no three.js dependency.
* **Files:** uploads use multipart `XMLHttpRequest` with progress; PDFs are downloaded with `expo-file-system` and shared with `expo-sharing`.

## 7. 3D processing architecture

```
 inputs ──▶ analysis (CV / model parsing) ──▶ candidates + provenance
                                                   │ merge by priority
                                                   ▼
                              StructureGeometry (draft) ──▶ designer review ──▶ confirmed version (immutable)
                                                                                    │
                     ┌──────────────────────────────────────────────────────────────┤
                     ▼                                                              ▼
       elevation engine: ElevationDesign                         packages/shared buildScene(geometry, design)
       (zones→materials, elements, lighting)                       → parts (boxes, meshes), lights, bounds
                     │                                                              │
                     └──────────── verify_design (server) ◀── save ── web/mobile three.js renderers
                                                                                    │
                                                         PNG snapshot ──▶ PDF export / AI concept render
```

* **Parametric, not mesh-based.** The building is described by `StructureGeometry` (width, depth, plinth, floors[], roof, openings[], balconies[], provenance) and regenerated deterministically as 3D geometry on every client. This makes the model editable and dimensionally exact, and lets geometry preservation be checked mathematically.
* **Coordinates:** Y-up, metres, footprint centred at the origin, front facade at `z = +depth/2`. Facade-local `x` runs left→right seen from outside. Walls are 0.23 m, slabs 0.15 m.
* **Openings are real holes.** Each floor's facade wall is the facade rectangle minus its opening rectangles (`subtractRects`). Glass, frames and doors fill the holes.
* **Roofs:** flat with parapet, gable, hip, shed.
* **Design elements:** fins, louvres, cladding panels, frame boxes, canopies, jaali screens, pilasters, bands, cornices, pergolas.
* **Materials:** 41 PBR-style materials with deterministic procedural textures (`generateTexture`, RGBA arrays). Web and mobile therefore render identical surfaces without image assets.
* **Blender is not used.** The spec lists Blender for 3D processing. The parametric approach does not need it, and CAD/mesh conversion (where Blender would help) is not implemented. See AI_PIPELINE §6.

## 8. Deployment architecture

* **Development:** SQLite, inline worker thread, local storage, `next dev`, `expo start`. No containers required.
* **Production (compose):**

  | Service | What runs |
  | --- | --- |
  | `db` | PostgreSQL 17 |
  | `backend` | migrations + reference seed, then uvicorn |
  | `worker` | `python -m app.worker` |
  | `web` | `next start` |

  Volumes `pgdata` and `storage` hold the database and files. TLS terminates in front of `web`; set `COOKIE_SECURE=true`. With `ENV=production` the service refuses weak secrets and SQLite.
* **Scaling path:** several API instances need a shared rate-limit store (Redis), object storage instead of a local volume, and N worker processes (already safe with the DB queue).

## 9. Deviations from the specification (decided and documented)

| Spec item | Decision | Reason |
| --- | --- | --- |
| Redis for background jobs | DB-backed job queue | No extra service; atomic claiming is sufficient at current scale. Redis is planned only for multi-instance rate limiting |
| Blender in the 3D engine | Not used | Parametric generation covers reconstruction; Blender is reserved for a future CAD/mesh conversion pipeline |
| Cloud object storage | Local private storage behind an interface | S3 adapter not yet implemented |
| Supported CAD formats via conversion | Not implemented; uploads refused with guidance | The spec requires formats to be claimed only when a pipeline exists |
| "Image segmentation" | Classical OpenCV segmentation (thresholding, morphology, contours) | No trained segmentation model is bundled; see AI_PIPELINE |
| Suggested route prefixes (`/api/users`, `/api/buildings`, `/api/designs`, `/api/approvals`) | Resource-oriented routes nested under projects/elevations | Mapping in API_DESIGN §2 |
