# API design

REST API under `/api`, served by FastAPI. Interactive OpenAPI docs: **`/api/docs`** (schema at `/api/openapi.json`). The route tables below were generated from the running application's router; the auth column shows the dependency actually attached to each route.

## 1. Conventions

| Topic | Rule |
| --- | --- |
| Authentication | Web: httpOnly cookies `aes_access` (path `/`) and `aes_refresh` (path `/api/auth`). Mobile and other clients: `Authorization: Bearer <access token>`, with the refresh token sent in the body to `/api/auth/refresh` |
| CSRF | Cookie-authenticated `POST/PUT/PATCH/DELETE` must send `X-Requested-With` (the web client sends `aes-web`); otherwise 403 `csrf` |
| Authorisation | Role guard per route (below), then object visibility via `load_project` / `load_elevation`. Objects the caller may not see return **404**, not 403, so their existence is not leaked. A role that may see an object but not change it gets 403 |
| Bodies | JSON (`application/json`), except uploads and snapshots (`multipart/form-data`, field `file`) |
| Validation errors | `422 {"error": {"code": "validation_error", "message": …, "details": {"fields": {"name": "message"}}}}` |
| Other errors | `{"error": {"code", "message", "details"}}`. Codes used include `unauthorized`, `forbidden`, `not_found`, `conflict`, `already_approved`, `structure_not_confirmed`, `measurements_required`, `quota_exceeded` / `subscription_inactive` (402), `file_too_large` (413), `unsupported_format`, `invalid_file`, `rate_limited` (429), `ai_unavailable` (503) |
| Status codes | 200 OK · 201 created · 202 accepted (job queued) · 204 deleted · 400 business-rule violation · 401 unauthenticated · 402 plan limit · 403 forbidden · 404 not found/not visible · 409 conflict · 413 too large · 422 invalid input · 429 rate limited · 503 external AI unavailable |
| Pagination | List endpoints that can grow take `page` (≥1) and `page_size` (≤100) and return `{"items", "total", "page", "page_size"}`. Paginated: projects, customers, notifications, admin users/projects/jobs |
| Filtering / sorting | `GET /api/projects?q=&status=&customer_id=&building_type=&sort=-updated_at|name|created_at…` |
| Async work | Long operations return **202** with a `GenerationJob`; clients poll `GET /api/generation-jobs/{id}` (`status`, `progress`, `result`, `error`) |
| Rate limits | Per IP. Auth POSTs default to 20/min, everything else 600/min. 429 includes `Retry-After` |
| Logging | Access log line per API request (method, path, status, duration). Audit events go to `activity_logs` |

## 2. Mapping to the routes suggested in the specification

| Spec suggestion | Implemented as |
| --- | --- |
| `/api/auth` | `/api/auth/*` |
| `/api/users` | own profile: `/api/auth/me`; management: `/api/admin/users` |
| `/api/customers` | `/api/customers/*` |
| `/api/projects` | `/api/projects/*`, `/api/dashboard` |
| `/api/uploads` | `/api/projects/{id}/uploads`, `/api/uploads/{id}/*` |
| `/api/buildings`, `/api/structures` | `/api/projects/{id}/structure/*`, `/api/structure-versions/{id}/*` (one building structure per project) |
| `/api/elevations`, `/api/designs` | `/api/projects/{id}/elevations/*`, `/api/elevations/*`, `/api/elevation-versions/*` (a "design" is an elevation version) |
| `/api/materials` | `/api/materials/*` |
| `/api/comments` | `/api/projects/{id}/comments`, `/api/comments/{id}/*` |
| `/api/approvals` | `POST /api/elevations/{id}/decision`, `GET /api/projects/{id}/approvals` |
| `/api/notifications` | `/api/notifications/*` |
| `/api/generation-jobs` | `/api/generation-jobs/*` (+ `/api/admin/jobs`) |

## 3. Endpoints

Auth column: **public**; **signed-in** (any role, plus object visibility); **designer** (designer or admin role); **admin**.

