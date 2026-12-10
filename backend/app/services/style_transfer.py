"""Reference Photo -> Style DNA Transfer service ($0 offline deterministic).

Decodes PNG/JPEG inspiration house photos, excludes sky & foliage bands in HSV,
clusters dominant architectural colors, detects material/texture/luminance cues,
maps to catalog.py materials, and proposes free_strips-safe 3D ElevationDesign
updates scaled by intensity while strictly preserving StructureVersion and locked elements.
"""
from __future__ import annotations

import base64
import binascii
import copy
import io
import math
from typing import Any

import cv2
import numpy as np
from PIL import Image

from app.schemas.geometry import ZONES, ElevationDesign, StructureGeometry
from app.services.ai_copilot import ELEMENT_LABELS, _compute_changes, _pick_valid, _place_copilot_element
from app.services.catalog import MATERIALS
from app.services.elevation_engine import (
    OPAQUE_TYPES,
    STYLES,
    DesignViolation,
    Rect,
    analyze_facade_constraints,
    opening_rects,
    structural_rects,
    verify_design,
)

ENGINE_STYLE_DNA = "style_dna_local_v1"
MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB

# Catalog lookup: code -> (name, category, hex_str, (r, g, b))
_CATALOG_INFO: dict[str, tuple[str, str, str, tuple[int, int, int]]] = {}
for _row in MATERIALS:
    _code, _name, _cat, _hex = _row[0], _row[1], _row[2], _row[3]
    _rgb = (int(_hex[1:3], 16), int(_hex[3:5], 16), int(_hex[5:7], 16))
    _CATALOG_INFO[_code] = (_name, _cat, _hex, _rgb)

ZONE_CATEGORY_ALLOWLIST: dict[str, tuple[str, ...]] = {
    "walls_primary": ("paint", "texture", "concrete"),
    "walls_secondary": ("stone", "cladding", "wood", "tile", "concrete"),
    "accent": ("wood", "metal", "cladding", "tile"),
    "plinth": ("stone", "concrete", "tile"),
    "parapet": ("paint", "stone", "cladding", "metal"),
}

_FALLBACK_HEXES = ["#F4F1EA", "#CDB48E", "#8B5A2B", "#2E3238"]


class StyleImageValidationError(ValueError):
    pass


def decode_reference_image(image_data_url: str) -> Image.Image:
    """Strictly validate and decode a base64 PNG or JPEG inspiration photo (<= 10 MB)."""
    raw_str = image_data_url.strip()
    if raw_str.startswith("data:"):
        header, _, payload = raw_str.partition(",")
        hl = header.lower()
        if ("image/png" not in hl and "image/jpeg" not in hl and "image/jpg" not in hl) or ";base64" not in hl:
            raise StyleImageValidationError("Reference image must be a base64-encoded PNG or JPEG data URL")
        b64 = payload
    else:
        b64 = raw_str

    if not b64:
        raise StyleImageValidationError("Reference image payload is empty")

    try:
        raw_bytes = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise StyleImageValidationError("Reference image contains invalid base64 encoding") from exc

    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise StyleImageValidationError("Reference image exceeds 10 MB limit")

    is_png = raw_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    is_jpg = raw_bytes.startswith(b"\xff\xd8\xff")
    if not (is_png or is_jpg):
        raise StyleImageValidationError("Reference image must be a valid PNG or JPEG file")

    try:
        img = Image.open(io.BytesIO(raw_bytes))
        img.load()
        w, h = img.size
        rgb = img.convert("RGB")
    except Exception as exc:
        raise StyleImageValidationError("Reference image data is corrupted") from exc

    if w < 16 or h < 16 or w > 8192 or h > 8192:
        raise StyleImageValidationError("Reference image dimensions must be between 16px and 8192px")

    return rgb


def _rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    return f"#{max(0, min(255, int(rgb[0]))):02X}{max(0, min(255, int(rgb[1]))):02X}{max(0, min(255, int(rgb[2]))):02X}"


