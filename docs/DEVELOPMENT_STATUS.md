# Development status

Status as of **2026-12-14**. This document replaces the earlier `docs/PROGRESS.md`.

Legend:
* ✅ implemented and verified by automated tests and/or a live run in this environment
* ⚙️ implemented but **not verified end to end**, or partially implemented (the reason is stated)
* ❌ not implemented

The web UI **is** exercised in a real browser by an automated Playwright suite (installed Chrome, desktop and Pixel 7 phone viewports; see §3 and §6). "Verified" never means "run on a phone": the mobile app has been type-checked, linted, unit/smoke-tested, and bundled, but has not been run on a physical device or emulator.

## 1. Environment verified on the development machine

| Requirement | Found | Notes |
| --- | --- | --- |
| Python ≥ 3.11 | ✅ 3.15.0 (`backend/.venv`) | `backend/Dockerfile`, `render.yaml` (`3.13.2`), `.github/workflows/ci.yml` (`3.13`), and `backend/ruff.toml` (`py313`) are aligned on **Python 3.13** |
| Node.js ≥ 20 / npm | ✅ 26.13.0 / 11.20.0 | CI workflow targets Node `24` |
| git | ✅ 2.56.0 | Root git repository active |
| PostgreSQL | ❌ not installed | Development uses SQLite. Postgres DDL generated offline only |
| Docker / Compose | ❌ not installed | `docker-compose.yml` and Dockerfiles have **never been built** locally |
| Redis | ❌ not installed | Not required: job queue is DB-backed and rate limiter uses bounded in-memory LRU (`SlidingWindow`) |
| Blender | ❌ not installed | Not used by the current pipeline |
| Android/iOS device or emulator | ❌ not available | Mobile app is type-checked, linted, unit-tested, and bundled, not run on hardware |
| Browser automation | ✅ Playwright driving installed Chrome (`channel: "chrome"`) | Used by the web E2E suite (`apps/web/e2e`, 46 tests) |
| `STABILITY_API_KEY` | ❌ not set | External Stability AI calls tested via mocks; local `studio_photoreal_local_v1` runs at `$0` offline |

## 2. Service & schema verification

| Service / artifact | Verification | Result |
| --- | --- | --- |
| Database schema & migrations | `backend/app/models/__init__.py`, `backend/alembic/versions/` (`0001_initial_schema.py`, `f46e41ef804f_phase31_structure_entities.py`) | ✅ **34 tables** in `Base.metadata.tables`; `alembic check` reports no drift on freshly migrated SQLite |
| Seed | `python -m app.seed --demo` | ✅ roles, plans (`free`/`pro`/`studio`), **50 materials in 10 categories**, demo accounts & showcase projects |
| API router | `uvicorn app.main:app` / FastAPI OpenAPI schema | ✅ `GET /api/health` → `{"status":"ok"}`; **116 HTTP operations (across 101 OpenAPI paths) + 1 WebSocket endpoint (`WS /api/realtime/ws`) = 117 API endpoints** |
| API without inline worker + standalone worker | `RUN_INLINE_WORKER=false` + `python -m app.worker` | ✅ Queued jobs processed out-of-process; worker runs `requeue_stale()` (`60s`) and `run_maintenance()` (`3600s`) |
| Web (Next.js production build) | `npm run build` in `apps/web/` | ✅ **30/30 routes** compiled cleanly, including runtime `BACKEND_URL` proxy at `src/app/api/[...path]/route.ts` |
| Mobile (Expo bundle & checks) | `npx tsc --noEmit`, `npx expo lint`, `npm test` | ✅ Typecheck, Expo lint, and 11 unit/route-smoke tests pass |
| Docker Compose stack | `docker compose up --build` | ❌ **not verified** (Docker not installed) |
| PostgreSQL | — | ❌ **not verified against a live server** |

## 3. Automated checks (verified 2026-12-14)

