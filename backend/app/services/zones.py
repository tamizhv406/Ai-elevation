"""Curated zone-level elevation customization and design mixing service.

Zones map cleanly onto real ElevationDesign material slots, structural configs
(`balcony_style`, `parapet_config`, `roof_override`), and `_Builder` modular elements
using structure-derived vertical bands while preserving locked elements and
strict `free_strips` / opening clearance rules.
"""
from __future__ import annotations

import copy
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from app.schemas.geometry import ElevationDesign, StructureGeometry
from app.services.elevation_engine import (
    OPAQUE_TYPES,
    Rect,
    analyze_facade_constraints,
    free_strips,
    opening_rects,
    structural_rects,
    verify_design,
)

_DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "zone_options.json"

FacadeScope = Literal["front", "all"]


@dataclass(frozen=True)
class ZoneDefinition:
    id: str
    label: str
    description: str
    controlled_types: tuple[str, ...]
    design_zones: tuple[str, ...]
    band_rule: str


ZONES: dict[str, ZoneDefinition] = {
    "ground_floor": ZoneDefinition(
        id="ground_floor",
        label="Ground Floor",
        description="Plinth stonework, compound gate, parking pergola, AC louver screens, and lower planters.",
        controlled_types=(
            "planter_box",
            "band",
            "compound_wall_gate",
            "parking_pergola",
            "ac_louver_screen",
            "green_wall",
            "cladding_panel",
            "pilaster",
        ),
        design_zones=("plinth", "walls_primary"),
        band_rule="ground_band (0 m to first slab height)",
    ),
    "entrance": ZoneDefinition(
        id="entrance",
        label="Entrance",
        description="Main door finish, entry canopies, arched portals, nameplates, and welcome lighting.",
        controlled_types=(
            "arched_portal",
            "nameplate_plaque",
            "gate_pillar_lamp",
            "exterior_light",
            "wall_sconce",
            "canopy",
            "frame_box",
        ),
        design_zones=("door",),
        band_rule="entry_band (ground floor entrance bay)",
    ),
    "windows": ZoneDefinition(
        id="windows",
        label="Windows",
        description="Window frames, glazing tint, sun-breaker fins, louvers, and sloped monsoon chajjas.",
        controlled_types=(
            "vertical_fins",
            "horizontal_louvers",
            "sloped_chajja",
            "canopy",
            "frame_box",
        ),
        design_zones=("window_frames", "glass"),
        band_rule="window_bands (above plinth, below parapet)",
    ),
    "balcony": ZoneDefinition(
        id="balcony",
        label="Balcony",
        description="Balcony railing style (glass, metal, jaali), upper privacy screens, and planter boxes.",
        controlled_types=(
            "balcony_planter_greens",
            "jaali_screen",
            "cnc_screen",
            "planter_box",
        ),
        design_zones=("railing",),
        band_rule="upper_floor_band (first floor slab up to roof slab)",
    ),
    "parapet": ZoneDefinition(
        id="parapet",
        label="Parapet",
        description="Roofline parapet profile (solid, louvered, glass, stepped), coping, and cornice trim.",
        controlled_types=("parapet_decor", "cornice", "band"),
        design_zones=("parapet",),
        band_rule="parapet_band (roof slab cornice and parapet crown)",
    ),
    "roof": ZoneDefinition(
        id="roof",
        label="Roof",
        description="Roof shape (flat, gable, hip), Mangalore tiles, rooftop pergolas, solar panels, and tank screen.",
        controlled_types=("pergola", "rooftop_solar_array", "water_tank_screen"),
        design_zones=("roof",),
        band_rule="roof_band (at and above top wall height)",
    ),
    "columns": ZoneDefinition(
        id="columns",
        label="Columns & Piers",
        description="Full-height structural pilasters, feature piers, vertical cladding bays, and trims.",
        controlled_types=("pilaster", "corner_pilaster", "feature_wall", "cladding_panel", "green_wall", "band"),
        design_zones=("walls_secondary", "accent", "trim"),
        band_rule="full_facade_band (plinth to top slab)",
    ),
}

ZONE_ORDER: tuple[str, ...] = tuple(ZONES.keys())


@lru_cache(maxsize=1)
def _load_options_raw() -> dict[str, list[dict[str, Any]]]:
    with _DATA_FILE.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    return data


