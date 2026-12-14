# API design

REST & realtime API under `/api`, served by FastAPI. Interactive OpenAPI docs: **`/api/docs`** (schema at `/api/openapi.json`). The route tables below reflect the live FastAPI router (`backend/app/main.py` and `backend/app/api/routes/*.py`); the auth column shows the dependency attached to each route.

## 1. Conventions

| Topic | Rule |
| --- | --- |
| Authentication | Web: httpOnly cookies `aes_access` (path `/`) and `aes_refresh` (path `/api/auth`), proxied same-origin via `apps/web/src/app/api/[...path]/route.ts`. Mobile and other clients: `Authorization: Bearer <access token>`, with the refresh token sent in the body to `/api/auth/refresh` |
| CSRF | Cookie-authenticated `POST/PUT/PATCH/DELETE` must send `X-Requested-With` (the web client sends `aes-web`); otherwise 403 `csrf` |
| Authorisation | Role guard per route (below), then object visibility via `load_project` / `load_elevation`. Objects the caller may not see return **404**, not 403, so their existence is not leaked. A role that may see an object but not change it gets 403 |
| Bodies | JSON (`application/json`), except uploads (`multipart/form-data`, field `file`) and snapshots (`PUT /api/elevation-versions/{id}/snapshot` raw PNG or `multipart/form-data`) |
| Validation errors | `422 {"error": {"code": "validation_error", "message": …, "details": {"fields": {"name": "message"}}}}` |
| Other errors | `{"error": {"code": "message", "details"}}`. Codes used include `unauthorized`, `forbidden`, `not_found`, `conflict`, `already_approved`, `structure_not_confirmed`, `measurements_required`, `incomplete_dimensions`, `quota_exceeded` / `subscription_inactive` (402), `file_too_large` (413), `unsupported_format`, `invalid_file`, `rate_limited` (429), `ai_unavailable` (503) |
| Status codes | 200 OK · 201 created · 202 accepted (job queued) · 204 deleted · 400 business-rule violation · 401 unauthenticated · 402 plan limit · 403 forbidden · 404 not found/not visible · 409 conflict · 413 too large · 422 invalid input · 429 rate limited · 503 external AI unavailable |
| Pagination | List endpoints that can grow take `page` (≥1) and `page_size` (≤100) and return `{"items", "total", "page", "page_size"}`. Paginated: projects, customers, notifications, admin users/jobs |
| Filtering / sorting | `GET /api/projects?q=&status=&customer_id=&building_type=&sort=-updated_at|name|created_at…` |
| Async & realtime | Long operations return **202** with a `GenerationJob`; clients can poll `GET /api/generation-jobs/{id}` or subscribe via SSE (`GET /api/realtime/jobs/stream`, `GET /api/realtime/notifications/stream`) or WebSocket (`WS /api/realtime/ws`) |
| Rate limits | Per-IP `SlidingWindow` with bounded LRU (`max_keys=10_000`) and periodic TTL cleanup (`60s`). Auth POSTs (except `/refresh`) default to 20/min, everything else 600/min. 429 includes `Retry-After` |
| Correlation & logging | Every request resolves or generates `X-Request-ID` (propagated via `contextvars` and echoed in `X-Request-ID` response headers) and emits single-line structured JSON logs (`timestamp`, `level`, `logger`, `message`, `request_id`, `method`, `path`, `status`, `duration_ms`). Audit events go to `activity_logs` |

## 2. Mapping to the specification

| Spec area | Implemented as |
| --- | --- |
| `/api/auth` | `/api/auth/*` |
| `/api/users` | own profile: `/api/auth/me`; management: `/api/admin/users` |
| `/api/customers` | `/api/customers/*` |
| `/api/projects` | `/api/projects/*`, `/api/dashboard` |
| `/api/uploads` | `/api/projects/{project_id}/uploads`, `/api/uploads/{input_id}/*`, `/api/floor-plans/{input_id}/*` |
| `/api/buildings`, `/api/structures` | `/api/projects/{project_id}/structure/*`, `/api/structure-versions/{version_id}/*` |
| `/api/elevations`, `/api/designs` | `/api/projects/{project_id}/elevations/*`, `/api/elevations/*`, `/api/elevation-versions/*` |
| `/api/materials` | `/api/materials/*` |
| `/api/comments` | `/api/projects/{project_id}/comments`, `/api/comments/{comment_id}/*` |
| `/api/approvals` | `POST /api/elevations/{elevation_id}/decision`, `GET /api/projects/{project_id}/approvals` |
| `/api/notifications` | `/api/notifications/*` |
| `/api/generation-jobs` | `/api/generation-jobs/*` (+ `/api/admin/jobs`) |
| Realtime streams | `/api/realtime/jobs/stream`, `/api/realtime/notifications/stream`, `WS /api/realtime/ws` |

