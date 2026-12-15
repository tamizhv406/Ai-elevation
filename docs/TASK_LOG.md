# Task Log

- Added `ScaleReference` (`facade_width`, `building_height`, `door_height`, `floor_height`) and `compute_px_per_m` to backend photo analysis with an honest 2.1 m standard-door fallback, tilt/blur confidence penalty, error hints, and a hard `depth_m: None` guard.
- Extended `/api/uploads/{id}/photo-detections` and `/api/uploads/{id}/photo-corrections` with bounds/scale validation, designer-only RBAC, provenance-prioritized measurements (`user_confirmed > measured > inferred`), and automatic overlay re-rendering.
- Built the Web "Tell me one real size" instant recalculator with Confidence & Depth guard controls and added the Mobile `PhotoBoxEditor` screen widget with type chips, 5 cm box steppers, and scale calibration.
