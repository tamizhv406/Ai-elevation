"""Geometry-aware parametric architectural elevation generation pipeline (Phase 4).

This modular pipeline inspects confirmed structural geometry, facade constraints,
optional uploaded facade photographs, style archetypes, material selections, and colour
palettes to compose editable 3D architectural ElevationDesign documents.

Pipeline stages:
1. validate_structure_for_generation(geometry)
2. analyze_facade_constraints(geometry, photo_hints)
3. generate_design(geometry, style, seed, preferences, photo_hints)
4. verify_design(design, geometry, known_materials)

Guarantees:
- StructureGeometry dimensions, floors, columns, balconies, staircases, and confirmed openings
  are never modified or fabricated.
- Opaque elements (cladding_panel, feature_wall, pilaster, band) never cover confirmed doors,
  windows, porches, or pillars.
- AI image providers (when configured) remain strictly separate from 3D geometry generation.
"""
from __future__ import annotations

import json
import random
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.schemas.geometry import ZONES, ElevationDesign, StructureGeometry

_STYLE_PACKS_DIR = Path(__file__).resolve().parent.parent / "data" / "style_packs"

WINDOW_STYLES: tuple[str, ...] = ("standard", "fins", "chajja", "louvers", "framed")
PARAPET_STYLES: tuple[str, ...] = ("solid", "stepped", "louvered", "glass_railing")
COLUMN_STYLES: tuple[str, ...] = ("clean", "pilaster", "stone_pier", "corner_wrap")
ENTRANCE_STYLES: tuple[str, ...] = ("canopy", "portal", "arched", "pillar_lights")


@lru_cache(maxsize=1)
def load_style_packs() -> dict[str, dict[str, Any]]:
    """Load data-driven JSON style packs named 'inspired by' regional/architectural traditions."""
    packs: dict[str, dict[str, Any]] = {}
    if _STYLE_PACKS_DIR.is_dir():
        for path in sorted(_STYLE_PACKS_DIR.glob("*.json")):
            with path.open("r", encoding="utf-8") as fh:
                pack = json.load(fh)
            packs[pack["id"]] = pack
    return packs

ARCHETYPES: list[dict[str, Any]] = [
    {
        "language": "Indian Contemporary",
        "title": "South Indian Chettinad Heritage",
        "budget": "premium",
        "palette_override": {
            "walls_primary": "texture_weather_coat",
            "walls_secondary": "tile_athangudi_veranda",
            "accent": "wood_teak",
            "parapet": "stone_sandstone_beige",
            "trim": "wood_teak",
            "roof": "roof_terracotta_mangalore_tile",
            "plinth": "stone_flame_granite",
        },
        "treatments": ["arched_entry", "sloped_chajja_rx", "corner_wrap_cladding", "pilasters", "wall_sconce_rhythm"],
        "canopy_variant": "double",
        "canopy_depth": 1.15,
        "balcony": "jaali",
        "cove": True,
        "uplights": True,
        "color_temperature_k": 2700,
        "summary": "Athangudi terracotta veranda accents, sloped Mangalore chajja hoods, carved teak arched portal and warm dusk sconces.",
    },
    {
        "language": "Modern Tropical",
        "title": "Kerala Tropical Courtyard",
        "budget": "premium",
        "palette_override": {
            "walls_primary": "texture_weather_coat",
            "walls_secondary": "cladding_wpc_teak_fluted",
            "accent": "wood_teak_louvers_h",
            "parapet": "paint_warm_white",
            "trim": "wood_teak",
            "roof": "roof_terracotta_mangalore_tile",
            "plinth": "stone_flame_granite",
        },
        "treatments": ["tropical_pergola", "louvers", "sloped_chajja_rx", "planter_box", "wall_sconce_rhythm"],
        "canopy_variant": "single",
        "canopy_depth": 1.18,
        "balcony": "glass",
        "cove": True,
        "uplights": True,
        "color_temperature_k": 3000,
        "summary": "Mangalore clay-tile canopy ethos, cantilevered teak pergola, deep monsoon chajjas, horizontal louvers and planter troughs.",
    },
    {
        "language": "Geometric Architectural",
        "title": "Ultra-Modern Cantilever Villa",
        "budget": "luxury",
        "palette_override": {
            "walls_primary": "paint_warm_white",
            "walls_secondary": "cladding_charcoal_ribbed",
            "accent": "cladding_wpc_teak_fluted",
            "parapet": "paint_charcoal",
            "trim": "metal_black_ms",
            "glass": "glass_tinted_frosted",
            "plinth": "stone_kadappa_black",
        },
        "treatments": ["cantilever_l_frame", "ribbed_signature_pier", "angled_fins", "stepped_skyline", "wall_sconce_rhythm"],
        "canopy_variant": "double",
        "canopy_depth": 1.24,
        "balcony": "glass",
        "cove": True,
        "uplights": True,
        "color_temperature_k": 2800,
        "summary": "Crisp white and charcoal ribbed cantilever L-frames, fluted WPC teak fins, tinted/frosted glass balustrade and linear cove lighting.",
    },
    {
        "language": "Contemporary Luxury",
        "title": "Contemporary Urban Jaali Duplex",
        "budget": "premium",
        "palette_override": {
            "walls_primary": "texture_weather_coat",
            "walls_secondary": "tile_terracotta_jaali",
            "accent": "stone_sandstone_beige",
            "parapet": "paint_charcoal",
            "trim": "metal_bronze_anodised",
            "glass": "glass_tinted_frosted",
            "plinth": "stone_flame_granite",
        },
        "treatments": ["jaali_tower", "portal_monument", "louvered_parapet_crest", "sloped_chajja_rx", "wall_sconce_rhythm"],
        "canopy_variant": "single",
        "canopy_depth": 1.05,
        "balcony": "jaali",
        "cove": True,
        "uplights": True,
        "color_temperature_k": 2700,
        "summary": "Full-height perforated terracotta & CNC jaali privacy tower, double-height stone portal frame and recessed warm cove glow.",
    },
    {
        "language": "Premium Minimalist",
        "title": "Minimalist Monolith & Warm Timber",
        "budget": "standard",
        "palette_override": {
            "walls_primary": "concrete_white_precast",
            "walls_secondary": "cladding_wpc_teak_fluted",
            "accent": "wood_hpl_walnut",
            "parapet": "paint_warm_white",
            "trim": "metal_black_ms",
            "glass": "glass_clear",
            "plinth": "stone_flame_granite",
        },
        "treatments": ["recessed_bay", "fins", "roof_cantilever_cornice", "exterior_light"],
        "canopy_variant": "single",
        "canopy_depth": 0.96,
        "balcony": "glass",
        "cove": True,
        "uplights": True,
        "color_temperature_k": 3100,
        "summary": "Clean precast monolith balanced by a flame-finished granite plinth, fluted timber louvers and frameless glass.",
    },
    {
        "language": "Premium Modern Signature",
        "title": "Coastal Resort Fusion",
        "budget": "luxury",
        "palette_override": {
            "walls_primary": "texture_lime_wash",
            "walls_secondary": "cladding_wpc_teak_fluted",
            "accent": "tile_athangudi_veranda",
            "parapet": "wood_teak",
            "trim": "metal_bronze_anodised",
            "glass": "glass_tinted_frosted",
            "plinth": "stone_kadappa_black",
        },
        "treatments": ["tropical_pergola", "angled_fins_left", "slotted_box_cladding", "planter_box", "wall_sconce_rhythm"],
        "canopy_variant": "double",
        "canopy_depth": 1.22,
        "balcony": "glass",
        "cove": True,
        "uplights": True,
        "color_temperature_k": 2700,
        "summary": "Breathable lime-plaster volumes, slatted breeze screens, warm sconce rhythm, pergola shade and lush greenery.",
    },
]

