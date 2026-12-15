"""Interior Studio catalog (20 furniture/fixture symbols & 24 Indian materials), room auto-init,
bounds/doorway clearance validation, and $0 deterministic AI Furnish engine.

Keeps Structure / StructureVersion strictly read-only and stays completely separate from
exterior ElevationDesign elements.
"""
from __future__ import annotations

import math
import uuid
from typing import Any

from app.services.catalog import MATERIALS as EXTERIOR_MATERIALS

INTERIOR_CATEGORIES: list[str] = [
    "Living & Seating",
    "Bedroom & Storage",
    "Kitchen & Dining",
    "Bath & Utility",
    "Lighting & Decor",
]

# 20 Interior 3D Furniture & Fixture Symbols across 5 categories
# Fields match shared InteriorSymbolSpec: id, label, category, width, depth, height,
# default_material, floor_hugging, ceiling_mounted, description
INTERIOR_SYMBOLS: list[dict[str, Any]] = [
    # Living & Seating
    {
        "id": "sofa_l_shape",
        "label": "L-Shape Sectional Sofa",
        "category": "Living & Seating",
        "width": 2.4,
        "depth": 1.65,
        "height": 0.82,
        "default_material": "int_fabric_linen_beige",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "4-seater upholstered L-sectional with chaise lounge",
    },
    {
        "id": "coffee_table",
        "label": "Solid Wood Coffee Table",
        "category": "Living & Seating",
        "width": 1.1,
        "depth": 0.65,
        "height": 0.42,
        "default_material": "int_wood_sheesham",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Low centre coffee table with lower magazine shelf",
    },
    {
        "id": "tv_unit_console",
        "label": "TV Media Console Unit",
        "category": "Living & Seating",
        "width": 1.8,
        "depth": 0.42,
        "height": 1.35,
        "default_material": "int_wood_teak_veneer",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Floating-style media credenza with mounted widescreen TV",
    },
    {
        "id": "shoe_rack_entry",
        "label": "Foyer Shoe Rack Bench",
        "category": "Living & Seating",
        "width": 1.0,
        "depth": 0.36,
        "height": 0.85,
        "default_material": "int_wood_teak_veneer",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Slatted entry shoe cabinet with cushioned top seat",
    },
    # Bedroom & Storage
    {
        "id": "bed_queen",
        "label": "Queen Platform Bed",
        "category": "Bedroom & Storage",
        "width": 1.65,
        "depth": 2.1,
        "height": 1.05,
        "default_material": "int_wood_sheesham",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Queen wooden bed frame with tufted headboard & mattress",
    },
    {
        "id": "bed_king",
        "label": "King Master Bed",
        "category": "Bedroom & Storage",
        "width": 1.95,
        "depth": 2.15,
        "height": 1.1,
        "default_material": "int_wood_teak_veneer",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "King-size Indian master bed with flanking side tables",
    },
    {
        "id": "wardrobe_sliding",
        "label": "Sliding Door Wardrobe",
        "category": "Bedroom & Storage",
        "width": 1.8,
        "depth": 0.62,
        "height": 2.15,
        "default_material": "int_paint_ivory_silk",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Full-height sliding wardrobe with warm teak handle trims",
    },
    {
        "id": "study_desk_chair",
        "label": "Study Desk & Chair",
        "category": "Bedroom & Storage",
        "width": 1.25,
        "depth": 0.75,
        "height": 0.82,
        "default_material": "int_wood_sheesham",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Home work desk paired with ergonomic task chair",
    },
    {
        "id": "bookshelf_tall",
        "label": "Tall Open Bookshelf",
        "category": "Bedroom & Storage",
        "width": 1.0,
        "depth": 0.36,
        "height": 1.95,
        "default_material": "int_wood_sheesham",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "5-tier vertical timber display & book cabinet",
    },
    # Kitchen & Dining
    {
        "id": "dining_table_4",
        "label": "4-Seater Dining Set",
        "category": "Kitchen & Dining",
        "width": 1.35,
        "depth": 1.15,
        "height": 0.78,
        "default_material": "int_wood_sheesham",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Compact 4-chair family dining table",
    },
    {
        "id": "dining_table_6",
        "label": "6-Seater Marble Dining",
        "category": "Kitchen & Dining",
        "width": 1.85,
        "depth": 1.25,
        "height": 0.78,
        "default_material": "int_floor_italian_marble",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "6-seater dining table with marble top & upholstered chairs",
    },
    {
        "id": "kitchen_counter_l",
        "label": "Modular L-Kitchen Counter",
        "category": "Kitchen & Dining",
        "width": 2.4,
        "depth": 1.8,
        "height": 0.9,
        "default_material": "int_counter_granite",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "L-shaped granite countertop kitchen with sink & upper cabinets",
    },
    # Bath & Utility
    {
        "id": "bathroom_vanity_wc",
        "label": "Bath Vanity & WC Suite",
        "category": "Bath & Utility",
        "width": 1.5,
        "depth": 0.75,
        "height": 0.85,
        "default_material": "int_ceramic_white",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Compact ceramic WC + under-counter vanity cabinet",
    },
    {
        "id": "wash_basin_mirror",
        "label": "Wash Basin & Mirror",
        "category": "Bath & Utility",
        "width": 0.85,
        "depth": 0.48,
        "height": 1.65,
        "default_material": "int_ceramic_white",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Pedestal/counter wash basin with framed vanity mirror",
    },
    {
        "id": "staircase_wooden",
        "label": "Open Wooden Staircase",
        "category": "Bath & Utility",
        "width": 1.1,
        "depth": 2.6,
        "height": 2.75,
        "default_material": "int_floor_teak_parquet",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Interior timber tread staircase with sleek black handrail",
    },
    # Lighting & Decor
    {
        "id": "pooja_mandap_unit",
        "label": "Teak Pooja Mandap",
        "category": "Lighting & Decor",
        "width": 0.95,
        "depth": 0.52,
        "height": 1.85,
        "default_material": "int_wood_teak_veneer",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Traditional carved Indian pooja mandap with brass bell pillars",
    },
    {
        "id": "indoor_planter_ficus",
        "label": "Indoor Ficus Planter",
        "category": "Lighting & Decor",
        "width": 0.48,
        "depth": 0.48,
        "height": 1.25,
        "default_material": "int_paint_warm_terracotta",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Ceramic/terracotta pot with lush indoor leafy ficus",
    },
    {
        "id": "ceiling_fan_modern",
        "label": "BLDC Ceiling Fan",
        "category": "Lighting & Decor",
        "width": 1.2,
        "depth": 1.2,
        "height": 0.35,
        "default_material": "int_wood_teak_veneer",
        "floor_hugging": False,
        "ceiling_mounted": True,
        "description": "3-blade wooden finish energy-saving ceiling fan",
    },
    {
        "id": "chandelier_warm",
        "label": "Warm Brass Chandelier",
        "category": "Lighting & Decor",
        "width": 0.85,
        "depth": 0.85,
        "height": 0.55,
        "default_material": "int_metal_brass_satin",
        "floor_hugging": False,
        "ceiling_mounted": True,
        "description": "Cluster globe brass pendant chandelier",
    },
    {
        "id": "rug_woven_area",
        "label": "Woven Dhurrie Area Rug",
        "category": "Lighting & Decor",
        "width": 2.2,
        "depth": 1.5,
        "height": 0.025,
        "default_material": "int_fabric_velvet_teal",
        "floor_hugging": True,
        "ceiling_mounted": False,
        "description": "Handloom woven patterned area carpet",
    },
]

