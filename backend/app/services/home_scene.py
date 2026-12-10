"""Service mapping confirmed/draft StructureGeometry + R2.1 FloorPlan outputs into HomeScene JSON (R2.2)."""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from app.models import BuildingInput, Project, StructureVersion
from app.schemas.home_scene import (
    HOMESCENE_SCHEMA_VERSION,
    HomeScene,
    MeasuredValue,
    MeasurementSource,
)


def _map_source(
    provenance: str | None,
    source_type: str | None = None,
    *,
    has_floor_plan: bool = False,
) -> MeasurementSource:
    if provenance == "user_confirmed":
        return "DESIGNER_CONFIRMED"
    if provenance in ("measured", "model_import") or source_type in ("measured", "user_entered"):
        return "USER_ENTERED" if source_type == "user_entered" or provenance == "measured" else "IMAGE_DERIVED"
    if source_type in ("floor_plan", "drawing") or has_floor_plan:
        return "IMAGE_DERIVED"
    return "AI_INFERRED"


def _status_from_provenance(provenance: str | None, known: bool = True) -> str:
    if not known:
        return "unknown"
    if provenance in ("user_confirmed", "measured", "model_import"):
        return "confirmed"
    if provenance == "detected":
        return "detected"
    return "needs_review" if provenance == "inferred" else "inferred"


def _polygon_area_m2(pts: list[list[float] | tuple[float, float]]) -> float:
    if len(pts) < 3:
        return 0.0
    a = 0.0
    for i in range(len(pts)):
        x1, y1 = float(pts[i][0]), float(pts[i][1])
        x2, y2 = float(pts[(i + 1) % len(pts)][0]), float(pts[(i + 1) % len(pts)][1])
        a += x1 * y2 - x2 * y1
    return round(abs(a) * 0.5, 3)


def _rect_poly(w: float, d: float) -> list[tuple[float, float]]:
    return [(0.0, d), (w, d), (w, 0.0), (0.0, 0.0)]


def _ensure_unique_id(prefix: str, candidate: str | None, seen: set[str]) -> str:
    base = candidate or prefix
    out = base
    n = 1
    while out in seen:
        n += 1
        out = f"{base}_{n}"
    seen.add(out)
    return out