STYLES: dict[str, dict] = {
    "modern": {
        "label": "Modern",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "cladding_acp_charcoal", "accent": "cladding_wpc_teak", "parapet": "paint_warm_white"},
            {"walls_primary": "paint_cool_grey", "walls_secondary": "panel_fluted_charcoal", "accent": "wood_teak", "parapet": "paint_charcoal"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "stone_slate_stack", "accent": "metal_bronze_anodised", "parapet": "cladding_acp_charcoal"},
            {"walls_primary": "texture_sand_finish", "walls_secondary": "concrete_exposed", "accent": "wood_walnut_louvers", "parapet": "paint_warm_white"},
            {"walls_primary": "paint_ivory", "walls_secondary": "panel_fluted_warm_beige", "accent": "metal_black_ms", "parapet": "metal_black_ms"},
            {"walls_primary": "concrete_white_precast", "walls_secondary": "cladding_acp_charcoal", "accent": "wood_hpl_walnut", "parapet": "paint_cool_grey"},
        ],
        "fixed": {
            "plinth": "stone_granite_black", "parapet": "paint_warm_white", "window_frames": "metal_black_ms",
            "glass": "glass_tinted_grey", "railing": "glass_clear", "roof": "roof_slate_grey",
            "door": "wood_walnut", "trim": "metal_black_ms",
        },
        "treatments": ["cladding", "fins", "frames", "exterior_light"],
        "balcony": "glass",
        "budget": "premium",
    },
    "contemporary": {
        "label": "Contemporary",
        "palettes": [
            {"walls_primary": "texture_sand_finish", "walls_secondary": "cladding_wpc_teak", "accent": "paint_charcoal", "parapet": "paint_charcoal"},
            {"walls_primary": "paint_ivory", "walls_secondary": "cladding_brick_veneer", "accent": "metal_black_ms", "parapet": "paint_ivory"},
            {"walls_primary": "paint_sage", "walls_secondary": "concrete_exposed", "accent": "wood_teak", "parapet": "paint_warm_white"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "panel_fluted_warm_beige", "accent": "wood_teak_louvers_h", "parapet": "paint_charcoal"},
            {"walls_primary": "paint_cool_grey", "walls_secondary": "stone_cladding_ashlar", "accent": "metal_aluminium_brushed", "parapet": "cladding_acp_white"},
            {"walls_primary": "texture_lime_wash", "walls_secondary": "wood_hpl_walnut", "accent": "metal_bronze_anodised", "parapet": "paint_warm_white"},
        ],
        "fixed": {
            "plinth": "stone_kota_grey", "parapet": "paint_charcoal", "window_frames": "metal_black_ms",
            "glass": "glass_clear", "railing": "metal_black_ms", "roof": "roof_slate_grey",
            "door": "wood_teak", "trim": "paint_charcoal",
        },
        "treatments": ["frames", "louvers", "cladding", "planter_box"],
        "balcony": "metal",
        "budget": "standard",
    },
    "minimalist": {
        "label": "Minimalist",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "paint_warm_white", "accent": "wood_hpl_oak", "parapet": "paint_warm_white"},
            {"walls_primary": "concrete_white_precast", "walls_secondary": "concrete_white_precast", "accent": "paint_charcoal", "parapet": "concrete_white_precast"},
            {"walls_primary": "paint_cool_grey", "walls_secondary": "paint_warm_white", "accent": "metal_ss_brushed", "parapet": "paint_cool_grey"},
            {"walls_primary": "paint_ivory", "walls_secondary": "paint_ivory", "accent": "metal_aluminium_brushed", "parapet": "paint_ivory"},
            {"walls_primary": "texture_lime_wash", "walls_secondary": "concrete_white_precast", "accent": "wood_hpl_oak", "parapet": "paint_warm_white"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "cladding_acp_white", "accent": "metal_black_ms", "parapet": "cladding_acp_white"},
        ],
        "fixed": {
            "plinth": "concrete_exposed", "parapet": "paint_warm_white", "window_frames": "metal_ss_brushed",
            "glass": "glass_frosted", "railing": "glass_clear", "roof": "roof_metal_standing_seam",
            "door": "wood_hpl_oak", "trim": "paint_warm_white",
        },
        "treatments": ["frames", "bands", "exterior_light"],
        "balcony": "glass",
        "budget": "standard",
    },
    "luxury": {
        "label": "Luxury",
        "palettes": [
            {"walls_primary": "paint_ivory", "walls_secondary": "stone_italian_marble", "accent": "metal_bronze_anodised", "parapet": "stone_travertine"},
            {"walls_primary": "paint_charcoal", "walls_secondary": "stone_granite_black", "accent": "metal_bronze_anodised", "parapet": "paint_charcoal"},
            {"walls_primary": "texture_sand_finish", "walls_secondary": "stone_travertine", "accent": "wood_walnut", "parapet": "stone_travertine"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "panel_fluted_charcoal", "accent": "wood_walnut_louvers", "parapet": "metal_bronze_anodised"},
            {"walls_primary": "stone_travertine", "walls_secondary": "stone_cladding_ashlar", "accent": "metal_decorative_screen", "parapet": "stone_italian_marble"},
            {"walls_primary": "paint_ivory", "walls_secondary": "wood_hpl_walnut", "accent": "metal_bronze_anodised", "parapet": "paint_ivory"},
        ],
        "fixed": {
            "plinth": "stone_granite_black", "parapet": "stone_travertine", "window_frames": "metal_bronze_anodised",
            "glass": "glass_reflective_blue", "railing": "glass_clear", "roof": "roof_slate_grey",
            "door": "wood_walnut", "trim": "metal_bronze_anodised",
        },
        "treatments": ["feature_wall", "frames", "fins", "cornice"],
        "balcony": "glass",
        "budget": "luxury",
    },
    "traditional_indian": {
        "label": "Traditional Indian",
        "palettes": [
            {"walls_primary": "paint_ochre", "walls_secondary": "stone_jaisalmer_yellow", "accent": "paint_terracotta", "parapet": "stone_sandstone_beige"},
            {"walls_primary": "texture_lime_wash", "walls_secondary": "stone_sandstone_beige", "accent": "wood_teak", "parapet": "stone_sandstone_beige"},
            {"walls_primary": "paint_terracotta", "walls_secondary": "stone_sandstone_beige", "accent": "paint_ivory", "parapet": "paint_terracotta"},
            {"walls_primary": "paint_sand", "walls_secondary": "tile_terracotta_jaali", "accent": "wood_teak", "parapet": "stone_jaisalmer_yellow"},
            {"walls_primary": "texture_rustic_plaster", "walls_secondary": "cladding_brick_veneer", "accent": "stone_sandstone_beige", "parapet": "paint_ochre"},
            {"walls_primary": "paint_ivory", "walls_secondary": "stone_jaisalmer_yellow", "accent": "tile_terracotta_jaali", "parapet": "wood_teak"},
        ],
        "fixed": {
            "plinth": "stone_sandstone_beige", "parapet": "stone_sandstone_beige", "window_frames": "wood_teak",
            "glass": "glass_clear", "railing": "metal_black_ms", "roof": "roof_clay_mangalore",
            "door": "wood_teak", "trim": "stone_sandstone_beige",
        },
        "treatments": ["chajja", "pilasters", "jaali", "cornice"],
        "balcony": "jaali",
        "budget": "standard",
    },
    "neo_classical": {
        "label": "Neo-classical",
        "palettes": [
            {"walls_primary": "paint_ivory", "walls_secondary": "stone_travertine", "accent": "stone_italian_marble", "parapet": "stone_travertine"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "stone_cladding_ashlar", "accent": "metal_bronze_anodised", "parapet": "paint_warm_white"},
            {"walls_primary": "texture_lime_wash", "walls_secondary": "paint_sand", "accent": "stone_sandstone_beige", "parapet": "stone_sandstone_beige"},
            {"walls_primary": "paint_cool_grey", "walls_secondary": "concrete_white_precast", "accent": "metal_black_ms", "parapet": "concrete_white_precast"},
            {"walls_primary": "paint_ivory", "walls_secondary": "stone_sandstone_beige", "accent": "wood_walnut", "parapet": "paint_ivory"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "stone_italian_marble", "accent": "metal_black_ms", "parapet": "stone_italian_marble"},
        ],
        "fixed": {
            "plinth": "stone_cladding_ashlar", "parapet": "stone_travertine", "window_frames": "metal_black_ms",
            "glass": "glass_clear", "railing": "metal_black_ms", "roof": "roof_slate_grey",
            "door": "wood_walnut", "trim": "stone_italian_marble",
        },
        "treatments": ["pilasters", "cornice", "frames", "parapet_decor"],
        "balcony": "metal",
        "budget": "luxury",
    },
    "industrial": {
        "label": "Industrial",
        "palettes": [
            {"walls_primary": "concrete_exposed", "walls_secondary": "cladding_brick_veneer", "accent": "metal_black_ms", "parapet": "metal_black_ms"},
            {"walls_primary": "paint_charcoal", "walls_secondary": "concrete_exposed", "accent": "metal_corten", "parapet": "metal_corten"},
            {"walls_primary": "cladding_brick_veneer", "walls_secondary": "panel_fluted_charcoal", "accent": "metal_aluminium_brushed", "parapet": "cladding_acp_charcoal"},
            {"walls_primary": "paint_cool_grey", "walls_secondary": "stone_slate_stack", "accent": "metal_decorative_screen", "parapet": "metal_black_ms"},
            {"walls_primary": "concrete_exposed", "walls_secondary": "cladding_acp_charcoal", "accent": "wood_hpl_walnut", "parapet": "paint_charcoal"},
            {"walls_primary": "paint_charcoal", "walls_secondary": "cladding_brick_veneer", "accent": "metal_ss_brushed", "parapet": "metal_black_ms"},
        ],
        "fixed": {
            "plinth": "concrete_exposed", "parapet": "metal_black_ms", "window_frames": "metal_black_ms",
            "glass": "glass_tinted_grey", "railing": "metal_black_ms", "roof": "roof_metal_standing_seam",
            "door": "metal_corten", "trim": "metal_black_ms",
        },
        "treatments": ["feature_wall", "fins", "frames", "parapet_decor"],
        "balcony": "metal",
        "budget": "premium",
    },
    "tropical": {
        "label": "Tropical",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "wood_teak", "accent": "wood_teak_louvers_h", "parapet": "paint_warm_white"},
            {"walls_primary": "texture_sand_finish", "walls_secondary": "stone_sandstone_beige", "accent": "cladding_wpc_teak", "parapet": "wood_teak"},
            {"walls_primary": "paint_sage", "walls_secondary": "wood_hpl_walnut", "accent": "stone_slate_stack", "parapet": "paint_ivory"},
            {"walls_primary": "texture_lime_wash", "walls_secondary": "cladding_brick_veneer", "accent": "tile_terracotta_jaali", "parapet": "wood_teak_louvers_h"},
            {"walls_primary": "paint_ivory", "walls_secondary": "stone_cladding_ashlar", "accent": "wood_walnut_louvers", "parapet": "paint_ivory"},
            {"walls_primary": "paint_sand", "walls_secondary": "wood_hpl_oak", "accent": "metal_bronze_anodised", "parapet": "wood_teak"},
        ],
        "fixed": {
            "plinth": "stone_slate_stack", "parapet": "paint_warm_white", "window_frames": "wood_teak",
            "glass": "glass_clear", "railing": "glass_clear", "roof": "roof_clay_mangalore",
            "door": "wood_teak", "trim": "wood_teak",
        },
        "treatments": ["louvers", "planter_box", "pergola", "chajja"],
        "balcony": "glass",
        "budget": "premium",
    },
    "scandinavian": {
        "label": "Scandinavian-inspired",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "wood_hpl_oak", "accent": "metal_ss_brushed", "parapet": "paint_warm_white"},
            {"walls_primary": "paint_cool_grey", "walls_secondary": "panel_fluted_warm_beige", "accent": "wood_hpl_oak", "parapet": "paint_cool_grey"},
            {"walls_primary": "paint_ivory", "walls_secondary": "paint_sage", "accent": "wood_teak", "parapet": "paint_ivory"},
            {"walls_primary": "concrete_white_precast", "walls_secondary": "wood_hpl_oak", "accent": "paint_charcoal", "parapet": "concrete_white_precast"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "cladding_acp_white", "accent": "wood_teak_louvers_h", "parapet": "wood_hpl_oak"},
            {"walls_primary": "texture_lime_wash", "walls_secondary": "stone_kota_grey", "accent": "metal_aluminium_brushed", "parapet": "paint_warm_white"},
        ],
        "fixed": {
            "plinth": "stone_kota_grey", "parapet": "paint_warm_white", "window_frames": "metal_upvc_white",
            "glass": "glass_clear", "railing": "glass_clear", "roof": "roof_metal_standing_seam",
            "door": "wood_hpl_oak", "trim": "wood_hpl_oak",
        },
        "treatments": ["fins", "cladding", "planter_box", "frames"],
        "balcony": "glass",
        "budget": "standard",
    },
    "premium_duplex": {
        "label": "Premium duplex",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "panel_fluted_charcoal", "accent": "wood_walnut_louvers", "parapet": "glass_tinted_grey"},
            {"walls_primary": "texture_sand_finish", "walls_secondary": "stone_travertine", "accent": "metal_bronze_anodised", "parapet": "paint_warm_white"},
            {"walls_primary": "paint_ivory", "walls_secondary": "wood_hpl_walnut", "accent": "metal_decorative_screen", "parapet": "paint_charcoal"},
            {"walls_primary": "concrete_white_precast", "walls_secondary": "stone_granite_black", "accent": "cladding_wpc_teak", "parapet": "cladding_acp_charcoal"},
            {"walls_primary": "paint_cool_grey", "walls_secondary": "panel_fluted_warm_beige", "accent": "metal_black_ms", "parapet": "paint_warm_white"},
            {"walls_primary": "paint_warm_white", "walls_secondary": "stone_cladding_ashlar", "accent": "wood_teak_louvers_h", "parapet": "metal_bronze_anodised"},
        ],
        "fixed": {
            "plinth": "stone_granite_black", "parapet": "paint_warm_white", "window_frames": "metal_black_ms",
            "glass": "glass_tinted_grey", "railing": "glass_clear", "roof": "roof_slate_grey",
            "door": "wood_walnut", "trim": "metal_black_ms",
        },
        "treatments": ["frames", "fins", "feature_wall", "pergola"],
        "balcony": "glass",
        "budget": "luxury",
    },
    # Legacy preset keys retained for backward compatibility with existing designs & tests
    "modern_traditional": {
        "label": "Modern traditional",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "stone_sandstone_beige", "accent": "wood_teak"},
            {"walls_primary": "texture_lime_wash", "walls_secondary": "cladding_brick_veneer", "accent": "metal_corten"},
            {"walls_primary": "paint_ivory", "walls_secondary": "stone_kota_grey", "accent": "wood_teak"},
        ],
        "fixed": {
            "plinth": "stone_kota_grey", "parapet": "paint_warm_white", "window_frames": "wood_teak",
            "glass": "glass_clear", "railing": "metal_black_ms", "roof": "roof_clay_mangalore",
            "door": "wood_teak", "trim": "wood_teak",
        },
        "treatments": ["jaali", "frames", "pergola", "chajja"],
        "balcony": "metal",
        "budget": "premium",
    },
    "budget_friendly": {
        "label": "Budget-friendly",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "paint_sand", "accent": "paint_slate_blue"},
            {"walls_primary": "paint_ivory", "walls_secondary": "paint_cool_grey", "accent": "paint_terracotta"},
            {"walls_primary": "paint_sand", "walls_secondary": "paint_warm_white", "accent": "paint_charcoal"},
        ],
        "fixed": {
            "plinth": "tile_ceramic_grey", "parapet": "paint_warm_white", "window_frames": "metal_upvc_white",
            "glass": "glass_clear", "railing": "metal_black_ms", "roof": "roof_metal_standing_seam",
            "door": "wood_hpl_oak", "trim": "paint_warm_white",
        },
        "treatments": ["bands", "chajja"],
        "balcony": "metal",
        "budget": "budget",
    },
    "premium_villa": {
        "label": "Premium villa",
        "palettes": [
            {"walls_primary": "paint_warm_white", "walls_secondary": "stone_travertine", "accent": "cladding_wpc_teak"},
            {"walls_primary": "texture_sand_finish", "walls_secondary": "stone_slate_stack", "accent": "wood_walnut"},
            {"walls_primary": "paint_ivory", "walls_secondary": "stone_sandstone_beige", "accent": "metal_bronze_anodised"},
        ],
        "fixed": {
            "plinth": "stone_granite_black", "parapet": "paint_warm_white", "window_frames": "metal_black_ms",
            "glass": "glass_tinted_grey", "railing": "glass_clear", "roof": "roof_slate_grey",
            "door": "wood_walnut", "trim": "metal_black_ms",
        },
        "treatments": ["cladding", "louvers", "pergola", "frames"],
        "balcony": "glass",
        "budget": "luxury",
    },
}