def get_zone_catalog() -> list[dict[str, Any]]:
    """Return every supported zone along with its validated preset options."""
    raw = _load_options_raw()
    out: list[dict[str, Any]] = []
    for zid in ZONE_ORDER:
        zdef = ZONES[zid]
        opts = raw.get(zid, [])
        out.append(
            {
                "id": zdef.id,
                "label": zdef.label,
                "description": zdef.description,
                "band_rule": zdef.band_rule,
                "design_zones": list(zdef.design_zones),
                "controlled_types": list(zdef.controlled_types),
                "options": [
                    {
                        "id": o["id"],
                        "label": o["label"],
                        "description": o["description"],
                        "budget_tier": o["budget_tier"],
                        "preview_symbol": o.get("preview_symbol", "band"),
                        "preview_swatch": o.get("preview_swatch", "#A06D3E"),
                    }
                    for o in opts
                ],
            }
        )
    return out


def find_zone_option(zone_id: str, option_id: str) -> dict[str, Any]:
    if zone_id not in ZONES:
        raise ValueError(f"Unknown zone '{zone_id}'")
    for opt in _load_options_raw().get(zone_id, []):
        if opt["id"] == option_id:
            return opt
    raise ValueError(f"Unknown option '{option_id}' for zone '{zone_id}'")


def zone_vertical_band(zone_id: str, g: StructureGeometry) -> tuple[float, float]:
    """Compute vertical [y_min, y_max] metre band for a zone from structure floors."""
    ground_top = g.floor_base(1) if len(g.floors) > 1 else g.wall_height
    upper_start = max(g.plinth_height, g.floor_base(1) - 0.2) if len(g.floors) > 1 else g.plinth_height + 1.4
    parapet_h = g.roof.parapet_height if g.roof.type == "flat" else 0.9
    if zone_id == "ground_floor":
        return (0.0, ground_top)
    if zone_id == "entrance":
        return (0.0, ground_top + 0.35)
    if zone_id == "windows":
        return (g.plinth_height, g.wall_height)
    if zone_id == "balcony":
        return (upper_start, g.wall_height + 0.25)
    if zone_id == "parapet":
        return (max(0.0, g.wall_height - 0.45), g.wall_height + parapet_h + 1.5)
    if zone_id == "roof":
        return (max(0.0, g.wall_height - 0.15), g.wall_height + parapet_h + 3.0)
    return (g.plinth_height, g.wall_height)


def _near_front_door(el: dict[str, Any], g: StructureGeometry) -> bool:
    doors = [o for o in g.openings if o.facade == el.get("facade", "front") and o.floor == 0 and o.type in ("door", "garage")]
    if not doors:
        return False
    ex = float(el["x"])
    ew = float(el["width"])
    return any(ex <= d.x + d.width + 0.45 and ex + ew >= d.x - 0.45 for d in doors)


def element_in_zone(el: dict[str, Any], zone_id: str, g: StructureGeometry) -> bool:
    """Return True if a modular design element belongs to `zone_id` on structure `g`."""
    t = el.get("type", "")
    y = float(el.get("y", 0.0))
    h = float(el.get("height", 0.0))
    mid_y = y + h * 0.5
    ground_top = g.floor_base(1) if len(g.floors) > 1 else g.wall_height
    upper_start = g.floor_base(1) - 0.25 if len(g.floors) > 1 else g.plinth_height + 1.4
    parapet_start = max(0.0, g.wall_height - 0.45)

    if zone_id == "ground_floor":
        if t in ("compound_wall_gate", "parking_pergola", "ac_louver_screen"):
            return True
        if t == "planter_box":
            return y < upper_start
        if t == "band":
            return y <= g.plinth_height + 0.15
        if t == "green_wall":
            return y < ground_top and h < 2.1
        if t in ("cladding_panel", "pilaster"):
            return y < ground_top and y + h <= ground_top + 0.15 and h < (g.wall_height - g.plinth_height - 0.35 if len(g.floors) > 1 else 99.0)
        return False

    if zone_id == "entrance":
        if t in ("arched_portal", "nameplate_plaque", "gate_pillar_lamp", "wall_sconce", "exterior_light"):
            return y < ground_top + 0.4
        if t in ("canopy", "frame_box"):
            return y < ground_top + 0.35 and _near_front_door(el, g)
        return False

    if zone_id == "windows":
        if t in ("vertical_fins", "horizontal_louvers", "sloped_chajja"):
            return True
        if t in ("canopy", "frame_box"):
            return mid_y < parapet_start and not (y < ground_top + 0.35 and _near_front_door(el, g))
        return False

    if zone_id == "balcony":
        if t == "balcony_planter_greens":
            return True
        if t in ("jaali_screen", "cnc_screen", "planter_box", "exterior_light"):
            return y >= upper_start - 0.15 and y < g.wall_height
        return False

    if zone_id == "parapet":
        if t in ("parapet_decor", "cornice"):
            return True
        if t == "band":
            return y >= parapet_start
        return False

    if zone_id == "roof":
        return t in ("pergola", "rooftop_solar_array", "water_tank_screen")

    if zone_id == "columns":
        if t in ("corner_pilaster", "feature_wall"):
            return True
        if t == "band":
            return g.plinth_height + 0.15 < y < parapet_start
        if t in ("pilaster", "cladding_panel", "green_wall"):
            if len(g.floors) > 1:
                return y + h > ground_top + 0.15 or h >= 2.2
            return h >= 2.1
        return False

    return False


