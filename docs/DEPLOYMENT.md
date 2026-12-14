# Production Deployment, Migration & Operations Guide

## 1. Environment Variables

### Backend (`backend/.env` or container environment)
Every option is defined in `backend/app/core/config.py` and documented in `backend/.env.example`:

| Variable | Required in Production | Default | Purpose |
| --- | --- | --- | --- |
| `ENV` | Yes | `development` | Set to `production`. Refuses weak `SECRET_KEY` and SQLite. |
| `SECRET_KEY` | Yes | dev placeholder | JWT signing key (32+ random characters). Generate with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. |
| `DATABASE_URL` | Yes | local SQLite | PostgreSQL connection string: `postgresql+psycopg://<user>:<pass>@<host>:5432/<db>` (`postgres://` and `postgresql://` are auto-normalized to `postgresql+psycopg://`). |
| `RUN_INLINE_WORKER` | Yes (`false`) | `true` | Set `false` in production and run `python -m app.worker` as a dedicated worker container/service. |
| `WORKER_POLL_SECONDS` | No | `1.0` | Worker queue polling sleep interval when idle. |
| `COOKIE_SECURE` | Yes (`true` under HTTPS) | `false` | Sends `Secure` attribute on `httpOnly` auth cookies. |
| `PUBLIC_WEB_URL` | Yes | `http://localhost:3000` | Public HTTPS origin used in verification/reset/invitation email links. |
| `CORS_ORIGINS` | Optional | `["http://localhost:3000","http://127.0.0.1:3000"]` | JSON array or comma-separated list of allowed origins for direct cross-origin requests. |
| `STORAGE_DIR` | Yes | `./storage` | Private local filesystem directory (`/data/storage` in Docker). |
| `MAX_UPLOAD_MB` / `MAX_IMAGE_MB` | No | `50` / `20` | Upload size caps enforced during streaming. |
| `ACCESS_TOKEN_MINUTES` / `REFRESH_TOKEN_DAYS` / `EMAIL_TOKEN_HOURS` | No | `15` / `30` / `48` | Session and email token lifetimes. |
| `REQUIRE_EMAIL_VERIFICATION` | Recommended (`true`) | `false` | Blocks login until the user verifies their email address. |
| `RATE_LIMIT_AUTH_PER_MINUTE` / `RATE_LIMIT_GENERAL_PER_MINUTE` | No | `20` / `600` | Per-IP sliding-window limits (in-memory bounded LRU per process). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Recommended | unset | Outgoing SMTP mail configuration. When unset in dev, emails write to `storage/outbox/*.eml`. |
| `STABILITY_API_KEY` | Optional | unset | Server-side API key for Stability AI *Control: Structure* photoreal previews. |
| `STABILITY_API_URL` | No | `https://api.stability.ai/v2beta/stable-image/control/structure` | Override endpoint URL if needed. |
| `SENTRY_DSN` / `SENTRY_TRACES_SAMPLE_RATE` | Optional | unset / `0.1` | Enables Sentry FastAPI + SQLAlchemy error/trace reporting when `sentry-sdk` is installed. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_SERVICE_NAME` | Optional | unset / `ai-elevation-studio` | Enables OpenTelemetry OTLP tracing for FastAPI + SQLAlchemy when OpenTelemetry packages are installed. |
| `AUTO_SEED_DEMO` | No | unset | Used by `backend/start_render.py` to pass `--demo` to `python -m app.seed` on startup. |

### Web (`apps/web`)
| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `BACKEND_URL` | Yes | `http://127.0.0.1:8000` | FastAPI base URL read **at runtime per request** by `apps/web/src/app/api/[...path]/route.ts`. Changing `BACKEND_URL` does **not** require rebuilding Next.js. |

The Next.js API route handler (`apps/web/src/app/api/[...path]/route.ts`) replaces build-time `next.config.ts` rewrites, streaming request/response bodies (`duplex: "half"`), SSE event streams, multipart uploads, binary files, `x-forwarded-host`/`x-forwarded-proto`, and multiple `Set-Cookie` headers (`getSetCookie()`).

