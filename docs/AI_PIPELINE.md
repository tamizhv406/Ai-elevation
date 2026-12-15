# AI and 3D processing pipeline

This document describes what the analysis, generation, AI Studio, and 3D rendering pipeline does, how accurate it is, and where it stops. "AI" here covers classical computer vision (OpenCV), deterministic geometry-aware design rules and copilot/advisor heuristics, and an optional external image-generation model. **No trained ML model weights are bundled with the application.** Where this differs from the specification's wording ("image segmentation", "AI image generation"), it is stated explicitly.

## 1. Pipeline at a glance

```
upload ─▶ validate ─▶ store privately ─▶ enqueue structure_analysis job
                                              │
               ┌──────────────────────────────┼──────────────────────────────┐
               ▼                              ▼                              ▼
     floor plan (PDF/JPG/PNG)        photo (JPG/PNG, per side)      3D model (GLB/glTF/OBJ/STL)
     floorplan.py / segmentation.py  photo.py (opencv_photo_v4)     model3d.py
     polygon · walls · openings      facade ROI · tilt · bands      world bounding box · units
               └──────────────────────────────┼──────────────────────────────┘
                                              ▼
                          candidates {key, value, provenance, confidence, source}
                                              ▼
                       merge by provenance priority (services/structure.py)
                user_confirmed > model_import > measured > inferred
                                              ▼
                 automatic DRAFT StructureGeometry + StructureValidation + HomeScene v1.0
                                              ▼
                 designer review / 2D CAD workbench (calibrate, edit, confirm)
                                              ▼
                    CONFIRMED structure version (immutable)
                                              ▼
     elevation_batch job: elevation_engine.generate_batch(13 styles × 4 packs, 2,160 recipes, rank_recipes)
                                              ▼
           verify_design (no opaque element over an opening, inside facades)
                                              ▼
       ElevationDesign versions ──▶ AI Copilot / Style DNA / Climate Advisor
                                ──▶ Shared 3D render (web R3F + mobile expo-gl)
                                ──▶ Exports: GLB · OBJ · STL · 2D/3D DXF · 2D SVG · PDF · PNG
                                ▼
       Photoreal Studio (`studio_photoreal_local_v1` $0 local or Stability Control + depth/normal maps)
```

## 2. Input analysis

### 2.1 Floor plans (`services/analysis/floorplan.py`, `services/analysis/segmentation.py`)
* **Pre-processing & multi-page PDF:** Multi-page PDFs are inspected (`get_pdf_info`) and rasterised for the selected `page_number` with `pypdfium2`; images are deskewed (`±15°`), CLAHE-enhanced, and processed with morphological opening/closing + clean-room Zhang–Suen wall thinning.
* **Segmentation & polygon footprint:** Uses `RETR_CCOMP` outer+hole polygon extraction (capturing concave footprints and courtyards) and symmetric Wall IoU validation (`segmentation_source`: `opencv_fallback` when neural segmentation weights are absent).
* **Scale & calibration:** Supports `two_point`, `drawing_scale` (e.g. `1:100`), `ocr_dimension`, and `manual` calibration (`POST /api/floor-plans/{id}/calibrate`), plus `Site Bounds` vs building footprint separation and PDF text dimension parsing. Without known width or calibration, metric dimensions are omitted until confirmed.
* **Walls, openings & stairs:** Extracts exterior wall openings across all 4 facades (with swing direction), interior partition walls (`HoughLinesP`), and parallel-tread staircase candidates (`straight`/`l_shaped`/`u_shaped`). Opening `height_known` defaults to `False` on 2D plans.
* **Cannot do:** Full raster OCR without `tesseract` installed on the host, or guaranteed accuracy across arbitrary hand sketches without designer review.

### 2.2 Photographs (`services/analysis/photo.py` — `opencv_photo_v4`)
* **Detection & rectification:** Performs perspective/tilt rectification (`warpPerspective`), HSV foliage & sky ROI isolation, blur/skew quality warnings, `detected_facade_box` estimation, and rectangular opening detection grouped into horizontal floor bands.
* **Scale & merge:** Outputs normalized `x_frac`, `width_frac`, and floor estimates. Metric values are `inferred` only when a known facade width exists, and photo findings never override higher-priority floor-plan or confirmed dimensions.
* **Cannot do:** Reliably separate doors from windows, detect roofs/materials, or overcome heavy occlusions automatically.

