"""Building structure assembly, provenance tracking and immutable versioning.

Provenance priority (higher wins, never overridden by lower):
    user_confirmed > model_import > measured > inferred
Confirmed versions are never modified; any edit creates a new draft version.
"""
from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import bad_request
from app.db.base import utcnow
from app.models import (
    Balcony as BalconyModel,
)
from app.models import (
    BuildingInput,
    BuildingMeasurement,
    BuildingStructure,
    Project,
    StructureVersion,
    User,
)
from app.models import (
    Column as ColumnModel,
)
from app.models import (
    Floor as FloorModel,
)
from app.models import (
    FootprintPolygon as FootprintModel,
)
from app.models import (
    Opening as OpeningModel,
)
from app.models import (
    Staircase as StaircaseModel,
)
from app.models import (
    StructureValidation as ValidationModel,
)
from app.models import (
    Wall as WallModel,
)
from app.schemas.geometry import StructureGeometry

PRIORITY = {"inferred": 0, "measured": 1, "model_import": 2, "user_confirmed": 3}
DEFAULT_FLOOR_HEIGHT = 3.1


def _short_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


class Candidate:
    def __init__(self) -> None:
        self.values: dict[str, tuple[Any, str, float | None, str | None, str | None]] = {}

    def offer(self, key: str, value: Any, provenance: str, confidence: float | None = None,
              source_input_id: str | None = None, note: str | None = None) -> None:
        if value is None:
            return
        cur = self.values.get(key)
        if cur is None or PRIORITY[provenance] > PRIORITY[cur[1]] or (
            PRIORITY[provenance] == PRIORITY[cur[1]] and (confidence or 0) > (cur[2] or 0)
        ):
            self.values[key] = (value, provenance, confidence, source_input_id, note)

    def get(self, key: str):
        return self.values.get(key)


def collect_candidates(project: Project, inputs: list[BuildingInput]) -> tuple[Candidate, dict[str, Any], list[str]]:
    """Merge project form values and per-input analysis results into prioritised candidates."""
    c = Candidate()
    extracted: dict[str, Any] = {
        "openings": [], "plan_openings": [], "photo_openings": [],
        "pillars": [], "porches": [], "balconies": [], "staircase": None,
        "plan_footprints": {}, "plan_courtyards": [], "plan_walls": [], "wall_thickness_m": None,
        "raw_footprint_norm": [], "scale_calibrated": False, "detected_bounds": None,
        "blueprint_specs": None, "has_model3d": False, "rooms_estimated": None,
    }
    warnings: list[str] = []
    if project.building_width:
        c.offer("width", project.building_width, "user_confirmed", 1.0, None, "Entered on project creation")
    if project.building_depth:
        c.offer("depth", project.building_depth, "user_confirmed", 1.0, None, "Entered on project creation")
    if project.floors:
        c.offer("floor_count", project.floors, "user_confirmed", 1.0, None, "Entered on project creation")

    # Deduplicate identical uploaded files (same sha256 + page + floor/view), preferring calibrated rows
    view_to_floor = {"ground_floor": 0, "basement": 0, "first_floor": 1, "second_floor": 2, "third_floor": 3}
    dedup_map: dict[tuple, BuildingInput] = {}
    for inp in inputs:
        fp_rec = getattr(inp, "floor_plan", None)
        page_num = getattr(fp_rec, "page_number", 1) if fp_rec else 1
        fl_key = getattr(fp_rec, "assigned_floor", view_to_floor.get(inp.view, 0)) if inp.kind == "floor_plan" else inp.view
        key = (inp.kind, getattr(inp, "sha256", None) or inp.id, page_num, fl_key)
        prev = dedup_map.get(key)
        if prev is None:
            dedup_map[key] = inp
        else:
            prev_cal = isinstance((prev.analysis or {}).get("calibration"), dict)
            cur_cal = isinstance((inp.analysis or {}).get("calibration"), dict)
            if cur_cal and not prev_cal:
                dedup_map[key] = inp
    unique_inputs = list(dedup_map.values())

    photo_views: set[str] = set()
    has_plan_or_model = False
    for inp in unique_inputs:
        if inp.kind == "model3d":
            extracted["has_model3d"] = True
            has_plan_or_model = True
        elif inp.kind == "floor_plan":
            has_plan_or_model = True
        elif inp.kind == "photo":
            photo_views.add(inp.view)
        a = inp.analysis or {}
        f = a.get("findings") or {}
        fp_rec = getattr(inp, "floor_plan", None)
        if inp.kind == "floor_plan" and isinstance(a.get("calibration"), dict):
            cal = a["calibration"]
            if cal.get("scaled_width_m"):
                c.offer("width", cal["scaled_width_m"], "measured", 0.9, inp.id, f"Calibrated ({cal.get('method', 'manual')})")
            if cal.get("scaled_depth_m"):
                c.offer("depth", cal["scaled_depth_m"], "measured", 0.9, inp.id, f"Calibrated ({cal.get('method', 'manual')})")
            if cal.get("wall_thickness_m"):
                extracted["wall_thickness_m"] = cal["wall_thickness_m"]
            extracted["scale_calibrated"] = True
        if inp.kind == "floor_plan" and isinstance(f.get("blueprint_specs"), dict):
            if extracted["blueprint_specs"] is None:
                extracted["blueprint_specs"] = dict(f["blueprint_specs"])
            elif isinstance(f.get("blueprint_specs"), dict):
                for bk, bv in f["blueprint_specs"].items():
                    if bv is not None and extracted["blueprint_specs"].get(bk) is None:
                        extracted["blueprint_specs"][bk] = bv
        if inp.kind == "floor_plan" and f.get("room_regions_estimate") is not None and extracted["rooms_estimated"] is None:
            extracted["rooms_estimated"] = int(f["room_regions_estimate"])
        if inp.kind == "floor_plan" and isinstance(f.get("detected_bounds"), dict):
            db_b = f["detected_bounds"]
            if extracted["detected_bounds"] is None:
                extracted["detected_bounds"] = db_b
            if db_b.get("width_m"):
                c.offer("width", float(db_b["width_m"]), "inferred", 0.65, inp.id, f"Extracted from plan bounds ({db_b.get('text', '')})")
            if db_b.get("depth_m"):
                c.offer("depth", float(db_b["depth_m"]), "inferred", 0.65, inp.id, f"Extracted from plan bounds ({db_b.get('text', '')})")
        for key in ("width", "depth", "height", "floor_count", "floor_height", "roof_type"):
            item = f.get(key)
            if isinstance(item, dict) and item.get("value") is not None:
                c.offer(key, item["value"], item.get("provenance", "inferred"), item.get("confidence"), inp.id, item.get("note"))
        if inp.kind == "floor_plan" and isinstance(f.get("footprint"), dict):
            fl_idx = fp_rec.assigned_floor if fp_rec else view_to_floor.get(inp.view, 0)
            fp_data = f["footprint"]
            poly_norm = fp_data.get("polygon_norm") or []
            if len(poly_norm) >= 3:
                extracted["plan_footprints"][fl_idx] = {
                    "polygon_norm": poly_norm,
                    "is_rectangular": fp_data.get("is_rectangular", True),
                    "calibration": a.get("calibration") if isinstance(a.get("calibration"), dict) else None,
                    "source_input_id": inp.id,
                }
                if fl_idx == 0 and not extracted["raw_footprint_norm"]:
                    extracted["raw_footprint_norm"] = fp_data.get("raw_polygon_norm") or poly_norm
            for c_hole in fp_data.get("courtyards_norm") or []:
                if len(c_hole) >= 3:
                    extracted["plan_courtyards"].append(c_hole)
        fl_assign = (fp_rec.assigned_floor if fp_rec else view_to_floor.get(inp.view, 0)) if inp.kind == "floor_plan" else None
        for w_item in f.get("walls") or []:
            extracted["plan_walls"].append({
                **w_item,
                "floor": int(fl_assign if fl_assign is not None else w_item.get("floor", 0)),
                "_source": inp.id,
            })
        for o_item in f.get("openings") or []:
            entry = {**o_item, "_source": inp.id}
            if inp.kind == "floor_plan":
                entry["floor"] = int(fl_assign if fl_assign is not None else o_item.get("floor", 0))
                extracted["plan_openings"].append(entry)
            else:
                extracted["photo_openings"].append(entry)
        for k in ("pillars", "porches", "balconies"):
            for item in f.get(k) or []:
                extracted[k].append({**item, "_source": inp.id})
        if isinstance(f.get("staircase"), dict) and extracted["staircase"] is None:
            extracted["staircase"] = f["staircase"]
        warnings.extend(a.get("warnings") or [])

    # Merge openings so confirmed floor-plan geometry is NEVER overridden by perspective photos
    plan_facades = {(o.get("floor", 0), o.get("facade", "front")) for o in extracted["plan_openings"]}
    merged_openings = list(extracted["plan_openings"])
    for po in extracted["photo_openings"]:
        if (po.get("floor", 0), po.get("facade", "front")) in plan_facades:
            # Transfer height estimate if horizon/span matches an existing plan opening without known height
            for mo in merged_openings:
                if mo.get("facade") == po.get("facade") and int(mo.get("floor", 0)) == int(po.get("floor", 0)):
                    if not mo.get("height_known") and po.get("height_m") and abs(float(mo.get("x_frac", 0)) - float(po.get("x_frac", 0))) < 0.14:
                        mo["height_m"] = po["height_m"]
            continue
        merged_openings.append(po)
    extracted["openings"] = merged_openings

    if inputs and not has_plan_or_model and len(photo_views) <= 1:
        warnings.append("Only one facade photo was provided; upload additional side/rear photos, a floor plan, or enter measured dimensions for complete reconstruction.")
    return c, extracted, warnings