### Health
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/health` | public | `{"status":"ok"}` |

### Auth
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | public | designers self-register (201); sends a verification email |
| POST | `/api/auth/login` | public | sets cookies and returns `{user, access_token, refresh_token, expires_in}` |
| POST | `/api/auth/refresh` | public (refresh token) | rotates the refresh token; reuse revokes all sessions |
| POST | `/api/auth/logout` | public | revokes the presented refresh token, clears cookies |
| POST | `/api/auth/logout-all` | signed-in | bumps `token_version`, revokes all refresh tokens |
| GET / PATCH | `/api/auth/me` | signed-in | profile (+ plan usage for designers) / update name, phone, company |
| POST | `/api/auth/verify-email` · `/api/auth/resend-verification` | public · signed-in | |
| POST | `/api/auth/forgot-password` · `/api/auth/reset-password` | public | reset also activates invitation tokens |
| POST | `/api/auth/change-password` | signed-in | returns fresh tokens; other sessions are revoked |

### Dashboard, customers, projects
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/dashboard` | signed-in | real counts, recent projects and activity (scoped to the caller) |
| GET / POST | `/api/customers` | designer | paginated, `q` search / create |
| GET / PATCH / DELETE | `/api/customers/{id}` | designer | delete refused (409) while the customer has projects |
| GET | `/api/customers/{id}/history` | designer | projects and decisions |
| POST | `/api/customers/{id}/invite` | designer | creates or links the portal account and emails an invitation |
| GET / POST | `/api/projects` | signed-in / designer | list (customers see only shared projects) / create (quota checked, 402) |
| GET / PATCH / DELETE | `/api/projects/{id}` | signed-in / designer / designer | |
| POST | `/api/projects/{id}/share` · `/unshare` | designer | customer access to the project |
| GET | `/api/projects/{id}/activity` | signed-in | project audit trail |

### Building inputs
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/projects/{id}/uploads` | designer | multipart `file`, `kind` (floor_plan/photo/model3d), `view`, `front_edge`, `analyze`; validates and queues analysis |
| GET | `/api/projects/{id}/uploads` | designer | customers cannot list source files (403) |
| GET | `/api/uploads/{id}/file` · `/overlay` | designer | original file / detection overlay PNG |
| DELETE | `/api/uploads/{id}` | designer | soft delete |
| POST | `/api/uploads/{id}/reanalyze` | designer | 202 job; optional `front_edge` |

### Structure
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/projects/{id}/structure` | signed-in | current + version list; customers see only confirmed versions |
| GET | `/api/structure-versions/{id}` | signed-in | geometry + measurements with provenance |
| POST | `/api/projects/{id}/structure/analyze` | designer | 202, re-analyse all inputs |
| POST | `/api/projects/{id}/structure/from-project` | designer | draft from project dimensions |
| POST | `/api/projects/{id}/structure/versions` | designer | save edited geometry as a new version, optional `confirm` |
| POST | `/api/structure-versions/{id}/confirm` | designer | 400 `measurements_required` with `details.missing` |
| POST | `/api/projects/{id}/structure/suggest-openings` | designer | typical layout, marked `inferred` |

