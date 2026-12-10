# Database design

Engine: **PostgreSQL** in production, **SQLite** (WAL, foreign keys on) for local development and tests. Models live in `backend/app/models/__init__.py` and the migration in `backend/alembic/versions/0001_initial_schema.py`. `alembic check` against a freshly migrated database reports **no drift** between models and migration. The PostgreSQL DDL was generated offline (`alembic upgrade head --sql`); it has not been applied to a live PostgreSQL server in this environment.

## Conventions

* **Primary keys:** UUID strings (`VARCHAR(36)`), generated in the application, so they are portable and safe to expose. `roles.id` is a small integer.
* **Timestamps:** `created_at` and `updated_at` (UTC, set by the app) on mutable tables; append-only tables have only `created_at`.
* **Soft deletion:** `deleted_at` (indexed) on `users`, `customers`, `projects`, `building_inputs`, `elevations` and `comments`. Every query filters `deleted_at IS NULL`. Children of hard-deleted rows cascade.
* **Naming:** deterministic constraint names (`pk_`, `fk_`, `uq_`, `ix_`, `ck_`) so migrations are stable across databases.
* **JSON** columns hold versioned documents validated by Pydantic before writing: `structure_versions.geometry` (`StructureGeometry`), `elevation_versions.design` (`ElevationDesign`), `building_inputs.analysis`, job `params`/`result`, diffs and audit details.
* **Circular references** (`building_structures.current_version_id ↔ structure_versions`, `elevations.current_version_id ↔ elevation_versions`) are added as separate `ALTER TABLE` foreign keys after table creation (`use_alter`).

## Entity–relationship overview

```
roles 1─* users 1─1 subscriptions *─1 plans
           │ 1
           ├─* auth_tokens
           ├─* customers (designer_id) ── user_id ─▶ users (customer portal account, optional)
           │      │ 1
           ├─* projects (designer_id) *─1 customers
           │      │ 1
           │      ├─* building_inputs
           │      ├─1 building_structures 1─* structure_versions 1─* building_measurements
           │      │                                    │ 1
           │      ├─* elevations (structure_version_id)┘
           │      │      ├─* elevation_versions
           │      │      ├─* design_changes (from/to version, resolves_comment_id)
           │      │      ├─* favorites (user_id)
           │      │      └─* approvals (elevation_version_id)
           │      ├─* comments (elevation_id?, elevation_version_id?)
           │      ├─* generation_jobs
           │      ├─* notifications (user_id)
           │      └─* activity_logs (actor_id)
materials (referenced by code inside design JSON)      issue_reports (reporter_id, project_id?)
```

## Tables

The spec required 18 entities, and all exist. Four supporting tables are added: `auth_tokens`, `plans`, `favorites` and `issue_reports`.