## 3. Endpoints

Auth column: **public**; **signed-in** (any role, plus object visibility); **designer** (designer or admin role); **admin**.

### Health (1)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/health` | public | Executes `SELECT 1`; returns `{"status":"ok"}` |

### Auth (12)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | public | Designers self-register (201); sends verification email (returns `dev_token` in dev without SMTP) |
| POST | `/api/auth/login` | public | Sets cookies and returns `{user, access_token, refresh_token, expires_in}` |
| POST | `/api/auth/refresh` | public (refresh token) | Rotates the refresh token; reuse revokes all sessions |
| POST | `/api/auth/logout` | public | Revokes the presented refresh token, clears cookies |
| POST | `/api/auth/logout-all` | signed-in | Bumps `token_version`, revokes all refresh tokens |
| GET / PATCH | `/api/auth/me` | signed-in | Profile (+ plan usage for designers) / update name, phone, company |
| POST | `/api/auth/verify-email` · `/api/auth/resend-verification` | public · signed-in | Email address verification |
| POST | `/api/auth/forgot-password` · `/api/auth/reset-password` | public | Reset also activates invited customer accounts |
| POST | `/api/auth/change-password` | signed-in | Returns fresh tokens; other sessions are revoked |

### Dashboard, customers, projects (16)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/dashboard` | signed-in | Real counts, recent projects and activity (scoped to caller) |
| GET / POST | `/api/customers` | designer | Paginated, `q` search / create |
| GET / PATCH / DELETE | `/api/customers/{customer_id}` | designer | Delete refused (409) while customer has projects |
| GET | `/api/customers/{customer_id}/history` | designer | Projects and approval decisions |
| POST | `/api/customers/{customer_id}/invite` | designer | Creates or links portal account and emails an invitation |
| GET / POST | `/api/projects` | signed-in / designer | List (customers see only shared projects) / create (quota checked, 402; validates plot/building bounds) |
| GET / PATCH / DELETE | `/api/projects/{project_id}` | signed-in / designer / designer | `PATCH` enforces the same plot/building bound validation as `POST` |
| POST | `/api/projects/{project_id}/share` · `/unshare` | designer | Toggle customer access to the project |
| GET | `/api/projects/{project_id}/activity` | signed-in | Project audit trail |

### Building inputs & floor-plan calibration (11)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/api/projects/{project_id}/uploads` | designer | Multipart `file`, `kind` (`floor_plan`/`photo`/`model3d`), `view`, `front_edge`, `page_number`, `analyze`; validates magic bytes/mesh and queues analysis |
| GET | `/api/projects/{project_id}/uploads` | designer | Customers cannot list source files (403) |
| PATCH / DELETE | `/api/uploads/{input_id}` | designer | Update photo `view`, `front_edge`, `page_number`, `assigned_floor` + optional `reanalyze` / soft delete |
| GET | `/api/uploads/{input_id}/file` · `/overlay` | designer | Original file / detection overlay PNG |
| POST | `/api/uploads/{input_id}/reanalyze` | designer | 202 job; optional `front_edge`, `page_number` |
| GET | `/api/uploads/{input_id}/pdf-pages` · `/{page}` | designer | Multi-page PDF metadata / page PNG preview |
| POST | `/api/floor-plans/{input_id}/calibrate` | designer | Scale calibration (`two_point`, `drawing_scale`, `ocr_dimension`, `manual`); optional `apply_to_project` |
| PATCH | `/api/floor-plans/{input_id}/footprint` | designer | Save edited normalized `polygon_norm`, `courtyards_norm`, and `walls` |

### Structure (11)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/projects/{project_id}/structure` | signed-in | Current + version list; customers see only confirmed versions |
| GET | `/api/structure-versions/{version_id}` | signed-in | Geometry + measurements with provenance + `HomeScene` |
| GET | `/api/structure-versions/{version_id}/validation` | signed-in | `StructureValidationOut` dimensional consistency & evidence checks (`tolerance_m = 0.02`) |
| GET | `/api/structure-versions/{version_id}/home-scene` | signed-in | Canonical `HomeScene` JSON v1.0 (`DESIGNER_CONFIRMED`/`IMAGE_DERIVED`/`AI_INFERRED`/`USER_ENTERED`) |
| POST | `/api/projects/{project_id}/structure/analyze` | designer | 202 job; re-analyse inputs (`rebuild` optional) |
| POST | `/api/projects/{project_id}/structure/from-project` | designer | Draft from project dimensions |
| POST | `/api/projects/{project_id}/structure/versions` | designer | Save edited geometry as new version, optional `confirm` |
| POST | `/api/projects/{project_id}/structure/rebuild-3d` | designer | Build 3D model from analyzed inputs (`preserve_manual_edits`, `accept_preliminary`; 400 `incomplete_dimensions` if dims missing) |
| POST | `/api/projects/{project_id}/structure/restore/{version_id}` | designer | Restore an earlier structure version as a new draft |
| POST | `/api/structure-versions/{version_id}/confirm` | designer | 400 `measurements_required` with `details.missing` |
| POST | `/api/projects/{project_id}/structure/suggest-openings` | designer | Typical opening layout, marked `inferred` |