def build_geometry(project: Project, inputs: list[BuildingInput]) -> tuple[dict, list[str], dict[str, dict]]:
    """Create a draft geometry dict from all known information.

    Returns (geometry, warnings, measurement_meta) where measurement_meta maps keys to provenance info.
    Missing required values are left as None in measurement_meta and reported in warnings.
    """
    c, extracted, warnings = collect_candidates(project, inputs)
    raw_openings = extracted["openings"]
    meta: dict[str, dict] = {}

    def take(key: str, default=None):
        got = c.get(key)
        if got is None:
            meta[key] = {"value": default, "provenance": None, "confidence": None, "source_input_id": None, "note": None}
            return default
        v, prov, conf, src, note = got
        meta[key] = {"value": v, "provenance": prov, "confidence": conf, "source_input_id": src, "note": note}
        return v

    width = take("width")
    depth = take("depth")
    floor_count = int(take("floor_count", 1) or 1)
    floor_height = take("floor_height")
    height = take("height")
    roof_type = take("roof_type", "flat")
    if floor_height is None and height and floor_count:
        floor_height = round(max(2.6, min(4.5, (float(height) - 0.45) / floor_count)), 2)
        meta["floor_height"] = {"value": floor_height, "provenance": "inferred", "confidence": 0.4,
                                "source_input_id": meta["height"]["source_input_id"],
                                "note": "Derived from overall model height / floor count"}
    fh_prov = meta.get("floor_height", {}).get("provenance")
    if floor_height is None:
        floor_height = DEFAULT_FLOOR_HEIGHT
        fh_prov = "inferred"
        meta["floor_height"] = {"value": floor_height, "provenance": "inferred", "confidence": 0.2, "source_input_id": None,
                                "note": "Typical residential floor-to-floor height; please confirm"}
        warnings.append("Floor height not provided; a typical 3.1 m was assumed. Please confirm.")

    if not width:
        warnings.append("Building front width is unknown. Enter it, or upload a 3D model / dimensioned plan.")
    if not depth:
        warnings.append("Building depth is unknown. Enter it, or upload a floor plan with a known front width.")

    plan_fps: dict[int, dict] = extracted.get("plan_footprints") or {}
    width_known = width is not None
    depth_known = depth is not None
    w = float(width) if width is not None else 10.0
    d = float(depth) if depth is not None else 12.0
    wall_t = float(extracted.get("wall_thickness_m") or 0.23)

    def _src_for(key: str, known: bool = True) -> dict:
        if not known:
            return {"value": None, "unit": "m", "entered_value": None, "source_type": "unknown", "status": "unverified"}
        prov = (meta.get(key) or {}).get("provenance")
        val = (meta.get(key) or {}).get("value")
        if prov == "user_confirmed":
            return {"value": float(val) if val is not None else None, "unit": "m", "entered_value": float(val) if val is not None else None, "source_type": "user_entered", "status": "confirmed"}
        if prov in ("measured", "model_import"):
            return {"value": float(val) if val is not None else None, "unit": "m", "entered_value": None, "source_type": "measured", "status": "confirmed"}
        return {"value": float(val) if val is not None else None, "unit": "m", "entered_value": None, "source_type": "floor_plan" if plan_fps else "ai_inferred", "status": "needs_review"}
    base_fp_poly: list[list[float]] = []
    if 0 in plan_fps and not plan_fps[0].get("is_rectangular", True):
        cal0 = plan_fps[0].get("calibration")
        if cal0 and cal0.get("polygon_m"):
            base_fp_poly = [[min(w, max(0.0, float(px))), min(d, max(0.0, float(pz)))] for px, pz in cal0["polygon_m"]]
        else:
            base_fp_poly = [[round(nx * w, 3), round(nz * d, 3)] for nx, nz in plan_fps[0]["polygon_norm"]]

    floors = []
    plan_wall_floors = {int(w_i.get("floor", 0)) for w_i in (extracted.get("plan_walls") or [])}
    opening_floors = {int(o_i.get("floor", 0)) for o_i in raw_openings}
    balcony_floors = {int(b_i.get("floor", 1)) for b_i in (extracted.get("balconies") or [])}
    has_model3d = bool(extracted.get("has_model3d"))
    for i in range(floor_count):
        fl_poly: list[list[float]] = []
        src_inp_id: str | None = None
        if i in plan_fps:
            info = plan_fps[i]
            src_inp_id = info.get("source_input_id")
            cal_i = info.get("calibration")
            if cal_i and cal_i.get("polygon_m"):
                fl_poly = [[min(w, max(0.0, float(px))), min(d, max(0.0, float(pz)))] for px, pz in cal_i["polygon_m"]]
            elif not info.get("is_rectangular", True):
                fl_w = float((cal_i or {}).get("scaled_width_m") or w)
                fl_d = float((cal_i or {}).get("scaled_depth_m") or d)
                fl_poly = [[round(nx * fl_w, 3), round(nz * fl_d, 3)] for nx, nz in info["polygon_norm"]]
        fl_verified = (
            i == 0
            or (i in plan_fps)
            or has_model3d
            or (i in plan_wall_floors)
            or (i in opening_floors)
            or (i in balcony_floors)
        )
        if not fl_verified:
            warnings.append(f"Floor {i} plan is missing; upload Floor {i} plan or convert to {i} floor(s) instead of duplicating Ground floor.")
        floors.append({
            "index": i,
            "height": float(floor_height),
            "label": "Ground floor" if i == 0 else f"Floor {i}",
            "elevation": round(0.45 + i * float(floor_height), 3),
            "footprint_polygon": fl_poly,
            "verification_status": "detected" if i in plan_fps else ("inferred" if fl_verified else "unknown"),
            "plan_verified": fl_verified,
            "source_input_id": src_inp_id,
        })

    courtyards_m = [
        [[round(nx * w, 3), round(nz * d, 3)] for nx, nz in hole]
        for hole in (extracted.get("plan_courtyards") or [])
    ]

    walls_m: list[dict] = []
    wall_id_map: dict[tuple[int, str], str] = {}
    used_wall_ids: set[str] = set()

    # Exterior perimeter walls per verified floor (never fabricate solid shell for missing upper floor plans)
    for f_row in floors:
        fl_i = f_row["index"]
        if fl_i > 0 and not f_row.get("plan_verified", True):
            continue
        poly = f_row["footprint_polygon"] or base_fp_poly or [[0.0, 0.0], [w, 0.0], [w, d], [0.0, d]]
        for ei in range(len(poly)):
            pa, pb = poly[ei], poly[(ei + 1) % len(poly)]
            wid = f"ew_{fl_i}_{ei + 1}"
            used_wall_ids.add(wid)
            wall_id_map[(fl_i, wid)] = wid
            walls_m.append({
                "id": wid,
                "floor": fl_i,
                "kind": "exterior",
                "x1": round(float(pa[0]), 3),
                "z1": round(float(pa[1]), 3),
                "x2": round(float(pb[0]), 3),
                "z2": round(float(pb[1]), 3),
                "thickness": round(wall_t, 3),
                "provenance": "inferred",
                "verification_status": "detected" if fl_i in plan_fps else "inferred",
                "confidence": 0.75 if fl_i in plan_fps else 0.4,
            })

    # Interior partition walls with stable ID mapping so internal door openings link accurately
    for wi, wseg in enumerate(extracted.get("plan_walls") or []):
        if wseg.get("kind") != "interior":
            continue
        fl_i = int(wseg.get("floor", 0))
        if fl_i >= floor_count:
            continue
        raw_id = str(wseg.get("id") or f"iw_{fl_i}_{wi + 1}")
        wid = raw_id if raw_id not in used_wall_ids else f"iw_{fl_i}_{wi + 1}"
        while wid in used_wall_ids:
            wid = _short_id("iw")
        used_wall_ids.add(wid)
        wall_id_map[(fl_i, raw_id)] = wid
        walls_m.append({
            "id": wid,
            "floor": fl_i,
            "kind": "interior",
            "x1": round(float(wseg["x1_norm"]) * w, 3),
            "z1": round(float(wseg["z1_norm"]) * d, 3),
            "x2": round(float(wseg["x2_norm"]) * w, 3),
            "z2": round(float(wseg["z2_norm"]) * d, 3),
            "thickness": round(min(0.4, max(0.1, wall_t * 0.65)), 3),
            "provenance": "inferred",
            "verification_status": wseg.get("verification_status", "detected"),
            "confidence": wseg.get("confidence"),
        })

    bp_specs = dict(extracted.get("blueprint_specs") or {})
    if extracted.get("rooms_estimated") is not None:
        bp_specs["detected_rooms"] = extracted["rooms_estimated"]
    site_w = float(project.plot_width) if project.plot_width else (float(bp_specs["site_width_m"]) if bp_specs.get("site_width_m") else None)
    site_d = float(project.plot_depth) if project.plot_depth else (float(bp_specs["site_depth_m"]) if bp_specs.get("site_depth_m") else None)
    site_w_known = site_w is not None
    site_d_known = site_d is not None
    site_prov = "user_confirmed" if project.plot_width else "inferred"

    geometry: dict[str, Any] = {
        "units": "m",
        "width": w,
        "depth": d,
        "site_width": round(site_w, 3) if site_w is not None else None,
        "site_depth": round(site_d, 3) if site_d is not None else None,
        "site_width_known": site_w_known,
        "site_depth_known": site_d_known,
        "plinth_height": 0.45,
        "wall_thickness": round(wall_t, 3),
        "floors": floors,
        "roof": {"type": roof_type if roof_type in ("flat", "gable", "hip", "shed") else "flat",
                 "pitch_deg": 25, "overhang": 0.3, "parapet_height": 1.0},
        "footprint_polygon": base_fp_poly,
        "raw_footprint_polygon": [[round(nx * w, 3), round(nz * d, 3)] for nx, nz in (extracted.get("raw_footprint_norm") or [])] if base_fp_poly else [],
        "courtyards": courtyards_m,
        "walls": walls_m,
        "openings": [],
        "balconies": [],
        "pillars": [],
        "porches": [],
        "staircase": None,
        "blueprint_specs": bp_specs or None,
        "provenance": {
            "width": meta["width"]["provenance"] or "inferred",
            "depth": meta["depth"]["provenance"] or "inferred",
            **({"site_width": site_prov} if site_w_known else {}),
            **({"site_depth": "user_confirmed" if project.plot_depth else "inferred"} if site_d_known else {}),
            "floor_count": meta["floor_count"]["provenance"] or "inferred",
            "floor_height": fh_prov or "inferred",
            "plinth_height": "inferred",
        },
        "dimension_meta": {
            "width": _src_for("width", width_known),
            "depth": _src_for("depth", depth_known),
            "site_width": {"value": round(site_w, 3) if site_w is not None else None, "unit": "m", "entered_value": float(project.plot_width) if project.plot_width else None, "source_type": "user_entered" if project.plot_width else ("floor_plan" if site_w_known else "unknown"), "status": "confirmed" if project.plot_width else ("needs_review" if site_w_known else "unverified")},
            "site_depth": {"value": round(site_d, 3) if site_d is not None else None, "unit": "m", "entered_value": float(project.plot_depth) if project.plot_depth else None, "source_type": "user_entered" if project.plot_depth else ("floor_plan" if site_d_known else "unknown"), "status": "confirmed" if project.plot_depth else ("needs_review" if site_d_known else "unverified")},
            "plinth_height": {"value": 0.45, "unit": "m", "entered_value": None, "source_type": "ai_inferred", "status": "needs_review"},
            "floor_height": _src_for("floor_height", True),
            "wall_thickness": {"value": round(wall_t, 3), "unit": "m", "entered_value": None, "source_type": "floor_plan" if extracted.get("wall_thickness_m") else "ai_inferred", "status": "needs_review"},
        },
        "scale_calibrated": bool(extracted.get("scale_calibrated") or meta["width"]["provenance"] in ("user_confirmed", "measured", "model_import")),
        "width_known": width_known,
        "depth_known": depth_known,
        "has_3d_model": bool(width_known and depth_known),
        "preliminary": False,
        "validation_status": "needs_review",
    }
    # Convert normalised openings (fractions of facade or interior wall length) into metres, clamped cleanly.
    walls_by_id_m = {w_i["id"]: w_i for w_i in walls_m}
    for o in raw_openings:
        facade = o.get("facade", "front")
        fl = int(o.get("floor", 0))
        if fl >= floor_count:
            continue
        raw_wid = o.get("wall_id")
        mapped_wid = wall_id_map.get((fl, raw_wid), raw_wid) if raw_wid else None
        matched_wall = walls_by_id_m.get(mapped_wid) if mapped_wid else None
        if matched_wall and matched_wall["kind"] == "interior":
            length = max(0.4, ((matched_wall["x2"] - matched_wall["x1"]) ** 2 + (matched_wall["z2"] - matched_wall["z1"]) ** 2) ** 0.5)
        else:
            length = w if facade in ("front", "rear") else d
            mapped_wid = mapped_wid if (matched_wall and matched_wall["kind"] == "exterior") else None
        ow = max(0.3, float(o.get("width_frac", 0.1)) * length)
        ox = max(0.0, min(length - ow, float(o.get("x_frac", 0)) * length))
        typ = o.get("type", "window")
        h_known = bool(o.get("height_known", o.get("height_m") is not None))
        oh = float(o.get("height_m") or (2.1 if typ == "door" else (0.6 if o.get("subtype") == "ventilation_opening" else 1.2)))
        sill = 0.0 if typ in ("door", "garage") else (1.8 if o.get("subtype") == "ventilation_opening" else float(o.get("sill_m") or 0.9))
        oh = min(oh, max(0.25, floor_height - sill - 0.05))
        if oh <= 0.25:
            continue
        raw_prov = o.get("provenance")
        op_prov = raw_prov if raw_prov in ("measured", "inferred", "user_confirmed", "model_import") else "inferred"
        op_item: dict[str, Any] = {
            "id": _short_id("op"), "facade": facade, "floor": fl, "type": typ,
            "x": round(ox, 3), "width": round(ow, 3), "sill": round(sill, 3), "height": round(oh, 3),
            "provenance": op_prov,
            "height_known": h_known,
            "verification_status": o.get("verification_status", "needs_review" if not h_known else "detected"),
            "evidence_source": o.get("evidence_source"),
            "confidence": o.get("confidence"),
        }
        if mapped_wid:
            op_item["wall_id"] = mapped_wid
        if o.get("swing_direction"):
            op_item["swing_direction"] = o["swing_direction"]
        if o.get("subtype"):
            op_item["subtype"] = o["subtype"]
        geometry["openings"].append(op_item)
    geometry["openings"] = _drop_overlaps(geometry["openings"])

    # Convert detected balconies
    for b in extracted["balconies"]:
        facade = b.get("facade", "front")
        length = w if facade in ("front", "rear") else d
        fl = int(b.get("floor", 1))
        if fl < 1 or fl >= floor_count:
            continue
        bw = max(0.8, min(length, float(b.get("width_frac", 0.25)) * length))
        bx = max(0.0, min(length - bw, float(b.get("x_frac", 0)) * length))
        bd = max(0.5, min(3.5, float(b.get("depth_m", 1.2))))
        bal_prov = b.get("provenance") if b.get("provenance") in ("measured", "inferred", "user_confirmed", "model_import") else "inferred"
        if not any(x["facade"] == facade and x["floor"] == fl and bx < x["x"] + x["width"] and x["x"] < bx + bw for x in geometry["balconies"]):
            geometry["balconies"].append({
                "id": _short_id("bal"), "facade": facade, "floor": fl,
                "x": round(bx, 3), "width": round(bw, 3), "depth": round(bd, 3),
                "kind": b.get("kind", "projected"), "has_supports": bool(b.get("has_supports", False)),
                "provenance": bal_prov,
                "verification_status": b.get("verification_status", "inferred"),
            })

    # Convert detected porches
    for pr in extracted["porches"]:
        facade = pr.get("facade", "front")
        length = w if facade in ("front", "rear") else d
        pw = max(1.2, min(length, float(pr.get("width_frac", 0.3)) * length))
        px = max(0.0, min(length - pw, float(pr.get("x_frac", 0)) * length))
        pd = max(0.8, min(5.0, float(pr.get("depth_m", 1.8))))
        geometry["porches"].append({
            "id": _short_id("por"), "facade": facade, "x": round(px, 3), "width": round(pw, 3), "depth": round(pd, 3),
            "roof_type": pr.get("roof_type", "flat") if pr.get("roof_type") in ("flat", "sloped") else "flat",
            "pillar_count": max(0, min(8, int(pr.get("pillar_count", 2)))), "has_steps": True, "provenance": "inferred",
        })

    # Convert detected standalone pillars (skip any already covered by a porch span on floor 0)
    for pl in extracted["pillars"]:
        facade = pl.get("facade", "front")
        length = w if facade in ("front", "rear") else d
        fl = int(pl.get("floor", 0))
        if fl >= floor_count:
            continue
        pw = max(0.2, min(1.2, float(pl.get("width_frac", 0.035)) * length))
        px = max(0.0, min(length - pw, float(pl.get("x_frac", 0)) * length))
        if fl == 0 and any(pr["facade"] == facade and pr["x"] - 0.15 <= px <= pr["x"] + pr["width"] + 0.15 for pr in geometry["porches"]):
            continue
        geometry["pillars"].append({
            "id": _short_id("pil"), "facade": facade, "floor": fl, "x": round(px, 3), "width": round(pw, 3),
            "depth": round(pw, 3), "offset": 0.25, "style": pl.get("style", "square"), "provenance": "inferred",
        })

    # Convert detected staircase
    sc = extracted["staircase"]
    if isinstance(sc, dict) and sc.get("position"):
        sw = max(0.9, min(4.0, round(float(sc.get("width_frac", 0.18)) * w, 2)))
        sd = max(1.8, min(6.0, round(float(sc.get("depth_frac", 0.25)) * d, 2)))
        geometry["staircase"] = {
            "position": sc["position"],
            "shape": sc.get("shape", "straight") if sc.get("shape") in ("straight", "l_shaped", "u_shaped") else "straight",
            "width": sw, "depth": sd,
            "x": round(float(sc["x_frac"]) * w, 2) if sc.get("x_frac") is not None else None,
            "z": round(float(sc["z_frac"]) * d, 2) if sc.get("z_frac") is not None else None,
            "external": sc["position"] == "external_side", "has_headroom": True, "stairwell_opening": True,
            "provenance": "inferred",
        }

    StructureGeometry.model_validate(geometry)  # sanity
    return geometry, warnings, meta


