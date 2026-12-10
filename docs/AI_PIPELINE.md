# AI and 3D processing pipeline

This document describes what the analysis and generation pipeline does, how accurate it is, and where it stops. "AI" here covers classical computer vision (OpenCV), deterministic geometry-aware design rules and an optional external image-generation model. **No trained ML model is bundled with the application.** Where this differs from the specification's wording ("image segmentation", "AI image generation"), it is stated explicitly.

## 1. Pipeline at a glance

```
upload ─▶ validate ─▶ store privately ─▶ enqueue structure_analysis job
                                              │
               ┌──────────────────────────────┼──────────────────────────────┐
               ▼                              ▼                              ▼
     floor plan (PDF/JPG/PNG)        photo (JPG/PNG, per side)      3D model (GLB/glTF/OBJ/STL)
     floorplan.py                    photo.py                       model3d.py
     outline · aspect · front gaps   facade extent · opening rects   world bounding box · units
               └──────────────────────────────┼──────────────────────────────┘
                                              ▼
                          candidates {key, value, provenance, confidence, source}
                                              ▼
                       merge by provenance priority (services/structure.py)
                user_confirmed > model_import > measured > inferred
                                              ▼
                 automatic DRAFT StructureGeometry (+ warnings, missing list)
                                              ▼
                 designer review screen (edit, confirm, suggest openings)
                                              ▼
                    CONFIRMED structure version (immutable)
                                              ▼
     elevation_batch job: elevation_engine.generate_batch(styles × variants)
                                              ▼
           verify_design (no opaque element over an opening, inside facades)
                                              ▼
       ElevationDesign versions ──▶ 3D render (web/mobile) ──▶ snapshot PNG
                                              ▼ (optional, needs STABILITY_API_KEY)
                        concept_render job: structure-conditioned image → "concept preview"
```

## 2. Input analysis

### 2.1 Floor plans (`services/analysis/floorplan.py`)
* **Pre-processing:** PDFs are rasterised (first page) with pdfium; images are converted to greyscale, resized to ≤1600 px, blurred and binarised with Otsu thresholding. A morphological opening keeps thick wall strokes (dropping text, hatching and furniture lines), then a closing joins wall segments.
* **Outline:** the largest closed region gives the building outline, its rectangularity and its pixel aspect ratio.
* **Scale:** a drawing has no reliable scale without reading dimension text. If the designer entered the front width, depth = width × aspect ratio (provenance **inferred**). Without the front width, no metric value is produced.
* **Openings:** gaps along the front wall are reported as candidate opening positions (x and width only; plans carry no heights). The front edge defaults to the bottom of the drawing and can be changed (`front_edge`).
* **Output:** findings, warnings, an approximate room count (informational) and a detection overlay PNG.
* **Cannot do:** OCR of dimensions, door/window symbol recognition, staircase or balcony detection, multi-page PDFs, curved or highly irregular outlines.

### 2.2 Photographs (`services/analysis/photo.py`)
* **Detection:** edge and contour detection find rectangular, window-like regions inside the facade extent. Regions are grouped into horizontal bands to estimate the floor count.
* **Positions** are expressed as fractions of the detected facade width (`x_frac`, `width_frac`).
* **Scale:** metric values appear only when a known facade width is supplied, and even then they are **inferred**. There is no perspective rectification, so oblique photos distort positions.
* **Cannot do:** separate doors from windows reliably, detect roofs, balconies or materials, or handle trees, cars and occlusions robustly.

### 2.3 3D models (`services/analysis/model3d.py`)
* **glTF/GLB:** accessor min/max of POSITION, transformed through the node hierarchy of the default scene. Metres, +Y up (per the glTF spec) → **model_import** width, depth and height.
* **OBJ** (+Y assumed) and **STL** (+Z assumed, binary or ASCII) are unitless. When the extents look like millimetres or centimetres they are converted and marked **inferred**, so the designer confirms the unit.
* Floor count is estimated from the height (inferred).
* **Not used:** the mesh itself is not imported into the editable model and not displayed. Only overall dimensions are taken; openings are not extracted from meshes.
* **CAD formats** (DWG, DXF, IFC, SKP, RVT, FBX, 3DS, MAX, BLEND, 3DM) are refused with an explanation. No conversion pipeline exists yet.

## 3. Structure assembly and review (`services/structure.py`)

* Candidates from all inputs and the project form are merged by provenance priority. Higher-confidence sources win, and **user-confirmed values are never overwritten by analysis**.
* Re-running analysis refreshes only automatic drafts (source `analysis`/`project_fields`). Designer-edited drafts and confirmed versions are never touched, and openings added by hand are preserved.
* **Confirmation gate:** width, depth and floor height must be `user_confirmed`, `measured` or `model_import`. Otherwise the API returns 400 `measurements_required` listing what is missing. This implements "when source information is insufficient, request additional measurements or designer confirmation".
* **Suggest openings** proposes a typical door/window layout, marked **inferred**, for designers starting from dimensions only.
* **Not supported:** staircase location (the field exists in the schema but nothing sets it). Balconies and roof type are entered manually, never detected.

