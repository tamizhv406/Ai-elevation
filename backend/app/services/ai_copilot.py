"""Natural-Language AI Design Copilot engine (Prompt-to-3D Elevation).

Operates deterministically ($0, 100% offline-reliable) on verified StructureGeometry,
catalog materials, and all 22 architectural ElementTypes. Strictly preserves
StructureVersion (dimensions, floors, openings, walls) and locked elements, and
validates every proposal through free_strips + verify_design.
"""
from __future__ import annotations

import copy
import logging
import re
from typing import Any, Literal

import httpx

from app.core.config import get_settings
from app.core.errors import AppError
from app.schemas.geometry import ZONES, ElevationDesign, StructureGeometry
from app.services.catalog import MATERIALS
from app.services.elevation_engine import (
    OPAQUE_TYPES,
    STYLES,
    DesignViolation,
    Rect,
    analyze_facade_constraints,
    free_strips,
    opening_rects,
    structural_rects,
    verify_design,
)
from app.services.llm_intent import (
    SYMBOL_ID_TO_ELEMENT_TYPE,
    DesignIntent,
    IntentElementAdd,
    build_allowed_catalog,
    detect_language,
    parse_design_intent,
    validate_intent_against_allowed,
)
from app.services.usage import check_llm_copilot_quota, record_llm_copilot_call

logger = logging.getLogger("app.ai_copilot")

ENGINE_DETERMINISTIC = "deterministic_architectural_v1"

CATALOG_CODES: set[str] = {row[0] for row in MATERIALS}

ELEMENT_LABELS: dict[str, str] = {
    "vertical_fins": "Vertical Fins",
    "horizontal_louvers": "Horizontal Louvers",
    "cladding_panel": "Cladding Panel",
    "frame_box": "Box Frame",
    "cornice": "Cornice",
    "canopy": "Entry Canopy",
    "pergola": "Pergola",
    "jaali_screen": "Jaali Screen",
    "pilaster": "Pilaster",
    "band": "Floor Band",
    "planter_box": "Planter Box",
    "exterior_light": "Exterior Light",
    "feature_wall": "Feature Wall",
    "parapet_decor": "Parapet Decor",
    "arched_portal": "Arched Portal",
    "wall_sconce": "Wall Sconce",
    "cnc_screen": "CNC Screen",
    "sloped_chajja": "Sloped Chajja",
    "corner_pilaster": "Corner Pilaster",
    "green_wall": "Green Wall",
    "nameplate_plaque": "House Nameplate",
    "compound_wall_gate": "Compound Wall & Gate",
    "parking_pergola": "Car Parking Pergola",
    "rooftop_solar_array": "Rooftop Solar Array",
    "water_tank_screen": "Water Tank Louver Box",
    "ac_louver_screen": "AC Louver Screen",
    "balcony_planter_greens": "Balcony Planter Box",
    "gate_pillar_lamp": "Gate Pillar Lamp & Nameplate",
}

STYLE_PRESETS: list[tuple[tuple[str, ...], str, str, dict[str, str], list[str]]] = [
    (
        ("chettinad", "athangudi"),
        "traditional_indian",
        "Chettinad Heritage",
        {
            "walls_primary": "texture_weather_coat",
            "walls_secondary": "tile_athangudi_veranda",
            "accent": "wood_teak",
            "parapet": "stone_sandstone_beige",
            "trim": "wood_teak",
            "window_frames": "wood_teak",
            "plinth": "stone_flame_granite",
            "roof": "roof_terracotta_mangalore_tile",
        },
        ["arched_portal", "sloped_chajja", "corner_pilaster", "wall_sconce"],
    ),
    (
        ("cantilever", "cantilevered timber", "timber villa"),
        "modern",
        "Cantilevered Timber Villa",
        {
            "walls_primary": "paint_warm_white",
            "walls_secondary": "cladding_charcoal_ribbed",
            "accent": "cladding_wpc_teak_fluted",
            "parapet": "paint_charcoal",
            "trim": "metal_black_ms",
            "glass": "glass_tinted_frosted",
            "plinth": "stone_kadappa_black",
        },
        ["frame_box", "feature_wall", "vertical_fins", "wall_sconce"],
    ),
    (
        ("backlit cnc", "cnc jaali", "backlit"),
        "contemporary",
        "Backlit CNC Jaali",
        {
            "walls_primary": "texture_weather_coat",
            "walls_secondary": "stone_sandstone_beige",
            "accent": "metal_decorative_screen",
            "parapet": "paint_charcoal",
            "trim": "metal_bronze_anodised",
            "glass": "glass_tinted_frosted",
            "plinth": "stone_flame_granite",
        },
        ["cnc_screen", "frame_box", "wall_sconce", "cladding_panel"],
    ),
    (
        ("resort", "coastal"),
        "tropical",
        "Resort Tropical",
        {
            "walls_primary": "texture_lime_wash",
            "walls_secondary": "cladding_wpc_teak_fluted",
            "accent": "tile_athangudi_veranda",
            "parapet": "wood_teak",
            "trim": "wood_teak",
            "plinth": "stone_kadappa_black",
            "roof": "roof_terracotta_mangalore_tile",
        },
        ["pergola", "horizontal_louvers", "balcony_planter_greens", "wall_sconce"],
    ),
    (
        ("kerala", "tropical"),
        "tropical",
        "Kerala Tropical",
        {
            "walls_primary": "texture_sand_finish",
            "walls_secondary": "wood_teak_louvers_h",
            "accent": "wood_teak",
            "parapet": "paint_sand",
            "trim": "wood_teak",
            "window_frames": "wood_teak",
            "plinth": "stone_slate_stack",
            "roof": "roof_clay_mangalore",
        },
        ["vertical_fins", "planter_box", "sloped_chajja"],
    ),
    (
        ("luxury", "palatial", "grand", "villa"),
        "luxury",
        "Contemporary Luxury",
        {
            "walls_primary": "paint_ivory",
            "walls_secondary": "stone_travertine",
            "accent": "metal_bronze_anodised",
            "parapet": "stone_travertine",
            "trim": "metal_bronze_anodised",
            "window_frames": "metal_bronze_anodised",
            "plinth": "stone_granite_black",
            "glass": "glass_tinted_grey",
        },
        ["feature_wall", "wall_sconce", "frame_box"],
    ),
    (
        ("minimalist", "minimal", "scandinavian"),
        "minimalist",
        "Minimalist",
        {
            "walls_primary": "paint_warm_white",
            "walls_secondary": "concrete_white_precast",
            "accent": "wood_hpl_oak",
            "parapet": "paint_warm_white",
            "trim": "metal_black_ms",
            "window_frames": "metal_black_ms",
            "plinth": "concrete_exposed",
        },
        ["cornice", "band"],
    ),
    (
        ("indian", "traditional", "heritage"),
        "traditional_indian",
        "Indian Contemporary",
        {
            "walls_primary": "paint_ivory",
            "walls_secondary": "stone_sandstone_beige",
            "accent": "tile_terracotta_jaali",
            "parapet": "stone_sandstone_beige",
            "trim": "stone_sandstone_beige",
            "plinth": "stone_sandstone_beige",
            "roof": "roof_clay_mangalore",
        },
        ["jaali_screen", "arched_portal", "sloped_chajja"],
    ),
    (
        ("industrial", "loft"),
        "industrial",
        "Industrial",
        {
            "walls_primary": "concrete_exposed",
            "walls_secondary": "cladding_brick_veneer",
            "accent": "metal_corten",
            "parapet": "metal_black_ms",
            "trim": "metal_black_ms",
            "window_frames": "metal_black_ms",
            "plinth": "concrete_exposed",
        },
        ["feature_wall", "vertical_fins"],
    ),
    (
        ("budget", "economy", "affordable"),
        "budget_friendly",
        "Clean Budget Modern",
        {
            "walls_primary": "paint_warm_white",
            "walls_secondary": "paint_sand",
            "accent": "paint_charcoal",
            "parapet": "paint_warm_white",
            "trim": "paint_warm_white",
            "window_frames": "metal_upvc_white",
            "plinth": "tile_ceramic_grey",
        },
        ["band"],
    ),
    (
        ("contemporary",),
        "contemporary",
        "Contemporary",
        {
            "walls_primary": "texture_sand_finish",
            "walls_secondary": "cladding_wpc_teak",
            "accent": "paint_charcoal",
            "parapet": "paint_charcoal",
            "trim": "paint_charcoal",
        },
        ["frame_box", "cladding_panel"],
    ),
    (
        ("modern",),
        "modern",
        "Modern",
        {
            "walls_primary": "paint_warm_white",
            "walls_secondary": "cladding_acp_charcoal",
            "accent": "cladding_wpc_teak",
            "parapet": "paint_warm_white",
            "trim": "metal_black_ms",
        },
        ["frame_box", "vertical_fins"],
    ),
]