INTERIOR_SYMBOL_BY_ID: dict[str, dict[str, Any]] = {s["id"]: s for s in INTERIOR_SYMBOLS}

# 24 Indian Interior Materials (wall paints, floorings, countertops, woods, upholstery, metals)
# code, name, category, hex, roughness, metalness, opacity, texture, texture_scale, cost_tier, description
INTERIOR_MATERIALS_RAW: list[tuple] = [
    # Interior Wall Paints
    ("int_paint_ivory_silk", "Ivory Silk", "paint", "#F6F1E6", 0.82, 0.0, 1.0, "none", 1.0, "budget", "Low-VOC washable ivory silk interior emulsion"),
    ("int_paint_pastel_sage", "Pastel Sage", "paint", "#BFD0BE", 0.84, 0.0, 1.0, "none", 1.0, "budget", "Calming pastel sage interior wall paint"),
    ("int_paint_warm_terracotta", "Warm Terracotta", "paint", "#C06D4E", 0.86, 0.0, 1.0, "plaster", 1.0, "standard", "Warm earthy terracotta accent wall paint"),
    ("int_paint_charcoal_slate", "Charcoal Slate", "paint", "#393E46", 0.78, 0.05, 1.0, "none", 1.0, "standard", "Deep charcoal slate feature wall paint"),
    ("int_paint_soft_sand", "Soft Sand", "paint", "#E5D8C3", 0.85, 0.0, 1.0, "none", 1.0, "budget", "Warm soft sand matte wall paint"),
    ("int_paint_alabaster", "Alabaster Mist", "paint", "#F3F4F2", 0.85, 0.0, 1.0, "none", 1.0, "budget", "Crisp gallery alabaster interior paint"),
    ("int_paint_royal_indigo", "Muted Indigo", "paint", "#475870", 0.82, 0.0, 1.0, "none", 1.0, "standard", "Muted indigo accent paint for study & dining"),
    ("int_paint_mustard_ochre", "Warm Haldi Ochre", "paint", "#D4A352", 0.84, 0.0, 1.0, "plaster", 1.0, "standard", "Warm Indian ochre accent plaster"),
    # Interior Floorings
    ("int_floor_italian_marble", "Italian Marble", "tile", "#EFECE6", 0.22, 0.05, 1.0, "marble", 1.2, "luxury", "Polished veined Italian marble flooring"),
    ("int_floor_vitrified_beige", "Vitrified Beige Tile", "tile", "#DED3C0", 0.32, 0.02, 1.0, "tile", 1.0, "budget", "Double-charged glossy vitrified beige floor tile"),
    ("int_floor_athangudi", "Athangudi Chettinad Floor Tile", "tile", "#9D4E37", 0.48, 0.0, 1.0, "tile", 0.75, "premium", "Handmade geometric Chettinad Athangudi floor tile"),
    ("int_floor_warm_oak", "Warm Oak Wooden Flooring", "wood", "#C49A6C", 0.52, 0.0, 1.0, "wood", 1.1, "premium", "Engineered warm oak plank interior flooring"),
    ("int_floor_teak_parquet", "Teak Parquet", "wood", "#8E5D34", 0.48, 0.0, 1.0, "wood_slat", 0.9, "luxury", "Interlocking solid Burma teak parquet flooring"),
    ("int_floor_kota_polished", "Kota Polished Stone", "stone", "#798082", 0.42, 0.0, 1.0, "stone", 1.1, "budget", "Honed semi-gloss green-grey Kota stone floor"),
    ("int_floor_terrazzo", "Terrazzo Mosaic", "concrete", "#D8D3CA", 0.45, 0.0, 1.0, "stone", 0.8, "standard", "Speckled cement-marble chip Indian terrazzo"),
    ("int_floor_matte_grey_tile", "Matte Grey Bath Tile", "tile", "#8C9196", 0.68, 0.0, 1.0, "tile", 0.9, "standard", "Anti-skid matte porcelain bathroom flooring"),
    # Countertops, Woods, Fabrics & Hardware
    ("int_counter_granite", "Granite Countertop", "stone", "#282B30", 0.28, 0.08, 1.0, "stone", 1.4, "standard", "Polished Black Galaxy granite kitchen slab"),
    ("int_wood_sheesham", "Sheesham Timber", "wood", "#7B4E2D", 0.58, 0.0, 1.0, "wood", 1.0, "standard", "Oiled Indian Rosewood (Sheesham) furniture finish"),
    ("int_wood_teak_veneer", "Warm Teak Veneer", "wood", "#9B6738", 0.52, 0.0, 1.0, "wood", 1.0, "premium", "Quarter-sawn teak furniture veneer"),
    ("int_fabric_linen_beige", "Linen Beige Upholstery", "cladding", "#DDD3C2", 0.94, 0.0, 1.0, "plaster", 2.0, "standard", "Breathable woven oatmeal linen sofa fabric"),
    ("int_fabric_velvet_teal", "Peacock Teal Woven", "cladding", "#2F666B", 0.92, 0.0, 1.0, "plaster", 1.8, "premium", "Deep teal handloom cotton-velvet accent"),
    ("int_fabric_rust_khadi", "Terracotta Khadi Weave", "cladding", "#A8563E", 0.94, 0.0, 1.0, "plaster", 1.8, "standard", "Handwoven earthy rust upholstery & dhurrie"),
    ("int_metal_brass_satin", "Satin Antique Brass", "metal", "#B8934A", 0.28, 0.88, 1.0, "none", 1.0, "luxury", "Brushed antique brass hardware & lighting"),
    ("int_ceramic_white", "Glazed Ceramic White", "tile", "#F4F6F7", 0.20, 0.05, 1.0, "none", 1.0, "standard", "Vitreous white sanitaryware ceramic"),
]