## 4. Elevation generation (`services/elevation_engine.py`)

The core generator is **deterministic and rule-based**, not a generative neural network. It is geometry-aware by construction:

1. **Opening rectangles:** for each facade and floor, compute the confirmed opening rectangles in facade coordinates.
2. **Free wall strips:** compute the wall areas between and around openings.
3. **Style definition:** each of the 13 styles defines its material palettes, facade treatments and default budget/balcony choices. Six named architectural languages provide different composition archetypes.
   * candidate palettes per zone (11 zones: primary/secondary walls, accent, plinth, parapet, frames, glass, railing, roof, door, trim)
   * fixed zones and treatments: fins, louvres, cladding panels, box frames, jaali screens, chajjas, pilasters, cornices and bands, pergola
   * balcony railing type, budget tier and lighting
4. **Recipe library:** 512 stable recipes combine style, composition language, material palette, facade treatment, balcony, budget and lighting. Each recipe produces an editable parameterized design, not a pre-rendered image. The library is not a promise that every recipe fits every building.
5. **Variants:** a recipe produces a reproducible design (same recipe + same confirmed geometry + same preferences → same design).
6. **Placement:** opaque elements (`cladding_panel`, `pilaster`, `band`) are placed only inside free strips. See-through elements (fins, louvres, jaali, frames) may sit in front of openings.
7. **Preferences** (budget, balcony treatment, facade treatment, lighting, preferred materials per zone, notes) override recipe defaults.
8. **Verification and no-repeat rule:** `verify_design` checks every generated *and every user-saved* version. Elements must lie within facades and height limits, materials must exist, and opaque elements must not cover confirmed openings. Generation fingerprints visible design properties and excludes exact matches already saved in the project; similar candidates in a batch are rejected. If too few valid unique candidates remain, the job reports the actual count rather than padding with duplicates. The web workspace runs the same check client-side (`checkDesign`) for instant feedback.

**Guarantee:** generated and edited designs keep the confirmed dimensions, floor count and openings. Structural change is possible only by confirming a new structure version and explicitly rebasing a design onto it.

**Trade-off:** the 512 recipes are combinations of the hand-authored style, material and element vocabulary; they are not 512 trained-AI models or 512 image files. This deterministic engine cannot invent arbitrary architectural forms from reference photos. A building with restrictive geometry or fixed preferences may yield fewer unique options.

## 5. Optional photoreal concept rendering (`services/image_provider.py`)

* **Provider & endpoint:** Stability AI REST API v2beta — *Control: Structure* (`POST https://api.stability.ai/v2beta/stable-image/control/structure`, overridable via `STABILITY_API_URL`).
* **Flow:**
  1. The client renders the actual parametric 3D model and uploads a PNG snapshot (`PUT /api/elevation-versions/{id}/snapshot`, PNG ≤ 15 MB).
  2. `POST /api/elevation-versions/{id}/concept-render` verifies `STABILITY_API_KEY` and a saved snapshot (`400 no_snapshot`), checks the user's monthly generation quota, and enqueues a `concept_render` background job.
  3. The worker builds a style/material prompt (`build_prompt`) and posts the snapshot with `control_strength=0.85` and `output_format=png` (`120 s` timeout) so edges and massing are preserved while surfaces are restyled.