### 2.3 3D models (`services/analysis/model3d.py`)
* **glTF/GLB:** Accessor min/max of `POSITION` transformed through the default scene node hierarchy (metres, `+Y` up) → `model_import` width, depth, and height.
* **OBJ** (`+Y` assumed) and **STL** (`+Z` assumed, binary or ASCII) are unitless; millimetre/centimetre heuristics are marked `inferred` for designer confirmation.
* **Interactive preview vs parametric conversion:** `ImportedModelViewer` (on both web and mobile) renders uploaded GLB/glTF/OBJ/STL meshes interactively in 3D, while `model3d.py` extracts overall bounding dimensions rather than converting arbitrary triangle meshes into editable walls/openings.
* **CAD formats** (`DWG`, `DXF`, `IFC`, `SKP`, `RVT`, `FBX`, `3DS`, `MAX`, `BLEND`, `3DM`) are refused on upload with export instructions.

## 3. Structure assembly, validation & `HomeScene` v1.0 (`services/structure.py`, `services/home_scene.py`)

* Candidates from inputs and project fields merge by provenance priority (`user_confirmed > model_import > measured > inferred`); **user-confirmed values are never overwritten**.
* `StructureValidation` checks polygon-vs-dimension consistency (`tolerance_m = 0.02`) and tracks `plan_verified` per floor so unverified upper floors are never fabricated.
* `POST /api/projects/{id}/structure/rebuild-3d` builds a 3D draft (requiring known dimensions or explicit `accept_preliminary`).
* **Confirmation gate:** `width`, `depth`, and floor heights must be `user_confirmed`, `measured`, or `model_import` before confirmation (400 `measurements_required`).
* `build_home_scene` outputs canonical validated **`HomeScene` v1.0** JSON consumed identically by web and mobile 3D viewers.

## 4. Elevation generation (`services/elevation_engine.py`)

The core generator is **deterministic and rule-based**, not a generative neural network, and is geometry-aware by construction:

1. **Opening & structural clearance:** Computes confirmed openings, porches, and pillars per facade/floor and extracts `free_strips` between/around openings.
2. **Styles & archetypes:** **13 architectural styles** (`modern`, `contemporary`, `minimalist`, `luxury`, `traditional_indian`, `neo_classical`, `industrial`, `tropical`, `scandinavian`, `premium_duplex`, `modern_traditional`, `budget_friendly`, `premium_villa`), 4 JSON style packs (`tamil_traditional_inspired`, `modern_indian_minimal`, `contemporary_box`, `colonial_arch`), 6 named architectural design-language `ARCHETYPES`, and **58 materials in 10 categories** (`services/catalog.py`).
3. **Recipe library:** **2,160 canonical recipes** combining style, style pack, colour mood (`light | dark | warm | earthy`), modular `window_style` (`standard | fins | chajja | louvers | framed`), `parapet_style` (`solid | stepped | louvered | glass_railing`), `column_style` (`clean | pilaster | stone_pier | corner_wrap`), `entrance_style` (`canopy | portal | arched | pillar_lights`), material palette across 11 zones, per-facade overrides (`facade_zones`), facade treatments across **28 `ElementType`s** (29 symbol cards in the studio picker), balcony styles, budget tiers (`budget | standard | premium | luxury`), and lighting.
4. **Preference ranking & feedback (`rank_recipes`):** Candidates for requested styles are ranked using deterministic additive preference & `design_feedback` scoring before diversity filtering:
   - `budget_tier`: exact match **+35**, adjacent tier **+10**
   - `style_pack`: match **+45** (non-match **−10** when specified)
   - `colour_mood`: match **+30**
   - `balcony`: `"yes"` gives **+25** for open balconies (`glass`/`jaali`/`metal`) and **−15** for `solid`; `"no"` reverses that preference; exact `balcony_treatment` match adds **+40**
   - `facing`: West/South/South-West adds **+20** for sun-shading `window_style` (`fins`, `louvers`, `chajja`); North/East/North-East adds **+15** for light moods or clean/framed glazing
   - `floors`: `>= 3` boosts tall column/parapet treatments (**+15**); `1` boosts arched/canopy/chajja scale (**+15**)
   - **Like/Dislike history (`design_feedback`):** For each attribute (`style`, `balcony`, `budget`, `treatment`, `window_style`, `parapet_style`, `column_style`, `entrance_style`, `colour_mood`, `style_pack`), every prior `like` adds **+18** and every prior `dislike` subtracts **25**.
5. **Verification & diversity:** `verify_design` checks every generated and user-saved version (bounds, valid materials, and no opaque element over confirmed openings). `design_fingerprint` and `design_similarity` prevent duplicate or near-identical options within a project. The web editor runs `checkDesign` and `checkElementClearance` client-side in real time.

## 5. AI Studio & Copilot tools (`llm_intent.py`, `ai_copilot.py`, `style_transfer.py`, `facade_advisor.py`)