def _drop_overlaps(openings: list[dict]) -> list[dict]:
    kept: list[dict] = []
    for o in sorted(openings, key=lambda o: (o["facade"], o.get("wall_id") or "", o["floor"], o["x"])):
        clash = any(
            (k.get("wall_id") or k["facade"]) == (o.get("wall_id") or o["facade"])
            and k["facade"] == o["facade"]
            and k["floor"] == o["floor"]
            and o["x"] < k["x"] + k["width"]
            and k["x"] < o["x"] + o["width"]
            for k in kept
        )
        if not clash:
            kept.append(o)
    return kept


def suggest_openings(geometry: dict) -> list[dict]:
    """A typical, clearly-labelled *suggested* layout the designer may accept or edit (provenance: inferred)."""
    g = StructureGeometry.model_validate(geometry)
    out: list[dict] = []
    w = g.width
    for f in g.floors:
        if f.index == 0:
            dw = 1.1
            out.append({"id": _short_id("op"), "facade": "front", "floor": 0, "type": "door", "x": round(w * 0.5 - dw / 2, 2),
                        "width": dw, "sill": 0.0, "height": min(2.2, f.height - 0.3), "provenance": "inferred"})
            xs = [w * 0.16, w * 0.84]
        else:
            xs = [w * 0.16, w * 0.5, w * 0.84]
        for x in xs:
            ww = min(1.6, w * 0.16)
            out.append({"id": _short_id("op"), "facade": "front", "floor": f.index, "type": "window",
                        "x": round(max(0, x - ww / 2), 2), "width": round(ww, 2), "sill": 0.9,
                        "height": round(min(1.4, f.height - 1.2), 2), "provenance": "inferred"})
        for facade in ("left", "right", "rear"):
            length = g.facade_length(facade)
            ww = min(1.2, length * 0.12)
            out.append({"id": _short_id("op"), "facade": facade, "floor": f.index, "type": "window",
                        "x": round(length * 0.5 - ww / 2, 2), "width": round(ww, 2), "sill": 0.9,
                        "height": round(min(1.2, f.height - 1.2), 2), "provenance": "inferred"})
    return _drop_overlaps(out)