def _next_id(existing_ids: set[str], prefix: str) -> str:
    idx = 1
    while f"{prefix}{idx}" in existing_ids:
        idx += 1
    eid = f"{prefix}{idx}"
    existing_ids.add(eid)
    return eid


def _place_if_clear(
    el_list: list[dict[str, Any]],
    existing_ids: set[str],
    g: StructureGeometry,
    locked_by_facade: dict[str, list[Rect]],
    prefix: str,
    *,
    type_: str,
    facade: str,
    x: float,
    width: float,
    y: float,
    height: float,
    material: str,
    depth: float = 0.18,
    count: int | None = None,
    rotation_deg: float = 0.0,
    variant: str | None = None,
    max_y: float = 999.0,
) -> bool:
    length = g.facade_length(facade)
    x = max(0.0, float(x))
    width = min(float(width), length - x)
    y = max(0.0, float(y))
    height = min(float(height), max_y - y)
    if width <= 0.08 or height <= 0.08:
        return False
    rect = Rect(x, width, y, height)
    if any(rect.overlaps(lr) for lr in locked_by_facade.get(facade, [])):
        return False
    if type_ in OPAQUE_TYPES:
        blocked = opening_rects(g, facade) + structural_rects(g, facade)
        if any(rect.overlaps(b) for b in blocked):
            return False
    el: dict[str, Any] = {
        "id": _next_id(existing_ids, prefix),
        "type": type_,
        "facade": facade,
        "x": round(x, 3),
        "width": round(width, 3),
        "y": round(y, 3),
        "height": round(height, 3),
        "depth": round(depth, 3),
        "material": material,
    }
    if count is not None:
        el["count"] = max(1, min(200, int(count)))
    if rotation_deg:
        el["rotation_deg"] = rotation_deg
    if variant:
        el["variant"] = variant
    el_list.append(el)
    return True


def _apply_zone_materials(
    design: dict[str, Any],
    zone_updates: dict[str, str] | None,
    facade: FacadeScope,
    facade_zone_override: dict[str, str] | None = None,
) -> None:
    if not zone_updates and not facade_zone_override:
        return
    palette = dict(design.get("palette") or {})
    facade_zones = {k: dict(v) for k, v in (design.get("facade_zones") or {}).items()}
    if facade == "all":
        for zk, mat in (zone_updates or {}).items():
            design["zones"][zk] = mat
            palette.pop(zk, None)
            for f_map in facade_zones.values():
                f_map.pop(zk, None)
    else:
        front_map = dict(facade_zones.get("front") or {})
        for zk, mat in (zone_updates or {}).items():
            front_map[zk] = mat
            palette.pop(zk, None)
        if facade_zone_override:
            front_map.update(facade_zone_override)
        facade_zones["front"] = front_map
    if facade == "all" and facade_zone_override:
        front_map = dict(facade_zones.get("front") or {})
        front_map.update(facade_zone_override)
        facade_zones["front"] = front_map
    design["facade_zones"] = {k: v for k, v in facade_zones.items() if v}
    design["palette"] = palette


