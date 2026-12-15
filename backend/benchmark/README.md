# Real-House Photo Accuracy Benchmark

Measure how accurately AI Elevation Studio estimates building width, height, floor count, and window/door counts on real front-elevation photographs.

## 1. Taking Good Test Photos
- Photograph the **front facade straight-on in even daylight** (from across the street if possible) so the full width and roof parapet are visible.
- Keep the camera level and avoid heavy trees, poles, or harsh diagonal angles when capturing baseline photos.
- Do **not** include people, faces, vehicle license plates, or owner names/house numbers in personal photos.

## 2. Measuring Ground Truth
Using a measuring tape or laser distance meter, record the building's true dimensions:
- `photo_file`: Filename inside `backend/benchmark/photos/` (e.g., `house_01.jpg`)
- `true_width_m`: Measured front wall width in metres (e.g., `10.4`)
- `true_height_m`: Measured total facade height from ground/plinth base to top of roof parapet in metres (e.g., `6.8`)
- `floors`: Number of above-ground storeys (`1` for G, `2` for G+1, `3` for G+2, etc.)
- `windows`: Count of visible front-facade windows
- `doors`: Count of visible exterior main doors on the front facade
- `notes`: Optional short description (e.g., `"sunny morning slight gate"`)

## 3. Running the Benchmark
1. Place `.jpg`, `.jpeg`, or `.png` photos inside `backend/benchmark/photos/` (gitignored).
2. Add one row per photo to `backend/benchmark/ground_truth.csv`.
3. From `backend/`, run:
   ```bash
   python benchmark/run_benchmark.py
   ```
4. Inspect the printed summary table and the detailed per-photo CSV report saved inside `backend/benchmark/reports/` (gitignored).