REMOVAL_GROUPS: list[tuple[tuple[str, ...], set[str]]] = [
    (("pergola", "trellis"), {"pergola"}),
    (("louver", "louvers", "louvre", "louvres", "fin", "fins", "baffle", "baffles"), {"vertical_fins", "horizontal_louvers"}),
    (("jaali", "jali", "cnc", "lattice", "screen", "screens"), {"jaali_screen", "cnc_screen"}),
    (("cladding", "feature wall", "fluted"), {"cladding_panel", "feature_wall"}),
    (("canopy", "chajja", "portico", "hood"), {"canopy", "sloped_chajja"}),
    (("arch", "portal", "frame", "frames"), {"frame_box", "arched_portal"}),
    (("planter", "planters", "green wall", "living wall"), {"planter_box", "green_wall"}),
    (("light", "lights", "sconce", "sconces"), {"wall_sconce", "exterior_light"}),
    (("pilaster", "pilasters", "column", "quoin"), {"pilaster", "corner_pilaster"}),
    (("cornice", "band", "bands"), {"cornice", "band"}),
    (("parapet decor", "parapet screen"), {"parapet_decor"}),
    (("nameplate", "plaque"), {"nameplate_plaque"}),
    (("compound wall", "main gate", "sliding gate"), {"compound_wall_gate"}),
    (("parking pergola", "car parking", "carport"), {"parking_pergola"}),
    (("solar", "solar panel", "solar array"), {"rooftop_solar_array"}),
    (("water tank", "tank louver", "tank screen"), {"water_tank_screen"}),
    (("ac louver", "ac screen", "ac outdoor"), {"ac_louver_screen"}),
    (("balcony planter",), {"balcony_planter_greens"}),
    (("pillar lamp", "gate lamp"), {"gate_pillar_lamp"}),
]

ADDITIVE_PATTERNS: list[tuple[tuple[str, ...], str]] = [
    (("horizontal louver", "horizontal louvre", "horizontal slat"), "horizontal_louvers"),
    (("vertical fin", "vertical louver", "wood louver", "wood louvre", "teak louver", "teak wood louver", "timber louver", "sun breaker", "louver", "louvers", "louvre", "fins"), "vertical_fins"),
    (("cnc", "laser cut", "laser-cut", "filigree"), "cnc_screen"),
    (("jaali", "jali", "lattice"), "jaali_screen"),
    (("arched portal", "archway", "arch portal", "arch entry", "arch"), "arched_portal"),
    (("box frame", "window frame", "portal frame", "window box"), "frame_box"),
    (("sloped chajja", "rain hood", "pitched hood", "chajja"), "sloped_chajja"),
    (("canopy", "portico", "entry overhang"), "canopy"),
    (("parking pergola", "car parking", "carport"), "parking_pergola"),
    (("pergola", "trellis"), "pergola"),
    (("compound wall", "main gate", "sliding gate"), "compound_wall_gate"),
    (("solar panel", "solar array", "rooftop solar"), "rooftop_solar_array"),
    (("water tank", "tank box", "tank louver"), "water_tank_screen"),
    (("ac screen", "ac louver", "ac outdoor"), "ac_louver_screen"),
    (("balcony planter",), "balcony_planter_greens"),
    (("green wall", "living wall", "vertical garden"), "green_wall"),
    (("planter", "planters", "flower box"), "planter_box"),
    (("pillar lamp", "gate lamp"), "gate_pillar_lamp"),
    (("wall sconce", "sconce", "sconces", "wall washer", "up/down light", "dusk light", "warm light", "warm dusk light"), "wall_sconce"),
    (("exterior light", "wall light"), "exterior_light"),
    (("corner pilaster", "quoin"), "corner_pilaster"),
    (("pilaster", "pier"), "pilaster"),
    (("feature wall", "fluted wall"), "feature_wall"),
    (("cladding", "stone panel", "slate panel", "wood panel"), "cladding_panel"),
    (("cornice",), "cornice"),
    (("floor band", "slab band", "stringcourse", "band"), "band"),
    (("parapet screen", "parapet crest"), "parapet_decor"),
    (("nameplate", "house number", "plaque"), "nameplate_plaque"),
]


def _has_negation(prompt_l: str, phrase: str) -> bool:
    escaped = re.escape(phrase)
    if re.search(rf"\b(?:no|without|remove|delete|drop|strip|hide|clear)\s+(?:the\s+|all\s+)?{escaped}s?\b", prompt_l):
        return True
    if re.search(rf"\b{escaped}s?\s+(?:venaam|venam|vendam|illa|illama|thevaiyillai)\b", prompt_l):
        return True
    return f"{phrase} வேண்டாம்" in prompt_l


def _contains_kw(prompt_l: str, kw: str) -> bool:
    return bool(re.search(rf"\b{re.escape(kw)}\b", prompt_l))


def _pick_valid(code: str, valid_codes: set[str], fallback: str) -> str:
    if code in valid_codes:
        return code
    if fallback in valid_codes:
        return fallback
    return next(iter(valid_codes), code)