| Check | Result |
| --- | --- |
| Backend `ruff check app tests alembic` | ✅ **All checks passed** (0 errors) |
| Backend `pytest -q` | ✅ **170 passed, 3 skipped** (3 skipped when sample PDF absent in `backend/tests/data/` or `SAMPLE_BLUEPRINT_DIR`) |
| Shared `tsc --noEmit -p packages/shared/tsconfig.json` | ✅ **exit 0** (builds cleanly without `packages/shared/node_modules`) |
| Web `npm run typecheck` | ✅ **exit 0** |
| Web `npm run lint` | ✅ **exit 0** (0 errors, 0 warnings) |
| Web + shared `vitest` (`npm test` in `apps/web/`) | ✅ **101 tests passed across 23 files** (`packages/shared/test/`: `cad-snapping`, `copilot`, `facade-drop`, `geometry-engine`, `home-scene`, `model`, `modular-facade`, `photoreal`, `realism-upgrade`, `style-transfer-advisor`, `textures-api`, `three-scene`; `apps/web/src/`: `app-shell`, `floorplan-workbench`, `copilot-bar`, `photoreal-studio`, `qa-polish`, `cad-exporter`, `glb-exporter`, `model-loader`, `scene-builder`, `symbol-thumbnail`, `sample-model`) |
| Web `npm run build` | ✅ **exit 0** (30/30 routes including `/api/[...path]`) |
| Web E2E (Playwright, `apps/web/e2e/`) | ✅ **46 passed, 0 failed** (42 desktop across `01`–`04`, `06`–`16` + 4 mobile Pixel 7 in `05-responsive.spec.ts`), verified against isolated `uvicorn` + `next start` using the runtime `BACKEND_URL` proxy |
| Mobile `npx tsc --noEmit` & `npx expo lint` | ✅ **exit 0** |
| Mobile `npm test` (`node --test __tests__/*.test.mjs`) | ✅ **11 passed, 0 failed across 3 suites** (`realtime.test.mjs`, `model-loader.test.mjs`, `screens-smoke.test.mjs`) |

### Recent verified milestones

