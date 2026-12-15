"""Personalization feedback aggregation and cross-plot reusable Design Templates."""
from __future__ import annotations

import copy
from collections import defaultdict
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import DesignFeedback, DesignTemplate, Elevation
from app.schemas.geometry import ZONES, ElevationDesign, StructureGeometry
from app.services.elevation_engine import (
    OPAQUE_TYPES,
    Rect,
    free_strips,
    opening_rects,
    recipe_by_id,
    structural_rects,
    verify_design,
)


def aggregate_user_feedback(db: Session, user_id: str) -> dict[str, dict[str, dict[str, int]]]:
    """Summarize user like/dislike votes across recipe & elevation attributes."""
    likes: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    dislikes: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))

    rows = db.scalars(select(DesignFeedback).where(DesignFeedback.user_id == user_id)).all()
    for row in rows:
        target = likes if row.value == "like" else dislikes
        rec = recipe_by_id(row.recipe_id)
        if rec is not None:
            target["style"][rec.style] += 1
            target["balcony"][rec.balcony] += 1
            target["budget"][rec.budget] += 1
            target["treatment"][rec.treatment] += 1
            target["window_style"][rec.window_style] += 1
            target["parapet_style"][rec.parapet_style] += 1
            target["column_style"][rec.column_style] += 1
            target["entrance_style"][rec.entrance_style] += 1
            target["colour_mood"][rec.colour_mood] += 1
            if rec.style_pack:
                target["style_pack"][rec.style_pack] += 1
            continue

        elev = db.get(Elevation, row.elevation_id)
        if elev and elev.current_version and isinstance(elev.current_version.design, dict):
            d = elev.current_version.design
            if d.get("style"):
                target["style"][str(d["style"])] += 1
            if d.get("balcony_style"):
                target["balcony"][str(d["balcony_style"])] += 1
            if d.get("budget"):
                target["budget"][str(d["budget"])] += 1

    return {
        "likes": {k: dict(v) for k, v in likes.items()},
        "dislikes": {k: dict(v) for k, v in dislikes.items()},
    }


def extract_template_payload(
    design: dict[str, Any],
    source_geometry: dict[str, Any],
    name: str,
) -> dict[str, Any]:
    """Convert a project ElevationDesign into normalized plot-agnostic template JSON."""
    g = StructureGeometry.model_validate(source_geometry)
    wall_h = max(1.0, float(g.wall_height))

    custom_elements: list[dict[str, Any]] = []
    for raw_el in design.get("elements", []):
        fac = raw_el.get("facade", "front")
        fac_len = max(1.0, float(g.facade_length(fac)))
        x = float(raw_el.get("x", 0.0))
        w = float(raw_el.get("width", 0.5))
        y = float(raw_el.get("y", 0.0))
        h = float(raw_el.get("height", 0.5))
        item: dict[str, Any] = {
            "type": raw_el["type"],
            "facade": fac,
            "x_frac": round(max(0.0, min(1.0, x / fac_len)), 5),
            "w_frac": round(max(0.01, min(1.0, w / fac_len)), 5),
            "y_frac": round(max(0.0, y / wall_h), 5),
            "h_frac": round(max(0.01, h / wall_h), 5),
            "depth": float(raw_el.get("depth", 0.18)),
            "material": raw_el["material"],
        }
        for opt_key in (
            "color",
            "rotation_deg",
            "count",
            "variant",
            "visible",
            "surface_treatment",
            "bracket_style",
            "frame_thickness",
            "lattice_density",
            "spacing_m",
        ):
            if raw_el.get(opt_key) is not None:
                item[opt_key] = raw_el[opt_key]
        custom_elements.append(item)

    recipe_params = {
        "style": design.get("style", "modern"),
        "design_language": design.get("design_language"),
        "budget": design.get("budget", "standard"),
        "balcony_style": design.get("balcony_style", "glass"),
        "lighting": copy.deepcopy(design.get("lighting") or {}),
        "parapet_config": copy.deepcopy(design.get("parapet_config")),
        "roof_override": copy.deepcopy(design.get("roof_override")),
        "recipe_id": design.get("recipe_id"),
    }
    zone_choices = {
        "zones": copy.deepcopy(design.get("zones") or {}),
        "facade_zones": copy.deepcopy(design.get("facade_zones") or {}),
        "palette": copy.deepcopy(design.get("palette") or {}),
    }
    return {
        "name": name.strip(),
        "recipe_params": recipe_params,
        "zone_choices": zone_choices,
        "custom_elements": custom_elements,
    }


