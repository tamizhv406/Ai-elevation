# Real-House & Public-Dataset Photo Accuracy Benchmark

Measure how accurately AI Elevation Studio detects windows/doors/floors and estimates metric width & height on front-elevation photographs.

> **Important Honesty Rule:**
> *Public photos give detection numbers only. Width and height accuracy may be quoted ONLY from houses I measured myself, and only with the number of houses used, for example "error X% on 10 houses".*

---

## 1. Public Facade Dataset Setup (`--mode counts`)

You can benchmark window & door detection on a **locally downloaded** public dataset without manual tape measurements:

- **Recommended Dataset:** **CMP Facade Database** (Center for Machine Perception, CTU Prague — Radim Tyleček & Radim Šára, *"Spatial Pattern Templates for Recognition of Objects with Regular Structure"*, GCPR 2013).
  - **License:** Creative Commons Attribution-ShareAlike (**CC BY-SA**) — non-commercial / academic attribution applies; **never commit dataset images into git** (`photos/` is gitignored).
  - **Annotations available:** Original `<name>.jpg` + `<name>.xml` bounding boxes and/or 8-bit indexed `<name>.png` label maps across 12 classes (`background`, `facade`, `molding`, `cornice`, `pillar`, `window`, `door`, `sill`, `blind`, `balcony`, `shop`, `deco`).
  - **What is missing:** CMP Facade has **no metric `width_m` / `height_m`** and **no `floors` count** field. Our importer leaves `true_width_m`, `true_height_m`, and `floors` empty (never guessed!).
- **How to import locally:**
  1. Download and extract CMP Facade (`CMP_facade_DB_base` or `extended`) to any local folder outside git, e.g. `C:\datasets\cmp_base\`.
  2. From `backend/`, run:
     ```bash
     python benchmark/import_public_dataset.py --dataset-dir "C:\datasets\cmp_base"
     ```
     This copies matching `.jpg` files into `backend/benchmark/photos/` (gitignored) and writes rows into `backend/benchmark/ground_truth.csv` with `notes="public_dataset"`.
  3. Run detection-only evaluation (`--mode counts`):
     ```bash
     python benchmark/run_benchmark.py --mode counts
     ```

---

## 2. Personal Measured Houses Setup (`--mode metric`)

To measure true metric width and height accuracy, collect **8–10 residential houses** that you measured yourself:

1. **Photograph straight-on in even daylight** (from across the street if possible) so the full front width and roof parapet top are clearly visible.
2. Keep the camera level and avoid heavy trees, poles, or extreme diagonal angles.
3. Do **not** include people, faces, vehicle number plates, or owner names/house numbers in personal photos.
4. Measure with a tape measure or laser distance meter:
   - `photo_file`: Filename inside `backend/benchmark/photos/` (e.g., `house_01.jpg`)
   - `true_width_m`: Measured front wall width in metres (e.g., `10.4`)
   - `true_height_m`: Measured total height from plinth base to parapet top in metres (e.g., `6.8`)
   - `floors`: Number of above-ground storeys (`1` for G, `2` for G+1, `3` for G+2, etc.)
   - `windows`: Count of visible front-facade windows
   - `doors`: Count of visible exterior main doors on the front facade
   - `notes`: Optional label (e.g., `"sunny morning"` — never set `"public_dataset"` for your own measured houses)

---

## 3. Running Both Benchmark Modes

From `backend/`:

- **Detection counts only** (works on public datasets + own houses; never computes or prints width/height error):
  ```bash
  python benchmark/run_benchmark.py --mode counts
  ```
- **Full metric + counts accuracy** (runs Mode A `with_reference` and Mode B `assumed_door`; skips rows missing `true_width_m` or `true_height_m` and prints the skipped count):
  ```bash
  python benchmark/run_benchmark.py --mode metric
  ```

`Public Dataset` (`notes == "public_dataset"`) and `Own Measured Houses` (`notes != "public_dataset"`) are always printed in **separate tables** and saved to gitignored CSV files under `backend/benchmark/reports/`.