* **Strict-JSON Tamil / Tanglish / English Intent Parser (`services/llm_intent.py`, `POST /api/elevations/{id}/copilot/parse`):**
  * When `LLM_COPILOT_ENABLED=true` and `GEMINI_API_KEY` (default `gemini-2.5-flash`) or `ANTHROPIC_API_KEY` is configured, `parse_design_intent()` sends sanitized `<user_request>` text (`<= LLM_MAX_PROMPT_CHARS`, default `500`) to the configured provider over `httpx` (`max_tokens=600`, `LLM_TIMEOUT_SECONDS=20`, at most 1 retry on malformed JSON).
  * Outputs a Pydantic-validated `DesignIntent` restricted strictly to server-provided allow-lists (`58` catalog material codes, `29` symbol IDs, `7` architectural zones, and recipe styles). Unknown codes are rejected; the LLM **never** produces 3D coordinates, geometry, or dimensions.
  * Tracks daily per-user usage via `ActivityLog` (`LLM_DAILY_USER_LIMIT=50`) returning `429` if exhausted, and transparently falls back to deterministic `"rules"` parsing when disabled, unconfigured, or timed out.
* **AI Design Copilot (`POST /api/elevations/{id}/copilot`):** `$0` deterministic architectural composition engine (`deterministic_architectural_v1` / `rules` fallback + optional `confirmed_intent` override) applying style themes, catalog materials, budget tiers, creativity levels (`balanced` | `bold`), element additions/removals, roof/parapet overrides, and lighting moods while respecting `free_strips`, `locked=True` elements, and read-only `StructureVersion`.
* **Reference Photo Style DNA Transfer (`POST /api/elevations/{id}/style-transfer`):** `$0` (`style_dna_local_v1`) masking sky/foliage in HSV, clustering 3–5 dominant architectural hexes, inferring style/lighting, and mapping to catalog finishes (`subtle`/`balanced`/`bold`).
* **Smart Indian-Climate Facade Advisor (`POST /api/elevations/{id}/advisor`):** Scores **Sun Shading**, **Visual Balance**, and **Finish Tier** across 8 facing directions and 4 Indian climate zones (`hot_humid`, `hot_dry`, `composite`, `moderate`) with one-click Copilot fix prompts.

## 6. 3D-locked photoreal rendering (`services/photoreal_renderer.py`, `services/image_provider.py`)

* **Photoreal Studio (`POST /api/elevations/{id}/photoreal-render`):**
  * Captures the live 3D viewport PNG snapshot plus optional **multi-view depth and normal conditioning maps** (`depth_image_base64`, `normal_image_base64` via `captureConditioningMaps()` in `building-viewer.tsx` using `MeshDepthMaterial` and `MeshNormalMaterial`).
  * **When `STABILITY_API_KEY` is configured:** invokes Stability AI REST v2beta *Control: Structure* (`stability_control_structure`, `STABILITY_API_URL`, 5 credits / ~$0.05 USD per successful image).
  * **When `STABILITY_API_KEY` is unset (always available, `$0`):** runs `studio_photoreal_local_v1` — connected-sky atmospheric gradient replacement (`daylight`/`golden_hour`/`dusk`), optional normal-map directional bounce + crease AO, optional depth-map silhouette edge fidelity + aerial perspective haze, S-curve tone mapping scaled by `control_strength`, environment colour harmony, warm dusk/golden bloom, and edge vignette.
  * Persists `manifest.json` + `{id}_source.png`, `{id}_photoreal.png`, and optional `{id}_depth.png` / `{id}_normal.png` privately under `STORAGE_DIR/files`.
* **Async concept render (`POST /api/elevation-versions/{id}/concept-render`):** Queues a `concept_render` background job against Stability AI *Control: Structure* (`503 ai_unavailable` if `STABILITY_API_KEY` is unset).
* **Verification status:** Mocked provider tests (`test_engine.py`, `test_photoreal_render.py`, `test_p2_3d_contracts.py`) verify prompt building, depth/normal conditioning, and `503 ai_unavailable`; **live Stability AI API calls have not been exercised** in this environment.

## 7. Shared 3D engine & multi-format CAD exports