TREATMENT_ALIASES = {
    "fins": "fins",
    "louvers": "louvers",
    "jaali": "jaali",
    "cladding": "cladding",
    "frames": "frames",
    "minimal": None,
    "pilasters": "pilasters",
    "cornice": "cornice",
    "pergola": "pergola",
    "chajja": "chajja",
    "bands": "bands",
    "planter_box": "planter_box",
    "exterior_light": "exterior_light",
    "feature_wall": "feature_wall",
    "parapet_decor": "parapet_decor",
}

RECIPE_PALETTES: tuple[dict[str, str], ...] = (
    {"walls_primary": "paint_warm_white", "walls_secondary": "stone_sandstone_beige", "accent": "wood_teak", "parapet": "paint_charcoal", "window_frames": "metal_black_ms"},
    {"walls_primary": "paint_ivory", "walls_secondary": "stone_travertine", "accent": "metal_bronze_anodised", "parapet": "paint_charcoal", "window_frames": "metal_bronze_anodised"},
    {"walls_primary": "paint_sage", "walls_secondary": "wood_hpl_oak", "accent": "paint_terracotta", "parapet": "paint_warm_white", "window_frames": "metal_black_ms"},
    {"walls_primary": "paint_cool_grey", "walls_secondary": "panel_fluted_charcoal", "accent": "wood_walnut", "parapet": "metal_black_ms", "window_frames": "metal_black_ms"},
    {"walls_primary": "paint_sand", "walls_secondary": "cladding_brick_veneer", "accent": "metal_corten", "parapet": "paint_sand", "window_frames": "metal_black_ms"},
    {"walls_primary": "paint_slate_blue", "walls_secondary": "stone_slate_stack", "accent": "metal_aluminium_brushed", "parapet": "paint_charcoal", "window_frames": "metal_ss_brushed"},
    {"walls_primary": "texture_lime_wash", "walls_secondary": "wood_teak_louvers_h", "accent": "tile_terracotta_jaali", "parapet": "paint_ochre", "window_frames": "wood_teak"},
    {"walls_primary": "paint_terracotta", "walls_secondary": "stone_jaisalmer_yellow", "accent": "paint_ivory", "parapet": "paint_terracotta", "window_frames": "wood_teak"},
    {"walls_primary": "paint_warm_white", "walls_secondary": "cladding_wpc_teak_fluted", "accent": "wood_hpl_walnut", "parapet": "paint_warm_white", "window_frames": "metal_black_ms"},
    {"walls_primary": "concrete_white_precast", "walls_secondary": "panel_fluted_warm_beige", "accent": "cladding_wpc_teak_fluted", "parapet": "concrete_white_precast", "window_frames": "metal_black_ms"},
    {"walls_primary": "concrete_exposed", "walls_secondary": "cladding_charcoal_ribbed", "accent": "cladding_wpc_teak_fluted", "parapet": "paint_charcoal", "window_frames": "metal_black_ms"},
    {"walls_primary": "paint_charcoal", "walls_secondary": "stone_kadappa_black", "accent": "metal_bronze_anodised", "parapet": "stone_kadappa_black", "window_frames": "metal_black_ms"},
    {"walls_primary": "texture_weather_coat", "walls_secondary": "tile_athangudi_veranda", "accent": "wood_teak", "parapet": "stone_sandstone_beige", "window_frames": "wood_teak"},
    {"walls_primary": "texture_rustic_plaster", "walls_secondary": "stone_cladding_ashlar", "accent": "roof_terracotta_mangalore_tile", "parapet": "stone_sandstone_beige", "window_frames": "wood_teak"},
    {"walls_primary": "paint_warm_white", "walls_secondary": "cladding_acp_white", "accent": "wood_hpl_oak", "parapet": "paint_warm_white", "window_frames": "metal_upvc_white"},
    {"walls_primary": "paint_ivory", "walls_secondary": "stone_kota_grey", "accent": "metal_ss_brushed", "parapet": "stone_kota_grey", "window_frames": "metal_black_ms"},
)

RECIPE_PALETTE_MOODS: tuple[str, ...] = (
    "light",
    "light",
    "earthy",
    "dark",
    "warm",
    "dark",
    "warm",
    "earthy",
    "warm",
    "light",
    "dark",
    "dark",
    "warm",
    "earthy",
    "light",
    "earthy",
)