def _detect_materials(prompt_l: str, budget_tier: str, valid_codes: set[str]) -> dict[str, Any]:
    """Map natural material & colour words to catalog.py codes adjusted by budget_tier."""
    zones_patch: dict[str, str] = {}
    element_mats: dict[str, str] = {}

    is_econ = budget_tier in ("budget", "economy")
    is_lux = budget_tier in ("luxury", "premium")

    # Primary wall paints / plasters (English + Tamil/Tanglish colour cues)
    if (
        _contains_kw(prompt_l, "white plaster")
        or _contains_kw(prompt_l, "white stucco")
        or _contains_kw(prompt_l, "warm white")
        or _contains_kw(prompt_l, "white")
        or _contains_kw(prompt_l, "vellai")
        or "வெள்ளை" in prompt_l
    ):
        zones_patch["walls_primary"] = _pick_valid("paint_warm_white", valid_codes, "paint_warm_white")
    elif _contains_kw(prompt_l, "ivory"):
        zones_patch["walls_primary"] = _pick_valid("paint_ivory", valid_codes, "paint_warm_white")
    elif _contains_kw(prompt_l, "exposed concrete") or _contains_kw(prompt_l, "concrete"):
        zones_patch["walls_primary"] = _pick_valid("concrete_exposed", valid_codes, "paint_cool_grey")
    elif _contains_kw(prompt_l, "sage"):
        zones_patch["walls_primary"] = _pick_valid("paint_sage", valid_codes, "paint_warm_white")

    # Wood / timber
    wood_mat: str | None = None
    if _contains_kw(prompt_l, "teak"):
        wood_mat = "cladding_wpc_teak" if is_econ else "wood_teak"
    elif _contains_kw(prompt_l, "walnut"):
        wood_mat = "wood_hpl_walnut" if is_econ else "wood_walnut"
    elif _contains_kw(prompt_l, "oak"):
        wood_mat = "wood_hpl_oak"
    elif _contains_kw(prompt_l, "wood") or _contains_kw(prompt_l, "timber") or _contains_kw(prompt_l, "maram") or "மரம்" in prompt_l:
        wood_mat = "wood_hpl_oak" if is_econ else "wood_teak"
    if wood_mat:
        wood_mat = _pick_valid(wood_mat, valid_codes, "wood_teak")
        zones_patch["accent"] = wood_mat
        zones_patch["door"] = _pick_valid("wood_hpl_oak" if is_econ else "wood_teak", valid_codes, wood_mat)
        element_mats["vertical_fins"] = _pick_valid("cladding_wpc_teak" if is_econ else "wood_teak", valid_codes, wood_mat)
        element_mats["horizontal_louvers"] = _pick_valid("cladding_wpc_teak" if is_econ else "wood_teak_louvers_h", valid_codes, wood_mat)
        element_mats["pergola"] = wood_mat
        if "walls_secondary" not in zones_patch and _contains_kw(prompt_l, "wood"):
            zones_patch["walls_secondary"] = _pick_valid("cladding_wpc_teak" if is_econ else "wood_teak_louvers_h", valid_codes, wood_mat)

    # Stone / brick / fluted / cladding
    stone_mat: str | None = None
    if _contains_kw(prompt_l, "sandstone"):
        stone_mat = "paint_sand" if is_econ else "stone_sandstone_beige"
    elif _contains_kw(prompt_l, "travertine"):
        stone_mat = "paint_sand" if is_econ else "stone_travertine"
    elif _contains_kw(prompt_l, "marble"):
        stone_mat = "paint_ivory" if is_econ else "stone_italian_marble"
    elif _contains_kw(prompt_l, "slate"):
        stone_mat = "tile_ceramic_grey" if is_econ else "stone_slate_stack"
    elif _contains_kw(prompt_l, "kadappa"):
        stone_mat = "stone_kadappa_black"
    elif _contains_kw(prompt_l, "granite"):
        stone_mat = "stone_flame_granite" if _contains_kw(prompt_l, "flame") else "stone_granite_black"
    elif _contains_kw(prompt_l, "athangudi"):
        stone_mat = "tile_athangudi_veranda"
    elif _contains_kw(prompt_l, "brick"):
        stone_mat = "cladding_brick_veneer"
    elif _contains_kw(prompt_l, "fluted"):
        stone_mat = "cladding_wpc_teak_fluted" if _contains_kw(prompt_l, "teak") else (
            "panel_fluted_warm_beige" if _contains_kw(prompt_l, "beige") or _contains_kw(prompt_l, "warm") else "cladding_charcoal_ribbed"
        )

    if stone_mat:
        stone_mat = _pick_valid(stone_mat, valid_codes, "stone_sandstone_beige")
        zones_patch["walls_secondary"] = stone_mat
        element_mats["cladding_panel"] = stone_mat
        element_mats["feature_wall"] = stone_mat
        element_mats["arched_portal"] = stone_mat
        element_mats["corner_pilaster"] = stone_mat
        element_mats["pilaster"] = stone_mat

    if _contains_kw(prompt_l, "beige") and "walls_secondary" not in zones_patch:
        zones_patch["walls_secondary"] = _pick_valid("paint_sand", valid_codes, "paint_sand")
    if _contains_kw(prompt_l, "charcoal"):
        char_mat = _pick_valid("panel_fluted_charcoal" if _contains_kw(prompt_l, "fluted") else "paint_charcoal", valid_codes, "paint_charcoal")
        zones_patch.setdefault("walls_secondary", char_mat)
        zones_patch["parapet"] = _pick_valid("paint_charcoal", valid_codes, "paint_charcoal")
    if _contains_kw(prompt_l, "terracotta"):
        zones_patch["accent"] = _pick_valid("paint_terracotta", valid_codes, "paint_terracotta")
        element_mats["jaali_screen"] = _pick_valid("tile_terracotta_jaali", valid_codes, "paint_terracotta")

    # Metals
    if _contains_kw(prompt_l, "bronze"):
        m = _pick_valid("metal_black_ms" if is_econ else "metal_bronze_anodised", valid_codes, "metal_bronze_anodised")
        zones_patch["trim"] = m
        zones_patch["window_frames"] = m
        element_mats["frame_box"] = m
        element_mats["wall_sconce"] = m
    elif _contains_kw(prompt_l, "matte black") or _contains_kw(prompt_l, "black metal") or _contains_kw(prompt_l, "black steel"):
        m = _pick_valid("metal_black_ms", valid_codes, "metal_black_ms")
        zones_patch["trim"] = m
        zones_patch["window_frames"] = m
        element_mats["frame_box"] = m
        element_mats["cnc_screen"] = _pick_valid("metal_decorative_screen", valid_codes, m)
    elif _contains_kw(prompt_l, "corten"):
        m = _pick_valid("metal_corten", valid_codes, "metal_black_ms")
        zones_patch["accent"] = m
        element_mats["cnc_screen"] = m

    if _contains_kw(prompt_l, "glass"):
        zones_patch["glass"] = _pick_valid("glass_reflective_blue" if is_lux else "glass_tinted_grey" if not is_econ else "glass_clear", valid_codes, "glass_clear")

    return {"zones": zones_patch, "element_mats": element_mats}


def _overlaps_existing(el: dict[str, Any], existing: list[dict[str, Any]]) -> bool:
    r = Rect(el["x"], el["width"], el["y"], el["height"])
    for other in existing:
        if other.get("facade") != el["facade"] or other.get("visible") is False:
            continue
        if r.overlaps(Rect(other["x"], other["width"], other["y"], other["height"])):
            return True
    return False


def _find_free_slot(
    g: StructureGeometry,
    facade: str,
    y0: float,
    h: float,
    pref_w: float,
    existing: list[dict[str, Any]],
    opaque: bool,
) -> tuple[float, float] | None:
    length = g.facade_length(facade)
    if opaque:
        strips = free_strips(g, facade, y0, y0 + h, margin=0.15, min_w=0.25)
    else:
        strips = [(0.1, max(0.1, length - 0.1))]
    if not strips:
        return None
    # Sort widest first
    for a, b in sorted(strips, key=lambda s: s[1] - s[0], reverse=True):
        span = b - a
        if span < 0.25:
            continue
        w = min(pref_w, span)
        # Try center, left, right inside strip to avoid overlapping existing elements
        for cx in (a + (span - w) / 2, a, b - w):
            cand = {"facade": facade, "x": round(cx, 3), "width": round(w, 3), "y": round(y0, 3), "height": round(h, 3)}
            if not _overlaps_existing(cand, existing):
                return round(cx, 3), round(w, 3)
        # If all overlap existing, still return center if opaque check passes
        if not opaque:
            return round(a + (span - w) / 2, 3), round(w, 3)
    return None