def _execute_action(
    action: dict[str, Any],
    *,
    g: StructureGeometry,
    constraints: dict[str, Any],
    elements: list[dict[str, Any]],
    existing_ids: set[str],
    locked_by_facade: dict[str, list[Rect]],
    facade: FacadeScope,
    zone_id: str,
    max_y: float,
) -> None:
    kind = action["kind"]
    mat = action["material"]
    target_facades = ("front", "right") if facade == "all" else ("front",)
    constructed = constraints["constructed_floors"]
    top_fl = max(f.index for f in constructed)
    built_top_h = float(constraints["built_top_h"])
    ground_top = g.floor_base(1) if len(g.floors) > 1 else built_top_h
    prefix = f"z_{zone_id[:3]}_"

    def place(**kw: Any) -> bool:
        return _place_if_clear(
            elements, existing_ids, g, locked_by_facade, prefix, max_y=max_y, **kw
        )

    if kind == "pilasters":
        is_ground = action.get("band") == "ground"
        h = (ground_top - g.plinth_height) if is_ground else (built_top_h - g.plinth_height)
        for px in (0.0, max(0.0, g.width - 0.34)):
            place(type_="pilaster", facade="front", x=px, width=0.34, y=g.plinth_height, height=h, material=mat, depth=0.18)

    elif kind == "corner_pilasters":
        h = built_top_h - g.plinth_height
        for fac in target_facades:
            length = g.facade_length(fac)
            for px in (0.0, max(0.0, length - 0.36)):
                place(type_="corner_pilaster", facade=fac, x=px, width=0.36, y=g.plinth_height, height=h, material=mat, depth=0.22)

    elif kind == "slab_band":
        y_pos = max(0.0, g.plinth_height - 0.16) if action.get("band") == "plinth" else max(0.0, ground_top - 0.18)
        for fac in target_facades:
            for a, b in free_strips(g, fac, y_pos, y_pos + 0.18, margin=0.02, min_w=0.45):
                place(type_="band", facade=fac, x=a, width=b - a, y=y_pos, height=0.18, material=mat, depth=0.08)

    elif kind == "ground_planter":
        strips = free_strips(g, "front", g.plinth_height, g.plinth_height + 0.8, min_w=0.7)
        if strips:
            a, b = strips[0]
            place(type_="planter_box", facade="front", x=a, width=min(1.6, b - a), y=g.plinth_height, height=0.46, material=mat, depth=0.42)

    elif kind == "ground_green":
        strips = free_strips(g, "front", g.plinth_height, min(ground_top, g.plinth_height + 1.8), min_w=0.65)
        if strips:
            a, b = strips[-1]
            place(type_="green_wall", facade="front", x=a, width=min(1.2, b - a), y=g.plinth_height, height=1.35, material=mat, depth=0.14)

    elif kind in ("ground_cladding", "facade_cladding"):
        y0 = g.plinth_height
        y1 = ground_top if kind == "ground_cladding" else built_top_h
        for fac in target_facades:
            strips = sorted(free_strips(g, fac, y0, y1, min_w=0.65), key=lambda s: s[1] - s[0], reverse=True)
            if not strips:
                continue
            a, b = strips[0]
            w = min(2.4, (b - a) * 0.85)
            place(
                type_="cladding_panel",
                facade=fac,
                x=a + ((b - a) - w) / 2,
                width=w,
                y=y0,
                height=y1 - y0,
                material=mat,
                depth=0.22,
                variant=action.get("variant", "layered"),
            )

    elif kind == "compound_gate":
        w = min(g.width, max(2.8, g.width * 0.65))
        place(type_="compound_wall_gate", facade="front", x=(g.width - w) / 2, width=w, y=0.0, height=1.55, material=mat, depth=0.24)

    elif kind == "parking_pergola":
        strips = sorted(free_strips(g, "front", g.plinth_height, ground_top, min_w=1.8), key=lambda s: s[1] - s[0], reverse=True)
        px = strips[0][0] if strips else 0.1
        pw = min(3.2, (strips[0][1] - strips[0][0]) if strips else min(3.0, g.width * 0.38))
        place(type_="parking_pergola", facade="front", x=px, width=pw, y=g.plinth_height, height=min(2.45, ground_top - g.plinth_height), material=mat, depth=1.6)

    elif kind == "ac_screen":
        strips = free_strips(g, "front", g.plinth_height + 1.0, ground_top, min_w=0.75)
        if strips:
            a, b = strips[-1]
            place(type_="ac_louver_screen", facade="front", x=a, width=min(1.0, b - a), y=g.plinth_height + 1.4, height=0.72, material=mat, depth=0.35)

    elif kind == "entrance_canopy":
        doors = constraints["front_doors"]
        if doors:
            d = doors[0]
            top = g.plinth_height + d.sill + d.height
            place(
                type_="canopy",
                facade="front",
                x=max(0.0, d.x - 0.4),
                width=min(g.width - max(0.0, d.x - 0.4), d.width + 0.8),
                y=top + 0.06,
                height=0.14,
                material=mat,
                depth=float(action.get("depth", 1.0)),
                variant=action.get("variant", "single"),
            )

    elif kind == "portal_entry":
        doors = constraints["front_doors"] or [o for o in g.openings if o.facade == "front"]
        if doors:
            d = doors[0]
            base = g.floor_base(d.floor) + d.sill
            place(
                type_="frame_box",
                facade="front",
                x=max(0.0, d.x - 0.28),
                width=d.width + 0.56,
                y=max(0.1, base - 0.05),
                height=d.height + 0.36,
                material=mat,
                depth=float(action.get("depth", 0.68)),
                variant=action.get("variant", "portal"),
            )

    elif kind == "arched_entry":
        doors = constraints["front_doors"] or [o for o in g.openings if o.facade == "front"]
        if doors:
            d = doors[0]
            w = min(g.width, d.width + 0.56)
            x = max(0.0, min(g.width - w, d.x - 0.28))
            h = min(g.floors[0].height, d.height + 0.45)
            place(type_="arched_portal", facade="front", x=x, width=w, y=g.floor_base(d.floor), height=h, material=mat, depth=float(action.get("depth", 0.42)), variant="portal")

    elif kind == "nameplate":
        strips = free_strips(g, "front", g.plinth_height + 1.1, g.plinth_height + 2.0, margin=0.08, min_w=0.35)
        if strips:
            a, b = strips[0]
            place(type_="nameplate_plaque", facade="front", x=(a + b) / 2 - 0.16, width=min(0.45, b - a), y=g.plinth_height + 1.45, height=0.25, material=mat, depth=0.08)

    elif kind == "pillar_lamp":
        strips = free_strips(g, "front", g.plinth_height + 1.1, g.plinth_height + 2.1, margin=0.05, min_w=0.25)
        for a, b in strips[:2]:
            place(type_="gate_pillar_lamp", facade="front", x=(a + b) / 2 - 0.11, width=0.22, y=g.plinth_height + 1.45, height=0.38, material=mat, depth=0.18)

    elif kind in ("wall_sconces", "exterior_light"):
        el_type = "wall_sconce" if kind == "wall_sconces" else "exterior_light"
        strips = free_strips(g, "front", g.plinth_height + 1.2, g.plinth_height + 2.3, margin=0.08, min_w=0.28)
        for a, b in strips[:2]:
            place(type_=el_type, facade="front", x=(a + b) / 2 - 0.1, width=0.2, y=g.plinth_height + 1.7, height=0.38, material=mat, depth=0.14)

    elif kind == "sloped_chajja":
        for o in g.openings:
            if o.facade not in target_facades or o.floor > top_fl or o.type not in ("window", "door"):
                continue
            top = g.floor_base(o.floor) + o.sill + o.height
            place(type_="sloped_chajja", facade=o.facade, x=max(0.0, o.x - 0.16), width=o.width + 0.32, y=top + 0.04, height=0.3, material=mat, depth=float(action.get("depth", 0.62)))

    elif kind == "fins":
        for fac in target_facades:
            wins = [o for o in g.openings if o.facade == fac and o.floor <= top_fl and o.type == "window"]
            if not wins:
                continue
            o = max(wins, key=lambda op: op.width * op.height)
            span_w = o.width + 0.2
            place(type_="vertical_fins", facade=fac, x=max(0.0, o.x - 0.1), width=span_w, y=g.floor_base(o.floor), height=g.floors[o.floor].height, material=mat, depth=float(action.get("depth", 0.4)), count=max(4, int(span_w / 0.24)), rotation_deg=float(action.get("rotation_deg", 18.0)))

    elif kind == "louvers":
        wins = [o for o in g.openings if o.facade == "front" and o.floor <= top_fl and o.type == "window"]
        if wins:
            o = max(wins, key=lambda op: op.width * op.height)
            place(type_="horizontal_louvers", facade="front", x=max(0.0, o.x - 0.1), width=o.width + 0.2, y=g.floor_base(o.floor) + o.sill, height=o.height, material=mat, depth=float(action.get("depth", 0.34)), count=max(5, int(o.height / 0.14)), variant="framed")

    elif kind == "window_frames":
        wins = [o for o in g.openings if o.facade == "front" and o.floor <= top_fl and o.type == "window"]
        for o in sorted(wins, key=lambda op: op.width * op.height, reverse=True)[:2]:
            base = g.floor_base(o.floor) + o.sill
            place(type_="frame_box", facade="front", x=max(0.0, o.x - 0.16), width=o.width + 0.32, y=max(0.1, base - 0.16), height=o.height + 0.32, material=mat, depth=float(action.get("depth", 0.48)), variant="portal")

    elif kind == "balcony_greens":
        y0 = g.floor_base(1) if len(g.floors) > 1 else g.plinth_height + 1.5
        bals = [b for b in g.balconies if b.facade == "front"]
        if bals:
            b = bals[0]
            place(type_="balcony_planter_greens", facade="front", x=b.x, width=min(b.width, 2.4), y=g.floor_base(b.floor), height=0.45, material=mat, depth=0.38)
        else:
            strips = free_strips(g, "front", y0, min(built_top_h, y0 + 1.1), min_w=0.8)
            if strips:
                a, b = strips[0]
                place(type_="balcony_planter_greens", facade="front", x=a, width=min(1.8, b - a), y=y0, height=0.45, material=mat, depth=0.38)

    elif kind in ("upper_jaali", "upper_cnc"):
        el_type = "jaali_screen" if kind == "upper_jaali" else "cnc_screen"
        y0 = max(g.plinth_height + 0.2, g.floor_base(1) if len(g.floors) > 1 else g.plinth_height + 1.4)
        y1 = min(built_top_h, y0 + 2.4)
        for fac in target_facades:
            strips = sorted(free_strips(g, fac, y0, y1, min_w=0.6), key=lambda s: s[1] - s[0], reverse=True)
            if not strips:
                continue
            a, b = strips[0]
            w = min(2.0, b - a)
            place(type_=el_type, facade=fac, x=a + (b - a - w) / 2, width=w, y=y0, height=max(0.8, y1 - y0), material=mat, depth=float(action.get("depth", 0.28)))

    elif kind == "parapet_decor":
        par_h = g.roof.parapet_height if g.roof.type == "flat" else 0.9
        pw = min(g.width * 0.65, max(2.0, g.width - 0.8))
        px = (g.width - pw) / 2
        place(type_="parapet_decor", facade="front", x=px, width=pw, y=built_top_h + max(0.4, par_h - 0.1), height=float(action.get("height", 0.65)), material=mat, depth=0.24, variant=action.get("variant", "slatted"))

    elif kind == "cornice":
        par_h = g.roof.parapet_height if g.roof.type == "flat" else 0.0
        top = built_top_h + par_h
        for fac in target_facades:
            place(type_="cornice", facade=fac, x=0.0, width=g.facade_length(fac), y=max(0.1, top - 0.24), height=0.24, material=mat, depth=float(action.get("depth", 0.4)))

    elif kind == "pergola":
        pw = min(g.width * 0.58, 4.4)
        place(type_="pergola", facade="front", x=max(0.2, (g.width - pw) * 0.35), width=pw, y=built_top_h, height=min(2.2, max_y - built_top_h - 0.05), material=mat, depth=float(action.get("depth", 2.4)), variant="cantilevered")

    elif kind == "rooftop_solar":
        pw = min(g.width * 0.42, 3.2)
        place(type_="rooftop_solar_array", facade="front", x=max(0.2, g.width - pw - 0.35), width=pw, y=built_top_h + 0.05, height=min(1.05, max_y - built_top_h - 0.1), material=mat, depth=1.5)

    elif kind == "water_tank_screen":
        place(type_="water_tank_screen", facade="front", x=0.25, width=min(1.6, g.width * 0.25), y=built_top_h + 0.05, height=min(1.35, max_y - built_top_h - 0.1), material=mat, depth=1.2)

    elif kind == "feature_wall":
        strips = sorted(free_strips(g, "front", g.plinth_height, built_top_h, min_w=0.65), key=lambda s: s[1] - s[0], reverse=True)
        if strips:
            a, b = strips[0]
            w = min(2.2, max(0.75, (b - a) * 0.85))
            place(type_="feature_wall", facade="front", x=a + ((b - a) - w) / 2, width=w, y=g.plinth_height, height=built_top_h - g.plinth_height, material=mat, depth=float(action.get("depth", 0.34)), variant=action.get("variant", "ribbed"))

    elif kind == "green_wall":
        strips = free_strips(g, "front", g.plinth_height, built_top_h, min_w=0.6)
        if strips:
            a, b = strips[-1]
            w = min(1.3, b - a)
            place(type_="green_wall", facade="front", x=a, width=w, y=g.plinth_height, height=min(built_top_h - g.plinth_height, 3.2), material=mat, depth=0.14)