| Milestone | Summary |
| --- | --- |
| **P1 Item 4** (3D correctness & GPU hygiene) | Preserved `parapet_config.coping_material`, set `vertical_fins` subframe `rotationY: 0`, added `roofOverrideProfile` to `structureBuilt` deps, decoupled camera sync via `useLatest`, bounded `texCache` LRU (`MAX_TEX_CACHE = 64`) with `.dispose()` eviction, triplanar normal-based UVs, and expanded `validateGlbBuffer` `schemaVersion` lookup |
| **P1 Item 5** (Web UX, ARIA, safety & exports) | Gated `AppShell` children on `ready`, added mobile drawer dialog ARIA + `Escape` + focus management, added `calibrateOnly`/`canEditCad` in `FloorplanWorkbench`, defined `--radius-btn: 8px`, routed exports through `downloadUrl()`, added `ConfirmDialog` + `beforeunload` dirty guards, and resolved `text-charcoal-300` contrast issues across 22 components |
| **P1 Item 6** (Backend performance & hygiene) | Added bounded LRU (`max_keys=10_000`) + TTL cleanup (`60s`) to `SlidingWindow`, batched N+1 serializer queries (`customers_out`/`projects_out`/`elevations_out`), periodic `requeue_stale()` (`60s`) in `worker.py`, removed `db.commit()` from GET handlers, enforced plot-bound validation on `PATCH /projects/{id}`, and tracked `apps/web/.env.example` |
| **P1 Item 7** (CI/CD & runtime alignment) | Added `.github/workflows/ci.yml`, aligned Python 3.13 across `backend/Dockerfile` (`3.13-slim`), `render.yaml` (`3.13.2`), and `backend/ruff.toml` (`py313`), cleaned up root `package.json` + `.vercelignore` for standalone Vercel/Expo lockfiles |
| **P2 Items 8a–8c** (Shared 3D, Copilot budget & runtime proxy) | Extracted shared `packages/shared/src/three-scene.ts` (`createThreeSceneBuilder`, `lookup`, `generateRepeat`, `MAX_TEX_CACHE`) consumed by web and mobile; aligned `CopilotRequest.budget`/`budget_tier` with `ElevationDesign.budget`; replaced build-time `next.config.ts` rewrites with runtime proxy `apps/web/src/app/api/[...path]/route.ts` |
| **P2 Items 9a–9c** (Observability & maintenance) | Structured JSON logging + `X-Request-ID` propagation (`logging.py`, `main.py`); optional Sentry & OpenTelemetry (`observability.py`, `config.py`, `requirements.txt`); periodic worker purge (`purge_expired_tokens` + `purge_orphaned_blobs` with 7-day soft-delete grace & 300s age guard) |
| **P2 Items 11a–11d** (3D plot/setbacks, PMREM/SSAO, CAD exports, conditioning) | Added `resolveSiteBounds` + `SitePlotOverlay` 3D plot & setback callouts; `PmremEnvironment` (`RoomEnvironment`) + `SsaoPostProcessor` (`SSAOPass` with `isSoftwareWebGL()` fallback); `cad-exporter.ts` (OBJ, Binary STL, 2D/3D DXF, 2D Elevation/Section SVG); optional `depth_image_base64` / `normal_image_base64` conditioning (`captureConditioningMaps()` + `photoreal_renderer.py`) |
| **P2 Items 12a–12c** (Realtime, mobile parity & web tests) | Authenticated SSE (`GET /api/realtime/jobs/stream`, `/notifications/stream`) & WebSocket (`WS /api/realtime/ws`); mobile Registration (`register.tsx`), Structure Review (`project/structure.tsx`), Elevation Generation & AI Studio (`project/[id].tsx`, `elevation/[id].tsx`), PDF `page_number` selector (`project/upload.tsx`), `PCFSoftShadowMap` shadows + snapshot capture + `ImportedModelViewer` (`model-viewer.tsx`, `imported-model-viewer.tsx`, `model-loader.ts`), `useRealtimeNotifications` + `useJobStream`, mobile tests (`__tests__/`), and web component unit tests (`app-shell`, `floorplan-workbench`, `copilot-bar`, `photoreal-studio`) |

## 4. Specification acceptance criteria (§12)

| # | Criterion | Status | Evidence / gap |
| --- | --- | --- | --- |
| 1 | Designer registers and logs in | ✅ | `test_auth.py`, `01-auth.spec.ts`, mobile `register.tsx` |
| 2 | Designer creates a customer | ✅ | `test_workflow.py`, `02-designer.spec.ts` |
| 3 | Designer creates a house project | ✅ | `test_workflow.py`, `test_p1_item6_hygiene.py`, `02-designer.spec.ts` |
| 4 | Designer uploads a floor plan, photos or a supported 3D model | ✅ | API tested for PDF/PNG/JPG, GLB/glTF/OBJ/STL; upload studio browser-tested with PNG plan, JPG photo, GLB model, and rejected DWG |
| 5 | Application analyses the building information | ⚙️ | Multi-page PDF inspection & per-page selection, image deskewing/CLAHE, two-point/drawing-scale/PDF-text calibration, `RETR_CCOMP` polygon & courtyard extraction, interior walls (`HoughLinesP`), perspective photo rectification (`opencv_photo_v4`), and validation warnings. Remaining gaps: raster OCR requires `tesseract` binary; no trained ML segmentation weights; accuracy on real drawings/photos not benchmarked |
| 6 | Designer corrects detected measurements | ✅ | 2D CAD workbench + Structure Review + versioned structure API; tested |
| 7 | Application creates **or imports** an editable 3D model | ⚙️ | **Create:** ✅ parametric editable model from confirmed structure. **Import:** ✅ GLB/glTF/OBJ/STL can be previewed interactively in 3D (`ImportedModelViewer` on web & mobile) and supply bounding dimensions; imported meshes are not converted into editable wall/opening geometry |
| 8 | Designer generates multiple elevation concepts | ✅ | 13 styles, 6 design-language archetypes, 4 inspired style packs, 2,160 canonical recipes (`rank_recipes` preference/feedback scoring), exact no-repeat filtering, and structure-preservation tests |
| 9 | Designer customises the elevation | ✅ | Version API (`verify_design`), 22-symbol Canva drag-and-drop, 8-handle 3D resize, floating mini-toolbar, drag-to-trash, AI Copilot, Style DNA, Climate Advisor, Roof/Parapet Studio, undo/redo, restore |
| 10 | Customer views and compares designs | ✅ | Visibility rules tested; customer gallery, 2–6 way comparison, presentation PDF |
| 11 | Customer requests modifications | ✅ | `test_workflow.py`, `03-customer.spec.ts` |
| 12 | Designer updates the design | ✅ | Resolving version + notification + realtime SSE/WS tested |
| 13 | Customer approves the final concept | ✅ | Tested including single-approval rule |
| 14 | Both platforms access the same project data | ⚙️ | Same API, types, client, `HomeScene` v1.0, and `three-scene.ts`; mobile passes `tsc`, `expo lint`, `node --test`, and bundles, but has **not run on a physical device or emulator** |
| 15 | Projects and design versions persist | ✅ | SQLite verified across 34 tables; PostgreSQL DDL generated offline, not run live |