def _place_copilot_element(
    g: StructureGeometry,
    el_type: str,
    facade: str,
    zones: dict[str, str],
    element_mats: dict[str, str],
    existing: list[dict[str, Any]],
    next_id: str,
    top_h: float,
    parapet_h: float,
) -> dict[str, Any] | None:
    length = g.facade_length(facade)
    plinth = g.plinth_height
    ground_h = g.floors[0].height if g.floors else 3.0

    def build_el(x: float, w: float, y: float, h: float, depth: float, m: str, **extra: Any) -> dict[str, Any]:
        d: dict[str, Any] = {
            "id": next_id,
            "type": el_type,
            "facade": facade,
            "x": round(max(0.0, x), 3),
            "width": round(min(w, max(0.2, length - max(0.0, x))), 3),
            "y": round(max(0.0, y), 3),
            "height": round(max(0.2, h), 3),
            "depth": round(depth, 3),
            "material": m,
            "visible": True,
            "locked": False,
        }
        d.update(extra)
        return d

    fac_windows = [o for o in g.openings if o.facade == facade and o.type == "window"]
    fac_doors = [o for o in g.openings if o.facade == facade and o.type in ("door", "garage")]

    if el_type == "vertical_fins":
        m = element_mats.get("vertical_fins") or zones.get("accent") or "wood_teak"
        if fac_windows:
            o = max(fac_windows, key=lambda op: op.width)
            w = min(o.width + 0.24, length)
            x = max(0.0, min(length - w, o.x - 0.12))
            y = g.floor_base(o.floor)
            h = g.floors[o.floor].height
            cand = build_el(x, w, y, h, 0.28, m, count=max(4, int(w / 0.24)), spacing_m=0.24, rotation_deg=15.0)
            if not _overlaps_existing(cand, existing):
                return cand
        slot = _find_free_slot(g, facade, plinth, top_h - plinth, min(1.8, length * 0.35), existing, opaque=False)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth, top_h - plinth, 0.28, m, count=max(4, int(slot[1] / 0.24)), spacing_m=0.24, rotation_deg=15.0)

    if el_type == "horizontal_louvers":
        m = element_mats.get("horizontal_louvers") or "wood_teak_louvers_h"
        if fac_windows:
            o = max(fac_windows, key=lambda op: op.width * op.height)
            w = min(o.width + 0.2, length)
            x = max(0.0, min(length - w, o.x - 0.1))
            y = g.floor_base(o.floor) + o.sill
            cand = build_el(x, w, y, o.height, 0.18, m, count=max(5, int(o.height / 0.16)), spacing_m=0.16)
            if not _overlaps_existing(cand, existing):
                return cand
        slot = _find_free_slot(g, facade, plinth + 0.8, 1.4, 1.5, existing, opaque=False)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth + 0.8, 1.4, 0.18, m, count=8, spacing_m=0.16)

    if el_type in ("jaali_screen", "cnc_screen"):
        default_m = "tile_terracotta_jaali" if el_type == "jaali_screen" else "metal_decorative_screen"
        m = element_mats.get(el_type) or (default_m if default_m in CATALOG_CODES else zones.get("accent", default_m))
        slot = _find_free_slot(g, facade, plinth + 0.15, top_h - plinth - 0.15, 1.4, existing, opaque=False)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth + 0.15, top_h - plinth - 0.15, 0.14, m, lattice_density=1.0, frame_thickness=0.06)

    if el_type == "arched_portal":
        m = element_mats.get("arched_portal") or zones.get("trim") or "stone_sandstone_beige"
        if fac_doors:
            d = fac_doors[0]
            w = min(length, d.width + 0.56)
            x = max(0.0, min(length - w, d.x - 0.28))
            y = g.floor_base(d.floor)
            h = min(ground_h, d.height + 0.45)
            cand = build_el(x, w, y, h, 0.38, m, variant="portal")
            if not _overlaps_existing(cand, existing):
                return cand
        slot = _find_free_slot(g, facade, plinth, min(2.6, ground_h), 1.9, existing, opaque=False)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth, min(2.6, ground_h), 0.38, m, variant="portal")

    if el_type == "frame_box":
        m = element_mats.get("frame_box") or zones.get("trim") or "metal_bronze_anodised"
        targets = fac_windows or fac_doors
        if targets:
            o = max(targets, key=lambda op: op.width * op.height)
            w = min(length, o.width + 0.36)
            x = max(0.0, min(length - w, o.x - 0.18))
            y = max(0.1, g.floor_base(o.floor) + o.sill - 0.16)
            cand = build_el(x, w, y, o.height + 0.32, 0.35, m, variant="portal", frame_thickness=0.14)
            if not _overlaps_existing(cand, existing):
                return cand
        slot = _find_free_slot(g, facade, plinth + 0.6, 1.6, 1.8, existing, opaque=False)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth + 0.6, 1.6, 0.35, m, variant="portal", frame_thickness=0.14)

    if el_type in ("canopy", "sloped_chajja"):
        m = element_mats.get(el_type) or zones.get("trim") or "concrete_exposed"
        targets = fac_doors if el_type == "canopy" and fac_doors else (fac_windows or fac_doors)
        if targets:
            o = targets[0]
            w = min(length, o.width + 0.6)
            x = max(0.0, min(length - w, o.x - 0.3))
            y = min(top_h - 0.25, g.floor_base(o.floor) + o.sill + o.height + 0.06)
            h = 0.32 if el_type == "sloped_chajja" else 0.18
            d = 0.65 if el_type == "sloped_chajja" else 0.95
            cand = build_el(x, w, y, h, d, m, bracket_style="cantilever")
            if not _overlaps_existing(cand, existing):
                return cand
        slot = _find_free_slot(g, facade, plinth + 2.2, 0.28, 1.8, existing, opaque=False)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth + 2.2, 0.28, 0.75, m, bracket_style="cantilever")

    if el_type == "pergola":
        m = element_mats.get("pergola") or zones.get("accent") or "wood_teak"
        w = min(length * 0.55, 3.6)
        x = max(0.2, (length - w) / 2)
        cand = build_el(x, w, top_h, 2.2, min(2.4, max(1.4, g.depth * 0.3)), m, count=8, bracket_style="cantilever")
        return None if _overlaps_existing(cand, existing) else cand

    if el_type == "planter_box":
        m = element_mats.get("planter_box") or zones.get("plinth") or "stone_sandstone_beige"
        slot = _find_free_slot(g, facade, plinth, 0.48, 1.4, existing, opaque=False)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth, 0.45, 0.38, m)

    if el_type == "green_wall":
        m = "paint_sage" if "paint_sage" in CATALOG_CODES else zones.get("accent", "paint_sage")
        slot = _find_free_slot(g, facade, plinth + 0.2, min(2.2, top_h - plinth - 0.3), 1.4, existing, opaque=True)
        if not slot:
            return None
        return build_el(slot[0], slot[1], plinth + 0.2, min(2.2, top_h - plinth - 0.3), 0.16, m, frame_thickness=0.055)

    if el_type in ("wall_sconce", "exterior_light"):
        m = element_mats.get("wall_sconce") or zones.get("window_frames") or "metal_bronze_anodised"
        slot = _find_free_slot(g, facade, plinth + 1.5, 0.42, 0.24, existing, opaque=True)
        if not slot:
            return None
        return build_el(slot[0], min(0.24, slot[1]), plinth + 1.5, 0.42, 0.14, m)

    if el_type in ("cladding_panel", "feature_wall"):
        m = element_mats.get(el_type) or zones.get("walls_secondary") or "stone_slate_stack"
        slot = _find_free_slot(g, facade, plinth, top_h - plinth, 1.4, existing, opaque=True)
        if not slot:
            return None
        treatment = "ribbed" if el_type == "feature_wall" else "recessed"
        return build_el(slot[0], slot[1], plinth, top_h - plinth, 0.14 if el_type == "feature_wall" else 0.1, m, surface_treatment=treatment)

    if el_type in ("pilaster", "corner_pilaster"):
        m = element_mats.get(el_type) or zones.get("trim") or "stone_cladding_ashlar"
        slot = _find_free_slot(g, facade, plinth, top_h - plinth, 0.38, existing, opaque=True)
        if not slot:
            return None
        return build_el(slot[0], min(0.42, slot[1]), plinth, top_h - plinth, 0.16, m)

    if el_type == "band":
        m = zones.get("accent") or "stone_kota_grey"
        y = max(plinth, g.floor_base(1) - 0.22 if len(g.floors) > 1 else top_h - 0.24)
        slot = _find_free_slot(g, facade, y, 0.2, length, existing, opaque=True)
        if not slot:
            return None
        return build_el(slot[0], slot[1], y, 0.2, 0.08, m)

    if el_type == "cornice":
        m = zones.get("trim") or "concrete_white_precast"
        y = top_h + parapet_h - 0.24
        cand = build_el(0.0, length, max(plinth, y), 0.24, 0.3, m)
        return None if _overlaps_existing(cand, existing) else cand

    if el_type == "parapet_decor":
        m = zones.get("accent") or "metal_black_ms"
        y = top_h + parapet_h - 0.05
        w = max(1.0, length - 0.8)
        cand = build_el((length - w) / 2, w, y, 0.55, 0.14, m, count=10)
        return None if _overlaps_existing(cand, existing) else cand

    if el_type == "nameplate_plaque":
        m = zones.get("window_frames") or "metal_black_ms"
        slot = _find_free_slot(g, facade, plinth + 1.3, 0.3, 0.56, existing, opaque=True)
        if not slot:
            return None
        return build_el(slot[0], min(0.56, slot[1]), plinth + 1.3, 0.3, 0.08, m)

    if el_type == "compound_wall_gate":
        m = zones.get("plinth") or "stone_flame_granite"
        return build_el(0.0, length, 0.0, 1.35, 0.45, m)

    if el_type == "parking_pergola":
        m = element_mats.get("pergola") or zones.get("accent") or "cladding_wpc_teak_fluted"
        w = min(length * 0.48, 3.2)
        return build_el(0.15, w, plinth, 2.5, 2.6, m, count=7, bracket_style="cantilever")

    if el_type == "rooftop_solar_array":
        m = "metal_black_ms" if "metal_black_ms" in CATALOG_CODES else zones.get("window_frames", "metal_black_ms")
        w = min(length * 0.52, 3.6)
        return build_el(max(0.2, (length - w) / 2), w, top_h + parapet_h, 0.65, 1.6, m, count=6)

    if el_type == "water_tank_screen":
        m = zones.get("accent") or "cladding_wpc_teak_fluted"
        w = min(length * 0.28, 1.8)
        return build_el(max(0.2, length - w - 0.35), w, top_h, 1.45, 1.35, m, count=8)

    if el_type == "ac_louver_screen":
        m = element_mats.get("ac_louver_screen") or zones.get("accent") or "cladding_charcoal_ribbed"
        slot = _find_free_slot(g, facade, plinth + 1.4, 0.85, 1.05, existing, opaque=True)
        if not slot:
            return None
        return build_el(slot[0], min(1.05, slot[1]), plinth + 1.4, 0.85, 0.42, m, count=6)

    if el_type == "balcony_planter_greens":
        m = element_mats.get("planter_box") or zones.get("accent") or "cladding_wpc_teak_fluted"
        y = g.floor_base(1) + 0.05 if len(g.floors) > 1 else plinth
        return build_el(max(0.15, length * 0.2), min(1.8, length * 0.4), y, 0.52, 0.44, m)

    if el_type == "gate_pillar_lamp":
        m = element_mats.get("wall_sconce") or zones.get("trim") or "metal_bronze_anodised"
        slot = _find_free_slot(g, facade, plinth + 1.2, 0.55, 0.42, existing, opaque=True)
        if not slot:
            return None
        return build_el(slot[0], min(0.42, slot[1]), plinth + 1.2, 0.55, 0.16, m)

    return None


