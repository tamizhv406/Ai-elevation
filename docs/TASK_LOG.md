# Task Log

- Added `ScaleReference` (`facade_width`, `building_height`, `door_height`, `floor_height`) and `compute_px_per_m` to backend photo analysis with an honest 2.1 m standard-door fallback, tilt/blur confidence penalty, error hints, and a hard `depth_m: None` guard.
- Extended `/api/uploads/{id}/photo-detections` and `/api/uploads/{id}/photo-corrections` with bounds/scale validation, designer-only RBAC, provenance-prioritized measurements (`user_confirmed > measured > inferred`), and automatic overlay re-rendering.
- Built the Web "Tell me one real size" instant recalculator with Confidence & Depth guard controls and added the Mobile `PhotoBoxEditor` screen widget with type chips, 5 cm box steppers, and scale calibration.
- Added the `backend/benchmark/` real-house photo accuracy benchmark harness (`README.md`, empty `ground_truth.csv`, gitignored `photos/` and `reports/`).
- Implemented `backend/benchmark/run_benchmark.py` evaluating Mode A (`with_reference`) and Mode B (`assumed_door`) metrics (MAPE, floor exact match, window/door precision & recall, warning counts).
- Added `backend/tests/test_benchmark.py` verifying empty-folder exit safety and CSV/summary generation on two generated synthetic facades.