### Elevations, versions & AI Studio (29)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/elevations/recipe-catalog` · `/styles` · `/ai-status` | signed-in | Recipe library metadata / 13 architectural styles / Stability AI provider availability |
| POST | `/api/projects/{project_id}/elevations/generate` | designer | `{styles[], count, preferences, allow_preliminary}` → 202 job; 409 `structure_not_confirmed`; 402 quota |
| GET | `/api/projects/{project_id}/elevations` | signed-in | Customers see shared designs only |
| GET | `/api/elevations/compare?ids=a,b,…` | signed-in | 2–6 designs side-by-side |
| GET / PATCH / DELETE | `/api/elevations/{elevation_id}` | signed-in / designer / designer | Detail (versions, changes, structure) / rename / soft delete |
| POST | `/api/elevations/{elevation_id}/versions` | designer | New version (`design`, `change_summary`, `resolves_comment_id`); server runs `verify_design` |
| GET | `/api/elevations/{elevation_id}/home-scene` | signed-in | Canonical `HomeScene` JSON v1.0 combining structure and `ElevationDesign` |
| GET | `/api/elevations/{elevation_id}/schedule` | signed-in | Structured zone, material, element & dimension schedule JSON |
| POST | `/api/elevations/{elevation_id}/restore/{version_id}` | designer | Restore creates a new version |
| POST | `/api/elevations/{elevation_id}/share` · `/unshare` | designer | Toggle customer visibility for this design |
| POST | `/api/elevations/{elevation_id}/favorite` | signed-in | Toggle per-user favourite |
| POST | `/api/elevations/{elevation_id}/rebase` | designer | Explicit move to latest confirmed structure |
| POST | `/api/elevations/{elevation_id}/duplicate` · `/regenerate` | designer | Duplicate design on same structure / generate fresh non-repeating variant |
| POST | `/api/elevations/{elevation_id}/copilot` | designer | Offline `$0` deterministic AI Design Copilot (`prompt`, `current_design`, `facade_scope`, `budget`/`budget_tier`) |
| POST | `/api/elevations/{elevation_id}/style-transfer` | designer | Reference photo Style DNA extraction & catalog palette mapping (`image_data_url`, `intensity`) |
| POST | `/api/elevations/{elevation_id}/advisor` | designer | Smart Indian-Climate Facade Advisor (`facing_direction`, `climate_zone`) |
| POST | `/api/elevations/{elevation_id}/photoreal-render` | designer | 3D-locked photoreal render (`snapshot_data_url`, optional `depth_image_base64`, `normal_image_base64`, `lighting_mood`, `environment_preset`, `control_strength`) |
| GET | `/api/elevations/{elevation_id}/photoreal-renders` · `/{render_id}/{kind}` | signed-in | List renders / fetch `source`, `photoreal`, `depth`, or `normal` PNG |
| PUT / GET | `/api/elevation-versions/{version_id}/snapshot` | designer / signed-in | PNG rendered by the client |
| GET | `/api/elevation-versions/{version_id}/concept` | signed-in | Async Stability AI concept image (if rendered) |
| POST | `/api/elevation-versions/{version_id}/concept-render` | designer | 202 job; 503 `ai_unavailable` without `STABILITY_API_KEY` |

### Collaboration (11)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET / POST | `/api/projects/{project_id}/comments` | signed-in | `kind=modification_request` is customer-only and sets the design to *changes requested* |
| POST | `/api/comments/{comment_id}/resolve` | signed-in | Designer, or the customer who wrote it |
| DELETE | `/api/comments/{comment_id}` | signed-in | Own comments |
| POST | `/api/elevations/{elevation_id}/decision` | signed-in (customer) | `approved` / `rejected` on current version; 409 if another design is approved |
| POST | `/api/elevations/{elevation_id}/reopen` | signed-in (designer) | Reopens an approved/rejected design |
| GET | `/api/projects/{project_id}/approvals` | signed-in | Decision history |
| GET | `/api/notifications` · `/unread-count` | signed-in | Paginated, `unread=true` filter |
| POST | `/api/notifications/{notification_id}/read` · `/read-all` | signed-in | Mark read |