def _compute_changes(
    before: dict[str, Any],
    after: dict[str, Any],
    lighting_mood: str | None,
) -> list[dict[str, str | None]]:
    changes: list[dict[str, str | None]] = []
    if after.get("style") != before.get("style"):
        label = STYLES.get(after["style"], {}).get("label", after["style"])
        changes.append({"category": "style", "description": f"Style → {label}", "facade": None})

    changed_zones = [
        k for k in ZONES if before.get("zones", {}).get(k) != after.get("zones", {}).get(k)
    ]
    if changed_zones:
        sample = ", ".join(z.replace("_", " ").title() for z in changed_zones[:3])
        more = f" +{len(changed_zones) - 3}" if len(changed_zones) > 3 else ""
        changes.append({"category": "material", "description": f"Updated {sample}{more}", "facade": None})

    before_els = {e["id"]: e for e in before.get("elements", [])}
    after_els = {e["id"]: e for e in after.get("elements", [])}
    for eid, el in after_els.items():
        if eid not in before_els:
            lbl = ELEMENT_LABELS.get(el["type"], el["type"])
            changes.append({"category": "element", "description": f"+ {lbl} ({el['facade'].title()})", "facade": el["facade"]})
    for eid, el in before_els.items():
        if eid not in after_els:
            lbl = ELEMENT_LABELS.get(el["type"], el["type"])
            changes.append({"category": "element", "description": f"− Removed {lbl} ({el['facade'].title()})", "facade": el["facade"]})

    if after.get("roof_override") != before.get("roof_override") and after.get("roof_override"):
        prof = after["roof_override"].get("profile") or "updated"
        changes.append({"category": "roof", "description": f"Roof → {str(prof).title()}", "facade": None})

    if after.get("parapet_config") != before.get("parapet_config") and after.get("parapet_config"):
        pstyle = str(after["parapet_config"].get("style") or "solid").replace("_", " ").title()
        changes.append({"category": "parapet", "description": f"Parapet → {pstyle}", "facade": None})
    elif after.get("balcony_style") != before.get("balcony_style"):
        changes.append({"category": "parapet", "description": f"Railing → {after['balcony_style'].title()}", "facade": None})

    if lighting_mood:
        mood_label = {"daylight": "Daylight", "golden_hour": "Golden Hour", "dusk": "Dusk"}[lighting_mood]
        changes.append({"category": "lighting", "description": f"Lighting → {mood_label}", "facade": None})
    elif after.get("lighting") != before.get("lighting"):
        changes.append({"category": "lighting", "description": "Updated facade lighting", "facade": None})

    return changes


def _infer_mood_from_prompt(prompt_l: str, materials: dict[str, str]) -> Literal["light", "dark", "warm", "earthy"] | None:
    if any(_contains_kw(prompt_l, k) for k in ("dark", "charcoal", "black", "karuppu")):
        return "dark"
    if any(_contains_kw(prompt_l, k) for k in ("earthy", "terracotta", "sandstone", "clay", "brick")):
        return "earthy"
    if any(_contains_kw(prompt_l, k) for k in ("warm", "teak", "timber", "wood", "golden", "maram")):
        return "warm"
    if any(_contains_kw(prompt_l, k) for k in ("white", "vellai", "ivory", "light", "bright")) or "வெள்ளை" in prompt_l:
        return "light"
    prim = materials.get("walls_primary", "")
    if "white" in prim or "ivory" in prim:
        return "light"
    if "charcoal" in prim or "black" in prim:
        return "dark"
    return None


def _default_zone_for_symbol(el_type: str) -> str:
    if el_type in ("vertical_fins", "horizontal_louvers", "sloped_chajja", "frame_box"):
        return "windows"
    if el_type in ("arched_portal", "canopy", "nameplate_plaque", "wall_sconce", "exterior_light", "gate_pillar_lamp"):
        return "entrance"
    if el_type in ("balcony_planter_greens", "jaali_screen", "cnc_screen"):
        return "balcony"
    if el_type in ("parapet_decor", "cornice"):
        return "parapet"
    if el_type in ("pergola", "rooftop_solar_array", "water_tank_screen"):
        return "roof"
    if el_type in ("compound_wall_gate", "parking_pergola", "ac_louver_screen", "planter_box"):
        return "ground_floor"
    return "columns"