def apply_zone_option(
    design_dict: dict[str, Any],
    geometry_dict: dict[str, Any],
    zone_id: str,
    option_id: str,
    *,
    facade: FacadeScope = "front",
    known_materials: set[str] | None = None,
) -> dict[str, Any]:
    """Return a new verified ElevationDesign dict with `option_id` applied cleanly to `zone_id`."""
    opt = find_zone_option(zone_id, option_id)
    g = StructureGeometry.model_validate(geometry_dict)
    constraints = analyze_facade_constraints(g)
    design = copy.deepcopy(design_dict)

    _apply_zone_materials(
        design,
        opt.get("zones"),
        facade,
        facade_zone_override=opt.get("facade_zone_override"),
    )

    if zone_id == "balcony" and opt.get("balcony_style"):
        design["balcony_style"] = opt["balcony_style"]
        if opt.get("terrace_railing_style") or opt.get("terrace_railing_material"):
            p_cfg = dict(design.get("parapet_config") or {"style": "solid", "height_m": g.roof.parapet_height, "coping_cap": True})
            if opt.get("terrace_railing_style"):
                p_cfg["terrace_railing_style"] = opt["terrace_railing_style"]
            if opt.get("terrace_railing_material"):
                p_cfg["terrace_railing_material"] = opt["terrace_railing_material"]
            design["parapet_config"] = p_cfg

    if zone_id == "parapet" and opt.get("parapet_config"):
        design["parapet_config"] = copy.deepcopy(opt["parapet_config"])

    if zone_id == "roof" and opt.get("roof_override"):
        design["roof_override"] = copy.deepcopy(opt["roof_override"])

    # Keep locked elements intact; strip only unlocked elements belonging to this zone on targeted facade(s)
    kept: list[dict[str, Any]] = []
    for el in design.get("elements", []):
        in_scope = facade == "all" or el.get("facade") == facade
        if el.get("locked") or not (in_scope and element_in_zone(el, zone_id, g)):
            kept.append(el)

    existing_ids = {str(e["id"]) for e in kept}
    locked_by_facade: dict[str, list[Rect]] = {}
    for e in kept:
        if e.get("locked"):
            locked_by_facade.setdefault(e["facade"], []).append(
                Rect(float(e["x"]), float(e["width"]), float(e["y"]), float(e["height"]))
            )

    par_cfg = design.get("parapet_config")
    parapet_h = float(par_cfg["height_m"]) if isinstance(par_cfg, dict) and par_cfg.get("height_m") is not None else g.roof.parapet_height
    max_y = g.wall_height + parapet_h + 2.95

    for act in opt.get("actions", []):
        _execute_action(
            act,
            g=g,
            constraints=constraints,
            elements=kept,
            existing_ids=existing_ids,
            locked_by_facade=locked_by_facade,
            facade=facade,
            zone_id=zone_id,
            max_y=max_y,
        )

    design["elements"] = kept
    validated = ElevationDesign.model_validate(design).model_dump()
    verify_design(validated, geometry_dict, known_materials)
    return validated