* **Result handling:** Stored privately as `concept_image_key` on the `ElevationVersion` and always labelled **"AI concept preview — illustrative only"**. It is a static image, never presented as an editable 3D model or construction document.
* **API requirements & key handling:** `STABILITY_API_KEY` lives strictly on the server (never shipped to web/mobile clients). Without it, `GET /api/elevations/ai-status` reports `{"available": false}`, the UI explains that it is not configured, and `concept-render` returns `503 ai_unavailable`. No placeholder image is ever substituted.
* **Operating costs:**
  * **Core elevation generation (`elevation_batch`):** **$0 external API cost** — runs deterministically on the backend CPU and produces editable `ElevationDesign` JSON.
  * **Optional photoreal previews (`concept_render`):** Stability AI charges **5 credits per successful generation** (~**$0.05 USD/image** at Stability AI's $0.01/credit base rate; failed calls are not charged). Per-user spend is bounded by each subscription plan's `monthly_generation_limit` (or admin `generation_limit_override`).
* **Verification status:** Prompt building, HTTP error/response handling, job failure/retry, and `503 ai_unavailable` are verified by mocked tests (`test_engine.py`); **live Stability AI generation has not been exercised** because no `STABILITY_API_KEY` is configured in this environment.

## 6. 3D processing

* **Model representation:** parametric `StructureGeometry` plus `ElevationDesign`, turned into geometry by `packages/shared/src/model.ts` → `buildScene()`, which produces a list of boxes and triangle meshes with material codes, zones and lights.
  * Walls are facade rectangles minus opening rectangles (`subtractRects`), giving real holes.
  * The model also covers floor slabs, plinth and roofs (flat/parapet, gable, hip, shed), balconies with four railing types, frames, glass and doors, and the design elements.
* **Rendering:**
  * Web: three.js via R3F/Drei, with static geometry merged per material, selectable elements and PNG capture up to 3×.
  * Mobile: three.js directly on expo-gl.
  * Both use identical procedural textures (`generateTexture`), so no texture downloads are needed.
* **Geometry preservation tests:**
  * `packages/shared/test/model.test.ts` checks that walls never overlap opening rectangles, that subtraction conserves area, and that bounds and roofs are correct.
  * Backend `test_engine.py` checks that every style respects the structure and that no opaque element covers an opening.
* **Blender:** not used. A future CAD/mesh pipeline could run Blender headless (or IfcOpenShell for IFC) in the worker to convert formats to glTF and extract openings.

## 7. Technical risks: reconstructing 3D from 2D plans and photographs

| # | Risk | Impact | Current mitigation | Residual risk / next step |
| --- | --- | --- | --- | --- |
| R1 | **Plans have no machine-readable scale** (dimension text, scale bars) | Depth and positions are wrong if the scale is guessed | Metric values only when the front width is known; marked `inferred`; confirmation gate | Add OCR of dimension strings and scale-bar detection; cross-check with the project form |
| R2 | **Drawing variety**: hand sketches, scans, hatching, furniture, annotations, multi-page PDFs | Outline or opening detection fails or picks the wrong region | Overlay shown to the designer; warnings; manual editing always available; first PDF page only | A trained wall/opening segmentation model (e.g. on CubiCasa5k-style data) behind the same candidate interface; page picker |
| R3 | **Front-edge ambiguity** in plans | Openings assigned to the wrong facade | Explicit `front_edge` selector | Detect the entrance/door swing; north arrow |
| R4 | **Photo perspective and lens distortion** | Opening positions and floor bands skewed; heights unreliable | Fractions instead of metres; no metric output without calibration; everything `inferred` | Vanishing-point rectification; reference-object calibration; multi-photo consistency checks |
| R5 | **Occlusion and clutter in photos** (trees, vehicles, shadows, grilles) | Missed or false openings | Designer review; suggestions are candidates only | Learned facade parsing / instance segmentation; let the designer mark the facade quad |
| R6 | **Plans and photos disagree** | Conflicting values | Provenance priority picks one value and records sources; the review shows where values came from | Show conflicts side by side and require an explicit choice |
| R7 | **Non-rectangular footprints** (L/U shapes, setbacks, multiple volumes) | The rectangular parametric model cannot represent them; the outline is reduced to a bounding rectangle | Rectangularity reported; warning when low | Extend `StructureGeometry` to polygon footprints with per-floor setbacks (major schema + scene builder change) |
| R8 | **Mixed-height floors, split levels, sloped sites** | Floor bases and openings misplaced | Per-floor heights and plinth height editable | Per-facade ground levels; terrain |
| R9 | **3D model units and axes** (OBJ/STL unitless, Z-up vs Y-up) | Scale off by 1000× or axes swapped | Unit heuristics marked `inferred`; axis conventions documented | Unit/axis selector at upload; preview of the imported bounding box |
| R10 | **Imported meshes not used as geometry** | A detailed existing model is reduced to a box | Documented limitation | Mesh import with plane segmentation to extract walls and openings, or display the imported mesh alongside the parametric model |
| R11 | **CAD formats** not supported | Designers must export manually | Clear refusal message with export instructions | Worker-side conversion (IfcOpenShell for IFC; ODA/Blender for DWG/SKP) with tests per format |
| R12 | **Users over-trust automated values** | Designs built on wrong dimensions | Provenance badges, confirmation gate, immutable confirmed versions, "concept, not construction" labels everywhere | Show confidence scores in the review UI |
| R13 | **External image model alters geometry** | A concept image shows a building that does not match | Only used as an optional "concept preview" image derived from the real model snapshot | Measure edge consistency between snapshot and output; reject low scores |
| R14 | **Rule-based engine limits creativity** | Designs may feel template-like | 13 styles, 512 composition recipes, material/treatment combinations and full manual editing | A generative model proposing `ElevationDesign` JSON, still validated by `verify_design` |

**Bottom line:** accurate, fully automatic 3D reconstruction from arbitrary 2D plans and photographs is not reliably achievable with the current approach, and the application does not claim it. The design treats automated extraction as **assistance**. Exact geometry comes from 3D model imports, calibrated values, or the designer's confirmation, and every downstream design is bound to that confirmed structure.

## 8. Test assets

Synthetic fixtures generated in `backend/tests/fixtures.py` cover floor plans (PNG and PDF), facade photos, GLB with node transforms, OBJ in millimetres, and binary and ASCII STL. No real customer drawings or photographs are used. Accuracy on real-world drawings has **not** been benchmarked; building a labelled evaluation set is a prerequisite for any accuracy claim.