def missing_requirements(geometry: dict) -> list[str]:
    """Things that must be designer-confirmed before the structure can be confirmed."""
    prov = geometry.get("provenance", {})
    missing = []
    for key, label in (("width", "Building front width"), ("depth", "Building depth"),
                       ("floor_height", "Floor-to-floor height")):
        if prov.get(key) not in ("user_confirmed", "measured", "model_import"):
            missing.append(label)
    return missing


def merge_manual_edits(geometry: dict, previous_geometry: dict | None) -> dict:
    """Preserve user-confirmed or measured fields/entities from an existing structure version."""
    if not previous_geometry:
        return geometry
    cg = previous_geometry
    if cg.get("provenance", {}).get("width") == "user_confirmed":
        geometry["width"] = cg["width"]
        geometry["width_known"] = True
        geometry["provenance"]["width"] = "user_confirmed"
    if cg.get("provenance", {}).get("depth") == "user_confirmed":
        geometry["depth"] = cg["depth"]
        geometry["depth_known"] = True
        geometry["provenance"]["depth"] = "user_confirmed"
    if cg.get("provenance", {}).get("footprint") in ("user_confirmed", "measured") and cg.get("footprint_polygon"):
        geometry["footprint_polygon"] = cg["footprint_polygon"]
        geometry["provenance"]["footprint"] = cg["provenance"]["footprint"]
    if cg.get("provenance", {}).get("walls") in ("user_confirmed", "measured") and cg.get("walls"):
        geometry["walls"] = cg["walls"]
        geometry["provenance"]["walls"] = cg["provenance"]["walls"]
    for k in ("openings", "balconies", "pillars", "porches"):
        manual = [x for x in (cg.get(k) or []) if x.get("provenance") in ("user_confirmed", "measured")]
        if manual:
            existing_ids = {m.get("id") for m in manual}
            geometry[k] = manual + [x for x in (geometry.get(k) or []) if x.get("id") not in existing_ids]
    if (cg.get("staircase") or {}).get("provenance") == "user_confirmed":
        geometry["staircase"] = cg["staircase"]
    return geometry