def mix_design_zones(
    base_design_dict: dict[str, Any],
    donor_design_dict: dict[str, Any],
    geometry_dict: dict[str, Any],
    zones: list[str],
    *,
    facade: FacadeScope = "front",
    known_materials: set[str] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Mix selected zones from `donor_design_dict` into `base_design_dict`.

    Returns `(merged_design, dropped)` where `dropped` lists incoming elements rejected
    due to structure opening/porch/pillar collisions or conflicts with locked elements.
    """
    invalid = [z for z in zones if z not in ZONES]
    if invalid:
        raise ValueError(f"Unknown zone(s): {', '.join(invalid)}")
    if not zones:
        raise ValueError("Select at least one zone to mix")

    g = StructureGeometry.model_validate(geometry_dict)
    base = copy.deepcopy(base_design_dict)
    donor = copy.deepcopy(donor_design_dict)
    target_zones = list(dict.fromkeys(zones))

    # 1. Copy material slots and top-level zone configs from donor
    for z_id in target_zones:
        zdef = ZONES[z_id]
        donor_mat_updates = {
            zk: donor["zones"][zk]
            for zk in zdef.design_zones
            if zk in (donor.get("zones") or {})
        }
        donor_front = donor.get("facade_zones", {}).get("front", {}) if isinstance(donor.get("facade_zones"), dict) else {}
        if facade == "front":
            for zk in zdef.design_zones:
                if zk in donor_front:
                    donor_mat_updates[zk] = donor_front[zk]
        _apply_zone_materials(base, donor_mat_updates, facade)

        if z_id == "balcony" and donor.get("balcony_style"):
            base["balcony_style"] = donor["balcony_style"]
        if z_id == "parapet" and donor.get("parapet_config"):
            base["parapet_config"] = copy.deepcopy(donor["parapet_config"])
        if z_id == "roof" and donor.get("roof_override"):
            base["roof_override"] = copy.deepcopy(donor["roof_override"])

    # 2. Remove unlocked elements in base matching selected zones/facade; keep all locked elements
    kept: list[dict[str, Any]] = []
    for el in base.get("elements", []):
        in_scope = facade == "all" or el.get("facade") == facade
        matched = in_scope and any(element_in_zone(el, z_id, g) for z_id in target_zones)
        if el.get("locked") or not matched:
            kept.append(el)

    existing_ids = {str(e["id"]) for e in kept}
    locked_by_facade: dict[str, list[Rect]] = {}
    for e in kept:
        if e.get("locked"):
            locked_by_facade.setdefault(e["facade"], []).append(
                Rect(float(e["x"]), float(e["width"]), float(e["y"]), float(e["height"]))
            )

    par_cfg = base.get("parapet_config")
    parapet_h = float(par_cfg["height_m"]) if isinstance(par_cfg, dict) and par_cfg.get("height_m") is not None else g.roof.parapet_height
    max_y = g.wall_height + parapet_h + 3.0

    # 3. Transfer incoming donor elements, checking openings & locked collisions explicitly
    dropped: list[dict[str, Any]] = []
    for raw_el in donor.get("elements", []):
        in_scope = facade == "all" or raw_el.get("facade") == facade
        if not (in_scope and any(element_in_zone(raw_el, z_id, g) for z_id in target_zones)):
            continue
        el = copy.deepcopy(raw_el)
        fac = el.get("facade", "front")
        rect = Rect(float(el["x"]), float(el["width"]), float(el["y"]), float(el["height"]))

        if el["x"] + el["width"] > g.facade_length(fac) + 1e-3:
            dropped.append({"reason": f"Extends beyond the {fac} facade length", "element": raw_el})
            continue
        if el["y"] + el["height"] > max_y + 1e-3:
            dropped.append({"reason": "Exceeds permitted building height", "element": raw_el})
            continue
        if any(rect.overlaps(lr) for lr in locked_by_facade.get(fac, [])):
            dropped.append({"reason": "Collides with a locked element on this facade", "element": raw_el})
            continue
        if el.get("type") in OPAQUE_TYPES:
            if any(rect.overlaps(o) for o in opening_rects(g, fac)):
                dropped.append({"reason": "Would cover a confirmed door or window opening", "element": raw_el})
                continue
            if any(rect.overlaps(s) for s in structural_rects(g, fac)):
                dropped.append({"reason": "Would cover a confirmed porch or structural pillar", "element": raw_el})
                continue

        if str(el.get("id", "")) in existing_ids:
            el["id"] = _next_id(existing_ids, "mix_")
        else:
            existing_ids.add(str(el["id"]))
        el["locked"] = False
        kept.append(el)

    base["elements"] = kept
    validated = ElevationDesign.model_validate(base).model_dump()
    verify_design(validated, geometry_dict, known_materials)
    return validated, dropped