* **Parametric geometry (`packages/shared/src/model.ts`):** `buildScene()` turns `StructureGeometry` + `ElevationDesign` into boxes, triangle meshes, lights, and `SiteBounds` (`resolveSiteBounds()` for plot perimeter and front/rear/side setbacks). Walls subtract opening rectangles (`subtractRects`), supporting concave polygons, courtyards, interior walls, staircases, pillars, porches, sloped roofs (`flat`/`gable`/`hip`/`shed`), and 5 parapet styles.
* **Shared Three.js factory (`packages/shared/src/three-scene.ts`):** `createThreeSceneBuilder` shares material resolution, procedural textures (`generateTexture` with bounded LRU `MAX_TEX_CACHE = 64`), triplanar UVs, `Structure` vs `ElevationDesign` subgroup separation, `InstancedMesh` batching, and `SitePlot` boundary/setback lines across both web (`apps/web/src/components/three/scene-builder.ts`) and mobile (`apps/mobile/src/components/scene-builder.ts`).
* **Web viewer & CAD exports (`apps/web/src/components/three/`):**
  * `building-viewer.tsx`: R3F/Drei viewer with PMREM environment reflections (`RoomEnvironment` + `PMREMGenerator`), configurable SSAO (`EffectComposer` + `SSAOPass` + `OutputPass` guarded by `isSoftwareWebGL()`), Canva-style 22-symbol drag-and-drop, 8-handle 3D resize gizmo, floating mini-toolbar, drag-to-trash, and PNG snapshot up to 3×.
  * `glb-exporter.ts` & `cad-exporter.ts`: Combined / Structure-only **GLB**, **Wavefront OBJ**, **Binary STL**, **2D & 3D AutoCAD DXF**, and **2D Orthographic Elevation / Cross-Section / Plan SVG**, plus server-side **ReportLab PDF** presentation (`GET /api/projects/{id}/export/pdf`).
* **Mobile viewer (`apps/mobile/src/components/`):** Three.js on `expo-gl` (`ModelViewer` with `PCFSoftShadowMap` shadows, snapshot capture, `Structure` / `Facade Design` / per-floor visibility chips, plus `ImportedModelViewer` for GLB/glTF/OBJ/STL).

## 8. Key limitations & test assets

* **Rule-based generation:** Designs stay faithful to confirmed structure and `verify_design`, but cannot invent arbitrary unmodeled architectural forms from a photo.
* **No real-world accuracy benchmark yet:** Synthetic fixtures in `backend/tests/fixtures.py`, `backend/tests/test_benchmark.py`, and blueprint integration tests verify pipeline contracts, while `backend/benchmark/run_benchmark.py` supports `--mode counts` and `--mode metric`.
* **Blender / CAD:** Not used in the pipeline; native CAD conversion requires a future worker adapter (e.g. IfcOpenShell / Blender).

## Public-dataset detection baseline (CMP Facade base, 2026-12-15)

* **Dataset:** CMP Facade Database — base subset (`378` rectified facade photos; R. Tyleček and R. Šára, GCPR 2013, **CC BY-SA**).
* **Warning:** *Detection on mostly European facades. Not a width/height accuracy result. Not representative of Indian houses.*

```text
Photo Detection Benchmark Summary — Counts Mode (378 photo(s))

[Public Dataset] (378 photo(s))
==============================================================================
Photos            Win P/R       Door P/R     Floors Exact     Warnings (T/O/B)
------------------------------------------------------------------------------
378               84%/45%        35%/29%              n/a 178/336/177 (any 337)
------------------------------------------------------------------------------
Warnings triggered -> tilt: 178, occlusion: 336, blur: 177, any: 337/378
```

### Upgraded Local Detector Comparison (`opencv_photo_v7`, 2026-12-15)

* **Upgrades applied (`opencv_photo_v7` + optional `FACADE_SEG_BACKEND`):** Multi-scale CLAHE + bidirectional edge/contrast detection (for both dark recessed and bright sky-glare windows), strict ground-line door aspect ratio filtering (`h/w >= 1.45`, rejecting street awnings `h/w < 1.1`), refined foreground-gate transitions, and 2D grid-supported micro-windows for dense multi-storey facades.
* **Before / After on 378 CMP Facade base photos (`--mode counts`):**

| Detector Version | Photos | Window P / R | Door P / R | Floors Exact | Warnings (T / O / B / Any) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Baseline (`opencv_photo_v6`) | 378 | **84% / 45%** | **35% / 29%** | n/a | 178 / 336 / 177 / 337 |
| Upgraded (`opencv_photo_v7`) | 378 | **65% / 76%** | **38% / 24%** | n/a | 178 / 348 / 178 / 348 |

* **Optional SegFormer-B0 backend (`FACADE_SEG_BACKEND`):** Defaults to `"off"` (`backend/requirements.txt` stays free of `torch`/`transformers` for Render 512 MB safety). Supports `"hf_api"` (Hugging Face Inference API via `HF_TOKEN`) or `"local"` (lazy cached `transformers` + `torch` via separate `backend/requirements-ml.txt`, falling back cleanly to OpenCV if absent).