# ------------------------------------------------------------------------------ persistence
def get_or_create_structure(db: Session, project: Project) -> BuildingStructure:
    s = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project.id))
    if not s:
        s = BuildingStructure(project_id=project.id)
        db.add(s)
        db.flush()
    return s


def _measurement_rows(geometry: dict, meta: dict[str, dict] | None) -> list[dict]:
    g = StructureGeometry.model_validate(geometry)
    prov = geometry.get("provenance", {})
    meta = meta or {}

    def row(key, value, provenance, unit="m"):
        m = meta.get(key, {})
        return {"key": key, "value": value, "unit": unit, "provenance": provenance or "inferred",
                "confidence": m.get("confidence"), "source_input_id": m.get("source_input_id"), "note": m.get("note")}

    rows = [
        row("width", g.width, prov.get("width")),
        row("depth", g.depth, prov.get("depth")),
        row("floor_count", float(len(g.floors)), prov.get("floor_count"), unit="count"),
        row("plinth_height", g.plinth_height, prov.get("plinth_height")),
        row("wall_height", round(g.wall_height, 3), _weakest(prov.get("floor_height"), prov.get("plinth_height"))),
    ]
    for f in g.floors:
        rows.append(row(f"floor_{f.index}_height", f.height, prov.get(f"floor_{f.index}_height", prov.get("floor_height"))))
    rows.append(row("opening_count", float(len(g.openings)), _weakest(*[o.provenance for o in g.openings]) if g.openings else "inferred", unit="count"))
    return rows


def _weakest(*provs):
    provs = [p for p in provs if p]
    if not provs:
        return "inferred"
    return min(provs, key=lambda p: PRIORITY[p])