def extract_rules_intent(
    prompt: str,
    *,
    facade_scope: str = "front",
    budget_tier: str = "standard",
    known_materials: set[str] | None = None,
) -> DesignIntent:
    """Parse English/Tamil/Tanglish prompt deterministically into a valid DesignIntent."""
    valid_codes = set(known_materials) if known_materials else set(CATALOG_CODES)
    allowed = build_allowed_catalog(valid_codes)
    prompt_l = prompt.lower().strip()
    eff_facade: Literal["front", "rear", "left", "right"] = "front"
    for fac in ("rear", "left", "right"):
        if _contains_kw(prompt_l, fac):
            eff_facade = fac
            break

    matched_style: str | None = None
    for kws, style_key, _label, _z_ov, _els in STYLE_PRESETS:
        if any(_contains_kw(prompt_l, kw) for kw in kws):
            matched_style = style_key
            break

    raw_budget = "budget" if budget_tier == "economy" else budget_tier
    if _contains_kw(prompt_l, "luxury"):
        raw_budget = "luxury"
    elif _contains_kw(prompt_l, "premium"):
        raw_budget = "premium"
    elif _contains_kw(prompt_l, "budget") or _contains_kw(prompt_l, "economy") or _contains_kw(prompt_l, "affordable"):
        raw_budget = "budget"

    intent_budget: Literal["low", "medium", "high"] | None = (
        "low" if raw_budget == "budget" else "high" if raw_budget in ("premium", "luxury") else "medium"
    )

    mat_info = _detect_materials(prompt_l, raw_budget, valid_codes)
    materials = {k: v for k, v in mat_info["zones"].items() if k in allowed["material_zones"] and v in allowed["materials"]}

    balcony_style: Literal["glass", "metal", "solid", "jaali"] | None = None
    if _has_negation(prompt_l, "balcony") or "பால்கனி வேண்டாம்" in prompt_l or _contains_kw(prompt_l, "solid parapet"):
        balcony_style = "solid"
    elif _contains_kw(prompt_l, "glass railing") or _contains_kw(prompt_l, "glass balustrade"):
        balcony_style = "glass"
    elif _contains_kw(prompt_l, "jaali") or _contains_kw(prompt_l, "jali"):
        balcony_style = "jaali"
    elif _contains_kw(prompt_l, "metal railing"):
        balcony_style = "metal"

    remove_types: list[str] = []
    for kws, el_types in REMOVAL_GROUPS:
        for kw in kws:
            if _has_negation(prompt_l, kw):
                for et in sorted(el_types):
                    if et in allowed["symbol_ids"] and et not in remove_types:
                        remove_types.append(et)

    add_els: list[IntentElementAdd] = []
    seen_adds: set[str] = set()
    for kws, el_type in ADDITIVE_PATTERNS:
        for kw in kws:
            if _contains_kw(prompt_l, kw) and not _has_negation(prompt_l, kw):
                if el_type not in seen_adds and el_type not in remove_types and el_type in allowed["symbol_ids"]:
                    seen_adds.add(el_type)
                    add_els.append(IntentElementAdd(symbol_id=el_type, facade=eff_facade, zone=_default_zone_for_symbol(el_type)))
                break

    lighting_mood: Literal["daylight", "golden_hour", "dusk"] | None = None
    if any(_contains_kw(prompt_l, kw) for kw in ("dusk", "night", "evening", "warm lights", "warm dusk", "glow", "uplight", "uplights")):
        lighting_mood = "dusk"
    elif any(_contains_kw(prompt_l, kw) for kw in ("golden hour", "golden", "sunset")):
        lighting_mood = "golden_hour"
    elif any(_contains_kw(prompt_l, kw) for kw in ("daylight", "day", "bright", "morning")):
        lighting_mood = "daylight"

    roof_profile: Literal["flat", "gable", "hip", "shed"] | None = None
    if _contains_kw(prompt_l, "gable roof") or _contains_kw(prompt_l, "pitched roof") or _contains_kw(prompt_l, "sloped roof"):
        roof_profile = "gable"
    elif _contains_kw(prompt_l, "hip roof"):
        roof_profile = "hip"
    elif _contains_kw(prompt_l, "shed roof"):
        roof_profile = "shed"
    elif _contains_kw(prompt_l, "flat roof"):
        roof_profile = "flat"

    parapet_style: Literal["solid", "stepped", "louvered", "glass_railing", "perforated"] | None = None
    if _contains_kw(prompt_l, "glass railing") or _contains_kw(prompt_l, "glass balustrade"):
        parapet_style = "glass_railing"
    elif _contains_kw(prompt_l, "louvered parapet") or _contains_kw(prompt_l, "slatted parapet"):
        parapet_style = "louvered"
    elif _contains_kw(prompt_l, "stepped parapet"):
        parapet_style = "stepped"
    elif _contains_kw(prompt_l, "perforated parapet") or _contains_kw(prompt_l, "jaali parapet"):
        parapet_style = "perforated"
    elif _contains_kw(prompt_l, "solid parapet"):
        parapet_style = "solid"

    mood = _infer_mood_from_prompt(prompt_l, materials)
    nothing_matched = (
        matched_style is None
        and not materials
        and balcony_style is None
        and not add_els
        and not remove_types
        and lighting_mood is None
        and roof_profile is None
        and parapet_style is None
        and mood is None
    )
    clarifying = (
        "Could you share a preferred style or finish — for example Kerala tropical, Chettinad heritage, white minimalist, or teak louvers?"
        if nothing_matched
        else None
    )

    return DesignIntent(
        style=matched_style,
        colour_mood=mood,
        materials=materials,
        balcony_style=balcony_style,
        budget_tier=intent_budget if nothing_matched is False else None,
        add_elements=add_els,
        remove_element_types=remove_types,
        lighting_mood=lighting_mood,
        roof_profile=roof_profile,
        parapet_style=parapet_style,
        notes=prompt.strip()[:200],
        clarifying_question=clarifying,
        language_detected=detect_language(prompt),
    )


def resolve_design_intent(
    prompt: str,
    *,
    facade_scope: str = "front",
    budget_tier: str = "standard",
    known_materials: set[str] | None = None,
    mode: str = "auto",
    llm_client: httpx.Client | None = None,
    db: Any = None,
    user: Any = None,
    project_id: str | None = None,
    elevation_id: str | None = None,
) -> tuple[DesignIntent, Literal["llm", "rules"], list[str]]:
    """Resolve user text into a validated DesignIntent via LLM (if enabled/under quota) or rules fallback."""
    settings = get_settings()
    valid_codes = set(known_materials) if known_materials else set(CATALOG_CODES)
    allowed = build_allowed_catalog(valid_codes)
    warnings: list[str] = []

    has_key = bool(settings.anthropic_api_key if settings.llm_provider == "anthropic" else settings.gemini_api_key)
    wants_llm = mode != "rules" and (settings.llm_copilot_enabled or mode == "llm") and (has_key or llm_client is not None)

    if wants_llm:
        if db is not None and user is not None:
            check_llm_copilot_quota(db, user, strict=True)
        try:
            intent = parse_design_intent(prompt, allowed, client=llm_client)
            if db is not None and user is not None:
                record_llm_copilot_call(
                    db,
                    user,
                    project_id=project_id,
                    elevation_id=elevation_id,
                    provider=settings.llm_provider,
                )
            return intent, "llm", warnings
        except AppError:
            raise
        except Exception:
            logger.warning("llm_intent_fallback_to_rules", extra={"provider": settings.llm_provider})
            warnings.append("AI intent parser temporarily unavailable — applied instant Studio AI rules.")

    rules_intent = extract_rules_intent(
        prompt,
        facade_scope=facade_scope,
        budget_tier=budget_tier,
        known_materials=valid_codes,
    )
    return rules_intent, "rules", warnings


_MOOD_WALL_MATERIAL: dict[str, tuple[str, str]] = {
    "light": ("paint_warm_white", "stone_kota_grey"),
    "dark": ("paint_charcoal", "stone_kadappa_black"),
    "warm": ("texture_weather_coat", "cladding_wpc_teak_fluted"),
    "earthy": ("texture_rustic_plaster", "stone_sandstone_beige"),
}