def _rgb_dist(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    # Redmean perceptual RGB distance approximation
    rm = (a[0] + b[0]) * 0.5
    dr = a[0] - b[0]
    dg = a[1] - b[1]
    db = a[2] - b[2]
    return math.sqrt((2.0 + rm / 256.0) * dr * dr + 4.0 * dg * dg + (2.0 + (255.0 - rm) / 256.0) * db * db)


def _kmeans_palette(pixels: np.ndarray, k: int = 5) -> list[tuple[tuple[int, int, int], float]]:
    """Deterministic lightweight NumPy k-means clustering over RGB pixels."""
    if len(pixels) == 0:
        return [((244, 241, 234), 1.0)]
    if len(pixels) > 3600:
        step = max(1, len(pixels) // 3600)
        sample = pixels[::step].astype(np.float32)
    else:
        sample = pixels.astype(np.float32)

    # Sort by luminance to initialize deterministic spread centroids
    lum = 0.299 * sample[:, 0] + 0.587 * sample[:, 1] + 0.114 * sample[:, 2]
    order = np.argsort(lum)
    indices = np.linspace(0, len(order) - 1, min(k, len(order)), dtype=int)
    centroids = sample[order[indices]].copy()

    for _ in range(7):
        dists = np.sum((sample[:, None, :] - centroids[None, :, :]) ** 2, axis=2)
        labels = np.argmin(dists, axis=1)
        new_centroids = centroids.copy()
        for ci in range(len(centroids)):
            mask = labels == ci
            if np.any(mask):
                new_centroids[ci] = np.mean(sample[mask], axis=0)
        if np.allclose(new_centroids, centroids, atol=1.0):
            break
        centroids = new_centroids

    dists = np.sum((sample[:, None, :] - centroids[None, :, :]) ** 2, axis=2)
    labels = np.argmin(dists, axis=1)
    total = float(len(sample))
    clusters: list[tuple[tuple[int, int, int], float]] = []
    for ci in range(len(centroids)):
        cnt = int(np.sum(labels == ci))
        if cnt > 0:
            c = centroids[ci]
            clusters.append(((int(round(c[0])), int(round(c[1])), int(round(c[2]))), cnt / total))

    clusters.sort(key=lambda item: item[1], reverse=True)
    # Deduplicate near-identical centroids while preserving top 3-5 colors
    merged: list[tuple[tuple[int, int, int], float]] = []
    for rgb, w in clusters:
        if len(merged) < 5 and all(_rgb_dist(rgb, prev_rgb) >= 26.0 for prev_rgb, _ in merged):
            merged.append((rgb, w))
    for fb in _FALLBACK_HEXES:
        if len(merged) >= 3:
            break
        rgb = (int(fb[1:3], 16), int(fb[3:5], 16), int(fb[5:7], 16))
        if all(_rgb_dist(rgb, prev_rgb) >= 20.0 for prev_rgb, _ in merged):
            merged.append((rgb, 0.05))
    return merged[:5]


def _extract_visual_dna(img: Image.Image) -> dict[str, Any]:
    """Analyze masked building pixels to extract architectural palette and cues."""
    thumb = img.copy()
    thumb.thumbnail((160, 160), Image.Resampling.BILINEAR)
    arr = np.asarray(thumb, dtype=np.uint8)
    h_px, w_px, _ = arr.shape

    hsv = cv2.cvtColor(arr, cv2.COLOR_RGB2HSV)
    hue = hsv[:, :, 0]
    sat = hsv[:, :, 1]
    val = hsv[:, :, 2]

    row_norm = np.linspace(0.0, 1.0, h_px)[:, None]
    is_blue_sky = (row_norm < 0.6) & (hue >= 88) & (hue <= 134) & (sat >= 28) & (val >= 115)
    is_bright_sky = (row_norm < 0.45) & (sat < 30) & (val > 235)
    is_foliage = (hue >= 34) & (hue <= 86) & (sat >= 42) & (val >= 28)

    arch_mask = ~(is_blue_sky | is_bright_sky | is_foliage)
    arch_pixels = arr[arch_mask]
    arch_hsv = hsv[arch_mask]
    if len(arch_pixels) < max(32, int(0.08 * h_px * w_px)):
        arch_pixels = arr.reshape(-1, 3)
        arch_hsv = hsv.reshape(-1, 3)

    clusters = _kmeans_palette(arch_pixels, k=5)
    palette_hex = [_rgb_to_hex(rgb) for rgb, _ in clusters]

    ah, asat, aval = arch_hsv[:, 0], arch_hsv[:, 1], arch_hsv[:, 2]
    total_px = float(max(1, len(arch_pixels)))

    warm_wood_ratio = float(np.sum((ah >= 6) & (ah <= 26) & (asat >= 45) & (aval >= 45) & (aval <= 215))) / total_px
    terracotta_ratio = float(np.sum((ah >= 3) & (ah <= 16) & (asat >= 85) & (aval >= 65) & (aval <= 210))) / total_px
    dark_metal_ratio = float(np.sum((aval < 78) & (asat < 75))) / total_px
    light_neutral_ratio = float(np.sum((aval >= 195) & (asat < 48))) / total_px
    mean_v = float(np.mean(aval))
    warm_glow_ratio = float(np.sum((ah >= 10) & (ah <= 28) & (asat >= 95) & (aval >= 185))) / total_px

    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
    sx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    sy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    grad_mag = np.sqrt(sx * sx + sy * sy)
    edge_energy = float(np.mean(grad_mag[arch_mask] if np.any(arch_mask) else grad_mag)) / 255.0

    # Overall luminance + warm twilight cue -> lighting_mood
    if mean_v < 92 or (mean_v < 120 and warm_glow_ratio > 0.045):
        lighting_mood = "dusk"
    elif (warm_wood_ratio + terracotta_ratio > 0.22 and mean_v < 185) or warm_glow_ratio > 0.03:
        lighting_mood = "golden_hour"
    else:
        lighting_mood = "daylight"

    return {
        "clusters": clusters,
        "palette_hex": palette_hex,
        "warm_wood_ratio": warm_wood_ratio,
        "terracotta_ratio": terracotta_ratio,
        "dark_metal_ratio": dark_metal_ratio,
        "light_neutral_ratio": light_neutral_ratio,
        "edge_energy": edge_energy,
        "mean_v": mean_v,
        "lighting_mood": lighting_mood,
    }


def _nearest_catalog_material(
    target_rgb: tuple[int, int, int],
    categories: tuple[str, ...],
    valid_codes: set[str],
    *,
    prefer_wood_slat: bool = False,
    prefer_jaali: bool = False,
) -> str:
    best_code: str | None = None
    best_score = float("inf")
    for code in valid_codes:
        info = _CATALOG_INFO.get(code)
        if not info or info[1] not in categories:
            continue
        score = _rgb_dist(target_rgb, info[3])
        if prefer_wood_slat and code in ("wood_teak_louvers_h", "cladding_wpc_teak", "wood_teak"):
            score *= 0.65
        if prefer_jaali and code in ("tile_terracotta_jaali", "stone_sandstone_beige", "cladding_brick_veneer"):
            score *= 0.68
        if score < best_score:
            best_score = score
            best_code = code

    if best_code:
        return best_code
    for code in valid_codes:
        info = _CATALOG_INFO.get(code)
        if info and info[1] in categories:
            return code
    return _pick_valid("paint_warm_white", valid_codes, "paint_warm_white")


def _infer_style_and_zones(
    dna: dict[str, Any],
    valid_codes: set[str],
) -> tuple[str, dict[str, str], list[str]]:
    """Map visual DNA metrics to inferred style key, matched zones, and candidate element types."""
    clusters: list[tuple[tuple[int, int, int], float]] = dna["clusters"]
    rgbs = [rgb for rgb, _ in clusters]

    # Pick representative color targets sorted by lightness for architectural zones
    sorted_by_lum = sorted(rgbs, key=lambda c: 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], reverse=True)
    primary_rgb = sorted_by_lum[0]
    secondary_rgb = sorted_by_lum[min(1, len(sorted_by_lum) - 1)]
    darkest_rgb = sorted_by_lum[-1]

    # Warmest midtone for accent
    accent_rgb = max(
        rgbs,
        key=lambda c: (c[0] - c[2]) + (20 if 60 <= (0.3 * c[0] + 0.6 * c[1] + 0.1 * c[2]) <= 180 else -10),
    )

    warm_wood = dna["warm_wood_ratio"]
    terracotta = dna["terracotta_ratio"]
    dark_ratio = dna["dark_metal_ratio"]
    light_ratio = dna["light_neutral_ratio"]
    edge = dna["edge_energy"]
    mood = dna["lighting_mood"]

    prefer_wood = warm_wood >= 0.14
    prefer_terracotta = terracotta >= 0.10

    zones_map = {
        "walls_primary": _nearest_catalog_material(primary_rgb, ZONE_CATEGORY_ALLOWLIST["walls_primary"], valid_codes),
        "walls_secondary": _nearest_catalog_material(
            secondary_rgb,
            ZONE_CATEGORY_ALLOWLIST["walls_secondary"],
            valid_codes,
            prefer_wood_slat=prefer_wood,
            prefer_jaali=prefer_terracotta,
        ),
        "accent": _nearest_catalog_material(
            accent_rgb,
            ZONE_CATEGORY_ALLOWLIST["accent"],
            valid_codes,
            prefer_wood_slat=prefer_wood,
            prefer_jaali=prefer_terracotta,
        ),
        "plinth": _nearest_catalog_material(darkest_rgb, ZONE_CATEGORY_ALLOWLIST["plinth"], valid_codes),
        "parapet": _nearest_catalog_material(
            secondary_rgb if dark_ratio > 0.25 else primary_rgb,
            ZONE_CATEGORY_ALLOWLIST["parapet"],
            valid_codes,
        ),
    }

    if prefer_terracotta:
        inferred_style = "traditional_indian"
        candidate_els = ["jaali_screen", "sloped_chajja", "arched_portal"]
    elif warm_wood >= 0.16 and light_ratio >= 0.2:
        inferred_style = "tropical"
        candidate_els = ["vertical_fins", "planter_box", "sloped_chajja"]
    elif mood == "dusk" and dark_ratio >= 0.18:
        inferred_style = "luxury"
        candidate_els = ["feature_wall", "wall_sconce", "frame_box"]
    elif edge >= 0.16 and dark_ratio >= 0.22:
        inferred_style = "industrial"
        candidate_els = ["cladding_panel", "vertical_fins", "frame_box"]
    elif light_ratio >= 0.55 and dark_ratio < 0.15:
        inferred_style = "minimalist"
        candidate_els = ["frame_box", "band", "cornice"]
    elif warm_wood >= 0.08:
        inferred_style = "contemporary"
        candidate_els = ["cladding_panel", "horizontal_louvers", "planter_box"]
    else:
        inferred_style = "modern"
        candidate_els = ["frame_box", "vertical_fins", "cladding_panel"]

    if mood == "dusk" and "wall_sconce" not in candidate_els:
        candidate_els.append("wall_sconce")

    return inferred_style, zones_map, candidate_els


def run_style_transfer(
    image_data_url: str,
    geometry: dict[str, Any],
    current_design: dict[str, Any],
    *,
    facade_scope: str = "front",
    intensity: str = "balanced",
    known_materials: set[str] | None = None,
) -> dict[str, Any]:
    """Extract architectural Style DNA from a reference photo and map to ElevationDesign."""
    rgb_img = decode_reference_image(image_data_url)
    g = StructureGeometry.model_validate(geometry)
    base_design = ElevationDesign.model_validate(current_design).model_dump()
    proposed = copy.deepcopy(base_design)

    valid_codes = set(known_materials) if known_materials else set(_CATALOG_INFO.keys())
    dna = _extract_visual_dna(rgb_img)
    inferred_style, zone_materials, candidate_els = _infer_style_and_zones(dna, valid_codes)

    proposed["style"] = inferred_style
    for zk, mat_code in zone_materials.items():
        if zk in ZONES:
            proposed["zones"][zk] = _pick_valid(mat_code, valid_codes, proposed["zones"][zk])

    # Clear per-facade overrides on targeted facades so the transferred DNA renders visibly in 3D
    target_facades = ["front", "right", "left", "rear"] if facade_scope == "all" else ["front"]
    fz = dict(proposed.get("facade_zones") or {})
    for fac in target_facades:
        if fac in fz and isinstance(fz[fac], dict):
            cleaned_fac = {k: v for k, v in fz[fac].items() if k not in zone_materials}
            if cleaned_fac:
                fz[fac] = cleaned_fac
            else:
                fz.pop(fac, None)
    proposed["facade_zones"] = fz

    matched_materials: list[dict[str, str]] = []
    for zk in zone_materials:
        chosen = proposed["zones"][zk]
        info = _CATALOG_INFO.get(chosen)
        matched_materials.append({
            "zone": zk,
            "material_id": chosen,
            "label": info[0] if info else chosen.replace("_", " ").title(),
            "hex": info[2] if info else dna["palette_hex"][0],
        })

    warnings: list[str] = []
    constraints = analyze_facade_constraints(g)
    top_h = float(constraints["built_top_h"])
    parapet_h = float((proposed.get("parapet_config") or {}).get("height_m") or g.roof.parapet_height)

    lighting_mood: str = dna["lighting_mood"]
    if intensity == "bold":
        if lighting_mood == "dusk":
            proposed["lighting"]["facade_uplights"] = True
            proposed["lighting"]["cove_lighting"] = True
            proposed["lighting"]["color_temperature_k"] = 2700
            proposed["lighting"]["intensity"] = 1.4
        elif lighting_mood == "golden_hour":
            proposed["lighting"]["color_temperature_k"] = 3000

        if inferred_style == "tropical":
            ro = dict(proposed.get("roof_override") or {})
            ro.update({
                "profile": "gable",
                "pitch_deg": 24.0,
                "overhang_m": 0.75,
                "ridge_trim": True,
                "roof_material": _pick_valid("roof_clay_mangalore", valid_codes, proposed["zones"]["roof"]),
            })
            proposed["roof_override"] = ro
        elif dna["light_neutral_ratio"] >= 0.4 or inferred_style in ("luxury", "minimalist", "modern"):
            pc = dict(proposed.get("parapet_config") or {})
            pc.update({
                "style": "glass_railing",
                "height_m": parapet_h,
                "coping_cap": True,
                "terrace_railing_style": "glass",
                "terrace_railing_material": _pick_valid("glass_clear", valid_codes, "glass_clear"),
            })
            proposed["parapet_config"] = pc
            proposed["balcony_style"] = "glass"

    # Element synthesis scaled by intensity (strictly respecting free_strips and locked=True elements)
    if intensity in ("balanced", "bold"):
        limit_per_facade = 2 if intensity == "balanced" else 3
        existing_ids = {e["id"] for e in proposed.get("elements", [])}
        seq = 1
        element_mats = {
            "vertical_fins": proposed["zones"]["accent"],
            "horizontal_louvers": proposed["zones"]["accent"],
            "cladding_panel": proposed["zones"]["walls_secondary"],
            "feature_wall": proposed["zones"]["walls_secondary"],
            "jaali_screen": _pick_valid("tile_terracotta_jaali", valid_codes, proposed["zones"]["accent"]),
            "frame_box": proposed["zones"]["trim"],
            "wall_sconce": proposed["zones"]["window_frames"],
        }
        for fac in target_facades:
            placed_on_fac = 0
            for el_type in candidate_els:
                if placed_on_fac >= limit_per_facade:
                    break
                if any(e.get("facade") == fac and e.get("type") == el_type for e in proposed["elements"]):
                    continue
                while f"dna_{seq}" in existing_ids:
                    seq += 1
                new_id = f"dna_{seq}"
                cand = _place_copilot_element(
                    g,
                    el_type,
                    fac,
                    proposed["zones"],
                    element_mats,
                    proposed["elements"],
                    new_id,
                    top_h,
                    parapet_h,
                )
                if cand is None:
                    continue
                if cand["type"] in OPAQUE_TYPES:
                    blocked = opening_rects(g, fac) + structural_rects(g, fac)
                    if any(Rect(cand["x"], cand["width"], cand["y"], cand["height"]).overlaps(r) for r in blocked):
                        continue
                proposed["elements"].append(cand)
                existing_ids.add(new_id)
                placed_on_fac += 1

    # Strict verification guard (never touch pre-existing locked elements)
    while True:
        try:
            validated = ElevationDesign.model_validate(proposed).model_dump()
            verify_design(validated, geometry, valid_codes if known_materials else None)
            proposed = validated
            break
        except DesignViolation as exc:
            dna_indices = [i for i, el in enumerate(proposed.get("elements", [])) if str(el.get("id", "")).startswith("dna_")]
            if dna_indices:
                dropped = proposed["elements"].pop(dna_indices[-1])
                warnings.append(f"Adjusted {ELEMENT_LABELS.get(dropped['type'], dropped['type'])} to satisfy structural clearance.")
            else:
                warnings.append(str(exc))
                proposed = copy.deepcopy(base_design)
                break

    changes = _compute_changes(base_design, proposed, lighting_mood if intensity == "bold" else None)
    style_label = STYLES.get(inferred_style, {}).get("label", inferred_style.replace("_", " ").title())
    summary = (
        f"Extracted {len(dna['palette_hex'])}-colour {style_label} Style DNA "
        f"({intensity} blend, {len(changes)} update{'s' if len(changes) != 1 else ''})."
    )

    return {
        "extracted_palette": dna["palette_hex"],
        "inferred_style": inferred_style,
        "matched_materials": matched_materials,
        "proposed_design": proposed,
        "lighting_mood": lighting_mood,
        "summary": summary,
        "changes": changes,
        "warnings": warnings,
        "engine": ENGINE_STYLE_DNA,
    }