## 5. Modules (§5)

| Module | Status | Implemented | Missing / unverified |
| --- | --- | --- | --- |
| 1 Authentication | ✅ | Register, login, logout (+all devices), forgot/reset, email verification, RBAC, httpOnly cookies + CSRF header (web), bearer + SecureStore (mobile), rotating refresh tokens | SMTP delivery not tested against a real mail server (outbox `.eml` files used) |
| 2 Designer dashboard | ✅ | Real counts (projects by status, customers, elevations), recent projects & activity, notifications, quick create, search/filter/sort/pagination | — |
| 3 Customer management | ✅ | Add, edit, history, assign projects, share access, portal invitation, approval status | — |
| 4 Project creation | ✅ | All spec fields, configurable building types, plot/building validation on POST & PATCH, plan quotas | — |
| 5 Building input studio | ⚙️ | Multi-page PDF page/floor selector; manual photo direction classifier; GLB/glTF/OBJ/STL; two-point & drawing-scale calibration modal; `m`/`cm`/`mm` unit confirmation; preview/overlay/3D/reanalyse/delete | **CAD conversion pipeline ❌** (DWG/DXF/IFC/SKP/RVT refused with guidance) |
| 6 Structure analysis | ⚙️ | Multi-facade door/glazing opening extraction + interior walls; border/grid/titleblock separation; parallel-tread staircase detector (`straight`/`l_shaped`/`u_shaped`); `Site Bounds` parsing; polygon-vs-dimension validation (`tolerance_m = 0.02`); photo non-override merge | Raster OCR requires `tesseract` on host; collinear `HoughLinesP` interior door gaps can still miss interior doors on some drawings |
| 7 3D reconstruction | ✅ / ⚙️ | Real 3D wall cutouts + interior windows/doors; multi-floor stairs; pillars with `align_floors`; `projected` vs `recessed` balconies; 3D plot/setback overlay (`SitePlotOverlay`); bidirectional 2D↔3D selection; `Split floors` + wireframe | Stairwell cutouts are represented as flight geometry + mumty headroom rather than boolean slab cutouts; complex L-shape pitched valleys approximate toward centroid apex |
| 8 Elevation generator | ✅ / ⚙️ | 13 architectural styles, 4 inspired style packs, 6 composition languages, 2,160 canonical recipes, `rank_recipes` filter + Like/Dislike adaptation, per-project exact no-repeat filtering, `duplicate`/`regenerate`/`schedule`, non-overlapping placement, and plot-agnostic My Templates | Optional async Stability AI `concept_render` ⚙️ (tested via mocks, graceful `503` without key) |
| 9 3D workspace & AI Studio | ✅ / ⚙️ | Shared `three-scene.ts`, PMREM reflections, configurable SSAO, `Daylight`/`Golden Hour`/`Dusk` moods, 29-symbol Canva drag-and-drop, 8-handle 3D resize, floating mini-toolbar, drag-to-trash, Roof & Parapet Studio, per-facade overrides, AI Copilot, Style DNA Transfer, Climate Advisor, 3D-locked Photoreal Studio, **Inside / Interior 3D Dollhouse Cutaway Studio** (20 symbols, 24 Indian finishes, floor cutaway, AI Furnish), undo/redo | Browser-tested in Chrome WebGL only, not Safari/Firefox |
| 10 Material Studio | ✅ | **50 materials in 10 categories** (`paint`, `texture`, `stone`, `wood`, `glass`, `metal`, `concrete`, `tile`, `cladding`, `roofing`), procedural textures, bounded LRU texture cache, colour override previewed on real 3D model, admin CRUD | — |
| 11 Comparison | ✅ | Side-by-side linked `3D / Front / Rear / Left / Right` cameras, version history, favourites, structure compatibility & entrance framing rows, PDF export, approval status | Browser-tested (designer & customer) |
| 12 Collaboration | ✅ | Secure sharing, comments, modification requests, approve/reject/reopen, in-app notifications, realtime SSE/WS streams, activity history | Email notifications only for invitations/sharing; no mobile push notifications |
| 13 Export | ✅ | Combined & Structure-only **GLB**, **OBJ**, **Binary STL**, **2D/3D DXF**, **2D Elevation/Section SVG**, **PDF** presentation with concept disclaimer, **PNG** up to 3× | — |
| 14 Mobile app | ⚙️ | Registration, login, dashboard, projects, details, Structure Review, PDF `page_number` upload selector, `ImportedModelViewer` (GLB/glTF/OBJ/STL), native `expo-gl` `ModelViewer` (`HomeScene` v1.0 + `PCFSoftShadowMap` shadows + snapshot capture), Elevation Generation + AI Studio (Copilot, Climate Advisor, Photoreal Render), realtime SSE notification/job hooks, approval, notifications, profile; zero WebView | Profile is read-only; not run on a physical device or emulator |
| Admin | ✅ | Users, roles, plans, subscriptions, jobs, reports, audit log, materials, `--create-admin` | Payments ❌ |