def evaluate_validation(geometry: dict, inputs: list[BuildingInput]) -> dict:
    """Assess evidence-based confidence & actionable next steps without hiding unverified unknowns."""
    g = StructureGeometry.model_validate(geometry)
    prov = g.provenance or {}
    confirmed_keys = {"user_confirmed", "measured", "model_import"}
    has_w = prov.get("width") in confirmed_keys
    has_d = prov.get("depth") in confirmed_keys
    has_fh = prov.get("floor_height") in confirmed_keys or all(
        prov.get(f"floor_{f.index}_height") in confirmed_keys for f in g.floors
    )

    raw_plans = [i for i in inputs if i.kind == "floor_plan" and i.deleted_at is None]
    # Deduplicate same file/page/floor in validation counts
    seen_plan_keys: set[tuple] = set()
    plans: list[BuildingInput] = []
    for p_in in raw_plans:
        fp_rec = getattr(p_in, "floor_plan", None)
        pk = (getattr(p_in, "sha256", None) or p_in.id, getattr(fp_rec, "page_number", 1) if fp_rec else 1, getattr(fp_rec, "assigned_floor", 0) if fp_rec else 0)
        if pk not in seen_plan_keys:
            seen_plan_keys.add(pk)
            plans.append(p_in)
    uncalibrated_plans = [
        p for p in plans
        if not ((p.analysis or {}).get("calibration")) and (not getattr(p, "floor_plan", None) or p.floor_plan.scale_status == "uncalibrated")
    ]
    photos = [i for i in inputs if i.kind == "photo" and i.deleted_at is None]
    models = [i for i in inputs if i.kind == "model3d" and i.deleted_at is None]

    irregular_unconfirmed = bool(g.footprint_polygon) and prov.get("footprint", "inferred") not in confirmed_keys
    unverified_openings = [
        o for o in g.openings
        if o.provenance not in confirmed_keys and (not o.height_known or o.verification_status in ("inferred", "needs_review", "unknown"))
    ]
    missing_floor_plans = [
        f for f in g.floors
        if f.index > 0 and not f.plan_verified and not f.footprint_polygon
        and not any(o.floor == f.index for o in g.openings)
        and not any(w_i.floor == f.index for w_i in g.walls)
    ]

    warnings: list[dict] = []
    if not has_w:
        warnings.append({
            "code": "missing_width",
            "message": "No front width confirmed; scale cannot be trusted until calibrated or confirmed.",
            "action": "calibrate_plan",
            "label": "Calibrate Floor Plan",
        })
    if not has_d:
        warnings.append({
            "code": "missing_depth",
            "message": "Building depth is unconfirmed.",
            "action": "confirm_dimensions",
            "label": "Confirm Dimensions",
        })
    if uncalibrated_plans and not (has_w and has_d):
        warnings.append({
            "code": "uncalibrated_plan",
            "message": f"{len(uncalibrated_plans)} floor plan(s) remain uncalibrated.",
            "action": "calibrate_plan",
            "label": "Calibrate Floor Plan",
        })
    if not has_fh:
        warnings.append({
            "code": "unconfirmed_floor_height",
            "message": "Floor-to-floor height is inferred; confirm site height before design generation.",
            "action": "confirm_dimensions",
            "label": "Confirm Heights",
        })
    if irregular_unconfirmed:
        warnings.append({
            "code": "irregular_footprint",
            "message": "Irregular polygonal footprint detected; verify vertices and wall boundaries.",
            "action": "review_footprint",
            "label": "Review Building Footprint",
        })
    if missing_floor_plans:
        fl_nums = ", ".join(str(f.index) for f in missing_floor_plans)
        warnings.append({
            "code": "missing_floor_plan",
            "message": f"Floor {fl_nums} plan is missing; upload Floor {fl_nums} plan or confirm 1-floor layout instead of fabricating Floor {fl_nums} walls.",
            "action": "upload_floor_plan",
            "label": f"Upload Floor {missing_floor_plans[0].index} Plan",
        })
    if unverified_openings:
        warnings.append({
            "code": "unverified_openings",
            "message": f"{len(unverified_openings)} opening(s) have uncertain types or heights.",
            "action": "verify_openings",
            "label": "Verify Openings",
        })
    if photos and not plans and not models and len({p.view for p in photos}) <= 1:
        warnings.append({
            "code": "missing_views",
            "message": "Only a single photo view is uploaded; hidden walls and depth cannot be recovered without more views or plans.",
            "action": "upload_views",
            "label": "Upload Additional Views",
        })

    # Explicit 3D/2D dimension consistency check (never silently distorts confirmed constraints)
    poly_pts = g.footprint_polygon or [(0.0, 0.0), (g.width, 0.0), (g.width, g.depth), (0.0, g.depth)]
    poly_w = round(max(p[0] for p in poly_pts) - min(p[0] for p in poly_pts), 3)
    poly_d = round(max(p[1] for p in poly_pts) - min(p[1] for p in poly_pts), 3)
    discrepancy_w = round(abs(poly_w - g.width), 3)
    discrepancy_d = round(abs(poly_d - g.depth), 3)
    tol = 0.02
    dims_consistent = discrepancy_w <= max(tol, 0.05) and discrepancy_d <= max(tol, 0.05)
    if g.footprint_polygon and not dims_consistent:
        warnings.append({
            "code": "dimension_discrepancy",
            "message": f"Footprint boundary ({poly_w:.2f} × {poly_d:.2f} m) differs from confirmed width/depth ({g.width:.2f} × {g.depth:.2f} m).",
            "action": "review_footprint",
            "label": "Align Footprint & Dimensions",
        })

    is_verified = bool(has_w and has_d and has_fh and not uncalibrated_plans and not irregular_unconfirmed and not missing_floor_plans and g.width_known and g.depth_known and dims_consistent)
    status = "verified" if is_verified and not unverified_openings else ("incomplete" if not (g.width_known and g.depth_known) else "needs_review")

    # Blueprint-to-3D reconciliation snapshot for QA comparison panel
    bp_specs = dict(g.blueprint_specs or {})
    for p_in in plans:
        f_p = (p_in.analysis or {}).get("findings") or {}
        if not bp_specs and isinstance(f_p.get("blueprint_specs"), dict):
            bp_specs = dict(f_p["blueprint_specs"])
        if bp_specs.get("detected_rooms") is None and f_p.get("room_regions_estimate") is not None:
            bp_specs["detected_rooms"] = int(f_p["room_regions_estimate"])

    actual_doors = len([o for o in g.openings if o.type == "door"])
    actual_windows = len([o for o in g.openings if o.type == "window"])
    ground_walls = len([w_i for w_i in g.walls if w_i.floor == 0])
    scale_disc_note = None
    if bp_specs.get("paper_scaled_width_m") and g.site_width:
        if abs(float(bp_specs["paper_scaled_width_m"]) - float(g.site_width)) > 0.35:
            scale_disc_note = (
                f"Static sheet label ({bp_specs.get('drawing_scale', '1:100')}) measures {bp_specs['paper_scaled_width_m']:.2f} × "
                f"{bp_specs.get('paper_scaled_depth_m', 0):.2f} m on A4 paper vs grid ruler Site Bounds {g.site_width:.2f} × {(g.site_depth or 0):.2f} m (autofit drawing)."
            )

    constructed_floors = [f for f in g.floors if f not in missing_floor_plans] or g.floors[:1]
    constructed_height_m = round(g.plinth_height + sum(f.height for f in constructed_floors), 3)

    blueprint_comparison = {
        "project_title": bp_specs.get("project_title"),
        "site_bounds_text": bp_specs.get("site_bounds_text"),
        "drawing_scale": bp_specs.get("drawing_scale"),
        "sheet": bp_specs.get("sheet"),
        "site_width_m": g.site_width or bp_specs.get("site_width_m"),
        "site_depth_m": g.site_depth or bp_specs.get("site_depth_m"),
        "building_width_m": round(g.width, 3),
        "building_depth_m": round(g.depth, 3),
        "building_height_m": constructed_height_m,
        "specified_walls": bp_specs.get("specified_walls"),
        "detected_wall_axes": ground_walls,
        "specified_rooms": bp_specs.get("specified_rooms"),
        "detected_rooms": bp_specs.get("detected_rooms"),
        "specified_doors": bp_specs.get("specified_doors"),
        "actual_doors": actual_doors,
        "specified_windows": bp_specs.get("specified_windows"),
        "actual_windows": actual_windows,
        "verified_floors": [f.index for f in g.floors if f.plan_verified],
        "unverified_floors": [f.index for f in missing_floor_plans],
        "scale_discrepancy_note": scale_disc_note,
    }

    plan_ious = [
        float(((p_in.analysis or {}).get("findings") or {}).get("wall_iou"))
        for p_in in plans
        if ((p_in.analysis or {}).get("findings") or {}).get("wall_iou") is not None
    ]
    avg_wall_iou = round(sum(plan_ious) / len(plan_ious), 3) if plan_ious else None
    seg_sources = sorted({
        str(((p_in.analysis or {}).get("findings") or {}).get("segmentation_source"))
        for p_in in plans
        if ((p_in.analysis or {}).get("findings") or {}).get("segmentation_source")
    })

    # R2.3 parametric overlap checks + quantitative structural summary
    op_groups: dict[tuple[int, str], list] = {}
    for o in g.openings:
        op_groups.setdefault((o.floor, o.wall_id or o.facade), []).append(o)
    overlap_pairs: list[tuple[str, str]] = []
    for olist in op_groups.values():
        for i in range(len(olist)):
            for j in range(i + 1, len(olist)):
                a, b = olist[i], olist[j]
                if (
                    a.x < b.x + b.width - 0.02
                    and b.x < a.x + a.width - 0.02
                    and a.sill < b.sill + b.height - 0.02
                    and b.sill < a.sill + a.height - 0.02
                ):
                    overlap_pairs.append((a.id, b.id))
    if overlap_pairs:
        warnings.append({
            "code": "overlapping_openings",
            "message": f"{len(overlap_pairs)} overlapping opening pair(s) detected on a facade or wall; review placement.",
            "action": "review_openings",
            "label": "Review Openings",
        })

    footprint_area_m2 = round(max(0.0, _poly_area_m(poly_pts) - sum(_poly_area_m(c) for c in g.courtyards)), 3)
    perim_m = _poly_perim_m(poly_pts)
    constructed_wall_h = sum(f.height for f in constructed_floors)
    gross_wall_area_m2 = round(perim_m * constructed_wall_h, 3)
    constructed_idx = {f.index for f in constructed_floors}
    opening_area_m2 = round(sum(o.width * o.height for o in g.openings if o.floor in constructed_idx), 3)
    win_area_m2 = round(
        sum(o.width * o.height for o in g.openings if o.floor in constructed_idx and o.type in ("window", "ventilator", "opening")),
        3,
    )
    net_wall_area_m2 = round(max(0.0, gross_wall_area_m2 - opening_area_m2), 3)
    wwr = round(win_area_m2 / gross_wall_area_m2, 3) if gross_wall_area_m2 > 0 else 0.0

    return {
        "status": status,
        "is_dimensionally_verified": is_verified,
        "tolerance_m": tol,
        "warnings": warnings,
        "checks": {
            "width_confirmed": has_w and g.width_known,
            "depth_confirmed": has_d and g.depth_known,
            "floor_heights_confirmed": has_fh,
            "uncalibrated_plan_count": len(uncalibrated_plans),
            "unverified_opening_count": len(unverified_openings),
            "missing_floor_plan_count": len(missing_floor_plans),
            "has_irregular_footprint": bool(g.footprint_polygon),
            "has_3d_model": bool(g.has_3d_model),
            "preliminary": bool(g.preliminary),
            "floor_count": len(g.floors),
            "dimensions_consistent": dims_consistent,
            "polygon_width_m": poly_w,
            "polygon_depth_m": poly_d,
            "discrepancy_m": max(discrepancy_w, discrepancy_d),
            "total_height_m": round(g.wall_height, 3),
            "wall_iou": avg_wall_iou,
            "segmentation_sources": seg_sources,
            "footprint_area_m2": footprint_area_m2,
            "gross_wall_area_m2": gross_wall_area_m2,
            "opening_area_m2": opening_area_m2,
            "net_wall_area_m2": net_wall_area_m2,
            "window_to_wall_ratio": wwr,
            "overlapping_opening_count": len(overlap_pairs),
            "blueprint_comparison": blueprint_comparison,
        },
    }