### Elevations and versions
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/elevations/styles` · `/api/elevations/ai-status` | signed-in | style catalogue / whether the AI provider is configured |
| POST | `/api/projects/{id}/elevations/generate` | designer | `{styles[], count, preferences}` → 202 job; 409 `structure_not_confirmed`; 402 quota |
| GET | `/api/projects/{id}/elevations` | signed-in | customers see shared designs only |
| GET | `/api/elevations/compare?ids=a,b,…` | signed-in | 2–4 designs |
| GET / PATCH / DELETE | `/api/elevations/{id}` | signed-in / designer / designer | detail (versions, changes, structure) / rename / delete |
| POST | `/api/elevations/{id}/versions` | designer | new version (`design`, `change_summary`, optional `resolves_comment_id`); server runs `verify_design` |
| POST | `/api/elevations/{id}/restore/{version_id}` | designer | restore creates a new version |
| POST | `/api/elevations/{id}/share` · `/unshare` | designer | |
| POST | `/api/elevations/{id}/favorite` | signed-in | toggle |
| POST | `/api/elevations/{id}/rebase` | designer | explicit move to the latest confirmed structure |
| PUT / GET | `/api/elevation-versions/{id}/snapshot` | designer / signed-in | PNG rendered by the client |
| GET | `/api/elevation-versions/{id}/concept` | signed-in | AI concept image (if rendered) |
| POST | `/api/elevation-versions/{id}/concept-render` | designer | 202 job; 503 `ai_unavailable` without a provider key |

### Collaboration
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET / POST | `/api/projects/{id}/comments` | signed-in | `kind=modification_request` is customer-only and sets the design to *changes requested* |
| POST | `/api/comments/{id}/resolve` | signed-in | designer, or the customer who wrote it |
| DELETE | `/api/comments/{id}` | signed-in | own comments |
| POST | `/api/elevations/{id}/decision` | signed-in (customer) | `approved` / `rejected` on the current version; 409 if another design is approved |
| POST | `/api/elevations/{id}/reopen` | signed-in (designer of the project) | reopens an approved/rejected design |
| GET | `/api/projects/{id}/approvals` | signed-in | decision history |
| GET | `/api/notifications` · `/unread-count` | signed-in | paginated, `unread=true` filter |
| POST | `/api/notifications/{id}/read` · `/read-all` | signed-in | |

### Jobs, materials, export, support
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/generation-jobs` · `/{id}` | designer | own projects' jobs (admins: all) |
| POST | `/api/generation-jobs/{id}/cancel` · `/retry` | designer | |
| GET | `/api/materials` · `/categories` | signed-in | `include_inactive=true` also lists deactivated materials (used by the admin library) |
| POST / PUT | `/api/materials` · `/{id}` | admin | |
| GET | `/api/projects/{id}/export/pdf?elevation_ids=` | signed-in | customers only when `allow_customer_downloads`; carries the concept disclaimer |
| POST | `/api/issues` · GET `/api/issues/mine` | signed-in | support reports |

### Administration
| Method | Path | Auth |
| --- | --- | --- |
| GET | `/api/admin/stats` | admin |
| GET / PATCH | `/api/admin/users` · `/api/admin/users/{id}` (role, active, plan, limit override, subscription status) | admin |
| GET | `/api/admin/projects` (metadata only) · `/api/admin/jobs` · `/api/admin/subscriptions` · `/api/admin/activity` | admin |
| GET / POST / PUT | `/api/admin/plans` · `/api/admin/plans/{id}` | admin |
| GET / PATCH | `/api/admin/issues` · `/api/admin/issues/{id}` | admin |

**Total: 94 routes.**

## 4. Key payloads

* **`StructureGeometry`** (`backend/app/schemas/geometry.py`, mirrored in `packages/shared/src/types.ts`):
  * Top-level fields: `width`, `depth`, `plinth_height`, `floors[{index, height, label}]`, `roof{type, pitch_deg, overhang, parapet_height}`, `openings[{id, facade, floor, type, x, width, sill, height, provenance}]`, `balconies[{id, facade, floor, x, width, depth, provenance}]`, `staircase` (reserved, currently always null), `provenance{key: measured|model_import|inferred|user_confirmed}`.
  * Validation: openings must lie within their facade and floor.
* **`ElevationDesign`**: `schema_version`, `style`, `variant_seed`, `zones{11 zones → material code}`, `palette{zone → hex}`, `elements[{id, type, facade, x, width, y, height, depth, material, count}]`, `balcony_style`, `lighting{facade_uplights, cove_lighting, color_temperature_k, intensity}`, `budget`, `rationale`.
* **`GenerationJob`**: `id`, `project_id`, `kind`, `status`, `progress` (0–1), `attempts`, `params`, `result`, `error`, timestamps.