## 6. Testing requirements (§10)

| Area | Status | Notes |
| --- | --- | --- |
| Backend: auth, authorisation, relationships, validation, file access, observability, realtime | ✅ | **170 passed, 3 skipped** (3 skipped when sample PDF absent in `backend/tests/data/` or `SAMPLE_BLUEPRINT_DIR`) covering auth, RBAC, isolation, R2.1–R2.6, Phase 3.1–4.1, Copilot, Style DNA, Advisor, Photoreal depth/normal conditioning, RTFP/OccFacade/SegFormer photo upgrades, `RETR_CCOMP` floorplan rings, structured JSON logging/`X-Request-ID`, Sentry/OTel guards, purge jobs, and SSE/WS realtime streams |
| 3D: geometry preservation, scene builder & exports | ✅ | Shared `packages/shared/test/` (12 files) + `apps/web/src/components/three/` (`cad-exporter.test.ts`, `glb-exporter.test.ts`, `model-loader.test.ts`, `scene-builder.test.ts`, `symbol-thumbnail.test.ts`) + backend `test_engine.py` & `test_p2_3d_contracts.py` |
| Web UI components & API client | ✅ | Vitest **23 test files / 101 tests passed** (includes `app-shell.test.tsx`, `floorplan-workbench.test.tsx`, `copilot-bar.test.tsx`, `photoreal-studio.test.tsx`, `qa-polish.test.tsx`) |
| Mobile unit & route smoke tests | ✅ | `node --test` **11 tests passed across 3 suites** (`realtime.test.mjs`, `model-loader.test.mjs`, `screens-smoke.test.mjs`) |
| Web E2E (Playwright, `apps/web/e2e/`) | ✅ | **46 passed, 0 failed** (42 desktop across `01`–`04`, `06`–`16` + 4 Pixel 7 mobile tests in `05-responsive.spec.ts`), verified with runtime `BACKEND_URL` proxy; any page error, console error, or API 5xx fails the test |
| Integration flow (create → upload → review → generate → view → change → update → approve) | ✅ | `test_full_designer_customer_workflow` + Playwright E2E |