@dataclass(frozen=True)
class DesignRecipe:
    id: str
    style: str
    archetype_index: int
    palette_index: int
    treatment: str
    balcony: str
    budget: str
    lighting_profile: int
    window_style: str = "standard"
    parapet_style: str = "solid"
    column_style: str = "clean"
    entrance_style: str = "canopy"
    style_pack: str | None = None
    colour_mood: str = "light"


def _catalog_reference_geometry() -> dict[str, Any]:
    return {
        "width": 10.5,
        "depth": 12.0,
        "plinth_height": 0.45,
        "floors": [{"index": 0, "height": 3.0}, {"index": 1, "height": 3.0}],
        "roof": {"type": "flat", "pitch_deg": 0, "overhang": 0.3, "parapet_height": 0.9},
        "openings": [
            {"id": "ref_d1", "facade": "front", "floor": 0, "type": "door", "x": 4.4, "width": 1.2, "sill": 0.0, "height": 2.1},
            {"id": "ref_w1", "facade": "front", "floor": 0, "type": "window", "x": 1.2, "width": 1.5, "sill": 0.9, "height": 1.35},
            {"id": "ref_w2", "facade": "front", "floor": 1, "type": "window", "x": 1.2, "width": 1.5, "sill": 0.9, "height": 1.35},
            {"id": "ref_w3", "facade": "front", "floor": 1, "type": "window", "x": 7.2, "width": 1.6, "sill": 0.9, "height": 1.35},
        ],
        "balconies": [{"id": "ref_b1", "facade": "front", "floor": 1, "x": 4.0, "width": 2.4, "depth": 1.1}],
        "porches": [],
        "pillars": [],
    }