def apply_template_to_structure(
    template: DesignTemplate,
    target_geometry: dict[str, Any],
    *,
    known_materials: set[str] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Re-fit fractional template elements to `target_geometry`, dropping unresolvable collisions."""
    g = StructureGeometry.model_validate(target_geometry)
    rp = copy.deepcopy(template.recipe_params or {})
    zc = copy.deepcopy(template.zone_choices or {})

    default_mat = "paint_warm_white"
    raw_zones = dict(zc.get("zones") or {})
    for z in ZONES:
        if z not in raw_zones or not raw_zones[z]:
            raw_zones[z] = default_mat

    par_cfg = rp.get("parapet_config")
    parapet_h = float(par_cfg["height_m"]) if isinstance(par_cfg, dict) and par_cfg.get("height_m") is not None else g.roof.parapet_height
    max_y = g.wall_height + parapet_h + 2.95

    fitted_elements: list[dict[str, Any]] = []
    dropped: list[dict[str, Any]] = []

    for idx, frac_el in enumerate(template.custom_elements or [], start=1):
        fac = frac_el.get("facade", "front")
        if fac not in ("front", "rear", "left", "right"):
            fac = "front"
        fac_len = float(g.facade_length(fac))
        wall_h = float(g.wall_height)

        x = max(0.0, float(frac_el.get("x_frac", 0.0)) * fac_len)
        w = max(0.15, float(frac_el.get("w_frac", 0.1)) * fac_len)
        y = max(0.0, float(frac_el.get("y_frac", 0.0)) * wall_h)
        h = max(0.15, float(frac_el.get("h_frac", 0.1)) * wall_h)

        if x >= fac_len - 0.12:
            x = max(0.0, fac_len - w)
        w = min(w, fac_len - x)
        if y >= max_y - 0.15:
            y = max(0.0, max_y - h)
        h = min(h, max_y - y)

        if w <= 0.08 or h <= 0.08:
            dropped.append({"reason": "Target facade dimensions are too small for element", "element": frac_el})
            continue

        el_type = str(frac_el.get("type", "band"))
        mat = str(frac_el.get("material", "paint_warm_white"))
        if known_materials and mat not in known_materials:
            mat = "paint_warm_white"

        rect = Rect(x, w, y, h)
        blocked = opening_rects(g, fac) + structural_rects(g, fac)
        if el_type in OPAQUE_TYPES and any(rect.overlaps(b) for b in blocked):
            # Try moving or trimming cleanly into an available free_strip at the scaled vertical band
            strips = sorted(free_strips(g, fac, y, y + h, margin=0.05, min_w=min(w, 0.4)), key=lambda s: abs(((s[0] + s[1]) / 2) - (x + w / 2)))
            placed_strip = None
            for sa, sb in strips:
                avail_w = sb - sa
                if avail_w >= 0.35:
                    new_w = min(w, avail_w)
                    new_x = max(sa, min(sb - new_w, x))
                    candidate_rect = Rect(new_x, new_w, y, h)
                    if not any(candidate_rect.overlaps(b) for b in blocked):
                        placed_strip = (new_x, new_w)
                        break
            if placed_strip is None:
                dropped.append({
                    "reason": "Collides with a confirmed door, window, or structural bay on target facade",
                    "element": frac_el,
                })
                continue
            x, w = placed_strip

        el: dict[str, Any] = {
            "id": f"tpl_{idx}",
            "type": el_type,
            "facade": fac,
            "x": round(x, 3),
            "width": round(w, 3),
            "y": round(y, 3),
            "height": round(h, 3),
            "depth": float(frac_el.get("depth", 0.18)),
            "material": mat,
        }
        for opt_key in (
            "color",
            "rotation_deg",
            "count",
            "variant",
            "visible",
            "surface_treatment",
            "bracket_style",
            "frame_thickness",
            "lattice_density",
            "spacing_m",
        ):
            if frac_el.get(opt_key) is not None:
                el[opt_key] = frac_el[opt_key]
        fitted_elements.append(el)

    design_dict: dict[str, Any] = {
        "schema_version": 1,
        "style": rp.get("style", "modern"),
        "design_language": rp.get("design_language"),
        "concept_title": template.name,
        "recipe_id": rp.get("recipe_id"),
        "variant_seed": 0,
        "palette": zc.get("palette") or {},
        "zones": raw_zones,
        "facade_zones": zc.get("facade_zones") or {},
        "elements": fitted_elements,
        "balcony_style": rp.get("balcony_style", "glass"),
        "lighting": rp.get("lighting") or {"facade_uplights": True, "cove_lighting": True, "color_temperature_k": 3000, "intensity": 1.0},
        "budget": rp.get("budget", "standard"),
        "rationale": f"Applied personal template “{template.name}” fitted to {g.width:.1f} × {g.depth:.1f} m structure.",
        "structural_review_notes": [],
        **({"parapet_config": par_cfg} if par_cfg else {}),
        **({"roof_override": rp["roof_override"]} if rp.get("roof_override") else {}),
    }
    validated = ElevationDesign.model_validate(design_dict).model_dump()
    verify_design(validated, target_geometry, known_materials)
    return validated, dropped