## 7. Not done / next steps (in priority order)

1. Build and run the Docker Compose stack on a machine with Docker; run the test suite against live PostgreSQL.
2. Run the web E2E suite in Firefox/WebKit and perform a manual visual pass on physical phones and tablets.
3. Run the mobile app on Android and iOS (Expo Go / dev build) to verify `expo-gl` shadows, uploads, and SSE streams on real hardware.
4. Exercise the AI photoreal/concept render against a live `STABILITY_API_KEY`.
5. Mobile profile editing and password change.
6. S3-compatible storage adapter; Redis-backed rate limiter for multi-instance API deployments.
7. Analysis improvements: install/benchmark Tesseract or trained segmentation model (e.g. CubiCasa5k / YOLO) for raster OCR and symbol detection against real architectural drawings.
8. 3D import conversion into editable geometry; CAD conversion (IfcOpenShell, ODA/Blender) with tests per format.
9. Payment integration for subscription plans.

## 8. Open-Source Facade & Floorplan Audit (Clean-Room + Render 512 MB Free-Tier Guard)

| Source | License | Core Technique Inspected | Production & Render 512 MB RAM Audit | Integration Strategy |
| --- | --- | --- | --- | --- |
| `Yytsi/floorplan-to-3d` | **MIT** | CubiCasa5K ResNet-34 UNet + OpenCV `MORPH_CLOSE`, `cv2.RETR_CCOMP` two-level hole hierarchy, `cv2.approxPolyDP` (Douglas-Peucker), speckle filtering (`MIN_POLYGON_AREA_PX = 30.0`) | PyTorch ResNet weights exceed Render 512 MB free-tier RAM; OpenCV `RETR_CCOMP` + Douglas-Peucker post-processing uses `< 5 MB` | Clean-room OpenCV `_extract_ccomp_hole_rings` + speckle filtering inside `floorplan.py` |
| `Marco333/segformer-b0-facade-cmp` | **MIT** | SegFormer-B0 (~3.7M params) fine-tuned on CMP Facade Dataset (`window`, `door`, `balcony`, `facade_wall`, `vegetation_occluder`), 2-pass rectified facade ROI segmentation | Local PyTorch/Transformers would bloat Docker/Render memory; optional Hugging Face Inference API via existing `httpx` keeps RAM overhead zero | Optional Pass 2 via `httpx` when `HF_TOKEN` is configured (`hf_facade_model`), with automatic fallback to `opencv_photo_v6` |
| `yueyisui/OccFacade` | **No LICENSE file** (Academic repo) | Occlusion-aware facade parsing with directional kernels & occluded region bay completion | Restricted/unlicensed PyTorch weights cannot be vendored or run in 512 MB RAM | Zero code copied; clean-room periodic/symmetric bay spacing inference behind `occlusion_mask` flagged as `occluded_inferred` |
| `wbw520/RTFP` | **No LICENSE file** (Academic repo) | Vision Transformer + LSD architectural line heatmap fusion | Unlicensed + CUDA/timm dependency incompatible with Render free tier | Zero code copied; clean-room OpenCV `HoughLinesP` horizontal sill/lintel & vertical jamb grid snapping (`_align_openings_to_line_grid`) |