def _build_design_recipe_catalog(size: int = 2160) -> tuple[DesignRecipe, ...]:
    """Build >= 2,000 visually unique, similarity-filtered recipes across modular facade dimensions."""
    styles = tuple(STYLES)
    archetype_count = len(ARCHETYPES)
    treatments = tuple(TREATMENT_ALIASES)
    balconies = ("glass", "metal", "solid", "jaali")
    budgets = ("budget", "standard", "premium", "luxury")
    packs = load_style_packs()
    style_to_packs: dict[str, list[str]] = {}
    for pid, pdata in packs.items():
        for st in pdata.get("styles", []):
            style_to_packs.setdefault(st, []).append(pid)

    ref_geom = _catalog_reference_geometry()
    recipes: list[DesignRecipe] = []
    seen_keys: set[tuple[Any, ...]] = set()
    seen_fingerprints: set[str] = set()
    # Keep a sliding pool per style so exact + near-duplicate threshold checks remain O(1) fast at import
    recent_by_style: dict[str, list[dict[str, Any]]] = {}
    ordinal = 0
    max_attempts = size * 18

    while len(recipes) < size and ordinal < max_attempts:
        style_index = ordinal % len(styles)
        style_name = styles[style_index]
        q = ordinal // len(styles)
        archetype_index = q % archetype_count
        palette_index = (q // archetype_count + (ordinal * 3)) % len(RECIPE_PALETTES)
        treatment_index = (ordinal * 7 + q // archetype_count) % len(treatments)
        balcony_index = (ordinal * 5 + q // 7) % len(balconies)
        budget_index = (ordinal * 3 + q // 11) % len(budgets)
        lighting_profile = (ordinal // 5) % 2
        win_index = (ordinal + q // 3) % len(WINDOW_STYLES)
        par_index = (ordinal // 2 + q // 5) % len(PARAPET_STYLES)
        col_index = (ordinal // 3 + q // 2) % len(COLUMN_STYLES)
        ent_index = (ordinal // 4 + q // 7) % len(ENTRANCE_STYLES)

        candidate_packs = style_to_packs.get(style_name, [])
        pack_id = candidate_packs[(ordinal // len(styles)) % len(candidate_packs)] if candidate_packs and (ordinal % 3 != 0) else None

        key = (
            style_index,
            archetype_index,
            palette_index,
            treatment_index,
            balcony_index,
            budget_index,
            lighting_profile,
            win_index,
            par_index,
            col_index,
            ent_index,
            pack_id,
        )
        ordinal += 1
        if key in seen_keys:
            continue
        seen_keys.add(key)

        candidate = DesignRecipe(
            id=f"recipe-{len(recipes) + 1:04d}",
            style=style_name,
            archetype_index=archetype_index,
            palette_index=palette_index,
            treatment=treatments[treatment_index],
            balcony=balconies[balcony_index],
            budget=budgets[budget_index],
            lighting_profile=lighting_profile,
            window_style=WINDOW_STYLES[win_index],
            parapet_style=PARAPET_STYLES[par_index],
            column_style=COLUMN_STYLES[col_index],
            entrance_style=ENTRANCE_STYLES[ent_index],
            style_pack=pack_id,
            colour_mood=RECIPE_PALETTE_MOODS[palette_index],
        )
        try:
            rendered = generate_recipe(ref_geom, candidate)
        except (ValueError, DesignViolation):
            continue
        fp = design_fingerprint(rendered)
        if fp in seen_fingerprints:
            continue
        pool = recent_by_style.setdefault(style_name, [])
        if any(design_similarity(prev, rendered) >= 0.92 for prev in pool[-24:]):
            continue
        seen_fingerprints.add(fp)
        pool.append(rendered)
        recipes.append(candidate)
    return tuple(recipes)


OPAQUE_TYPES = {
    "cladding_panel",
    "pilaster",
    "band",
    "feature_wall",
    "corner_pilaster",
    "green_wall",
    "nameplate_plaque",
    "wall_sconce",
    "ac_louver_screen",
    "gate_pillar_lamp",
}
EPS = 1e-6


@dataclass
class Rect:
    x: float
    w: float
    y: float
    h: float

    def overlaps(self, o: "Rect") -> bool:
        return self.x < o.x + o.w - EPS and o.x < self.x + self.w - EPS and self.y < o.y + o.h - EPS and o.y < self.y + self.h - EPS


def validate_structure_for_generation(geometry: dict) -> StructureGeometry:
    """Validate incoming structure geometry without mutating any dimensions or openings."""
    return StructureGeometry.model_validate(geometry)


def opening_rects(g: StructureGeometry, facade: str) -> list[Rect]:
    return [Rect(o.x, o.width, g.floor_base(o.floor) + o.sill, o.height) for o in g.openings if o.facade == facade]


def balcony_rects(g: StructureGeometry, facade: str) -> list[Rect]:
    return [Rect(b.x, b.width, g.floor_base(b.floor) - 0.2, 1.3) for b in g.balconies if b.facade == facade]


def structural_rects(g: StructureGeometry, facade: str) -> list[Rect]:
    """Protected facade rectangles for porches and pillars so opaque cladding never blocks them."""
    out: list[Rect] = []
    for p in g.porches:
        if p.facade == facade:
            h = p.height or g.floors[0].height
            out.append(Rect(p.x, p.width, g.plinth_height, h))
    for pl in g.pillars:
        if pl.facade == facade and pl.offset < 0.35:
            h = pl.height or g.floors[pl.floor].height
            out.append(Rect(pl.x, pl.width, g.floor_base(pl.floor), h))
    return out


def free_strips(g: StructureGeometry, facade: str, y0: float, y1: float, margin: float = 0.2, min_w: float = 0.6) -> list[tuple[float, float]]:
    """Horizontal intervals [a, b] on the facade with no opening/balcony/porch/pillar between heights y0..y1."""
    length = g.facade_length(facade)
    blocked = []
    for r in opening_rects(g, facade) + balcony_rects(g, facade) + structural_rects(g, facade):
        if r.y < y1 and y0 < r.y + r.h:
            blocked.append((max(0.0, r.x - margin), min(length, r.x + r.w + margin)))
    blocked.sort()
    strips, cur = [], 0.0
    for a, b in blocked:
        if a > cur:
            strips.append((cur, a))
        cur = max(cur, b)
    if cur < length:
        strips.append((cur, length))
    return [(round(a, 3), round(b, 3)) for a, b in strips if b - a >= min_w]


def analyze_facade_constraints(g: StructureGeometry, photo_hints: list[dict] | None = None) -> dict[str, Any]:
    """Extract per-facade free strips, primary openings, constructed height, and photo tone hints."""
    constructed_floors = [
        f for f in g.floors
        if f.index == 0 or getattr(f, "plan_verified", True) is not False or bool(f.footprint_polygon)
        or any(o.floor == f.index for o in g.openings) or any(b.floor == f.index for b in g.balconies)
    ] or g.floors[:1]
    built_top_h = g.plinth_height + sum(f.height for f in constructed_floors)
    strips_by_facade = {
        fac: free_strips(g, fac, g.plinth_height, built_top_h, min_w=0.5)
        for fac in ("front", "rear", "left", "right")
    }
    return {
        "constructed_floors": constructed_floors,
        "built_top_h": built_top_h,
        "strips_by_facade": strips_by_facade,
        "front_doors": [o for o in g.openings if o.facade == "front" and o.floor == 0 and o.type in ("door", "garage")],
        "photo_count": len(photo_hints or []),
    }


class _Builder:
    def __init__(self, g: StructureGeometry, rng: random.Random, constraints: dict[str, Any]):
        self.g = g
        self.rng = rng
        self.constraints = constraints
        self.top_h: float = float(constraints["built_top_h"])
        self.elements: list[dict] = []
        self.notes: list[str] = []
        self.review_notes: list[str] = []

    def add(self, type_: str, facade: str, x: float, width: float, y: float, height: float, material: str,
            depth: float = 0.15, count: int | None = None, rotation_deg: float = 0.0, variant: str | None = None) -> bool:
        length = self.g.facade_length(facade)
        x = max(0.0, x)
        width = min(width, length - x)
        if width <= 0.05 or height <= 0.05:
            return False
        needs_review = (
            depth >= 0.7
            or (type_ == "pergola" and depth >= 1.5)
            or (type_ == "parapet_decor" and variant == "stepped")
        )
        el: dict[str, Any] = {
            "id": f"el{len(self.elements) + 1}",
            "type": type_,
            "facade": facade,
            "x": round(x, 3),
            "width": round(width, 3),
            "y": round(max(0.0, y), 3),
            "height": round(height, 3),
            "depth": round(depth, 3),
            "material": material,
        }
        if rotation_deg:
            el["rotation_deg"] = rotation_deg
        if count:
            el["count"] = count
        if variant:
            el["variant"] = variant
        if needs_review:
            el["requires_review"] = True
            self.review_notes.append(f"{type_.replace('_', ' ').title()} ({depth:.2f} m projection) requires structural engineer sign-off.")
        blocked = opening_rects(self.g, facade) + structural_rects(self.g, facade)
        if type_ in OPAQUE_TYPES and any(Rect(x, width, y, height).overlaps(r) for r in blocked):
            return False
        self.elements.append(el)
        return True

    def cladding(self, mat: str, facade: str = "front", variant: str = "layered", depth: float = 0.22):
        strips = self.constraints["strips_by_facade"].get(facade) or free_strips(self.g, facade, self.g.plinth_height, self.top_h)
        if not strips:
            if facade == "front":
                self.notes.append("Preserved full glazing; kept cladding clear of confirmed openings.")
            return
        strips = sorted(strips, key=lambda s: s[1] - s[0], reverse=True)
        a, b = strips[0]
        w = min(b - a, max(0.75, (b - a) * (0.92 if variant == "recessed" else 0.85)))
        x = a + ((b - a) - w) / 2
        if self.add("cladding_panel", facade, x, w, self.g.plinth_height, self.top_h - self.g.plinth_height, mat, depth=depth, variant=variant):
            self.notes.append(f"{variant.title()} cladding ({w:.1f} m) composes the {facade} facade bay.")

    def feature_wall(self, mat: str, variant: str = "ribbed", depth: float = 0.36):
        g = self.g
        strips = free_strips(g, "front", g.plinth_height, self.top_h, min_w=0.65)
        if not strips:
            return
        a, b = max(strips, key=lambda s: s[1] - s[0])
        w = min(2.3, max(0.75, (b - a) * 0.86))
        x = a + ((b - a) - w) / 2
        if self.add("feature_wall", "front", x, w, g.plinth_height, self.top_h - g.plinth_height, mat, depth=depth, variant=variant):
            self.notes.append(f"Projected {variant} feature pier ({w:.1f} m × {depth:.2f} m deep) anchors front massing.")

    def frames(self, mat: str, variant: str = "portal", depth: float = 0.56):
        g = self.g
        constructed = self.constraints["constructed_floors"]
        top_fl = max(f.index for f in constructed)
        upper = [o for o in g.openings if o.facade == "front" and o.floor == top_fl and o.type != "ventilator"]
        if not upper:
            upper = [o for o in g.openings if o.facade == "front" and o.type != "ventilator"]
        if not upper:
            return
        pick = sorted(upper, key=lambda o: o.width * o.height, reverse=True)[:2]
        for o in pick:
            base = g.floor_base(o.floor) + o.sill
            pad = 0.22 if variant == "portal" else 0.16
            self.add("frame_box", "front", max(0.0, o.x - pad), o.width + 2 * pad, max(0.1, base - pad), o.height + 2 * pad, mat, depth=depth, variant=variant)
        self.notes.append(f"Projected {variant} frames ({depth:.2f} m) define {len(pick)} key opening(s).")

    def portal_entry(self, mat: str, variant: str = "portal", depth: float = 0.74):
        g = self.g
        doors = self.constraints["front_doors"] or [o for o in g.openings if o.facade == "front"]
        if not doors:
            return
        d = doors[0]
        base = g.floor_base(d.floor) + d.sill
        self.add("frame_box", "front", max(0.0, d.x - 0.28), d.width + 0.56, max(0.1, base - 0.05), d.height + 0.36, mat, depth=depth, variant=variant)
        self.notes.append(f"Architectural {variant} surround ({depth:.2f} m deep) frames the main entry.")

    def fins(self, mat: str, rotation_deg: float = 0.0, depth: float = 0.38, pick_side: bool = False):
        g = self.g
        constructed = self.constraints["constructed_floors"]
        top_fl = max(f.index for f in constructed)
        targets = [o for o in g.openings if o.facade == "front" and o.floor == top_fl and o.type in ("window", "door")]
        if not targets:
            targets = [o for o in g.openings if o.facade == "front" and o.type == "window"]
        if targets:
            o = max(targets, key=lambda o: o.width)
            base = g.floor_base(o.floor)
            span_x = max(0.0, o.x - 0.12)
            span_w = o.width + 0.24
            count = max(4, int(span_w / 0.24))
            if self.add("vertical_fins", "front", span_x, span_w, base, g.floors[o.floor].height, mat, depth=depth, count=count, rotation_deg=rotation_deg):
                self.notes.append(f"{count} deep projecting fins ({depth:.2f} m) shield glazing.")
        if pick_side:
            rw = [o for o in g.openings if o.facade == "right" and o.type == "window"]
            if rw:
                o = max(rw, key=lambda o: o.width)
                self.add("vertical_fins", "right", max(0.0, o.x - 0.1), o.width + 0.2, g.floor_base(o.floor), g.floors[o.floor].height, mat, depth=depth * 0.8, count=max(4, int(o.width / 0.24)), rotation_deg=rotation_deg)

    def louvers(self, mat: str, variant: str = "framed", depth: float = 0.32):
        g = self.g
        targets = [o for o in g.openings if o.facade == "front" and o.floor <= max(f.index for f in self.constraints["constructed_floors"]) and o.type == "window"]
        if not targets:
            return
        o = max(targets, key=lambda o: o.width * o.height)
        y = g.floor_base(o.floor) + o.sill
        self.add("horizontal_louvers", "front", max(0.0, o.x - 0.1), o.width + 0.2, y, o.height, mat, depth=depth, count=max(5, int(o.height / 0.14)), variant=variant)
        self.notes.append("Framed horizontal louvers filter direct solar gain across glazing.")

    def jaali(self, mat: str, facade: str = "front", depth: float = 0.32):
        g = self.g
        strips = free_strips(g, facade, g.plinth_height + 0.15, self.top_h, min_w=0.6)
        if not strips:
            return
        a, b = max(strips, key=lambda s: s[1] - s[0])
        w = min(2.0, b - a)
        if self.add("jaali_screen", facade, a + (b - a - w) / 2, w, g.plinth_height + 0.15, self.top_h - g.plinth_height - 0.15, mat, depth=depth):
            self.notes.append(f"3D perforated lattice jaali bay ({w:.1f} m) filters daylight and casts patterned shadow on {facade}.")

    def pilasters(self, mat: str):
        g = self.g
        h = self.top_h - g.plinth_height
        placed = 0
        for x in (0.0, g.width - 0.34):
            placed += self.add("pilaster", "front", x, 0.34, g.plinth_height, h, mat, depth=0.18)
        if placed:
            self.notes.append("Corner structural pilasters visually anchor the elevation massing.")

    def _add_bands(self, y: float, height: float, mat: str, depth: float, facade: str = "front") -> int:
        strips = free_strips(self.g, facade, y, y + height, margin=0.02, min_w=0.35)
        return sum(self.add("band", facade, a, b - a, y, height, mat, depth=depth) for a, b in strips)

    def cornice(self, mat: str, depth: float = 0.45):
        g = self.g
        top = self.top_h + (g.roof.parapet_height if g.roof.type == "flat" else 0)
        self.add("cornice", "front", 0, g.width, top - 0.24, 0.24, mat, depth=depth)
        self.add("cornice", "right", 0, g.depth, top - 0.22, 0.22, mat, depth=min(0.25, depth * 0.6))
        for f_fl in self.constraints["constructed_floors"][1:]:
            self._add_bands(g.floor_base(f_fl.index) - 0.2, 0.2, mat, depth=0.08)
        self.notes.append(f"Crowning cantilever cornice ({depth:.2f} m projection) sharpens the roofline horizon.")

    def bands(self, mat: str):
        g = self.g
        placed = sum(self._add_bands(g.floor_base(f_fl.index) - 0.2, 0.2, mat, depth=0.08) for f_fl in self.constraints["constructed_floors"][1:])
        if placed:
            self.notes.append("Clean slab-level trim bands articulate floor separation.")

    def chajja(self, mat: str, depth: float = 0.68):
        g = self.g
        top_fl = max(f.index for f in self.constraints["constructed_floors"])
        n = 0
        for o in g.openings:
            if o.facade not in ("front", "right") or o.floor > top_fl or o.type not in ("window", "door"):
                continue
            top = g.floor_base(o.floor) + o.sill + o.height
            n += self.add("canopy", o.facade, max(0.0, o.x - 0.16), o.width + 0.32, top + 0.05, 0.11, mat, depth=depth)
        if n:
            self.notes.append(f"{n} deep projecting chajja eyebrow hoods ({depth:.2f} m) shield glazing.")

    def entrance_canopy(self, mat: str, depth: float = 1.05, variant: str = "single"):
        g = self.g
        doors = self.constraints["front_doors"]
        if not doors:
            return
        d = doors[0]
        if any(p.facade == "front" and p.x <= d.x and p.x + p.width >= d.x + d.width for p in g.porches):
            return
        top = g.plinth_height + d.sill + d.height
        if self.add("canopy", "front", max(0.0, d.x - 0.45), d.width + 0.9, top + 0.08, 0.14, mat, depth=depth, variant=variant):
            self.notes.append(f"Cantilevered {variant} entrance canopy ({depth:.2f} m) shelters the entry.")

    def pergola(self, mat: str, variant: str = "cantilevered", depth: float = 2.6):
        g = self.g
        if g.roof.type != "flat":
            return
        w = min(g.width * 0.62, 4.6)
        x = max(0.25, (g.width - w) * 0.35)
        if self.add("pergola", "front", x, w, self.top_h, 2.35, mat, depth=min(depth, max(1.8, g.depth * 0.32)), variant=variant):
            self.notes.append("Cantilevered rooftop timber pergola adds skyline overhang and daylight shadow play.")

    def planter_box(self, mat: str):
        g = self.g
        placed = 0
        wins = [o for o in g.openings if o.facade == "front" and o.type == "window" and o.sill >= 0.65]
        if wins:
            o = max(wins, key=lambda x: x.width)
            placed += self.add("planter_box", "front", o.x, o.width, g.floor_base(o.floor) + max(0.05, o.sill - 0.48), 0.42, mat, depth=0.42)
        strips = free_strips(g, "front", g.plinth_height, g.plinth_height + 0.9, min_w=0.8)
        if strips:
            a, b = strips[0]
            placed += self.add("planter_box", "front", a, min(1.5, b - a), g.plinth_height, 0.48, mat, depth=0.44)
        if placed:
            self.notes.append("Built-in window and plinth planter boxes soften the approach.")

    def exterior_light(self, mat: str):
        g = self.g
        strips = free_strips(g, "front", g.plinth_height + 1.2, g.plinth_height + 2.4, margin=0.1, min_w=0.3)
        placed = 0
        for a, b in strips[:2]:
            placed += self.add("exterior_light", "front", (a + b) / 2 - 0.08, 0.16, g.plinth_height + 1.8, 0.36, mat, depth=0.12)
        if placed:
            self.notes.append(f"{placed} architectural wall sconce(s) highlight facade relief at dusk.")

    def parapet_decor(self, mat: str, variant: str = "slatted", x: float | None = None, w: float | None = None, height: float = 0.62, depth: float = 0.22):
        g = self.g
        if g.roof.type != "flat" or g.roof.parapet_height < 0.35:
            return
        pw = w if w is not None else min(g.width * 0.65, max(2.2, g.width - 0.8))
        px = x if x is not None else (g.width - pw) / 2
        if self.add("parapet_decor", "front", px, pw, self.top_h + g.roof.parapet_height - 0.05, height, mat, depth=depth, variant=variant):
            self.notes.append(f"{variant.title()} parapet crown ({pw:.1f} m) creates a distinct roof silhouette.")

    def arched_entry(self, mat: str, depth: float = 0.42):
        doors = self.constraints["front_doors"] or [o for o in self.g.openings if o.facade == "front"]
        if not doors:
            return
        d = doors[0]
        w = min(self.g.width, d.width + 0.56)
        x = max(0.0, min(self.g.width - w, d.x - 0.28))
        h = min(self.g.floors[0].height, d.height + 0.45)
        if self.add("arched_portal", "front", x, w, self.g.floor_base(d.floor), h, mat, depth=depth, variant="portal"):
            self.notes.append("Heritage arched entry surround anchors the main veranda approach.")

    def cantilever_l_frame(self, mat: str, depth: float = 0.58):
        g = self.g
        upper = [o for o in g.openings if o.facade == "front" and o.floor >= min(1, len(g.floors) - 1) and o.type != "ventilator"]
        targets = upper or [o for o in g.openings if o.facade == "front" and o.type != "ventilator"]
        if targets:
            o = max(targets, key=lambda op: op.width * op.height)
            pad = 0.28
            base = g.floor_base(o.floor) + o.sill
            self.add("frame_box", "front", max(0.0, o.x - pad), o.width + 2 * pad, max(0.1, base - 0.16), o.height + 0.34, mat, depth=depth, variant="portal")
        if g.balconies:
            b = max([bl for bl in g.balconies if bl.facade == "front"] or g.balconies, key=lambda bl: bl.width)
            if b.facade == "front":
                y0 = max(g.plinth_height, g.floor_base(b.floor) - 0.15)
                self.add("frame_box", "front", max(0.0, b.x - 0.2), min(g.width, b.width + 0.4), y0, min(self.top_h - y0, 2.75), mat, depth=max(0.45, depth), variant="portal")
        self.notes.append("Cantilevered L-frame box projections layer balcony and glazing depth.")

    def sloped_chajja_rx(self, mat: str, depth: float = 0.66):
        top_fl = max(f.index for f in self.constraints["constructed_floors"])
        placed = 0
        for o in self.g.openings:
            if o.facade not in ("front", "right") or o.floor > top_fl or o.type not in ("window", "door"):
                continue
            top = self.g.floor_base(o.floor) + o.sill + o.height
            placed += self.add("sloped_chajja", o.facade, max(0.0, o.x - 0.18), o.width + 0.36, top + 0.04, 0.32, mat, depth=depth)
        if placed:
            self.notes.append(f"{placed} sloped Mangalore-style rain chajja hood(s) shade openings.")

    def wall_sconce_rhythm(self, mat: str):
        strips = free_strips(self.g, "front", self.g.plinth_height + 1.2, self.g.plinth_height + 2.3, margin=0.1, min_w=0.35)
        placed = 0
        for a, b in strips[:2]:
            placed += self.add("wall_sconce", "front", (a + b) / 2 - 0.12, 0.24, self.g.plinth_height + 1.65, 0.42, mat, depth=0.14)
        if placed:
            self.notes.append(f"{placed} dual-beam warm wall-washer sconce(s) sculpt elevation relief at dusk.")


def generate_design(
    geometry: dict,
    style: str,
    *,
    seed: int,
    preferences: dict | None = None,
    photo_hints: list[dict] | None = None,
) -> dict:
    """Generate one verified, architecturally distinct ElevationDesign for a style & design language."""
    if style not in STYLES:
        raise ValueError(f"Unknown style '{style}'")
    g = validate_structure_for_generation(geometry)
    prefs = preferences or {}
    spec = STYLES[style]
    rng = random.Random(f"{style}:{seed}")
    constraints = analyze_facade_constraints(g, photo_hints)
    archetype = ARCHETYPES[seed % len(ARCHETYPES)]

    palette = dict(spec["palettes"][seed % len(spec["palettes"])])
    lang_palette = archetype.get("palette_override") or {}
    # Blend style base with Phase 4.1 design language palette when generating single-style concepts
    if style == "modern" or seed >= 0:
        palette = {**palette, **(lang_palette if style == "modern" else {})}
    zones = {**spec["fixed"], **palette}
    for zone, code in (prefs.get("materials") or {}).items():
        if zone in ZONES and code:
            zones[zone] = code

    treatments = list(archetype["treatments"])
    pref_treat = prefs.get("facade_treatment")
    explicit_minimal = pref_treat == "minimal"
    if pref_treat in TREATMENT_ALIASES:
        t = TREATMENT_ALIASES[pref_treat]
        treatments = [] if t is None else [t] + [x for x in treatments if x != t][:2]

    b = _Builder(g, rng, constraints)
    accent = zones["accent"]
    trim = zones["trim"]
    auto_facade_zones: dict[str, dict[str, str]] = {}

    for t in treatments:
        if t == "recessed_bay":
            b.cladding(zones["accent"], "front", variant="recessed", depth=0.18)
        elif t == "roof_cantilever_cornice":
            b.cornice(zones["parapet"], depth=0.45)
        elif t == "portal_monument":
            b.portal_entry(trim, variant="portal", depth=0.74)
        elif t == "corner_wrap_cladding":
            b.cladding(zones["walls_secondary"], "front", variant="layered", depth=0.26)
            b.cladding(zones["walls_secondary"], "right", variant="layered", depth=0.22)
            auto_facade_zones.setdefault("right", {})["walls_secondary"] = zones["walls_secondary"]
        elif t == "tropical_pergola":
            b.pergola(zones["accent"] if "wood" in zones["accent"] else "wood_teak", variant="cantilevered", depth=2.7)
        elif t == "angled_fins":
            b.fins(zones["accent"] if "wood" in zones["accent"] or "metal" in zones["accent"] else "wood_teak", rotation_deg=18, depth=0.44, pick_side=True)
        elif t == "angled_fins_left":
            b.fins(trim, rotation_deg=-15, depth=0.36, pick_side=False)
        elif t == "jaali_tower":
            b.jaali("tile_terracotta_jaali" if style in ("traditional_indian", "modern_traditional", "modern", "tropical") else accent, "front", depth=0.34)
            b.jaali("tile_terracotta_jaali", "right", depth=0.26)
        elif t == "louvered_parapet_crest":
            b.parapet_decor(zones["trim"], variant="louvered", x=0.2, w=max(1.8, g.width - 0.4), height=0.68, depth=0.24)
        elif t == "stepped_portal":
            b.portal_entry(trim, variant="stepped", depth=0.52)
        elif t == "stepped_skyline":
            b.parapet_decor(zones["parapet"], variant="stepped", x=0.0, w=min(g.width * 0.58, g.width - 0.4), height=0.9, depth=0.42)
        elif t == "slotted_box_cladding":
            b.cladding(zones["walls_secondary"], "front", variant="slotted", depth=0.32)
            b.cladding(zones["accent"], "right", variant="slotted", depth=0.24)
        elif t == "ribbed_signature_pier":
            b.feature_wall(zones["walls_secondary"], variant="ribbed", depth=0.44)
        elif t == "slatted_parapet_crown":
            b.parapet_decor(accent, variant="slatted", x=max(0.2, g.width * 0.34), w=max(1.8, g.width * 0.58), height=0.62, depth=0.22)
        elif t == "cladding":
            b.cladding(zones["walls_secondary"], "front", variant="layered", depth=0.2)
        elif t == "feature_wall":
            b.feature_wall(zones["walls_secondary"], variant="ribbed", depth=0.34)
        elif t == "frames":
            b.frames(trim, variant="portal", depth=0.56)
        elif t == "fins":
            b.fins(accent if "metal" in accent or "wood" in accent else zones["window_frames"], depth=0.32)
        elif t == "louvers":
            b.louvers(accent if "wood" in accent or "metal" in accent else "wood_teak_louvers_h", variant="framed", depth=0.34)
        elif t == "jaali":
            b.jaali("tile_terracotta_jaali", "front", depth=0.3)
        elif t == "pilasters":
            b.pilasters(trim)
        elif t == "cornice":
            b.cornice(trim, depth=0.4)
        elif t == "bands":
            b.bands(accent)
        elif t == "chajja":
            b.chajja(zones["trim"], depth=0.66)
        elif t == "pergola":
            b.pergola("wood_teak", variant="cantilevered", depth=2.6)
        elif t == "planter_box":
            b.planter_box(zones["plinth"])
        elif t == "exterior_light":
            b.exterior_light(zones["window_frames"])
        elif t == "parapet_decor":
            b.parapet_decor(accent, variant="slatted")
        elif t == "arched_entry":
            b.arched_entry(trim, depth=0.42)
        elif t == "cantilever_l_frame":
            b.cantilever_l_frame(trim, depth=0.58)
        elif t == "sloped_chajja_rx":
            b.sloped_chajja_rx(zones.get("roof", trim), depth=0.66)
        elif t == "wall_sconce_rhythm":
            b.wall_sconce_rhythm(zones.get("window_frames", trim))

    b.entrance_canopy(
        zones["trim"] if style != "traditional_indian" else zones["parapet"],
        depth=1.05 if explicit_minimal else float(archetype.get("canopy_depth", 1.05)),
        variant="single" if explicit_minimal else str(archetype.get("canopy_variant", "single")),
    )

    # Apply modular recipe parts cleanly within opening/structural clearances
    existing_types = {el["type"] for el in b.elements}
    win_style = prefs.get("window_style")
    if win_style == "fins" and "vertical_fins" not in existing_types:
        b.fins(accent if "wood" in accent or "metal" in accent else zones["window_frames"], rotation_deg=15, depth=0.36)
    elif win_style == "chajja" and "sloped_chajja" not in existing_types:
        b.sloped_chajja_rx(zones.get("roof", trim), depth=0.62)
    elif win_style == "louvers" and "horizontal_louvers" not in existing_types:
        b.louvers("wood_teak_louvers_h", variant="framed", depth=0.31)
    elif win_style == "framed" and "frame_box" not in existing_types:
        b.frames(trim, variant="portal", depth=0.44)

    col_style = prefs.get("column_style")
    if col_style == "pilaster" and "pilaster" not in existing_types:
        b.pilasters(trim)
    elif col_style == "stone_pier" and "feature_wall" not in existing_types:
        b.feature_wall(zones["walls_secondary"], variant="ribbed", depth=0.34)
    elif col_style == "corner_wrap" and "corner_pilaster" not in existing_types:
        ch = b.top_h - g.plinth_height
        for cx in (0.0, max(0.0, g.width - 0.36)):
            b.add("corner_pilaster", "front", cx, 0.36, g.plinth_height, ch, trim, depth=0.21)

    ent_style = prefs.get("entrance_style")
    if ent_style == "portal" and "frame_box" not in existing_types:
        b.portal_entry(trim, variant="portal", depth=0.66)
    elif ent_style == "arched" and "arched_portal" not in existing_types:
        b.arched_entry(trim, depth=0.42)
    elif ent_style == "pillar_lights" and "gate_pillar_lamp" not in existing_types:
        strips = free_strips(g, "front", g.plinth_height + 1.1, g.plinth_height + 2.1, margin=0.05, min_w=0.25)
        for sa, sb in strips[:2]:
            b.add("gate_pillar_lamp", "front", (sa + sb) / 2 - 0.11, 0.22, g.plinth_height + 1.45, 0.38, trim, depth=0.18)

    par_style = prefs.get("parapet_style")
    parapet_config_out: dict[str, Any] | None = None
    if par_style in PARAPET_STYLES:
        parapet_config_out = {
            "style": par_style,
            "height_m": 1.05 if par_style == "stepped" else g.roof.parapet_height,
            "coping_cap": True,
            "coping_material": trim,
        }
        if par_style == "glass_railing":
            parapet_config_out["terrace_railing_style"] = "glass"
            parapet_config_out["terrace_railing_material"] = zones.get("glass", "glass_clear")
        if par_style in ("louvered", "stepped") and g.roof.type == "flat" and "parapet_decor" not in existing_types:
            b.parapet_decor(accent, variant="louvered" if par_style == "louvered" else "stepped", height=0.64)

    balcony = prefs.get("balcony_treatment") or archetype.get("balcony") or spec["balcony"]
    if balcony not in ("glass", "metal", "solid", "jaali"):
        balcony = spec["balcony"]
    if balcony == "glass":
        zones["railing"] = "glass_clear"
    elif balcony == "jaali":
        zones["railing"] = "tile_terracotta_jaali"

    lighting_pref = prefs.get("lighting") or {}
    lighting = {
        "facade_uplights": bool(lighting_pref.get("facade_uplights", archetype["uplights"] or spec["budget"] in ("premium", "luxury"))),
        "cove_lighting": bool(lighting_pref.get("cove_lighting", archetype["cove"])),
        "color_temperature_k": int(lighting_pref.get("color_temperature_k", archetype.get("color_temperature_k", 2700 if style in ("luxury", "tropical", "traditional_indian") else 3200))),
        "intensity": float(lighting_pref.get("intensity", 1.15 if archetype.get("cove") else 1.0)),
    }
    budget = prefs.get("budget") if prefs.get("budget") in ("budget", "standard", "premium", "luxury") else archetype.get("budget", spec["budget"])
    color_overrides = prefs.get("palette") or {}
    facade_zones = {
        **auto_facade_zones,
        **{
            fac: {zk: zv for zk, zv in zmap.items() if zk in ZONES and zv}
            for fac, zmap in (prefs.get("facade_zones") or {}).items()
            if fac in ("front", "rear", "left", "right") and isinstance(zmap, dict)
        },
    }

    concept_title = archetype["title"]
    design_language = archetype["language"]
    photo_note = f" Informed by {constraints['photo_count']} uploaded site photo(s)." if constraints["photo_count"] else ""
    summary = archetype.get("summary", "")
    design = {
        "schema_version": 1,
        "style": style,
        "design_language": design_language,
        "concept_title": concept_title,
        "variant_seed": seed,
        "palette": {k: v for k, v in color_overrides.items() if isinstance(v, str) and v.startswith("#") and len(v) == 7},
        "zones": zones,
        "facade_zones": {k: v for k, v in facade_zones.items() if v},
        "elements": b.elements,
        "balcony_style": balcony,
        "lighting": lighting,
        "budget": budget,
        "rationale": f"{design_language} ({spec['label']}): {summary}{photo_note}".strip(),
        "structural_review_notes": list(dict.fromkeys(b.review_notes)),
        **({"parapet_config": parapet_config_out} if parapet_config_out else {}),
    }
    ElevationDesign.model_validate(design)
    verify_design(design, geometry)
    return design


def recipe_catalog_summary() -> dict[str, Any]:
    packs = load_style_packs()
    return {
        "total": len(DESIGN_RECIPE_CATALOG),
        "styles": len(STYLES),
        "style_packs": [
            {"id": p["id"], "name": p["name"], "description": p["description"]}
            for p in packs.values()
        ],
        "dimensions": [
            "style",
            "style pack",
            "design language",
            "material palette",
            "facade treatment",
            "window style",
            "parapet style",
            "column style",
            "entrance style",
            "balcony",
            "budget",
            "lighting",
        ],
    }


def recipe_by_id(recipe_id: str | None) -> DesignRecipe | None:
    if not recipe_id:
        return None
    for r in DESIGN_RECIPE_CATALOG:
        if r.id == recipe_id:
            return r
    return None


def generate_recipe(
    geometry: dict,
    recipe: DesignRecipe,
    *,
    preferences: dict | None = None,
    photo_hints: list[dict] | None = None,
) -> dict:
    """Render one catalog recipe against a building without changing confirmed geometry."""
    prefs = dict(preferences or {})
    palette = dict(RECIPE_PALETTES[recipe.palette_index])
    if recipe.style_pack:
        pack = load_style_packs().get(recipe.style_pack)
        if pack and pack.get("palettes"):
            pack_pals = pack["palettes"]
            palette = {**palette, **pack_pals[recipe.palette_index % len(pack_pals)]}
    palette.update(prefs.get("materials") or {})
    lighting = {
        "facade_uplights": bool(recipe.lighting_profile),
        "cove_lighting": bool(recipe.lighting_profile),
    }
    lighting.update(prefs.get("lighting") or {})
    prefs.update({
        "materials": palette,
        "facade_treatment": prefs.get("facade_treatment") or recipe.treatment,
        "balcony_treatment": prefs.get("balcony_treatment") or recipe.balcony,
        "budget": prefs.get("budget") or prefs.get("budget_tier") or recipe.budget,
        "window_style": prefs.get("window_style") or recipe.window_style,
        "parapet_style": prefs.get("parapet_style") or recipe.parapet_style,
        "column_style": prefs.get("column_style") or recipe.column_style,
        "entrance_style": prefs.get("entrance_style") or recipe.entrance_style,
        "lighting": lighting,
    })
    design = generate_design(
        geometry,
        recipe.style,
        seed=recipe.archetype_index,
        preferences=prefs,
        photo_hints=photo_hints,
    )
    archetype = ARCHETYPES[recipe.archetype_index]
    design["recipe_id"] = recipe.id
    design["recipe_name"] = (
        f"{archetype['language']} · {recipe.treatment.replace('_', ' ').title()} · "
        f"{palette['walls_primary'].replace('_', ' ').title()}"
    )
    ElevationDesign.model_validate(design)
    verify_design(design, geometry)
    return design


def design_fingerprint(design: dict) -> str:
    """Stable identity for the visible/rendered design, excluding names, IDs and random seeds."""
    visual = {
        "style": design.get("style"),
        "zones": design.get("zones", {}),
        "palette": design.get("palette", {}),
        "facade_zones": design.get("facade_zones", {}),
        "elements": [
            {
                key: element.get(key)
                for key in (
                    "type", "facade", "x", "y", "width", "height", "depth", "material", "color",
                    "rotation_deg", "variant", "surface_treatment", "count", "spacing_m",
                    "lattice_density", "frame_thickness", "bracket_style",
                )
                if key in element
            }
            for element in design.get("elements", [])
        ],
        "balcony_style": design.get("balcony_style"),
        "lighting": design.get("lighting", {}),
        "roof_override": design.get("roof_override"),
        "parapet_config": design.get("parapet_config"),
    }
    return json.dumps(visual, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def design_similarity(a: dict, b: dict) -> float:
    """Compute structural + compositional similarity in [0, 1] between two designs (Part 9 Diversity Check)."""
    types_a = {(e["type"], e.get("variant") or "default") for e in a.get("elements", [])}
    types_b = {(e["type"], e.get("variant") or "default") for e in b.get("elements", [])}
    elem_sim = len(types_a & types_b) / max(1, len(types_a | types_b))
    mats_a = {a.get("zones", {}).get(k) for k in ("walls_primary", "walls_secondary", "accent", "parapet")}
    mats_b = {b.get("zones", {}).get(k) for k in ("walls_primary", "walls_secondary", "accent", "parapet")}
    mat_sim = len(mats_a & mats_b) / max(1, len(mats_a | mats_b))
    depths_a = {round(float(e.get("depth", 0.15)), 1) for e in a.get("elements", [])}
    depths_b = {round(float(e.get("depth", 0.15)), 1) for e in b.get("elements", [])}
    proj_sim = len(depths_a & depths_b) / max(1, len(depths_a | depths_b))
    balc_sim = 1.0 if a.get("balcony_style") == b.get("balcony_style") else 0.0
    return round(0.45 * elem_sim + 0.25 * mat_sim + 0.2 * proj_sim + 0.1 * balc_sim, 3)


_BUDGET_TIERS = ("budget", "standard", "premium", "luxury")


def _score_recipe(
    recipe: DesignRecipe,
    prefs: dict[str, Any] | None = None,
    feedback: dict[str, Any] | None = None,
) -> float:
    """Score one DesignRecipe against user generation preferences and past feedback."""
    score = 0.0
    p = prefs or {}
    req_budget = p.get("budget_tier") or p.get("budget")
    if req_budget in _BUDGET_TIERS:
        if recipe.budget == req_budget:
            score += 35.0
        elif abs(_BUDGET_TIERS.index(recipe.budget) - _BUDGET_TIERS.index(req_budget)) == 1:
            score += 10.0

    req_pack = p.get("style_pack")
    if req_pack:
        score += 45.0 if recipe.style_pack == req_pack else -10.0

    req_mood = p.get("colour_mood")
    if req_mood in ("light", "dark", "warm", "earthy"):
        score += 30.0 if recipe.colour_mood == req_mood else 0.0

    req_balcony_pref = p.get("balcony")
    if req_balcony_pref == "yes":
        score += 25.0 if recipe.balcony in ("glass", "jaali", "metal") else -15.0
    elif req_balcony_pref == "no":
        score += 25.0 if recipe.balcony == "solid" else -15.0
    if p.get("balcony_treatment") == recipe.balcony:
        score += 40.0

    facing = str(p.get("facing") or "").lower().replace("-", "_").replace(" ", "_")
    if facing in ("west", "south", "south_west", "sw", "w", "s"):
        if recipe.window_style in ("fins", "louvers", "chajja"):
            score += 20.0
    elif facing in ("north", "east", "north_east", "ne", "n", "e"):
        if recipe.window_style in ("standard", "framed") or recipe.colour_mood in ("light", "warm"):
            score += 15.0

    floors = p.get("floors")
    if isinstance(floors, (int, float)):
        if floors >= 3 and (recipe.column_style in ("pilaster", "stone_pier") or recipe.parapet_style in ("stepped", "louvered")):
            score += 15.0
        elif floors == 1 and (recipe.entrance_style in ("arched", "canopy") or recipe.window_style == "chajja"):
            score += 15.0

    if feedback:
        attrs = {
            "style": recipe.style,
            "balcony": recipe.balcony,
            "budget": recipe.budget,
            "treatment": recipe.treatment,
            "window_style": recipe.window_style,
            "parapet_style": recipe.parapet_style,
            "column_style": recipe.column_style,
            "entrance_style": recipe.entrance_style,
            "colour_mood": recipe.colour_mood,
            "style_pack": recipe.style_pack or "none",
        }
        if "likes" in feedback or "dislikes" in feedback:
            likes = feedback.get("likes") or {}
            dislikes = feedback.get("dislikes") or {}
            for ak, av in attrs.items():
                score += float(likes.get(ak, {}).get(av, 0)) * 18.0
                score -= float(dislikes.get(ak, {}).get(av, 0)) * 25.0
        else:
            for ak, av in attrs.items():
                w = float(feedback.get(ak, {}).get(av, 0))
                if w > 0:
                    score += w * 18.0
                elif w < 0:
                    score += w * 25.0
    return score


def rank_recipes(
    recipes: list[DesignRecipe] | tuple[DesignRecipe, ...],
    prefs: dict[str, Any] | None = None,
    feedback: dict[str, Any] | None = None,
    *,
    seed_base: int = 0,
) -> list[DesignRecipe]:
    """Order recipes highest match-score first, rotating tie-breakers deterministically."""
    items = list(recipes)
    if items:
        rot = seed_base % len(items)
        items = items[rot:] + items[:rot]
    return [
        rec
        for _, _, rec in sorted(
            ((-_score_recipe(r, prefs, feedback), idx, r) for idx, r in enumerate(items)),
            key=lambda tup: (tup[0], tup[1]),
        )
    ]


def generate_batch(
    geometry: dict,
    styles: list[str],
    count: int,
    preferences: dict | None = None,
    seed_base: int = 0,
    photo_hints: list[dict] | None = None,
    excluded_fingerprints: set[str] | None = None,
    feedback: dict[str, Any] | None = None,
) -> list[dict]:
    """Generate a ranked, unique subset of the recipe catalog; never pad a shortfall with duplicates."""
    if not styles:
        styles = ["modern"]
    out: list[dict] = []
    seen = set(excluded_fingerprints or ())
    candidates = [recipe for recipe in DESIGN_RECIPE_CATALOG if recipe.style in styles]
    ranked = rank_recipes(candidates, preferences, feedback, seed_base=seed_base)
    for recipe in ranked:
        try:
            design = generate_recipe(geometry, recipe, preferences=preferences, photo_hints=photo_hints)
        except (ValueError, DesignViolation):
            continue
        signature = design_fingerprint(design)
        if signature in seen:
            continue
        if any(
            existing["style"] == design["style"] and design_similarity(existing, design) >= 0.72
            for existing in out
        ):
            continue
        seen.add(signature)
        out.append(design)
        if len(out) == count:
            break
    return out


class DesignViolation(ValueError):
    pass


def verify_design(design: dict, geometry: dict, known_materials: set[str] | None = None) -> None:
    """Raise DesignViolation if the design breaks any structural-preservation rule."""
    d = ElevationDesign.model_validate(design)
    g = StructureGeometry.model_validate(geometry)
    parapet_h = d.parapet_config.height_m if d.parapet_config else g.roof.parapet_height
    max_y = g.wall_height + parapet_h + 3.0
    for el in d.elements:
        length = g.facade_length(el.facade)
        if el.x + el.width > length + 1e-3:
            raise DesignViolation(f"Element {el.id} extends beyond the {el.facade} facade")
        if el.y + el.height > max_y + 1e-3:
            raise DesignViolation(f"Element {el.id} is taller than the building allows")
        if el.visible and el.type in OPAQUE_TYPES:
            r = Rect(el.x, el.width, el.y, el.height)
            for o in opening_rects(g, el.facade):
                if r.overlaps(o):
                    raise DesignViolation(f"Element {el.id} ({el.type}) would cover a confirmed opening")
            for s in structural_rects(g, el.facade):
                if r.overlaps(s):
                    raise DesignViolation(f"Element {el.id} ({el.type}) would cover a confirmed porch or pillar")
    if known_materials is not None:
        used = set(d.zones.values()) | {e.material for e in d.elements}
        for fz in d.facade_zones.values():
            used |= set(fz.values())
        if d.roof_override:
            for mcode in (d.roof_override.roof_material, d.roof_override.fascia_material, d.roof_override.soffit_material):
                if mcode:
                    used.add(mcode)
        if d.parapet_config:
            for mcode in (d.parapet_config.coping_material, d.parapet_config.terrace_railing_material):
                if mcode:
                    used.add(mcode)
        unknown = used - known_materials
        if unknown:
            raise DesignViolation(f"Unknown material codes: {', '.join(sorted(unknown))}")


DESIGN_RECIPE_CATALOG = _build_design_recipe_catalog()