### Mobile (`apps/mobile`)
| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `EXPO_PUBLIC_API_URL` | Yes | unset | Public HTTPS API URL reachable from devices (never put secrets in `EXPO_PUBLIC_*`). |

---

## 2. Cloud Deployment (Render + Vercel) & CI/CD

### Backend on Render (`render.yaml` + `backend/start_render.py`)
* `render.yaml` defines the `ai-elevation-backend` Python web service (`rootDir: backend`, `PYTHON_VERSION: "3.13.2"`, `healthCheckPath: /api/health`).
* `buildCommand`: `pip install --upgrade pip && pip install -r requirements.txt`
* `startCommand`: `python start_render.py`, which idempotently:
  1. Ensures `STORAGE_DIR` exists (`ensure_storage_dir()`).
  2. Applies Alembic migrations (`python -m alembic upgrade head`).
  3. Seeds reference data (`python -m app.seed`, adding `--demo` when `AUTO_SEED_DEMO=true`).
  4. Launches Uvicorn (`uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers`).

### Web on Vercel (`apps/web/vercel.json` + `.vercelignore`)
* `apps/web/vercel.json` configures `"framework": "nextjs"`.
* Root `.vercelignore` excludes `backend/`, `apps/mobile/`, `docs/`, `.agents/`, `.github/`, `apps/web/e2e/`, `playwright-report/`, `test-results/`, SQLite DBs, and local `.env*` (keeping `!.env.example`).
* Root `package.json` delegates scripts cleanly to `apps/web` (`--prefix apps/web`) without npm workspaces so `cd apps/web && npm ci` uses the standalone `apps/web/package-lock.json` on Vercel.
* Set `BACKEND_URL` in the Vercel project's runtime environment variables to your Render backend URL.

### GitHub Actions CI (`.github/workflows/ci.yml`)
Runs on pushes and PRs to `main`:
* **`backend` job** (Python `3.13`, `working-directory: backend`): installs `requirements.txt` + `requirements-dev.txt`, runs `ruff check app tests alembic` and `pytest -q`.
* **`web` job** (Node `24`, `working-directory: apps/web`): runs `npm ci`, `npx tsc --noEmit -p ../../packages/shared/tsconfig.json`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.

---

## 3. Docker Compose Deployment

`docker-compose.yml` provisions four services (`db` PostgreSQL 17, `backend`, `worker`, `web`) with persistent volumes `pgdata` and `storage`. `backend/Dockerfile`, `render.yaml`, and `backend/ruff.toml` are all aligned on **Python 3.13** (`python:3.13-slim`, `3.13.2`, `py313`).

```bash
# 1. Generate a strong secret and bring up the stack
export SECRET_KEY=$(python -c "import secrets; print(secrets.token_urlsafe(48))")
export POSTGRES_PASSWORD=$(python -c "import secrets; print(secrets.token_urlsafe(24))")
export PUBLIC_WEB_URL="https://elevations.example.com"
export COOKIE_SECURE="true"

docker compose up --build -d

# 2. Create the initial administrator account (never pass password via CLI args)
docker compose exec -e ADMIN_PASSWORD='Choose-A-Strong-Password-123!' backend \
  python -m app.seed --create-admin admin@example.com "Platform Admin"
```

Place a TLS reverse proxy (Nginx, Caddy, Traefik, or cloud load balancer) in front of `web` (`:3000`) and terminate HTTPS before setting `COOKIE_SECURE=true`.

> **Environment note:** Docker and PostgreSQL are not installed on the development machine used for building this repository; `docker-compose.yml` and Dockerfiles have not been executed against a live Docker daemon yet.

---

## 4. Database Migrations (Alembic & PostgreSQL)

Migrations live in `backend/alembic/versions/` (`0001_initial_schema.py`, `f46e41ef804f_phase31_structure_entities.py`) and run automatically on `backend` startup (`alembic upgrade head && python -m app.seed`).

Manual commands:
```bash
cd backend

# Apply all pending migrations to the configured DATABASE_URL
alembic upgrade head

# Verify ORM models match migration history (must exit 0 with no new operations)
alembic check

# Preview PostgreSQL DDL offline without connecting to a live database
DATABASE_URL=postgresql+psycopg://aes:aes@localhost:5432/aes alembic upgrade head --sql

# Seed reference data only (roles, plans, 50 materials) — safe in production
python -m app.seed
```