def build_home_scene(
    geometry: dict[str, Any],
    *,
    project: Project | None = None,
    version: StructureVersion | None = None,
    inputs: list[BuildingInput] | None = None,
    design: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build and validate canonical HomeScene JSON v1.0 from structure geometry + R2.1 inputs."""
    seen_ids: set[str] = set()
    prov: dict[str, str] = dict(geometry.get("provenance") or {})
    dim_meta: dict[str, dict[str, Any]] = dict(geometry.get("dimension_meta") or {})
    inputs_list = list(inputs or [])
    floor_plans = [i for i in inputs_list if i.kind == "floor_plan" and i.status == "analyzed"]
    has_fp = len(floor_plans) > 0

    w_known = geometry.get("width_known", True) is not False
    d_known = geometry.get("depth_known", True) is not False
    raw_w = geometry.get("width")
    raw_d = geometry.get("depth")
    w = float(raw_w) if raw_w else 0.0
    d = float(raw_d) if raw_d else 0.0
    wt = float(geometry.get("wall_thickness") or 0.23)
    plinth = float(geometry.get("plinth_height") if geometry.get("plinth_height") is not None else 0.45)

    w_meta = dim_meta.get("width") or {}
    d_meta = dim_meta.get("depth") or {}
    w_prov = prov.get("width")
    d_prov = prov.get("depth")

    width_mv = MeasuredValue(
        value=round(w, 4) if (w_known and raw_w is not None) else None,
        unit="m",
        source=_map_source(w_prov, w_meta.get("source_type"), has_floor_plan=has_fp),
        confidence=None if not w_known else (1.0 if w_prov == "user_confirmed" else 0.72),
        verification_status=_status_from_provenance(w_prov, w_known),
        note=None if w_known else "Width missing or awaiting manual entry / floor plan calibration",
    ).model_dump()

    depth_mv = MeasuredValue(
        value=round(d, 4) if (d_known and raw_d is not None) else None,
        unit="m",
        source=_map_source(d_prov, d_meta.get("source_type"), has_floor_plan=has_fp),
        confidence=None if not d_known else (1.0 if d_prov == "user_confirmed" else 0.68),
        verification_status=_status_from_provenance(d_prov, d_known),
        note=None if d_known else "Depth missing or awaiting manual entry / floor plan calibration",
    ).model_dump()

    floors_in: list[dict[str, Any]] = list(geometry.get("floors") or [{"index": 0, "height": 3.0, "label": "Ground Floor"}])
    openings_in: list[dict[str, Any]] = list(geometry.get("openings") or [])
    walls_in: list[dict[str, Any]] = list(geometry.get("walls") or [])
    balconies_in: list[dict[str, Any]] = list(geometry.get("balconies") or [])
    pillars_in: list[dict[str, Any]] = list(geometry.get("pillars") or [])
    porches_in: list[dict[str, Any]] = list(geometry.get("porches") or [])

    outer_poly_raw = geometry.get("footprint_polygon") or (_rect_poly(w, d) if w >= 2 and d >= 2 else _rect_poly(6.0, 6.0))
    outer_poly = [(round(float(px), 4), round(float(pz), 4)) for px, pz in outer_poly_raw]
    holes_poly = [[(round(float(px), 4), round(float(pz), 4)) for px, pz in c] for c in (geometry.get("courtyards") or []) if len(c) >= 3]
    is_rect = len(outer_poly) == 4 and not holes_poly and all(
        (abs(px) < 0.05 or abs(px - w) < 0.05) and (abs(pz) < 0.05 or abs(pz - d) < 0.05)
        for px, pz in outer_poly
    ) if w >= 2 and d >= 2 else False

    area_m2 = _polygon_area_m2(outer_poly) - sum(_polygon_area_m2(h) for h in holes_poly)
    area_m2 = round(max(0.0, area_m2), 3)

    foundation_id = _ensure_unique_id("foundation_0", None, seen_ids)
    foundation = {
        "id": foundation_id,
        "plinth_height": MeasuredValue(
            value=round(plinth, 4),
            unit="m",
            source=_map_source(prov.get("plinth_height"), (dim_meta.get("plinth_height") or {}).get("source_type"), has_floor_plan=has_fp),
            verification_status=_status_from_provenance(prov.get("plinth_height"), True),
        ).model_dump(),
        "footing_depth_m": 0.3,
        "material_code": "concrete_exposed",
    }

    floors_out: list[dict[str, Any]] = []
    slabs_out: list[dict[str, Any]] = []
    beams_out: list[dict[str, Any]] = []
    floor_id_by_idx: dict[int, str] = {}
    cur_elev = plinth
    constructed_count = 0

    for fl in floors_in:
        f_idx = int(fl.get("index", 0))
        fh = float(fl.get("height", 3.0))
        fl_id = _ensure_unique_id(f"floor_{f_idx}", None, seen_ids)
        floor_id_by_idx[f_idx] = fl_id

        fl_poly_raw = fl.get("footprint_polygon") or outer_poly
        fl_poly = [(round(float(px), 4), round(float(pz), 4)) for px, pz in fl_poly_raw]
        slab_id = _ensure_unique_id(f"slab_{f_idx}", None, seen_ids)
        has_content = (
            f_idx == 0
            or fl.get("plan_verified", True) is not False
            or bool(fl.get("footprint_polygon"))
            or any(int(o.get("floor", 0)) == f_idx for o in openings_in)
            or any(int(wl.get("floor", 0)) == f_idx for wl in walls_in)
            or any(int(b.get("floor", 1)) == f_idx for b in balconies_in)
        )
        if has_content:
            constructed_count += 1

        slabs_out.append({
            "id": slab_id,
            "floor_id": fl_id,
            "floor_index": f_idx,
            "elevation_m": round(cur_elev, 4),
            "thickness_m": 0.15,
            "polygon": fl_poly,
            "holes": holes_poly,
            "material_code": "concrete_exposed",
        })

        # Perimeter structural tie-beams along each floor polygon edge (at ceiling soffit)
        beam_elev = round(cur_elev + fh - 0.25, 4)
        for ei in range(len(fl_poly)):
            a = fl_poly[ei]
            b = fl_poly[(ei + 1) % len(fl_poly)]
            if ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 < 0.2:
                continue
            beams_out.append({
                "id": _ensure_unique_id(f"beam_{f_idx}_{ei + 1}", None, seen_ids),
                "floor_id": fl_id,
                "floor_index": f_idx,
                "kind": "perimeter_tie",
                "start": a,
                "end": b,
                "elevation_m": beam_elev,
                "width_m": round(wt, 3),
                "depth_m": 0.25,
                "material_code": "concrete_exposed",
            })

        f_prov = prov.get(f"floor_{f_idx}_height") or prov.get("floor_height")
        floors_out.append({
            "id": fl_id,
            "index": f_idx,
            "label": fl.get("label") or ("Ground Floor" if f_idx == 0 else f"Floor {f_idx}"),
            "elevation_m": round(cur_elev, 4),
            "height": MeasuredValue(
                value=round(fh, 4),
                unit="m",
                source=_map_source(f_prov, has_floor_plan=has_fp),
                verification_status=_status_from_provenance(f_prov, True),
            ).model_dump(),
            "slab_id": slab_id,
            "footprint_polygon": fl_poly,
            "visible": bool(has_content),
            "plan_verified": bool(fl.get("plan_verified", True)),
            "verification_status": fl.get("verification_status") or _status_from_provenance(f_prov, True),
            "source_input_id": fl.get("source_input_id"),
        })
        cur_elev += fh

    total_h_prov = prov.get("floor_height")
    total_h_mv = MeasuredValue(
        value=round(cur_elev, 4),
        unit="m",
        source=_map_source(total_h_prov, has_floor_plan=has_fp),
        verification_status=_status_from_provenance(total_h_prov, True),
    ).model_dump()

    # Map explicit walls; if none exist on Ground Floor yet, derive canonical perimeter segments from footprint polygon
    walls_out: list[dict[str, Any]] = []
    if walls_in:
        for wseg in walls_in:
            fi = int(wseg.get("floor", 0))
            fl_id = floor_id_by_idx.get(fi, floors_out[0]["id"])
            x1, z1 = float(wseg.get("x1", 0.0)), float(wseg.get("z1", 0.0))
            x2, z2 = float(wseg.get("x2", 0.0)), float(wseg.get("z2", 0.0))
            length_m = max(0.05, round(((x2 - x1) ** 2 + (z2 - z1) ** 2) ** 0.5, 4))
            w_p = wseg.get("provenance")
            fl_h = float(floors_in[fi]["height"]) if fi < len(floors_in) else 3.0
            walls_out.append({
                "id": _ensure_unique_id("wall", wseg.get("id"), seen_ids),
                "floor_id": fl_id,
                "floor_index": fi,
                "kind": wseg.get("kind") or "exterior",
                "start": (round(x1, 4), round(z1, 4)),
                "end": (round(x2, 4), round(z2, 4)),
                "length_m": length_m,
                "thickness": MeasuredValue(
                    value=round(float(wseg.get("thickness") or wt), 4),
                    unit="m",
                    source=_map_source(w_p, has_floor_plan=has_fp),
                    verification_status=wseg.get("verification_status") or _status_from_provenance(w_p, True),
                ).model_dump(),
                "height": MeasuredValue(
                    value=round(float(wseg.get("height") or fl_h), 4),
                    unit="m",
                    source=_map_source(w_p, has_floor_plan=has_fp),
                    verification_status=wseg.get("verification_status") or _status_from_provenance(w_p, True),
                ).model_dump(),
                "source": _map_source(w_p, has_floor_plan=has_fp),
                "confidence": wseg.get("confidence"),
                "verification_status": wseg.get("verification_status") or _status_from_provenance(w_p, True),
                "material_code": "paint_warm_white",
            })
    else:
        fl0 = floors_out[0]
        fh0 = float(floors_in[0].get("height", 3.0))
        for ei in range(len(outer_poly)):
            a = outer_poly[ei]
            b = outer_poly[(ei + 1) % len(outer_poly)]
            length_m = max(0.05, round(((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5, 4))
            fp_src: MeasurementSource = "IMAGE_DERIVED" if has_fp else _map_source(w_prov)
            walls_out.append({
                "id": _ensure_unique_id(f"ext_wall_0_{ei + 1}", None, seen_ids),
                "floor_id": fl0["id"],
                "floor_index": 0,
                "kind": "exterior",
                "start": a,
                "end": b,
                "length_m": length_m,
                "thickness": MeasuredValue(value=round(wt, 4), unit="m", source=fp_src, verification_status="inferred").model_dump(),
                "height": MeasuredValue(value=round(fh0, 4), unit="m", source=fp_src, verification_status="inferred").model_dump(),
                "source": fp_src,
                "verification_status": "inferred",
                "material_code": "paint_warm_white",
            })

    # Map openings honestly (ZERO fabrication if openings_in is empty)
    openings_out: list[dict[str, Any]] = []
    for o in openings_in:
        fi = int(o.get("floor", 0))
        fl_id = floor_id_by_idx.get(fi, floors_out[0]["id"])
        op_p = o.get("provenance")
        h_known = bool(o.get("height_known", True))
        op_src = _map_source(op_p, o.get("evidence_source"), has_floor_plan=has_fp)
        openings_out.append({
            "id": _ensure_unique_id("opening", o.get("id"), seen_ids),
            "floor_id": fl_id,
            "floor_index": fi,
            "wall_id": o.get("wall_id"),
            "facade": o.get("facade", "front"),
            "type": o.get("type", "window"),
            "subtype": o.get("subtype"),
            "x_m": round(float(o.get("x", 0.0)), 4),
            "width": MeasuredValue(
                value=round(float(o.get("width", 1.0)), 4),
                unit="m",
                source=op_src,
                confidence=o.get("confidence"),
                verification_status=o.get("verification_status") or _status_from_provenance(op_p, True),
            ).model_dump(),
            "sill_m": round(float(o.get("sill", 0.0)), 4),
            "height": MeasuredValue(
                value=round(float(o.get("height", 1.2)), 4) if h_known else None,
                unit="m",
                source=op_src if h_known else "AI_INFERRED",
                confidence=o.get("confidence"),
                verification_status=(o.get("verification_status") or _status_from_provenance(op_p, True)) if h_known else "unknown",
                note=None if h_known else "Opening height not readable from 2D floor plan",
            ).model_dump(),
            "height_known": h_known,
            "swing_direction": o.get("swing_direction"),
            "source": op_src,
            "confidence": o.get("confidence"),
            "verification_status": o.get("verification_status") or _status_from_provenance(op_p, True),
        })

    columns_out: list[dict[str, Any]] = []
    for p in pillars_in:
        fi = int(p.get("floor", 0))
        fl_id = floor_id_by_idx.get(fi, floors_out[0]["id"])
        p_prov = p.get("provenance")
        fh = float(floors_in[fi]["height"]) if fi < len(floors_in) else 3.0
        columns_out.append({
            "id": _ensure_unique_id("col", p.get("id"), seen_ids),
            "floor_id": fl_id,
            "floor_index": fi,
            "facade": p.get("facade", "front"),
            "x_m": round(float(p.get("x", 0.0)), 4),
            "offset_m": round(float(p.get("offset", 0.0)), 4),
            "width_m": round(float(p.get("width", 0.35)), 4),
            "depth_m": round(float(p.get("depth", 0.35)), 4),
            "height_m": round(float(p.get("height") or fh), 4),
            "style": p.get("style", "square"),
            "align_floors": bool(p.get("align_floors", False)),
            "source": _map_source(p_prov, has_floor_plan=has_fp),
            "verification_status": p.get("verification_status") or _status_from_provenance(p_prov, True),
        })

    staircases_out: list[dict[str, Any]] = []
    sc = geometry.get("staircase")
    if isinstance(sc, dict):
        sc_prov = sc.get("provenance")
        staircases_out.append({
            "id": _ensure_unique_id("staircase_0", None, seen_ids),
            "position": sc.get("position", "rear_left"),
            "shape": sc.get("shape", "straight"),
            "width_m": round(float(sc.get("width", 1.2)), 4),
            "depth_m": round(float(sc.get("depth", 3.0)), 4),
            "x_m": sc.get("x"),
            "z_m": sc.get("z"),
            "external": bool(sc.get("external", False)),
            "has_headroom": bool(sc.get("has_headroom", True)),
            "source": _map_source(sc_prov, has_floor_plan=has_fp),
            "verification_status": sc.get("verification_status") or _status_from_provenance(sc_prov, True),
        })

    balconies_out: list[dict[str, Any]] = []
    for b in balconies_in:
        fi = int(b.get("floor", 1))
        fl_id = floor_id_by_idx.get(fi, floors_out[-1]["id"])
        b_prov = b.get("provenance")
        balconies_out.append({
            "id": _ensure_unique_id("balcony", b.get("id"), seen_ids),
            "floor_id": fl_id,
            "floor_index": max(1, fi),
            "facade": b.get("facade", "front"),
            "x_m": round(float(b.get("x", 0.0)), 4),
            "width_m": round(float(b.get("width", 2.0)), 4),
            "depth_m": round(float(b.get("depth", 1.2)), 4),
            "kind": b.get("kind", "projected"),
            "has_supports": bool(b.get("has_supports", False)),
            "source": _map_source(b_prov, has_floor_plan=has_fp),
            "verification_status": b.get("verification_status") or _status_from_provenance(b_prov, True),
        })

    porches_out: list[dict[str, Any]] = []
    for pr in porches_in:
        pr_prov = pr.get("provenance")
        porches_out.append({
            "id": _ensure_unique_id("porch", pr.get("id"), seen_ids),
            "facade": pr.get("facade", "front"),
            "x_m": round(float(pr.get("x", 0.0)), 4),
            "width_m": round(float(pr.get("width", 2.0)), 4),
            "depth_m": round(float(pr.get("depth", 1.8)), 4),
            "height_m": pr.get("height"),
            "roof_type": pr.get("roof_type", "flat"),
            "pillar_count": int(pr.get("pillar_count", 2)),
            "has_steps": bool(pr.get("has_steps", True)),
            "source": _map_source(pr_prov, has_floor_plan=has_fp),
            "verification_status": pr.get("verification_status") or _status_from_provenance(pr_prov, True),
        })

    roof_in = dict(geometry.get("roof") or {})
    parapet_h = float(roof_in.get("parapet_height", 1.0))
    roof_id = _ensure_unique_id("roof_0", None, seen_ids)
    roof_out = {
        "id": roof_id,
        "type": roof_in.get("type", "flat"),
        "pitch_deg": round(float(roof_in.get("pitch_deg", 25.0)), 2),
        "overhang_m": round(float(roof_in.get("overhang", 0.3)), 3),
        "parapet_height_m": round(parapet_h, 3),
        "elevation_m": round(cur_elev, 4),
        "material_code": "roof_slate_grey",
    }

    parapets_out: list[dict[str, Any]] = []
    if roof_out["type"] == "flat" and parapet_h > 0:
        for fac in ("front", "rear", "left", "right"):
            parapets_out.append({
                "id": _ensure_unique_id(f"parapet_{fac}", None, seen_ids),
                "facade": fac,
                "height_m": round(parapet_h, 3),
                "thickness_m": 0.15,
                "material_code": "paint_warm_white",
            })

    # Extract R2.1 FloorPlan / analysis summary cleanly
    r21_block: dict[str, Any] | None = None
    if floor_plans:
        primary_fp_in = floor_plans[0]
        findings = ((primary_fp_in.analysis or {}).get("findings") or {})
        fp_meta = primary_fp_in.floor_plan
        conf_summary = dict((fp_meta.confidence_summary if fp_meta else None) or {})
        r21_block = {
            "segmentation_source": findings.get("segmentation_source") or conf_summary.get("segmentation_source"),
            "wall_iou": findings.get("wall_iou") if findings.get("wall_iou") is not None else conf_summary.get("wall_iou"),
            "wall_precision": findings.get("wall_precision") if findings.get("wall_precision") is not None else conf_summary.get("wall_precision"),
            "wall_recall": findings.get("wall_recall") if findings.get("wall_recall") is not None else conf_summary.get("wall_recall"),
            "orientation_deg": int(fp_meta.orientation_deg) if fp_meta else int(round(float(findings.get("deskew_angle_deg") or 0))),
            "confidence_summary": conf_summary,
            "polygon_counts": dict(findings.get("segmentation_polygon_counts") or {}),
            "warnings": list((primary_fp_in.analysis or {}).get("warnings") or []),
        }

    structural_ids = (
        [foundation_id, roof_id]
        + [s["id"] for s in slabs_out]
        + [wl["id"] for wl in walls_out]
        + [c["id"] for c in columns_out]
        + [bm["id"] for bm in beams_out]
        + [st["id"] for st in staircases_out]
        + [bl["id"] for bl in balconies_out]
        + [p["id"] for p in porches_out]
        + [pr["id"] for pr in parapets_out]
    )
    decoration_ids = (
        [
            str(el["id"])
            for el in (design.get("elements") or [])
            if el.get("visible", True) is not False and el.get("id")
        ]
        if design
        else []
    )

    site_w = geometry.get("site_width")
    site_d = geometry.get("site_depth")
    site_w_mv = MeasuredValue(
        value=round(float(site_w), 4), unit="m",
        source=_map_source(prov.get("site_width"), has_floor_plan=has_fp),
        verification_status=_status_from_provenance(prov.get("site_width"), bool(geometry.get("site_width_known"))),
    ).model_dump() if site_w else None
    site_d_mv = MeasuredValue(
        value=round(float(site_d), 4), unit="m",
        source=_map_source(prov.get("site_depth"), has_floor_plan=has_fp),
        verification_status=_status_from_provenance(prov.get("site_depth"), bool(geometry.get("site_depth_known"))),
    ).model_dump() if site_d else None

    payload: dict[str, Any] = {
        "schema_version": HOMESCENE_SCHEMA_VERSION,
        "units": "m",
        "project": {
            "project_id": project.id if project else None,
            "project_name": project.name if project else "",
            "structure_version_id": version.id if version else None,
            "version_number": version.version_number if version else None,
            "status": version.status if version else "draft",
            "building_type": project.building_type if project else "residential",
            "generated_at": datetime.now(UTC).isoformat(),
        },
        "building": {
            "floor_count": len(floors_out),
            "constructed_floor_count": max(1, constructed_count),
            "width": width_mv,
            "depth": depth_mv,
            "total_height": total_h_mv,
            "site_width": site_w_mv,
            "site_depth": site_d_mv,
            "wall_thickness": MeasuredValue(
                value=round(wt, 4), unit="m",
                source=_map_source(prov.get("wall_thickness"), has_floor_plan=has_fp),
                verification_status=_status_from_provenance(prov.get("wall_thickness"), True),
            ).model_dump(),
            "footprint_area_m2": area_m2,
            "scale_calibrated": bool(geometry.get("scale_calibrated", False)),
            "preliminary": bool(geometry.get("preliminary", False)),
            "has_3d_model": bool(geometry.get("has_3d_model", True)),
            "validation_status": geometry.get("validation_status", "needs_review"),
        },
        "footprint": {
            "outer_polygon": outer_poly,
            "holes": holes_poly,
            "is_rectangular": is_rect,
            "verification_status": _status_from_provenance(prov.get("footprint"), True),
            "source": _map_source(prov.get("footprint"), has_floor_plan=has_fp),
        },
        "foundation": foundation,
        "floors": floors_out,
        "walls": walls_out,
        "openings": openings_out,
        "columns": columns_out,
        "beams": beams_out,
        "slabs": slabs_out,
        "staircases": staircases_out,
        "balconies": balconies_out,
        "porches": porches_out,
        "roof": roof_out,
        "parapets": parapets_out,
        "materials": [
            {"code": "concrete_exposed", "role": "foundation_slab_beam", "color_hex": "#b7b3ab"},
            {"code": "paint_warm_white", "role": "walls_exterior_interior", "color_hex": "#f2efe9"},
            {"code": "paint_cool_grey", "role": "trim_slab_edge", "color_hex": "#d4d6d8"},
            {"code": "metal_black_ms", "role": "frames_railing", "color_hex": "#2f3338"},
            {"code": "glass_clear", "role": "glazing", "color_hex": "#a8c6d8"},
            {"code": "wood_teak", "role": "doors", "color_hex": "#8c5b3a"},
            {"code": "roof_slate_grey", "role": "roof", "color_hex": "#545961"},
        ],
        "groups": {
            "structural_ids": structural_ids,
            "opening_ids": [o["id"] for o in openings_out],
            "decoration_ids": decoration_ids,
        },
        "elevation_design": design,
        "r21_analysis": r21_block,
    }
    return HomeScene.model_validate(payload).model_dump()