INTERIOR_MATERIAL_CODES: set[str] = {m[0] for m in INTERIOR_MATERIALS_RAW}
ALL_VALID_MATERIAL_CODES: set[str] = INTERIOR_MATERIAL_CODES | {m[0] for m in EXTERIOR_MATERIALS}


def get_interior_catalog() -> dict[str, Any]:
    """Return all 20 interior symbols, categories, and 24 Indian interior materials."""
    materials = [
        {
            "id": m[0],
            "code": m[0],
            "name": m[1],
            "category": m[2],
            "color_hex": m[3],
            "roughness": m[4],
            "metalness": m[5],
            "opacity": m[6],
            "texture": m[7],
            "texture_scale": m[8],
            "cost_tier": m[9],
            "description": m[10],
            "is_active": True,
        }
        for m in INTERIOR_MATERIALS_RAW
    ]
    return {
        "categories": INTERIOR_CATEGORIES,
        "symbols": INTERIOR_SYMBOLS,
        "materials": materials,
        "furnish_presets": ["Warm Modern Indian", "Chettinad Classic", "Minimalist Studio"],
    }


def auto_initialize_rooms(geometry: dict[str, Any]) -> list[dict[str, Any]]:
    """Derive interior room zones cleanly from StructureGeometry without modifying StructureVersion."""
    width = max(4.0, float(geometry.get("width") or 10.0))
    depth = max(4.0, float(geometry.get("depth") or 10.0))
    floors = geometry.get("floors") or [{"index": 0, "height": 3.1, "elevation": float(geometry.get("plinth_height") or 0.45)}]
    half_w = width / 2.0
    half_d = depth / 2.0
    margin = 0.28
    usable_w = max(2.5, width - margin * 2)
    usable_d = max(2.5, depth - margin * 2)
    x0 = -half_w + margin
    z0 = -half_d + margin

    rooms: list[dict[str, Any]] = []
    int_walls = [w for w in (geometry.get("walls") or []) if w.get("kind") == "interior"]

    for idx, fl in enumerate(floors):
        fl_idx = int(fl.get("index", idx))
        fl_walls = [w for w in int_walls if int(w.get("floor", 0)) == fl_idx]
        # Check if explicit interior walls cleanly split the floor plan
        xs_split = sorted(
            {
                round(float(w["x1"]), 2)
                for w in fl_walls
                if abs(float(w["x1"]) - float(w["x2"])) < 0.35 and (x0 + 1.4) < float(w["x1"]) < (x0 + usable_w - 1.4)
            }
        )
        zs_split = sorted(
            {
                round(float(w["z1"]), 2)
                for w in fl_walls
                if abs(float(w["z1"]) - float(w["z2"])) < 0.35 and (z0 + 1.4) < float(w["z1"]) < (z0 + usable_d - 1.4)
            }
        )

        if xs_split or zs_split:
            x_cuts = [x0, *xs_split[:2], x0 + usable_w]
            z_cuts = [z0, *zs_split[:2], z0 + usable_d]
            grid_names = (
                ["Living Room", "Kitchen & Dining", "Pooja / Foyer", "Utility Bath", "Guest Room", "Veranda Hall"]
                if fl_idx == 0
                else ["Master Bedroom", "Bedroom 2", "Attached Bath", "Study Lounge", "Wardrobe Nook", "Family Lounge"]
            )
            r_seq = 0
            for ri in range(len(z_cuts) - 1):
                for ci in range(len(x_cuts) - 1):
                    rw = round(x_cuts[ci + 1] - x_cuts[ci], 3)
                    rd = round(z_cuts[ri + 1] - z_cuts[ri], 3)
                    if rw < 1.0 or rd < 1.0:
                        continue
                    r_name = grid_names[r_seq % len(grid_names)]
                    rtype = _infer_room_type(r_name, fl_idx, r_seq)
                    rooms.append({
                        "id": f"room_f{fl_idx}_{r_seq + 1}",
                        "name": r_name,
                        "floor": fl_idx,
                        "room_type": rtype,
                        "x": round(x_cuts[ci], 3),
                        "z": round(z_cuts[ri], 3),
                        "width": rw,
                        "depth": rd,
                        "wall_paint": "int_paint_soft_sand" if fl_idx == 0 else "int_paint_ivory_silk",
                        "flooring": "int_floor_matte_grey_tile" if rtype == "bath" else "int_floor_vitrified_beige",
                    })
                    r_seq += 1
            if any(r["floor"] == fl_idx for r in rooms):
                continue

        # Clean smart residential room zoning when floor plan has no explicit interior partition segments
        split_x = round(x0 + usable_w * 0.56, 3)
        split_z = round(z0 + usable_d * 0.52, 3)
        if fl_idx == 0:
            rooms.extend([
                {
                    "id": f"room_f{fl_idx}_living",
                    "name": "Living Room",
                    "floor": fl_idx,
                    "room_type": "living",
                    "x": round(x0, 3),
                    "z": round(split_z, 3),
                    "width": round(split_x - x0, 3),
                    "depth": round((z0 + usable_d) - split_z, 3),
                    "wall_paint": "int_paint_ivory_silk",
                    "flooring": "int_floor_italian_marble",
                },
                {
                    "id": f"room_f{fl_idx}_kitchen",
                    "name": "Kitchen & Dining",
                    "floor": fl_idx,
                    "room_type": "kitchen",
                    "x": round(x0, 3),
                    "z": round(z0, 3),
                    "width": round(split_x - x0, 3),
                    "depth": round(split_z - z0, 3),
                    "wall_paint": "int_paint_soft_sand",
                    "flooring": "int_floor_vitrified_beige",
                },
                {
                    "id": f"room_f{fl_idx}_foyer",
                    "name": "Pooja & Foyer",
                    "floor": fl_idx,
                    "room_type": "foyer",
                    "x": round(split_x, 3),
                    "z": round(split_z, 3),
                    "width": round((x0 + usable_w) - split_x, 3),
                    "depth": round((z0 + usable_d) - split_z, 3),
                    "wall_paint": "int_paint_soft_sand",
                    "flooring": "int_floor_athangudi",
                },
                {
                    "id": f"room_f{fl_idx}_bath",
                    "name": "Common Bath",
                    "floor": fl_idx,
                    "room_type": "bath",
                    "x": round(split_x, 3),
                    "z": round(z0, 3),
                    "width": round((x0 + usable_w) - split_x, 3),
                    "depth": round(split_z - z0, 3),
                    "wall_paint": "int_paint_alabaster",
                    "flooring": "int_floor_matte_grey_tile",
                },
            ])
        else:
            rooms.extend([
                {
                    "id": f"room_f{fl_idx}_master",
                    "name": f"Master Bedroom (F{fl_idx})",
                    "floor": fl_idx,
                    "room_type": "bedroom",
                    "x": round(x0, 3),
                    "z": round(split_z, 3),
                    "width": round(split_x - x0, 3),
                    "depth": round((z0 + usable_d) - split_z, 3),
                    "wall_paint": "int_paint_pastel_sage",
                    "flooring": "int_floor_warm_oak",
                },
                {
                    "id": f"room_f{fl_idx}_guest",
                    "name": f"Study / Guest Room (F{fl_idx})",
                    "floor": fl_idx,
                    "room_type": "bedroom",
                    "x": round(x0, 3),
                    "z": round(z0, 3),
                    "width": round(split_x - x0, 3),
                    "depth": round(split_z - z0, 3),
                    "wall_paint": "int_paint_ivory_silk",
                    "flooring": "int_floor_warm_oak",
                },
                {
                    "id": f"room_f{fl_idx}_bath",
                    "name": f"Bath Suite (F{fl_idx})",
                    "floor": fl_idx,
                    "room_type": "bath",
                    "x": round(split_x, 3),
                    "z": round(z0, 3),
                    "width": round((x0 + usable_w) - split_x, 3),
                    "depth": round(usable_d, 3),
                    "wall_paint": "int_paint_alabaster",
                    "flooring": "int_floor_matte_grey_tile",
                },
            ])
    return rooms