def _poly_area_m(pts: list[tuple[float, float]]) -> float:
    if len(pts) < 3:
        return 0.0
    a = 0.0
    for i in range(len(pts)):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % len(pts)]
        a += x1 * z2 - x2 * z1
    return round(abs(a) * 0.5, 3)


def _poly_perim_m(pts: list[tuple[float, float]]) -> float:
    if len(pts) < 2:
        return 0.0
    return round(sum(((pts[(i + 1) % len(pts)][0] - pts[i][0]) ** 2 + (pts[(i + 1) % len(pts)][1] - pts[i][1]) ** 2) ** 0.5 for i in range(len(pts))), 3)


def sync_version_entities(db: Session, version: StructureVersion, inputs: list[BuildingInput] | None = None) -> None:
    """Sync normalized DB entities (floors, footprints, walls, openings, columns, balconies, staircase, validation)."""
    g = StructureGeometry.model_validate(version.geometry)
    if inputs is None:
        st = db.get(BuildingStructure, version.structure_id)
        inputs = list(db.scalars(select(BuildingInput).where(BuildingInput.project_id == st.project_id, BuildingInput.deleted_at.is_(None))).all()) if st else []

    version.floors.clear()
    version.footprints.clear()
    version.walls.clear()
    version.openings.clear()
    version.columns.clear()
    version.balconies.clear()
    version.staircases.clear()
    db.flush()

    elev = g.plinth_height
    for f in g.floors:
        version.floors.append(FloorModel(
            floor_index=f.index, label=f.label, elevation_m=f.elevation if f.elevation is not None else round(elev, 3),
            height_m=f.height, verification_status=f.verification_status,
        ))
        elev += f.height
        pts = f.footprint_polygon or g.footprint_polygon or [(0.0, 0.0), (g.width, 0.0), (g.width, g.depth), (0.0, g.depth)]
        version.footprints.append(FootprintModel(
            floor_index=f.index, raw_vertices=[list(p) for p in (g.raw_footprint_polygon or pts)],
            vertices=[list(p) for p in pts], courtyards=[[list(p) for p in c] for c in g.courtyards],
            is_rectangular=not bool(f.footprint_polygon or g.footprint_polygon),
            area_sqm=_poly_area_m(pts), perimeter_m=_poly_perim_m(pts),
            verification_status=g.provenance.get("footprint", "inferred"),
        ))

    for w in g.walls:
        version.walls.append(WallModel(
            floor_index=w.floor, wall_code=w.id, kind=w.kind, x1=w.x1, z1=w.z1, x2=w.x2, z2=w.z2,
            thickness_m=w.thickness, height_m=w.height or g.floors[w.floor].height,
            verification_status=w.verification_status, confidence=w.confidence,
        ))

    for o in g.openings:
        version.openings.append(OpeningModel(
            floor_index=o.floor, wall_code=o.wall_id, opening_code=o.id, facade=o.facade,
            opening_type=o.type, opening_subtype=o.subtype, x_m=o.x, width_m=o.width, sill_m=o.sill,
            height_m=o.height if o.height_known else None, height_known=o.height_known,
            evidence_source=o.evidence_source, verification_status=o.verification_status, confidence=o.confidence,
        ))

    for p in g.pillars:
        version.columns.append(ColumnModel(
            floor_index=p.floor, column_code=p.id, facade=p.facade, x_m=p.x, z_m=p.offset,
            width_m=p.width, depth_m=p.depth, height_m=p.height, style=p.style,
            verification_status=p.verification_status,
        ))

    for b in g.balconies:
        version.balconies.append(BalconyModel(
            floor_index=b.floor, balcony_code=b.id, facade=b.facade, x_m=b.x, width_m=b.width, depth_m=b.depth,
            verification_status=b.verification_status,
        ))

    if g.staircase:
        version.staircases.append(StaircaseModel(
            position=g.staircase.position, width_m=g.staircase.width, depth_m=g.staircase.depth,
            external=g.staircase.external, has_headroom=g.staircase.has_headroom,
            verification_status=g.staircase.verification_status,
        ))

    val = evaluate_validation(version.geometry, inputs)
    if version.validation:
        version.validation.status = val["status"]
        version.validation.is_dimensionally_verified = val["is_dimensionally_verified"]
        version.validation.warnings = val["warnings"]
        version.validation.checks = val["checks"]
    else:
        version.validation = ValidationModel(
            status=val["status"], is_dimensionally_verified=val["is_dimensionally_verified"],
            tolerance_m=val["tolerance_m"], warnings=val["warnings"], checks=val["checks"],
        )
    db.flush()


