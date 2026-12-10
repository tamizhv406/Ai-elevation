# Production Deployment, Migration & Operations Guide

## 1. Environment Variables

### Backend (`backend/.env` or container environment)
Every option is defined in `backend/app/core/config.py` and documented in `backend/.env.example`:

| Variable | Required in Production | Default | Purpose |
| --- | --- | --- | --- |
| `ENV` | Yes | `development` | Set to `production`. Refuses weak `SECRET_KEY` and SQLite. |
| `SECRET_KEY` | Yes | dev placeholder | JWT signing key (32+ random characters). Generate with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. |
| `DATABASE_URL` | Yes | local SQLite | PostgreSQL connection string: `postgresql+psycopg://<user>:<pass>@<host>:5432/<db>`. |
| `RUN_INLINE_WORKER` | Yes (`false`) | `true` | Set `false` in production and run `python -m app.worker` as a dedicated worker container/service. |
| `COOKIE_SECURE` | Yes (`true` under HTTPS) | `false` | Sends `Secure` attribute on `httpOnly` auth cookies. |
| `PUBLIC_WEB_URL` | Yes | `http://localhost:3000` | Public HTTPS origin used in verification/reset/invitation email links. |
| `CORS_ORIGINS` | Optional | `["http://localhost:3000"]` | JSON array of allowed origins for direct cross-origin requests. |
| `STORAGE_DIR` | Yes | `./storage` | Private local filesystem directory (`/data/storage` in Docker). |
| `MAX_UPLOAD_MB` / `MAX_IMAGE_MB` | No | `50` / `20` | Upload size caps enforced during streaming. |
| `ACCESS_TOKEN_MINUTES` / `REFRESH_TOKEN_DAYS` | No | `15` / `30` | Session token lifetimes. |
| `REQUIRE_EMAIL_VERIFICATION` | Recommended (`true`) | `false` | Blocks login until the user verifies their email address. |
| `RATE_LIMIT_AUTH_PER_MINUTE` / `RATE_LIMIT_GENERAL_PER_MINUTE` | No | `20` / `600` | Per-IP sliding-window limits (in-memory per process). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Recommended | unset | Outgoing SMTP mail configuration. When unset in dev, emails write to `storage/outbox/*.eml`. |
| `STABILITY_API_KEY` | Optional | unset | Server-side API key for Stability AI *Control: Structure* photoreal previews. |
| `STABILITY_API_URL` | No | `https://api.stability.ai/v2beta/stable-image/control/structure` | Override endpoint URL if needed. |

### Web (`apps/web`)
| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `BACKEND_URL` | Yes | `http://127.0.0.1:8000` | Internal FastAPI base URL used by Next.js `/api/*` rewrites (`next.config.ts`). |

### Mobile (`apps/mobile`)
| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `EXPO_PUBLIC_API_URL` | Yes | unset | Public HTTPS API URL reachable from devices (never put secrets in `EXPO_PUBLIC_*`). |

---

## 2. Docker Compose Deployment

`docker-compose.yml` provisions four services (`db` PostgreSQL 17, `backend`, `worker`, `web`) with persistent volumes `pgdata` and `storage`.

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

## 3. Database Migrations (Alembic & PostgreSQL)

Migrations live in `backend/alembic/versions/` and run automatically on `backend` container startup (`alembic upgrade head && python -m app.seed`).

Manual commands:
```bash
cd backend

# Apply all pending migrations to the configured DATABASE_URL
alembic upgrade head

# Verify ORM models match migration history (must exit 0 with no new operations)
alembic check

# Preview PostgreSQL DDL offline without connecting to a live database
DATABASE_URL=postgresql+psycopg://aes:aes@localhost:5432/aes alembic upgrade head --sql

# Seed reference data only (roles, plans, 41 materials) — safe in production
python -m app.seed
```

---

## 4. Backup & Restore Guidance

Database records (`building_inputs.storage_key`, `elevation_versions.snapshot_key`, `elevation_versions.concept_image_key`) reference files stored under `STORAGE_DIR/files`. Always back up and restore PostgreSQL and the `storage` volume from the **same point in time**.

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

## 5. Required API Keys & External Service Costs

| Service | Required? | Env Variable | Cost & Limits |
| --- | --- | --- | --- |
| Core platform (FastAPI, OpenCV analysis, parametric elevation engine, Three.js 3D, ReportLab PDF export) | Core (no key) | — | **$0/request** (runs entirely on your own compute). |
| Stability AI (*Control: Structure*) | Optional (photoreal previews only) | `STABILITY_API_KEY` | **5 credits (~$0.05 USD) per successful image** at $0.01/credit; failed calls are not charged. Bounded per user by plan `monthly_generation_limit`. Without this key, `concept-render` returns `503 ai_unavailable`. |
| SMTP provider (SES, Postmark, SendGrid, etc.) | Recommended for production | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` | Depends on mail provider; without it in dev, emails write to `storage/outbox/*.eml`. |