| Table | Purpose | Key columns & constraints | Indexes |
| --- | --- | --- | --- |
| `roles` | designer, customer, admin | `name` UNIQUE | — |
| `users` | all accounts | `email` UNIQUE; `role_id` FK; `password_hash` nullable (invited, not yet activated); `token_version` (invalidates JWTs); soft delete | email (unique), role_id, deleted_at |
| `auth_tokens` | refresh / verify_email / reset_password / invite | `token_hash` (SHA-256) UNIQUE; `expires_at`, `used_at`; FK user ON DELETE CASCADE | user_id |
| `plans` | subscription plans | `code` UNIQUE; monthly generation limit, max projects, price | — |
| `subscriptions` | a user's plan | `user_id` UNIQUE (one per user) ON DELETE CASCADE; `plan_id` FK; status; `generation_limit_override`; `current_period_start` | plan_id |
| `customers` | a designer's clients | `designer_id` FK; `user_id` FK → portal account (nullable); UNIQUE(`designer_id`, `email`); soft delete | designer_id, user_id, deleted_at |
| `projects` | house projects | `designer_id`, `customer_id` FKs; dimensions; `status`; `shared_with_customer_at`; `allow_customer_downloads`; CHECK `floors BETWEEN 1 AND 60`; soft delete | (designer_id, status), designer_id, customer_id, deleted_at |
| `building_inputs` | uploaded plans/photos/models | `kind`, `view`, `file_format`, `size_bytes`, `sha256`; `storage_key` UNIQUE; `status`; `analysis` JSON; FK project CASCADE; soft delete | project_id, deleted_at |
| `building_structures` | one per project | `project_id` UNIQUE CASCADE; `current_version_id` FK (use_alter) | — |
| `structure_versions` | versioned geometry | UNIQUE(`structure_id`, `version_number`); `status` draft/confirmed; `source`; `geometry` JSON; `confirmed_at`/`confirmed_by` | structure_id |
| `building_measurements` | per-value provenance | UNIQUE(`structure_version_id`, `key`); value, unit, `provenance`, `confidence`, `source_input_id` FK SET NULL, note | structure_version_id |
| `materials` | material library | `code` UNIQUE; category; colour, roughness, metalness, opacity, texture, scale, cost tier, `is_active` | category |
| `elevations` | design concepts | `project_id` CASCADE; `structure_version_id` FK (the structure it is bound to); `generation_job_id` SET NULL; `style`, `status`; `current_version_id` (use_alter); `shared_at`; soft delete | (project_id, status), project_id, structure_version_id, deleted_at |
| `elevation_versions` | immutable design snapshots | UNIQUE(`elevation_id`, `version_number`); `design` JSON; `change_summary`; `snapshot_key`, `concept_image_key` | elevation_id |
| `design_changes` | version-to-version diffs | `from_version_id` SET NULL, `to_version_id` CASCADE; `diff` JSON; `resolves_comment_id` SET NULL | elevation_id |
| `favorites` | per-user favourites | UNIQUE(`user_id`, `elevation_id`) | user_id, elevation_id |
| `comments` | comments & modification requests | `kind` comment/modification_request; `status` open/resolved; optional elevation/version; soft delete | project_id, elevation_id, deleted_at |
| `approvals` | customer decisions | `elevation_version_id` (the exact version decided on); `decision` approved/rejected; note | elevation_id |
| `notifications` | in-app notifications | `user_id` CASCADE; type, title, body, link; `read_at` | (user_id, read_at), created_at |
| `generation_jobs` | background work | `kind`, `status`, `params`/`result` JSON, `progress`, `attempts`, timings | (status, created_at), project_id, requested_by |
| `activity_logs` | audit trail | `actor_id` SET NULL, `project_id` CASCADE; action, entity, `details` JSON, `ip_address` | actor_id, project_id, created_at |
| `issue_reports` | support reports | reporter, optional project, status, admin note | reporter_id |

## Integrity rules enforced in code (not as DB constraints)

* **Confirmed structure versions are immutable.** Edits create a new version, and `services/structure.py` refuses to modify a confirmed one.
* **Only one approved elevation per project.** Approving a design is rejected while another design in the project is approved, until the designer reopens it.
* **Design versions must satisfy their structure** (`verify_design`): elements stay inside facades and opaque elements never cover confirmed openings.
* **Status values** (`project.status`, `elevation.status`, `job.status`, etc.) are validated by Pydantic `Literal` types and service logic rather than DB enums, which keeps migrations portable.

## Seed data (`python -m app.seed`)

* **Always (idempotent):**
  * roles
  * plans: free 10 generations / 3 projects; pro 200 / 50; studio 2000 / 1000
  * 41 materials in 10 categories
* **`--demo` (refused in production unless `ALLOW_DEMO_SEED` is set):** admin, designer (Pro plan) and customer accounts, plus a linked customer record.
* **`--create-admin EMAIL "Name"`:** creates or promotes an administrator. The password comes from the `ADMIN_PASSWORD` environment variable, never from the command line.

## Backups

See [SECURITY.md](SECURITY.md#backups-recommended-operations): nightly `pg_dump` or managed PITR with ≥30 days retention, the storage volume backed up from the same point in time, and quarterly restore drills.