---

## 5. Observability, Structured Logging & Background Maintenance

* **Structured JSON logging & request IDs (`backend/app/core/logging.py`, `backend/app/main.py`):** Every log line is formatted as single-line JSON (`timestamp`, `level`, `logger`, `message`, `request_id`, plus `method`, `path`, `status`, `duration_ms` on API access logs). Incoming `X-Request-ID` headers are validated or generated, bound via `contextvars`, and echoed in `X-Request-ID` response headers.
* **Sentry & OpenTelemetry (`backend/app/core/observability.py`):** Optional SDK packages (`sentry-sdk[fastapi,sqlalchemy]`, `opentelemetry-sdk`, `opentelemetry-exporter-otlp`, `opentelemetry-instrumentation-fastapi`, `opentelemetry-instrumentation-sqlalchemy`) are documented in `backend/requirements.txt`. When installed and `SENTRY_DSN` / `OTEL_EXPORTER_OTLP_ENDPOINT` are configured, instrumentation attaches to FastAPI and SQLAlchemy automatically; when unset or uninstalled, initialization no-ops cleanly.
* **Worker & purge jobs (`backend/app/worker.py`, `backend/app/services/jobs.py`, `backend/app/services/storage.py`):**
  * `requeue_stale()` sweeps stuck `running` jobs every `60s` (`STALE_CHECK_INTERVAL_SECONDS=60.0`).
  * `run_maintenance()` runs every `3600s` (`PURGE_INTERVAL_SECONDS=3600.0`) to delete expired `AuthToken` rows (`purge_expired_tokens()`) and unreferenced files under `STORAGE_DIR/files` (`purge_orphaned_blobs()`, honoring a 7-day soft-delete grace period and 300 s minimum file age, and preserving photoreal manifests/conditioning PNGs).

---

## 6. Backup & Restore Guidance

Database records (`building_inputs.storage_key`, `elevation_versions.snapshot_key`, `elevation_versions.concept_image_key`, and photoreal render manifests) reference files stored under `STORAGE_DIR/files`. Always back up and restore PostgreSQL and the `storage` volume from the **same point in time**.

```bash
# 1. Nightly logical backup of PostgreSQL
docker compose exec -T db pg_dump -U aes -Fc aes > "backup_db_$(date +%F).dump"

# 2. Matching archive of private file storage
docker run --rm -v elevation_storage:/data -v "$(pwd)":/backup alpine \
  tar czf "/backup/backup_storage_$(date +%F).tar.gz" -C /data .

# 3. Restore procedure (stop writers first)
docker compose stop backend worker
cat backup_db_YYYY-MM-DD.dump | docker compose exec -T db pg_restore -U aes -d aes --clean --if-exists
docker run --rm -v elevation_storage:/data -v "$(pwd)":/backup alpine \
  sh -c "rm -rf /data/* && tar xzf /backup/backup_storage_YYYY-MM-DD.tar.gz -C /data"
docker compose start backend worker
```

Store `SECRET_KEY` in a secret manager. Rotating `SECRET_KEY` invalidates active JWT sessions without affecting persisted data.

---

## 7. Required API Keys & External Service Costs

| Service | Required? | Env Variable | Cost & Limits |
| --- | --- | --- | --- |
| Core platform (FastAPI, OpenCV analysis, parametric elevation engine, AI Copilot, Style DNA, Advisor, local photoreal studio, Three.js 3D, ReportLab PDF export) | Core (no key) | — | **$0/request** (runs entirely on your own compute). |
| Stability AI (*Control: Structure*) | Optional (external photoreal previews only) | `STABILITY_API_KEY` | **5 credits (~$0.05 USD) per successful image** at $0.01/credit; failed calls are not charged. Bounded per user by plan `monthly_generation_limit`. Without this key, `concept-render` returns `503 ai_unavailable` and `photoreal-render` falls back to `$0` local `studio_photoreal_local_v1`. |
| SMTP provider (SES, Postmark, SendGrid, etc.) | Recommended for production | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` | Depends on mail provider; without it in dev, emails write to `storage/outbox/*.eml`. |
