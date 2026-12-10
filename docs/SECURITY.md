# Security

## Authentication & sessions
* Passwords: Argon2id (`argon2-cffi`). Rules: minimum length, at least one letter and one number. Verification is timing-safe (a dummy hash is checked for unknown emails).
* Access tokens: JWT (HS256), 15 minutes, carrying the user's `token_version`. Changing the password, changing role, deactivation or "sign out everywhere" bumps the version and invalidates every outstanding access token immediately.
* Refresh tokens: random opaque values, stored only as SHA-256 hashes, **rotated on every use**. Presenting an already-used refresh token is treated as theft and revokes all of that user's sessions.
* Web: tokens live in `httpOnly`, `SameSite=Strict` cookies (`Secure` with `COOKIE_SECURE=true`). The refresh cookie is scoped to `/api/auth`. Cookie-authenticated unsafe requests must carry `X-Requested-With` (CSRF defence in addition to SameSite).
* Mobile: bearer tokens in the platform keychain/keystore (`expo-secure-store`).
* Email verification, password reset and invitation tokens are single-use, hashed and time-limited. Forgot-password responses do not reveal whether an account exists. (Exception: in `ENV=development` without SMTP, the token is echoed back for local testing, which does reveal it. This never happens in production.)

## Authorisation
* Every route checks the role (`require_designer`, `require_admin`) and object visibility in the backend:
  * Designers see only their own customers and projects.
  * Customers see only projects that are linked to them **and** explicitly shared, and only elevations that were shared.
  * Customers can never list or download uploaded source files, detection overlays or unconfirmed structure drafts.
  * Inaccessible objects return 404, so their existence is not revealed.
* Administrators can manage accounts, plans, jobs and reports. Project contents stay private; the admin project list shows metadata only.

## Input & file handling
* Pydantic validation on all inputs; text fields are stripped of control characters. Geometry has hard bounds (dimensions, floor heights, openings within facades).
* Uploads: extension allow-list per input type, size limits enforced while streaming, magic-byte checks, image verification with Pillow plus a 60-megapixel resolution limit, and structural parsing of 3D models. CAD formats are refused explicitly.
* Files are stored under random keys outside any public folder, with path-traversal protection, and served only through authorised endpoints with `X-Content-Type-Options: nosniff`.
* Security headers: API responses send `X-Content-Type-Options: nosniff`, `Referrer-Policy` and `X-Frame-Options: DENY`; the web app additionally sends `Permissions-Policy`.

## Abuse protection
* Per-IP sliding-window rate limits: stricter on login/register/password endpoints (default 20/min), general limit 600/min. The limiter is in-memory per process; use a shared store when running several API instances.
* Plan quotas for projects and monthly generations (HTTP 402 when exceeded).

## Secrets
* All secrets come from environment variables (see `backend/.env.example`). `ENV=production` refuses to start with a weak `SECRET_KEY` or SQLite.
* The AI provider key is used only by the backend worker. The web app never sees it (all calls go through the backend), and the mobile app has only a public API URL.
* `.env` files, the development database and stored customer files are git-ignored.

## Audit
* `activity_logs` records sign-ins, uploads, structure confirmations, generations, version saves, sharing, decisions and admin actions with actor, entity, timestamp and IP. Admins can filter it in the console.

## Backups (recommended operations)
* PostgreSQL: nightly `pg_dump` (or managed point-in-time recovery) with at least 30 days of retention, plus a restore drill each quarter.
* File storage: back up the `storage` volume (or bucket) on the same schedule. Database rows reference files by key, so restore both from the same point in time.
* Keep `SECRET_KEY` in a secret manager. Rotating it signs everyone out but does not affect stored data.
