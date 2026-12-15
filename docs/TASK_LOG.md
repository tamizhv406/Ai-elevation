# Task Log

- Added `ScaleReference` (`facade_width`, `building_height`, `door_height`, `floor_height`) and `compute_px_per_m` to backend photo analysis with an honest 2.1 m standard-door fallback, tilt/blur confidence penalty, error hints, and a hard `depth_m: None` guard.
- Extended `/api/uploads/{id}/photo-detections` and `/api/uploads/{id}/photo-corrections` with bounds/scale validation, designer-only RBAC, provenance-prioritized measurements (`user_confirmed > measured > inferred`), and automatic overlay re-rendering.
- Built the Web "Tell me one real size" instant recalculator with Confidence & Depth guard controls and added the Mobile `PhotoBoxEditor` screen widget with type chips, 5 cm box steppers, and scale calibration.
- Added the `backend/benchmark/` real-house photo accuracy benchmark harness (`README.md`, empty `ground_truth.csv`, gitignored `photos/` and `reports/`).
- Implemented `backend/benchmark/run_benchmark.py` evaluating Mode A (`with_reference`) and Mode B (`assumed_door`) metrics (MAPE, floor exact match, window/door precision & recall, warning counts).
- Added `backend/tests/test_benchmark.py` verifying empty-folder exit safety and CSV/summary generation on two generated synthetic facades.
- Built pure mobile facade editing and 50-step undo/redo helpers (`facade-edit.ts`, `history.ts`) with Node unit tests verifying bounds, window collision rejection, and 5 cm/10 cm snapping.
- Added the `react-native-svg` 2D facade editor with 44 pt touch targets and 1x–3x pinch/pan plus the `FacadeElementSheet` arrow/resize/variant controls and illegal-move alerts.
- Wired the designer-only `Edit` tab, grouped 29-symbol `+ Add` picker, `Save` version, and `3D preview` into `apps/mobile/src/app/elevation/[id].tsx`.
- Added the backend `zones` registry (`ground_floor`, `entrance`, `windows`, `balcony`, `parapet`, `roof`, `columns`), 28 curated Indian options in `zone_options.json`, and `GET /elevations/zone-options`, `POST /elevations/{id}/apply-zone`, and `POST /elevations/mix` endpoints enforcing immutable versioning and collision reporting.
- Built the Web `Customize` tab (zone chips, option carousel, live 3D preview, Apply/Undo) and `Mix with another design` modal with Before/After comparison and dropped-element warnings.
- Added the mobile `Customize` zone bottom sheet in `FacadeEditWorkbench` for designers (`apps/mobile`).
- Expanded the elevation recipe catalog to 2,160 unique verified recipes across 4 JSON style packs and added modular `window_style`, `parapet_style`, `column_style`, and `entrance_style` dimensions with `rank_recipes` scoring.
- Added `design_feedback` and `design_templates` tables via a new Alembic migration along with `POST /elevations/{id}/feedback`, `POST /elevations/{id}/save-as-template`, `GET /templates`, and cross-size `POST /projects/{pid}/apply-template/{tid}`.
- Wired preference filters, `Best match` sorting, Like/Dislike voting, and `Save as my template` / `My templates` into both Web (`gallery.tsx`, `workspace.tsx`) and Mobile (`project/[id].tsx`, `elevation/[id].tsx`).
- Added an optional Gemini/Anthropic Tamil, Tanglish, and English strict-JSON `DesignIntent` parser (`llm_intent.py`) with server allow-list validation, 50/day per-user quota tracking, and automatic deterministic rules fallback.
- Integrated `POST /elevations/{id}/copilot/parse` and `confirmed_intent` into `run_design_copilot` so 3D geometry and opening-clearance placement stay 100% deterministic.
- Built the "I understood:" editable chips card, clarifying-question quick answers, and `AI Intent` / `Studio AI · Instant` source badges in both Web (`copilot-bar.tsx`) and Mobile (`elevation/[id].tsx`).