def create_version(db: Session, structure: BuildingStructure, geometry: dict, user: User, *, source: str,
                   notes: str | None = None, meta: dict[str, dict] | None = None) -> StructureVersion:
    StructureGeometry.model_validate(geometry)
    n = (db.scalar(select(func.max(StructureVersion.version_number)).where(StructureVersion.structure_id == structure.id)) or 0) + 1
    v = StructureVersion(structure_id=structure.id, version_number=n, status="draft", source=source,
                         geometry=geometry, notes=notes, created_by=user.id)
    db.add(v)
    db.flush()
    for r in _measurement_rows(geometry, meta):
        db.add(BuildingMeasurement(structure_version_id=v.id, **r))
    sync_version_entities(db, v)
    structure.current_version_id = v.id
    db.flush()
    return v


def refresh_auto_draft(db: Session, version: StructureVersion, geometry: dict, *, notes: str | None,
                       meta: dict[str, dict] | None) -> StructureVersion:
    """Replace the content of an automatically generated draft (never a confirmed or designer-edited one)."""
    if version.status != "draft" or version.source not in ("analysis", "project_fields"):
        raise ValueError("Only automatic drafts can be refreshed")
    StructureGeometry.model_validate(geometry)
    version.geometry = geometry
    version.notes = notes
    version.measurements.clear()
    db.flush()
    for r in _measurement_rows(geometry, meta):
        version.measurements.append(BuildingMeasurement(**r))
    sync_version_entities(db, version)
    db.flush()
    return version


def apply_designer_edit(base: dict, edited: dict) -> dict:
    """Mark every value the designer edited (or explicitly kept) as user_confirmed.

    The designer submits the complete geometry from the review screen; submitting it is an explicit
    confirmation of what is shown, but we only upgrade provenance for scalar keys that were changed or
    already confirmed, plus any opening the designer touched (its provenance is sent by the client).
    """
    out = dict(edited)
    base_prov = base.get("provenance", {})
    prov = dict(base_prov)
    # The client may only upgrade a value to user_confirmed (explicit "confirm" in the review UI);
    # it cannot claim a value was measured or imported.
    for k, v in (edited.get("provenance") or {}).items():
        if v == "user_confirmed" or v == base_prov.get(k):
            prov[k] = v
    for key in ("width", "depth", "site_width", "site_depth", "plinth_height"):
        if edited.get(key) != base.get(key):
            prov[key] = "user_confirmed"
            if key == "width":
                out["width_known"] = True
            elif key == "depth":
                out["depth_known"] = True
            elif key == "site_width":
                out["site_width_known"] = True
            elif key == "site_depth":
                out["site_depth_known"] = True
    if prov.get("width") == "user_confirmed":
        out["width_known"] = True
    if prov.get("depth") == "user_confirmed":
        out["depth_known"] = True
    if out.get("width_known", True) and out.get("depth_known", True):
        out["has_3d_model"] = True
    if edited.get("footprint_polygon") != base.get("footprint_polygon"):
        prov["footprint"] = "user_confirmed"
    if edited.get("walls") != base.get("walls"):
        prov["walls"] = "user_confirmed"
    if len(edited.get("floors", [])) != len(base.get("floors", [])):
        prov["floor_count"] = "user_confirmed"
    bf = {f["index"]: f["height"] for f in base.get("floors", [])}
    for f in edited.get("floors", []):
        if bf.get(f["index"]) != f["height"]:
            prov[f"floor_{f['index']}_height"] = "user_confirmed"
    heights = {f["height"] for f in edited.get("floors", [])}
    if len(heights) == 1 and all(prov.get(f"floor_{f['index']}_height") == "user_confirmed" for f in edited.get("floors", [])):
        prov["floor_height"] = "user_confirmed"
    out["provenance"] = prov
    return out


def confirm_version(db: Session, version: StructureVersion, user: User) -> StructureVersion:
    if version.status == "confirmed":
        return version
    missing = missing_requirements(version.geometry)
    if missing:
        raise bad_request("Some measurements still need designer confirmation before the structure can be confirmed",
                          code="measurements_required", details={"missing": missing})
    version.status = "confirmed"
    version.confirmed_at = utcnow()
    version.confirmed_by = user.id
    sync_version_entities(db, version)
    db.flush()
    return version