def _infer_room_type(name: str, floor_idx: int, seq: int) -> str:
    low = name.lower()
    if "bath" in low or "wc" in low:
        return "bath"
    if "kitchen" in low or "dining" in low:
        return "kitchen"
    if "pooja" in low or "foyer" in low:
        return "foyer"
    if "bed" in low or "study" in low or floor_idx > 0:
        return "bedroom"
    return "living" if seq == 0 else "bedroom"


def _facade_door_rects_world(geometry: dict[str, Any], floor_idx: int) -> list[tuple[float, float, float, float]]:
    """Return 0.9m keep-clear doorway rectangles (x0, z0, x1, z1) in world coords for door openings."""
    w = max(2.0, float(geometry.get("width") or 10.0))
    d = max(2.0, float(geometry.get("depth") or 10.0))
    hw, hd = w / 2.0, d / 2.0
    clear_depth = 0.85
    zones: list[tuple[float, float, float, float]] = []
    for op in geometry.get("openings") or []:
        if op.get("type") != "door" or int(op.get("floor", 0)) != floor_idx:
            continue
        fac = op.get("facade", "front")
        ow = max(0.8, float(op.get("width") or 1.0))
        ox = float(op.get("x") or 0.0)
        if fac == "front":
            cx0 = -hw + ox
            zones.append((cx0, hd - 0.25 - clear_depth, cx0 + ow, hd - 0.15))
        elif fac == "rear":
            cx0 = hw - ox - ow
            zones.append((cx0, -hd + 0.15, cx0 + ow, -hd + 0.25 + clear_depth))
        elif fac == "left":
            cz0 = -hd + ox
            zones.append((-hw + 0.15, cz0, -hw + 0.25 + clear_depth, cz0 + ow))
        elif fac == "right":
            cz0 = hd - ox - ow
            zones.append((hw - 0.25 - clear_depth, cz0, hw - 0.15, cz0 + ow))
    return zones


