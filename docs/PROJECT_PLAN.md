# Project plan: AI Elevation Studio

Related: [ARCHITECTURE](ARCHITECTURE.md) · [DATABASE_DESIGN](DATABASE_DESIGN.md) · [API_DESIGN](API_DESIGN.md) · [AI_PIPELINE](AI_PIPELINE.md) · [SECURITY](SECURITY.md) · [DEVELOPMENT_STATUS](DEVELOPMENT_STATUS.md)

## 1. Goal

A platform where designers turn a customer's existing house information (2D plans, photographs, 3D models) into a **confirmed, editable 3D building structure**. From that structure they generate multiple exterior elevation concepts, refine them in a 3D workspace, and take them through customer review and approval on web and mobile.

**Non-negotiables taken from the specification:**
* Concept designs are clearly separated from construction documents.
* Confirmed geometry is never silently changed.
* No measurement is assumed from uncalibrated photos.
* Access is enforced server-side.
* AI keys are never exposed.
* No feature is claimed that is not implemented and tested.

## 2. Scope and current state

The repository already contained a full implementation when this plan was written. The work was therefore to **document, verify and harden** it, not to regenerate the application. Detailed per-module status is in [DEVELOPMENT_STATUS](DEVELOPMENT_STATUS.md).

| Area | State |
| --- | --- |
| Foundation (repo layout, backend app, DB + migrations, shared package, web, mobile, env config, Docker files) | ✅ in place; all local services start (see DEVELOPMENT_STATUS §2) |
| Modules 1–4, 8, 10–13, admin | ✅ implemented and tested at API level |
| Modules 5, 6, 7, 9, 14 | ⚙️ implemented with documented gaps (CAD pipeline, structure detection limits, mesh import, device/browser testing) |
| Infrastructure | ⚙️ Docker/Postgres not verified here (not installed) |

## 3. Phases

Each phase leaves the application runnable (spec rule 12) and is closed only when its exit checks pass.

| Phase | Content | Exit checks | Status |
| --- | --- | --- | --- |
| **0 Foundation** | Monorepo layout; FastAPI app factory, config, logging, errors, health; SQLAlchemy models + Alembic; seed; Next.js shell with design tokens; Expo Router shell; `@aes/shared` types + API client; `.env.example` files; Dockerfiles + compose | migrations apply; `/api/health`; web and Expo dev servers start; lint and type checks clean | ✅ (compose ❌ unverified) |
| **1 Accounts & projects** | Auth, RBAC, sessions, email flows; customers; projects; dashboard; admin basics | auth/authorisation tests; dashboard shows only real data | ✅ |
| **2 Inputs & analysis** | Uploads with validation and storage; job queue + worker; floor plan, photo and 3D model analysis; provenance; review and confirmation | analysis tests on fixtures; confirmed versions immutable | ✅ with limits (AI_PIPELINE §2) |
| **3 3D & generation** | Shared parametric scene builder; web/mobile renderers; elevation engine (8 styles); `verify_design` | geometry preservation tests for every style | ✅ |
| **4 Workspace & materials** | Views, ortho, lighting, dimensions, element and material editing, undo/redo, versions, snapshots; material library; comparison | version API tests; builds clean | ✅ (UI not browser-tested) |
| **5 Collaboration & export** | Sharing, comments, modification requests, approvals, notifications, activity; PDF/PNG export | full workflow integration test | ✅ |
| **6 Mobile** | All 10 spec screens on the shared API | tsc, lint, expo-doctor, Android bundle | ⚙️ device testing pending; profile editing missing |
| **7 Hardening & release** *(next)* | Docker build + Postgres run; Playwright E2E; device testing; live AI provider test; mobile profile editing; performance pass on large models | all DEVELOPMENT_STATUS ⚙️ items for criteria 4–15 turned ✅ | ⏳ not started |
| **8 Extensions** | S3 storage, Redis rate limiter, OCR of dimensions, balcony/roof/staircase assistance, mesh import, CAD conversion, payments, push notifications | per-feature tests; formats claimed only once tested | ⏳ not started |

### Phase 7 work breakdown (next increment)

1. **Infrastructure:** on a Docker host, run `docker compose up --build`, run migrations and the seed against Postgres 17, and run pytest with `DATABASE_URL=postgresql+psycopg://…`.
2. **Web E2E:** add Playwright to `apps/web`. Cover the 15 acceptance steps plus workspace undo/redo, PNG capture and comparison. Run at 375 / 768 / 1280 px widths for responsive checks.
3. **Mobile:** run on an Android emulator and an iOS simulator or device. Verify login, upload (camera roll + documents), the 3D viewer, approval and PDF sharing.
4. **Mobile profile:** use the existing `updateMe` / `changePassword` client methods in the profile screen.
5. **AI provider:** with a test key, render one concept per style and record cost, latency and failure handling (503 path already tested).
6. Update DEVELOPMENT_STATUS after each item. Mark nothing complete without its exit check.

## 4. Environment requirements

| Tool | Version | Required for |
| --- | --- | --- |
| Python | ≥ 3.11 (tested 3.15) | backend, worker, tests |
| Node.js / npm | ≥ 20 (tested 26.13 / 11.20) | web, mobile, shared tests |
| PostgreSQL | 17 | production (SQLite suffices for development) |
| Docker + Compose | current | production-like stack |
| Expo Go or a dev build | SDK 58 | running the mobile app |
| SMTP server | any | real email delivery (otherwise `.eml` outbox) |
| Stability AI key | — | optional concept rendering |

Environment variables are documented in `backend/.env.example`, `apps/web/.env.example` and `apps/mobile/.env.example`.

## 5. Risk register

3D reconstruction risks (R1–R14) are analysed in detail in [AI_PIPELINE §7](AI_PIPELINE.md#7-technical-risks-reconstructing-3d-from-2d-plans-and-photographs). Summary:

| Risk | Likelihood | Impact | Mitigation | Owner phase |
| --- | --- | --- | --- | --- |
| Automatic 3D reconstruction from plans/photos is inaccurate (scale, perspective, clutter, irregular shapes) | **High** | High | Assistive-only analysis, provenance, confirmation gate, immutable versions, designer editing | 2 (done) / 8 |
| Non-rectangular footprints cannot be represented | Medium | High for affected projects | Warning on low rectangularity; polygon footprint schema planned | 8 |
| Users mistake concepts for construction documents | Medium | High | Disclaimers in the UI, on AI concept previews and in the PDF | done |
| Docker/Postgres path untested | Medium | Medium | First item of phase 7 | 7 |
| UI defects not caught (no browser or device testing) | Medium | Medium | Playwright + device pass | 7 |
| External AI provider cost, latency, availability or behaviour | Medium | Low (optional feature) | Server-side only, graceful 503, quota per plan, never faked | 7 |
| Single-instance limits (in-memory rate limiter, local storage) | Low now | Medium at scale | Redis limiter, S3 adapter | 8 |
| Fast-moving dependency versions (Next 16, Expo 58, React 19.3) | Medium | Medium | Versions pinned; Expo-managed versions via `expo install`; separate app lockfiles | ongoing |
| Users expect CAD format support | Medium | Medium | Clear refusal with export guidance; conversion pipeline only with tests | 8 |
| No payments: plans managed manually by admins | — | Business | Payment integration | 8 |