def run_design_copilot(
    prompt: str,
    geometry: dict[str, Any],
    current_design: dict[str, Any],
    *,
    facade_scope: str = "front",
    budget_tier: str = "standard",
    budget: str | None = None,
    creativity_level: str = "balanced",
    known_materials: set[str] | None = None,
    confirmed_intent: DesignIntent | dict[str, Any] | None = None,
    mode: str = "auto",
    llm_client: httpx.Client | None = None,
    db: Any = None,
    user: Any = None,
    project_id: str | None = None,
    elevation_id: str | None = None,
) -> dict[str, Any]:
    """Translate a natural-language elevation prompt into a verified ElevationDesign proposal."""
    g = StructureGeometry.model_validate(geometry)
    base_design = ElevationDesign.model_validate(current_design).model_dump()
    proposed = copy.deepcopy(base_design)
    valid_codes = (known_materials & CATALOG_CODES) if known_materials else set(CATALOG_CODES)
    if known_materials:
        valid_codes = set(known_materials)

    allowed = build_allowed_catalog(valid_codes)
    if confirmed_intent is not None:
        resolved_intent = (
            confirmed_intent
            if isinstance(confirmed_intent, DesignIntent)
            else validate_intent_against_allowed(confirmed_intent, allowed)
        )
        intent_source: Literal["llm", "rules"] = "llm" if get_settings().llm_copilot_enabled and mode != "rules" else "rules"
        warnings: list[str] = []
    else:
        resolved_intent, intent_source, warnings = resolve_design_intent(
            prompt,
            facade_scope=facade_scope,
            budget_tier=budget or budget_tier,
            known_materials=valid_codes,
            mode=mode,
            llm_client=llm_client,
            db=db,
            user=user,
            project_id=project_id,
            elevation_id=elevation_id,
        )

    prompt_l = prompt.lower().strip()
    constraints = analyze_facade_constraints(g)
    top_h = float(constraints["built_top_h"])
    parapet_h = float((proposed.get("parapet_config") or {}).get("height_m") or g.roof.parapet_height)

    target_facades: list[str] = ["front"]
    if facade_scope == "all" or _contains_kw(prompt_l, "all facades") or _contains_kw(prompt_l, "all sides"):
        target_facades = ["front", "right", "left", "rear"]
    else:
        for fac in ("rear", "left", "right"):
            if _contains_kw(prompt_l, fac):
                target_facades.append(fac)

    # 1. Style / Theme Intent
    matched_preset: tuple[str, str, dict[str, str], list[str]] | None = None
    if confirmed_intent is not None or intent_source == "llm":
        if resolved_intent.style and resolved_intent.style in STYLES:
            proposed["style"] = resolved_intent.style
            for _kws, style_key, theme_label, z_ov, def_els in STYLE_PRESETS:
                if style_key == resolved_intent.style:
                    matched_preset = (style_key, theme_label, z_ov, def_els)
                    for zk, zv in z_ov.items():
                        if zk in ZONES:
                            proposed["zones"][zk] = _pick_valid(zv, valid_codes, proposed["zones"][zk])
                    break
    else:
        for kws, style_key, theme_label, z_ov, def_els in STYLE_PRESETS:
            if any(_contains_kw(prompt_l, kw) for kw in kws):
                matched_preset = (style_key, theme_label, z_ov, def_els)
                break
        if matched_preset:
            style_key, _, z_ov, _ = matched_preset
            proposed["style"] = style_key
            for zk, zv in z_ov.items():
                if zk in ZONES:
                    proposed["zones"][zk] = _pick_valid(zv, valid_codes, proposed["zones"][zk])

    is_bold = creativity_level == "bold"
    if is_bold and not matched_preset:
        # Elevate palette depth harmoniously across walls, plinth, parapet and glazing
        bold_zones = {
            "walls_secondary": _pick_valid("cladding_charcoal_ribbed", valid_codes, "cladding_acp_charcoal"),
            "accent": _pick_valid("cladding_wpc_teak_fluted", valid_codes, "cladding_wpc_teak"),
            "plinth": _pick_valid("stone_flame_granite", valid_codes, "stone_granite_black"),
            "glass": _pick_valid("glass_tinted_frosted", valid_codes, "glass_tinted_grey"),
            "parapet": _pick_valid("paint_charcoal", valid_codes, "paint_charcoal"),
        }
        for zk, zv in bold_zones.items():
            if zk in ZONES:
                proposed["zones"][zk] = zv

    # 2. Budget Tier Intent (aligned with ElevationDesign.budget: budget | standard | premium | luxury)
    raw_budget = budget or budget_tier
    eff_budget = "budget" if raw_budget == "economy" else raw_budget
    if (confirmed_intent is not None or intent_source == "llm") and resolved_intent.budget_tier:
        eff_budget = {"low": "budget", "medium": "standard", "high": "premium"}[resolved_intent.budget_tier]
    elif _contains_kw(prompt_l, "luxury"):
        eff_budget = "luxury"
    elif _contains_kw(prompt_l, "premium"):
        eff_budget = "premium"
    elif _contains_kw(prompt_l, "budget") or _contains_kw(prompt_l, "economy") or _contains_kw(prompt_l, "affordable"):
        eff_budget = "budget"

    if eff_budget == "budget":
        proposed["budget"] = "budget"
        if proposed["zones"].get("accent") == "metal_bronze_anodised":
            proposed["zones"]["accent"] = _pick_valid("metal_black_ms", valid_codes, proposed["zones"]["accent"])
        if proposed["zones"].get("walls_secondary") in ("stone_travertine", "stone_italian_marble"):
            proposed["zones"]["walls_secondary"] = _pick_valid("paint_sand", valid_codes, "paint_sand")
    elif eff_budget == "premium":
        proposed["budget"] = "premium"
        if proposed["zones"].get("window_frames") == "metal_upvc_white":
            proposed["zones"]["window_frames"] = _pick_valid("metal_black_ms", valid_codes, "metal_bronze_anodised")
    elif eff_budget == "luxury":
        proposed["budget"] = "luxury"
        if proposed["zones"].get("window_frames") == "metal_upvc_white":
            proposed["zones"]["window_frames"] = _pick_valid("metal_bronze_anodised", valid_codes, "metal_black_ms")
    else:
        eff_budget = "standard"
        proposed["budget"] = "standard"

    # 3. Material & Colour Overrides
    mat_info: dict[str, Any] = {"zones": {}, "element_mats": {}}
    if confirmed_intent is not None or intent_source == "llm":
        if resolved_intent.colour_mood and resolved_intent.colour_mood in _MOOD_WALL_MATERIAL:
            p_mat, p_sec = _MOOD_WALL_MATERIAL[resolved_intent.colour_mood]
            proposed["zones"]["walls_primary"] = _pick_valid(p_mat, valid_codes, proposed["zones"]["walls_primary"])
            if "walls_secondary" not in resolved_intent.materials:
                proposed["zones"]["walls_secondary"] = _pick_valid(p_sec, valid_codes, proposed["zones"]["walls_secondary"])
        for zk, zv in resolved_intent.materials.items():
            if zk in ZONES:
                proposed["zones"][zk] = _pick_valid(zv, valid_codes, proposed["zones"][zk])
    else:
        mat_info = _detect_materials(prompt_l, eff_budget, valid_codes)
        for zk, zv in mat_info["zones"].items():
            if zk in ZONES:
                proposed["zones"][zk] = zv

    # 4. Removals / Cleanup (respecting locked=True)
    remove_types: set[str] = set()
    clear_all_unlocked = False
    if confirmed_intent is not None or intent_source == "llm":
        for sid in resolved_intent.remove_element_types:
            remove_types.add(SYMBOL_ID_TO_ELEMENT_TYPE.get(sid, sid))
    else:
        if _contains_kw(prompt_l, "clear front") or _contains_kw(prompt_l, "clear all") or _contains_kw(prompt_l, "clean modern") or _contains_kw(prompt_l, "minimalist clean"):
            clear_all_unlocked = True
        for kws, el_types in REMOVAL_GROUPS:
            for kw in kws:
                if _has_negation(prompt_l, kw):
                    remove_types |= el_types

    if clear_all_unlocked or remove_types:
        kept_els: list[dict[str, Any]] = []
        for el in proposed.get("elements", []):
            in_scope = el.get("facade") in target_facades
            matches = clear_all_unlocked or (el.get("type") in remove_types)
            if in_scope and matches:
                if el.get("locked"):
                    lbl = ELEMENT_LABELS.get(el["type"], el["type"])
                    warnings.append(f"Kept locked {lbl} on {el['facade']} (unlock it to remove).")
                    kept_els.append(el)
                continue
            kept_els.append(el)
        proposed["elements"] = kept_els

    # 5. Additive Elements (explicitly requested, or cohesive preset defaults)
    requested_types: list[str] = []
    if confirmed_intent is not None or intent_source == "llm":
        for item in resolved_intent.add_elements:
            et = SYMBOL_ID_TO_ELEMENT_TYPE.get(item.symbol_id, item.symbol_id)
            if et not in requested_types and et not in remove_types:
                requested_types.append(et)
    else:
        for kws, el_type in ADDITIVE_PATTERNS:
            for kw in kws:
                if _contains_kw(prompt_l, kw) and not _has_negation(prompt_l, kw) and el_type not in requested_types:
                    if el_type not in remove_types:
                        requested_types.append(el_type)
                    break

    if not requested_types and not clear_all_unlocked and not remove_types and matched_preset:
        requested_types = list(matched_preset[3])
    if is_bold and not clear_all_unlocked and not remove_types:
        bold_palette_els = (
            list(matched_preset[3])
            if matched_preset
            else ["frame_box", "cladding_panel", "vertical_fins", "wall_sconce"]
        )
        for et in bold_palette_els:
            if et not in requested_types and et not in remove_types:
                requested_types.append(et)
        if len(requested_types) < 4:
            for extra_et in ("wall_sconce", "sloped_chajja", "planter_box", "vertical_fins"):
                if extra_et not in requested_types and extra_et not in remove_types:
                    requested_types.append(extra_et)
                if len(requested_types) >= 4:
                    break

    existing_ids = {e["id"] for e in proposed.get("elements", [])}
    seq = 1
    for fac in target_facades:
        # Place primary hero elements on front; limit secondary facades to architectural accents
        fac_types = requested_types if fac == "front" else [t for t in requested_types if t in ("vertical_fins", "cladding_panel", "jaali_screen", "wall_sconce", "sloped_chajja", "band")]
        for el_type in fac_types:
            # Skip adding a duplicate type if one already exists on this facade unless explicitly empty
            if any(e.get("facade") == fac and e.get("type") == el_type for e in proposed["elements"]):
                continue
            while f"ai_{seq}" in existing_ids:
                seq += 1
            new_id = f"ai_{seq}"
            candidate = _place_copilot_element(
                g,
                el_type,
                fac,
                proposed["zones"],
                mat_info["element_mats"],
                proposed["elements"],
                new_id,
                top_h,
                parapet_h,
            )
            if candidate is None:
                if fac == "front":
                    lbl = ELEMENT_LABELS.get(el_type, el_type)
                    warnings.append(f"Skipped {lbl} on {fac}: no opening-free strip available.")
                continue
            # Validate opaque clearance strictly against StructureGeometry
            if candidate["type"] in OPAQUE_TYPES:
                blocked = opening_rects(g, fac) + structural_rects(g, fac)
                if any(Rect(candidate["x"], candidate["width"], candidate["y"], candidate["height"]).overlaps(r) for r in blocked):
                    continue
            proposed["elements"].append(candidate)
            existing_ids.add(new_id)

    # 6. Roof & Parapet Intents
    ro = dict(proposed.get("roof_override") or {})
    roof_changed = False
    if (confirmed_intent is not None or intent_source == "llm") and resolved_intent.roof_profile:
        prof = resolved_intent.roof_profile
        ro.update({"profile": prof, "pitch_deg": 0.0 if prof == "flat" else 22.0, "overhang_m": 0.3 if prof == "flat" else 0.75, "ridge_trim": True})
        roof_changed = True
    elif _contains_kw(prompt_l, "gable roof") or _contains_kw(prompt_l, "pitched roof") or _contains_kw(prompt_l, "sloped roof") or (_contains_kw(prompt_l, "kerala") and not _contains_kw(prompt_l, "flat roof")):
        ro.update({"profile": "gable", "pitch_deg": 24.0, "overhang_m": 0.75, "ridge_trim": True})
        if _contains_kw(prompt_l, "kerala") or _contains_kw(prompt_l, "tropical") or _contains_kw(prompt_l, "clay"):
            ro["roof_material"] = _pick_valid("roof_clay_mangalore", valid_codes, proposed["zones"]["roof"])
        roof_changed = True
    elif _contains_kw(prompt_l, "hip roof"):
        ro.update({"profile": "hip", "pitch_deg": 22.0, "overhang_m": 0.75, "ridge_trim": True})
        roof_changed = True
    elif _contains_kw(prompt_l, "shed roof"):
        ro.update({"profile": "shed", "pitch_deg": 15.0, "overhang_m": 0.6})
        roof_changed = True
    elif _contains_kw(prompt_l, "flat roof"):
        ro.update({"profile": "flat", "pitch_deg": 0.0})
        roof_changed = True
    elif is_bold and not roof_changed and proposed["style"] in ("traditional_indian", "tropical"):
        ro.update({"profile": "gable", "pitch_deg": 24.0, "overhang_m": 0.75, "ridge_trim": True})
        ro["roof_material"] = _pick_valid("roof_terracotta_mangalore_tile", valid_codes, "roof_clay_mangalore")
        roof_changed = True
    if roof_changed:
        proposed["roof_override"] = ro

    pc = dict(proposed.get("parapet_config") or {})
    parapet_changed = False
    if resolved_intent.balcony_style in ("glass", "metal", "solid", "jaali"):
        proposed["balcony_style"] = resolved_intent.balcony_style
        if resolved_intent.balcony_style == "glass":
            proposed["zones"]["railing"] = _pick_valid("glass_clear", valid_codes, proposed["zones"]["railing"])
        elif resolved_intent.balcony_style == "solid":
            proposed["zones"]["railing"] = _pick_valid("paint_warm_white", valid_codes, proposed["zones"]["railing"])
        elif resolved_intent.balcony_style == "jaali":
            proposed["zones"]["railing"] = _pick_valid("tile_terracotta_jaali", valid_codes, proposed["zones"]["railing"])

    eff_parapet_style = resolved_intent.parapet_style if (confirmed_intent is not None or intent_source == "llm") else None
    if eff_parapet_style:
        pc["style"] = eff_parapet_style
        if eff_parapet_style == "glass_railing":
            pc["terrace_railing_style"] = "glass"
            pc["terrace_railing_material"] = _pick_valid("glass_clear", valid_codes, "glass_clear")
            proposed["balcony_style"] = "glass"
        parapet_changed = True
    elif _contains_kw(prompt_l, "glass railing") or _contains_kw(prompt_l, "glass balustrade"):
        pc["style"] = "glass_railing"
        pc["terrace_railing_style"] = "glass"
        pc["terrace_railing_material"] = _pick_valid("glass_clear", valid_codes, "glass_clear")
        proposed["balcony_style"] = "glass"
        proposed["zones"]["railing"] = _pick_valid("glass_clear", valid_codes, "glass_clear")
        parapet_changed = True
    elif _contains_kw(prompt_l, "louvered parapet") or _contains_kw(prompt_l, "slatted parapet"):
        pc["style"] = "louvered"
        parapet_changed = True
    elif _contains_kw(prompt_l, "stepped parapet"):
        pc["style"] = "stepped"
        parapet_changed = True
    elif _contains_kw(prompt_l, "perforated parapet") or _contains_kw(prompt_l, "jaali parapet"):
        pc["style"] = "perforated"
        proposed["balcony_style"] = "jaali"
        parapet_changed = True
    elif _contains_kw(prompt_l, "solid parapet"):
        pc["style"] = "solid"
        parapet_changed = True
    if parapet_changed:
        pc.setdefault("height_m", parapet_h)
        pc.setdefault("coping_cap", True)
        proposed["parapet_config"] = pc

    # 7. Lighting Mood Intent
    lighting_mood: str | None = None
    if (confirmed_intent is not None or intent_source == "llm") and resolved_intent.lighting_mood:
        lighting_mood = resolved_intent.lighting_mood
        if lighting_mood == "dusk":
            proposed["lighting"]["facade_uplights"] = True
            proposed["lighting"]["cove_lighting"] = True
            proposed["lighting"]["color_temperature_k"] = 2700
            proposed["lighting"]["intensity"] = 1.4
        elif lighting_mood == "golden_hour":
            proposed["lighting"]["color_temperature_k"] = 3000
    elif any(_contains_kw(prompt_l, kw) for kw in ("dusk", "night", "evening", "warm lights", "warm dusk", "glow", "uplight", "uplights")):
        lighting_mood = "dusk"
        proposed["lighting"]["facade_uplights"] = True
        proposed["lighting"]["cove_lighting"] = True
        proposed["lighting"]["color_temperature_k"] = 2700
        proposed["lighting"]["intensity"] = 1.4
    elif any(_contains_kw(prompt_l, kw) for kw in ("golden hour", "golden", "sunset")):
        lighting_mood = "golden_hour"
        proposed["lighting"]["color_temperature_k"] = 3000
    elif any(_contains_kw(prompt_l, kw) for kw in ("daylight", "day", "bright", "morning")):
        lighting_mood = "daylight"
    elif is_bold and not clear_all_unlocked:
        lighting_mood = "dusk"
        proposed["lighting"]["facade_uplights"] = True
        proposed["lighting"]["cove_lighting"] = True
        proposed["lighting"]["color_temperature_k"] = 2700
        proposed["lighting"]["intensity"] = max(1.3, float(proposed["lighting"].get("intensity", 1.0)))

    # 8. Strict Verification Guard (never allow an invalid design to leave the copilot)
    while True:
        try:
            validated = ElevationDesign.model_validate(proposed).model_dump()
            verify_design(validated, geometry, valid_codes if known_materials else None)
            proposed = validated
            break
        except DesignViolation as exc:
            # Strip the last AI-added element if it violated a rule, never touching pre-existing locked elements
            ai_indices = [i for i, el in enumerate(proposed.get("elements", [])) if str(el.get("id", "")).startswith("ai_")]
            if ai_indices:
                dropped = proposed["elements"].pop(ai_indices[-1])
                warnings.append(f"Adjusted {ELEMENT_LABELS.get(dropped['type'], dropped['type'])} to satisfy structural clearance.")
            else:
                warnings.append(str(exc))
                proposed = copy.deepcopy(base_design)
                break

    changes = _compute_changes(base_design, proposed, lighting_mood)
    theme_name = matched_preset[1] if matched_preset else STYLES.get(proposed["style"], {}).get("label", proposed["style"])
    if changes:
        summary = f"Applied {theme_name} direction ({len(changes)} change{'s' if len(changes) != 1 else ''}) tailored to your {eff_budget} brief."
    else:
        summary = f"Reviewed your {theme_name} prompt; current facade already matches the requested configuration."

    return {
        "proposed_design": proposed,
        "lighting_mood": lighting_mood,
        "summary": summary,
        "changes": changes,
        "warnings": warnings,
        "engine": ENGINE_DETERMINISTIC,
        "intent_source": intent_source,
        "understood_intent": resolved_intent.model_dump(),
    }