def _element_footprint(el: dict[str, Any]) -> tuple[float, float, float, float]:
    """Axis-aligned world bounding rect (x0, z0, x1, z1) accounting for 90-deg rotation."""
    ew = float(el.get("width") or 1.0)
    ed = float(el.get("depth") or 1.0)
    rot = math.radians(float(el.get("rotation_deg") or 0.0))
    c = abs(math.cos(rot))
    s = abs(math.sin(rot))
    bb_w = ew * c + ed * s
    bb_d = ew * s + ed * c
    cx = float(el.get("x_m") or 0.0)
    cz = float(el.get("z_m") or 0.0)
    return (cx - bb_w / 2.0, cz - bb_d / 2.0, cx + bb_w / 2.0, cz + bb_d / 2.0)


def _rects_overlap(a: tuple[float, float, float, float], b: tuple[float, float, float, float], pad: float = 0.02) -> bool:
    return (a[0] + pad) < b[2] and (a[2] - pad) > b[0] and (a[1] + pad) < b[3] and (a[3] - pad) > b[1]


def validate_interior_layout(
    geometry: dict[str, Any],
    rooms: list[dict[str, Any]],
    elements: list[dict[str, Any]],
) -> list[str]:
    """Validate interior rooms & furniture bounds, material codes, and ground doorway clearances."""
    errors: list[str] = []
    w = max(2.0, float(geometry.get("width") or 10.0))
    d = max(2.0, float(geometry.get("depth") or 10.0))
    hw = w / 2.0 - 0.18
    hd = d / 2.0 - 0.18
    n_floors = max(1, len(geometry.get("floors") or [0]))

    for r in rooms:
        fl = int(r.get("floor", 0))
        if fl < 0 or fl >= n_floors:
            errors.append(f"Room {r.get('id', '?')}: invalid floor index {fl}.")
        wp = r.get("wall_paint")
        fp = r.get("flooring")
        if wp and wp not in ALL_VALID_MATERIAL_CODES:
            errors.append(f"Room {r.get('id', '?')}: unknown wall_paint material '{wp}'.")
        if fp and fp not in ALL_VALID_MATERIAL_CODES:
            errors.append(f"Room {r.get('id', '?')}: unknown flooring material '{fp}'.")

    for el in elements:
        eid = el.get("id", "item")
        sym_id = el.get("symbol_id")
        if sym_id not in INTERIOR_SYMBOL_BY_ID:
            errors.append(f"{eid}: unknown interior symbol_id '{sym_id}'.")
            continue
        spec = INTERIOR_SYMBOL_BY_ID[sym_id]
        fl = int(el.get("floor", 0))
        if fl < 0 or fl >= n_floors:
            errors.append(f"{eid}: floor {fl} is outside building bounds (0..{n_floors - 1}).")
        mat = el.get("material")
        if mat and mat not in ALL_VALID_MATERIAL_CODES:
            errors.append(f"{eid}: unknown material '{mat}'.")
        ew = float(el.get("width") or 0.0)
        ed = float(el.get("depth") or 0.0)
        eh = float(el.get("height") or 0.0)
        if ew <= 0.05 or ed <= 0.05 or eh <= 0.01:
            errors.append(f"{eid}: furniture dimensions must be positive.")
            continue
        x0, z0, x1, z1 = _element_footprint(el)
        if x0 < -hw - 0.05 or x1 > hw + 0.05 or z0 < -hd - 0.05 or z1 > hd + 0.05:
            errors.append(f"{eid}: placed outside interior building footprint bounds.")
            continue
        # Ceiling fixtures & flat woven rugs do not physically block walking through a doorway
        if spec["ceiling_mounted"] or sym_id == "rug_woven_area":
            continue
        for dz in _facade_door_rects_world(geometry, fl):
            if _rects_overlap((x0, z0, x1, z1), dz):
                errors.append(f"{eid}: overlaps entrance doorway clearance zone on floor {fl}.")
                break
    return errors