### Realtime streams (2 HTTP SSE + 1 WebSocket)
| Protocol / Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET (SSE) | `/api/realtime/jobs/stream` | designer | `text/event-stream` (`snapshot`, `job`, 15s keepalive); filters `project_id`, `job_id`, `poll_interval`, `max_events` |
| GET (SSE) | `/api/realtime/notifications/stream` | signed-in | `text/event-stream` (`snapshot`, `notification`, `unread_count`, 15s keepalive); `unread_only` filter |
| WS | `/api/realtime/ws` | signed-in | Accepts Bearer header, `?token=`, or `aes_access` cookie; pushes `connected`, `notification`, and `job` frames; handles `ping` and `subscribe` (`project_id`) |

### Jobs, materials, export, support (11)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/generation-jobs` · `/{job_id}` | designer | Own projects' jobs (admins: all) |
| POST | `/api/generation-jobs/{job_id}/cancel` · `/retry` | designer | Cancel queued job or retry failed job |
| GET | `/api/materials` · `/categories` | signed-in | `include_inactive=true` includes deactivated materials (admin library) |
| POST / PUT | `/api/materials` · `/{material_id}` | admin | Create or update material definition |
| GET | `/api/projects/{project_id}/export/pdf?elevation_ids=` | signed-in | Customers only when `allow_customer_downloads`; includes concept disclaimer |
| POST / GET | `/api/issues` · `/api/issues/mine` | signed-in | Support issue reports |

### Administration (12)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/stats` | admin | Platform totals & job counts |
| GET / PATCH | `/api/admin/users` · `/api/admin/users/{user_id}` | admin | Role, active, plan, limit override, subscription status |
| GET | `/api/admin/projects` · `/jobs` · `/subscriptions` · `/activity` | admin | Projects metadata, job queue, subscriptions, audit log |
| GET / POST / PUT | `/api/admin/plans` · `/api/admin/plans/{plan_id}` | admin | Subscription plan definitions |
| GET / PATCH | `/api/admin/issues` · `/api/admin/issues/{issue_id}` | admin | Review and update support reports |

**Total: 116 HTTP operations (across 101 OpenAPI paths) + 1 WebSocket endpoint (`WS /api/realtime/ws`) = 117 API endpoints.**

## 4. Key payloads

* **`StructureGeometry`** (`backend/app/schemas/geometry.py`, mirrored in `packages/shared/src/types.ts`):
  * Top-level fields: `units` (`"m"`), `width`, `depth`, `plinth_height`, `wall_thickness`, `floors[{index, height, label, elevation, footprint_polygon, verification_status, plan_verified, source_input_id}]`, `roof{type, pitch_deg, overhang, parapet_height}`, `footprint_polygon`, `raw_footprint_polygon`, `courtyards`, `walls[]`, `openings[]`, `balconies[]`, `pillars[]`, `porches[]`, `staircase`, `provenance`, `dimension_meta`, `scale_calibrated`, `width_known`, `depth_known`, `site_width`, `site_depth`, `site_width_known`, `site_depth_known`, `blueprint_specs`, `has_3d_model`, `preliminary`, `validation_status`.
  * Validation: openings must lie within their facade and floor.
* **`ElevationDesign`**: `schema_version`, `style`, `variant_seed`, `zones{11 zones → material code}`, `facade_zones{facade → zone → material}`, `palette{zone → hex}`, `elements[{id, type, facade, x, width, y, height, depth, material, color, rotation_deg, locked, visible, modular params}]`, `balcony_style`, `roof_override`, `parapet_config`, `lighting{facade_uplights, cove_lighting, color_temperature_k, intensity}`, `budget` (`budget | standard | premium | luxury`), `rationale`.
* **`HomeScene` (v1.0)** (`backend/app/schemas/home_scene.py`, `packages/shared/src/home-scene.ts`): canonical structure + optional elevation representation consumed identically by web Three.js (`apps/web`) and mobile `expo-gl` (`apps/mobile`).
* **`CopilotRequest` / `PhotorealRenderRequest`**:
  * `CopilotRequest` accepts `budget` or `budget_tier` (`AliasChoices("budget", "budget_tier")`, normalizing `"economy"` → `"budget"`).
  * `PhotorealRenderRequest` accepts `snapshot_data_url`, `lighting_mood`, `environment_preset`, `control_strength`, `custom_notes`, plus optional `depth_image_base64` and `normal_image_base64` conditioning PNGs.
* **`GenerationJob`**: `id`, `project_id`, `kind`, `status`, `progress` (0–1), `attempts`, `params`, `result`, `error`, timestamps.