_PRESETS: dict[str, dict[str, Any]] = {
    "Warm Modern Indian": {
        "living_paint": "int_paint_ivory_silk",
        "living_floor": "int_floor_italian_marble",
        "kitchen_paint": "int_paint_soft_sand",
        "kitchen_floor": "int_floor_vitrified_beige",
        "bedroom_paint": "int_paint_pastel_sage",
        "bedroom_floor": "int_floor_warm_oak",
        "foyer_paint": "int_paint_warm_terracotta",
        "foyer_floor": "int_floor_athangudi",
        "bath_paint": "int_paint_alabaster",
        "bath_floor": "int_floor_matte_grey_tile",
        "wood": "int_wood_teak_veneer",
        "sofa": "int_fabric_linen_beige",
        "rug": "int_fabric_velvet_teal",
    },
    "Chettinad Classic": {
        "living_paint": "int_paint_soft_sand",
        "living_floor": "int_floor_athangudi",
        "kitchen_paint": "int_paint_mustard_ochre",
        "kitchen_floor": "int_floor_kota_polished",
        "bedroom_paint": "int_paint_ivory_silk",
        "bedroom_floor": "int_floor_teak_parquet",
        "foyer_paint": "int_paint_warm_terracotta",
        "foyer_floor": "int_floor_athangudi",
        "bath_paint": "int_paint_soft_sand",
        "bath_floor": "int_floor_terrazzo",
        "wood": "int_wood_sheesham",
        "sofa": "int_fabric_rust_khadi",
        "rug": "int_fabric_rust_khadi",
    },
    "Minimalist Studio": {
        "living_paint": "int_paint_alabaster",
        "living_floor": "int_floor_terrazzo",
        "kitchen_paint": "int_paint_alabaster",
        "kitchen_floor": "int_floor_vitrified_beige",
        "bedroom_paint": "int_paint_charcoal_slate",
        "bedroom_floor": "int_floor_warm_oak",
        "foyer_paint": "int_paint_alabaster",
        "foyer_floor": "int_floor_kota_polished",
        "bath_paint": "int_paint_alabaster",
        "bath_floor": "int_floor_matte_grey_tile",
        "wood": "int_floor_warm_oak",
        "sofa": "int_fabric_linen_beige",
        "rug": "int_paint_charcoal_slate",
    },
}


def ai_furnish_interior(
    geometry: dict[str, Any],
    rooms: list[dict[str, Any]],
    existing_elements: list[dict[str, Any]],
    preset: str = "Warm Modern Indian",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
    """Deterministically furnish all rooms with preset materials & furniture, preserving locked items & door clearances."""
    style_cfg = _PRESETS.get(preset, _PRESETS["Warm Modern Indian"])
    active_rooms = [dict(r) for r in (rooms or auto_initialize_rooms(geometry))]

    for rm in active_rooms:
        rt = rm.get("room_type", "living")
        rm["wall_paint"] = style_cfg.get(f"{rt}_paint", style_cfg["living_paint"])
        rm["flooring"] = style_cfg.get(f"{rt}_floor", style_cfg["living_floor"])

    locked_elements = [dict(el) for el in existing_elements if el.get("locked")]
    placed: list[dict[str, Any]] = list(locked_elements)

    def _try_place(
        sym_id: str,
        room: dict[str, Any],
        rel_x: float,
        rel_z: float,
        *,
        rot_deg: float = 0.0,
        material: str | None = None,
    ) -> None:
        spec = INTERIOR_SYMBOL_BY_ID[sym_id]
        fl = int(room.get("floor", 0))
        rw = float(room["width"])
        rd = float(room["depth"])
        # Clamp item to fit cleanly inside room
        sx = min(spec["width"], max(0.45, rw - 0.45))
        sd = min(spec["depth"], max(0.35, rd - 0.45))
        scale = min(1.0, sx / spec["width"], sd / spec["depth"])
        w_m = round(spec["width"] * scale, 2)
        d_m = round(spec["depth"] * scale, 2)
        h_m = round(spec["height"], 2)

        cx = float(room["x"]) + rw * rel_x
        cz = float(room["z"]) + rd * rel_z
        # Keep strictly inside room edges
        rot_rad = math.radians(rot_deg)
        bw = abs(w_m * math.cos(rot_rad)) + abs(d_m * math.sin(rot_rad))
        bd = abs(w_m * math.sin(rot_rad)) + abs(d_m * math.cos(rot_rad))
        cx = max(float(room["x"]) + bw / 2 + 0.14, min(float(room["x"]) + rw - bw / 2 - 0.14, cx))
        cz = max(float(room["z"]) + bd / 2 + 0.14, min(float(room["z"]) + rd - bd / 2 - 0.14, cz))

        cand = {
            "id": f"int_{uuid.uuid4().hex[:8]}",
            "symbol_id": sym_id,
            "room_id": room["id"],
            "floor": fl,
            "x_m": round(cx, 3),
            "z_m": round(cz, 3),
            "width": w_m,
            "depth": d_m,
            "height": h_m,
            "rotation_deg": rot_deg,
            "material": material or spec["default_material"],
            "visible": True,
            "locked": False,
        }
        fp = _element_footprint(cand)
        if not spec["ceiling_mounted"] and sym_id != "rug_woven_area":
            for dz in _facade_door_rects_world(geometry, fl):
                if _rects_overlap(fp, dz):
                    return
            for prev in placed:
                if int(prev.get("floor", 0)) != fl:
                    continue
                psym = INTERIOR_SYMBOL_BY_ID.get(prev.get("symbol_id", ""))
                if (psym and psym["ceiling_mounted"]) or prev.get("symbol_id") == "rug_woven_area":
                    continue
                if _rects_overlap(fp, _element_footprint(prev)):
                    return
        placed.append(cand)

    for rm in active_rooms:
        rt = rm.get("room_type", "living")
        if rt == "living":
            _try_place("rug_woven_area", rm, 0.50, 0.45, material=style_cfg["rug"])
            _try_place("sofa_l_shape", rm, 0.34, 0.58, material=style_cfg["sofa"])
            _try_place("coffee_table", rm, 0.52, 0.36, material=style_cfg["wood"])
            _try_place("tv_unit_console", rm, 0.50, 0.15, material=style_cfg["wood"])
            _try_place("indoor_planter_ficus", rm, 0.88, 0.18)
            _try_place("ceiling_fan_modern", rm, 0.50, 0.50, material=style_cfg["wood"])
        elif rt == "kitchen":
            _try_place("kitchen_counter_l", rm, 0.34, 0.30)
            _try_place("dining_table_4", rm, 0.70, 0.65, material=style_cfg["wood"])
            _try_place("chandelier_warm", rm, 0.70, 0.65)
        elif rt == "foyer":
            _try_place("pooja_mandap_unit", rm, 0.35, 0.22, material=style_cfg["wood"])
            _try_place("shoe_rack_entry", rm, 0.78, 0.68, rot_deg=90, material=style_cfg["wood"])
        elif rt == "bedroom":
            is_master = "master" in rm.get("name", "").lower()
            _try_place("bed_king" if is_master else "bed_queen", rm, 0.48, 0.38, material=style_cfg["wood"])
            _try_place("wardrobe_sliding", rm, 0.18, 0.80)
            _try_place("study_desk_chair", rm, 0.80, 0.75, rot_deg=180, material=style_cfg["wood"])
            _try_place("ceiling_fan_modern", rm, 0.50, 0.45, material=style_cfg["wood"])
        elif rt == "bath":
            _try_place("bathroom_vanity_wc", rm, 0.50, 0.25)
            _try_place("wash_basin_mirror", rm, 0.50, 0.72)

    return active_rooms, placed, f"Furnished {len(active_rooms)} room(s) using {preset} preset."
