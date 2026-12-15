from __future__ import annotations

import hashlib
import json
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.routes.structures import version_out
from app.core.config import get_settings
from app.core.deps import load_project, require_designer
from app.core.errors import AppError, bad_request, not_found
from app.core.ratelimit import client_ip
from app.db.base import utcnow
from app.db.session import get_db
from app.models import BuildingInput, BuildingPhotograph, FloorPlan, ScaleCalibration, User
from app.schemas.api import (
    CalibrateIn,
    FloorPlanOut,
    FootprintPatchIn,
    InputOut,
    InputPatchIn,
    JobOut,
    PhotoDetectionsPatchIn,
    PhotoDetectionsPatchOut,
    PhotographOut,
    ScaleCalibrationOut,
)
from app.services import structure as structure_svc
from app.services.activity import log_activity
from app.services.analysis.floorplan import calculate_scale_calibration, get_pdf_info, render_pdf_page_png, to_metres
from app.services.analysis.model3d import ModelError, validate_model_bytes
from app.services.analysis.photo import (
    ScaleReference,
    compute_photo_dimensions,
    rerender_overlay_from_file,
)
from app.services.jobs import analyze_input, enqueue
from app.services.storage import get_storage

router = APIRouter(tags=["uploads"])

# kind -> allowed extensions
ALLOWED = {
    "floor_plan": {"pdf", "jpg", "jpeg", "png"},
    "photo": {"jpg", "jpeg", "png"},
    "model3d": {"glb", "gltf", "obj", "stl"},
}
VIEWS = {
    "floor_plan": {"basement", "ground_floor", "first_floor", "second_floor", "third_floor", "roof", "site", "other"},
    "photo": {"front", "left", "right", "rear", "front_left_perspective", "front_right_perspective", "interior", "other"},
    "model3d": {"full_model", "other"},
}
MIME = {"pdf": "application/pdf", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png",
        "glb": "model/gltf-binary", "gltf": "model/gltf+json", "obj": "model/obj", "stl": "model/stl"}
UNSUPPORTED_CAD = {"dwg", "dxf", "ifc", "skp", "rvt", "3ds", "fbx", "max", "blend", "3dm"}


def sniff(ext: str, data: bytes) -> None:
    """Validate file content against its extension (magic bytes / structural parse)."""
    if ext == "pdf" and not data.startswith(b"%PDF-"):
        raise bad_request("File is not a valid PDF", code="invalid_file")
    if ext in ("jpg", "jpeg") and not data.startswith(b"\xff\xd8\xff"):
        raise bad_request("File is not a valid JPEG image", code="invalid_file")
    if ext == "png" and not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise bad_request("File is not a valid PNG image", code="invalid_file")
    if ext in ("jpg", "jpeg", "png"):
        import io

        from PIL import Image, UnidentifiedImageError

        try:
            with Image.open(io.BytesIO(data)) as im:
                im.verify()
                if im.width * im.height > 60_000_000:
                    raise bad_request("Image resolution is too large (max 60 megapixels)", code="invalid_file")
        except (UnidentifiedImageError, OSError, SyntaxError) as e:
            raise bad_request("Image file is corrupt or unreadable", code="invalid_file") from e
    if ext in ("glb", "gltf", "obj", "stl"):
        try:
            validate_model_bytes(ext, data)
        except ModelError as e:
            raise bad_request(f"Invalid 3D model: {e}", code="invalid_file") from e
        except (ValueError, json.JSONDecodeError, KeyError, IndexError, TypeError) as e:
            raise bad_request("Invalid or unsupported 3D model structure", code="invalid_file") from e


def input_out(i: BuildingInput) -> InputOut:
    out = InputOut.model_validate(i)
    if i.floor_plan:
        fp = FloorPlanOut.model_validate(i.floor_plan)
        if i.floor_plan.calibrations:
            latest = max(i.floor_plan.calibrations, key=lambda c: c.updated_at)
            fp.latest_calibration = ScaleCalibrationOut.model_validate(latest)
        out.floor_plan = fp
    if i.photograph:
        out.photograph = PhotographOut.model_validate(i.photograph)
    return out


@router.post("/projects/{project_id}/uploads", response_model=InputOut, status_code=201)
async def upload_input(project_id: str, request: Request, file: UploadFile = File(...),
                       kind: Literal["floor_plan", "photo", "model3d"] = Form(...), view: str = Form("other"),
                       front_edge: Literal["bottom", "top", "left", "right"] = Form("bottom"),
                       page_number: int = Form(1),
                       analyze: bool = Form(True),
                       user: User = Depends(require_designer), db: Session = Depends(get_db)):
    s = get_settings()
    project = load_project(db, project_id, user, edit=True)
    name = (file.filename or "upload").replace("\\", "/").split("/")[-1][:255]
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext in UNSUPPORTED_CAD:
        raise bad_request(f".{ext} files are not supported yet. Export the model as GLB, glTF, OBJ or STL "
                          "(e.g. from Blender, SketchUp or Revit) and upload that instead.", code="unsupported_format")
    if ext not in ALLOWED[kind]:
        raise bad_request(f"Unsupported file type for {kind.replace('_', ' ')}. Allowed: {', '.join(sorted(ALLOWED[kind]))}",
                          code="unsupported_format")
    if view not in VIEWS[kind]:
        raise bad_request(f"Invalid view '{view}' for {kind}", code="invalid_view")
    limit_mb = s.max_image_mb if ext in ("jpg", "jpeg", "png") else s.max_upload_mb
    limit = limit_mb * 1024 * 1024
    chunks, size = [], 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        size += len(chunk)
        if size > limit:
            raise AppError(413, "file_too_large", f"File exceeds the {limit_mb} MB limit")
        chunks.append(chunk)
    data = b"".join(chunks)
    if not data:
        raise bad_request("File is empty", code="invalid_file")
    sniff(ext, data)
    storage = get_storage()
    key = storage.new_key(f"projects/{project.id}/inputs", "jpg" if ext == "jpeg" else ext)
    sha = hashlib.sha256(data).hexdigest()
    storage.save_bytes(key, data)
    inp = BuildingInput(project_id=project.id, uploaded_by=user.id, kind=kind, view=view, original_filename=name,
                        storage_key=key, mime_type=MIME[ext], file_format="jpg" if ext == "jpeg" else ext, size_bytes=size,
                        sha256=sha, status="uploaded", analysis={"params": {"front_edge": front_edge, "page_number": page_number}})
    db.add(inp)
    db.flush()
    if kind == "floor_plan":
        floor_idx = {"basement": 0, "ground_floor": 0, "first_floor": 1, "second_floor": 2, "third_floor": 3}.get(view, 0)
        total_pages = 1
        if ext == "pdf":
            total_pages = get_pdf_info(storage.path(key))["total_pages"]
        db.add(FloorPlan(building_input_id=inp.id, project_id=project.id, page_number=page_number,
                         total_pages=total_pages, assigned_floor=floor_idx))
        db.flush()
    elif kind == "photo":
        db.add(BuildingPhotograph(building_input_id=inp.id, project_id=project.id, view_direction=view, classification_source="user"))
        db.flush()
    if analyze:
        enqueue(db, project_id=project.id, user_id=user.id, kind="structure_analysis", params={"input_ids": [inp.id]})
    log_activity(db, user.id, "input.uploaded", "building_input", inp.id, project_id=project.id,
                 details={"kind": kind, "view": view, "filename": name}, ip=client_ip(request))
    db.commit()
    return input_out(inp)


@router.get("/projects/{project_id}/uploads", response_model=list[InputOut])
def list_inputs(project_id: str, kind: str | None = Query(None), user: User = Depends(require_designer), db: Session = Depends(get_db)):
    project = load_project(db, project_id, user)
    q = select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None))
    if kind:
        q = q.where(BuildingInput.kind == kind)
    return [input_out(i) for i in db.scalars(q.order_by(BuildingInput.created_at.desc())).all()]


def _load_input(db: Session, input_id: str, user: User, edit: bool = False) -> BuildingInput:
    inp = db.get(BuildingInput, input_id)
    if not inp or inp.deleted_at is not None:
        raise not_found("File")
    load_project(db, inp.project_id, user, edit=edit)  # raises 404 if no access
    return inp


@router.get("/uploads/{input_id}/file")
def download_input(input_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    inp = _load_input(db, input_id, user)
    data = get_storage().read_bytes(inp.storage_key)
    disp = "inline" if inp.file_format in ("jpg", "png", "pdf") else "attachment"
    safe = "".join(c for c in inp.original_filename if c.isalnum() or c in "._- ")[:120] or "file"
    return Response(data, media_type=inp.mime_type, headers={
        "Content-Disposition": f'{disp}; filename="{safe}"', "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff"})


@router.get("/uploads/{input_id}/overlay")
def analysis_overlay(input_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    inp = _load_input(db, input_id, user)
    key = (inp.analysis or {}).get("overlay_key")
    if not key or not get_storage().exists(key):
        raise not_found("Overlay")
    return Response(get_storage().read_bytes(key), media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


@router.delete("/uploads/{input_id}", status_code=204)
def delete_input(input_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    inp = _load_input(db, input_id, user, edit=True)
    inp.deleted_at = utcnow()
    log_activity(db, user.id, "input.deleted", "building_input", inp.id, project_id=inp.project_id)
    db.commit()


@router.post("/uploads/{input_id}/reanalyze", response_model=JobOut, status_code=202)
def reanalyze(input_id: str, front_edge: Literal["bottom", "top", "left", "right"] | None = None,
              page_number: int | None = None,
              user: User = Depends(require_designer), db: Session = Depends(get_db)):
    inp = _load_input(db, input_id, user, edit=True)
    p = {**((inp.analysis or {}).get("params") or {})}
    if front_edge:
        p["front_edge"] = front_edge
    if page_number is not None:
        p["page_number"] = max(1, page_number)
    inp.analysis = {**(inp.analysis or {}), "params": p}
    job = enqueue(db, project_id=inp.project_id, user_id=user.id, kind="structure_analysis", params={"input_ids": [inp.id]})
    db.commit()
    return JobOut.model_validate(job)


@router.get("/uploads/{input_id}/pdf-pages")
def pdf_pages(input_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    inp = _load_input(db, input_id, user)
    if inp.file_format != "pdf":
        raise bad_request("PDF page metadata is only available for PDF files", code="not_pdf")
    info = get_pdf_info(get_storage().path(inp.storage_key))
    return {"input_id": inp.id, **info}


@router.get("/uploads/{input_id}/pdf-pages/{page}")
def pdf_page_preview(input_id: str, page: int, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    inp = _load_input(db, input_id, user)
    if inp.file_format != "pdf":
        raise bad_request("Only available for PDF files", code="not_pdf")
    try:
        png, _ = render_pdf_page_png(get_storage().path(inp.storage_key), page_number=page, max_side=1200)
    except ValueError as e:
        raise bad_request(str(e), code="invalid_page") from e
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=300"})


@router.patch("/uploads/{input_id}", response_model=InputOut)
def update_input_metadata(input_id: str, body: InputPatchIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Reclassify photo view direction, reassign floor plan floor/page/front_edge, and optionally re-run analysis."""
    inp = _load_input(db, input_id, user, edit=True)
    project = load_project(db, inp.project_id, user, edit=True)
    if body.view is not None:
        if body.view not in VIEWS[inp.kind]:
            raise bad_request(f"Invalid view '{body.view}' for {inp.kind}", code="invalid_view")
        inp.view = body.view
        if inp.photograph:
            inp.photograph.view_direction = body.view
            inp.photograph.classification_source = "manual_reclassified"
    p = {**((inp.analysis or {}).get("params") or {})}
    if body.front_edge is not None:
        p["front_edge"] = body.front_edge
    if body.page_number is not None:
        p["page_number"] = body.page_number
        if inp.floor_plan:
            inp.floor_plan.page_number = body.page_number
    if body.assigned_floor is not None:
        p["assigned_floor"] = body.assigned_floor
        if inp.floor_plan:
            inp.floor_plan.assigned_floor = body.assigned_floor
    inp.analysis = {**(inp.analysis or {}), "params": p}
    if body.reanalyze:
        analyze_input(db, inp, project)
    db.commit()
    db.refresh(inp)
    return input_out(inp)


@router.post("/floor-plans/{input_id}/calibrate", response_model=InputOut)
def calibrate_floor_plan(input_id: str, body: CalibrateIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Apply Two-Point, Drawing Scale, or OCR-dimension calibration to a floor plan."""
    inp = _load_input(db, input_id, user, edit=True)
    if inp.kind != "floor_plan":
        raise bad_request("Scale calibration is only valid for floor plans", code="not_floor_plan")
    project = load_project(db, inp.project_id, user, edit=True)
    analysis = dict(inp.analysis or {})
    findings = dict(analysis.get("findings") or {})
    real_m = to_metres(body.real_distance, body.input_unit) if body.real_distance is not None else None
    try:
        cal = calculate_scale_calibration(
            findings, method=body.method, point1=body.point1, point2=body.point2,
            real_distance_m=real_m, input_unit=body.input_unit, drawing_scale_ratio=body.drawing_scale_ratio,
        )
    except ValueError as e:
        raise bad_request(str(e), code="calibration_failed") from e

    fp = inp.floor_plan
    if not fp:
        fp = FloorPlan(building_input_id=inp.id, project_id=project.id)
        db.add(fp)
        db.flush()
    cal_row = ScaleCalibration(
        floor_plan_id=fp.id, project_id=project.id, method=cal["method"],
        point1=cal["point1"], point2=cal["point2"], pixel_distance=cal["pixel_distance"],
        real_distance_m=cal["real_distance_m"], input_unit=cal["input_unit"],
        drawing_scale_ratio=cal["drawing_scale_ratio"], page_width_mm=cal["page_width_mm"],
        page_height_mm=cal["page_height_mm"], meters_per_pixel=cal["meters_per_pixel"],
        scaled_width_m=cal["scaled_width_m"], scaled_depth_m=cal["scaled_depth_m"],
        status="calibrated", confirmed_by=user.id,
    )
    db.add(cal_row)
    fp.scale_status = "calibrated"
    analysis["calibration"] = cal
    findings["scale_status"] = "calibrated"
    findings["width"] = {"value": cal["scaled_width_m"], "provenance": "measured", "confidence": 0.9,
                         "note": f"Calibrated ({cal['method']}) at {cal['meters_per_pixel']} m/px"}
    findings["depth"] = {"value": cal["scaled_depth_m"], "provenance": "measured", "confidence": 0.9,
                         "note": f"Calibrated ({cal['method']}) at {cal['meters_per_pixel']} m/px"}
    analysis["findings"] = findings
    inp.analysis = analysis

    if body.apply_to_project:
        project.building_width = cal["scaled_width_m"]
        project.building_depth = cal["scaled_depth_m"]
        all_inputs = list(db.scalars(select(BuildingInput).where(
            BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None), BuildingInput.status == "analyzed",
        )).all())
        st = structure_svc.get_or_create_structure(db, project)
        geom, warns, meta = structure_svc.build_geometry(project, all_inputs)
        if st.current_version and st.current_version.status == "draft" and st.current_version.source in ("analysis", "project_fields"):
            structure_svc.refresh_auto_draft(db, st.current_version, geom, notes="; ".join(dict.fromkeys(warns)) or None, meta=meta)
        elif not st.current_version:
            structure_svc.create_version(db, st, geom, user, source="analysis", notes="; ".join(dict.fromkeys(warns)) or None, meta=meta)
        if project.status == "draft":
            project.status = "structure_review"

    log_activity(db, user.id, "floorplan.calibrated", "building_input", inp.id, project_id=project.id,
                 details={"method": cal["method"], "width_m": cal["scaled_width_m"], "depth_m": cal["scaled_depth_m"]})
    db.commit()
    db.refresh(inp)
    return input_out(inp)


@router.patch("/floor-plans/{input_id}/footprint", response_model=InputOut)
def update_floor_plan_footprint(input_id: str, body: FootprintPatchIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Save designer-edited normalized polygon vertices, courtyard cutouts, or wall segments on a floor plan."""
    inp = _load_input(db, input_id, user, edit=True)
    if inp.kind != "floor_plan":
        raise bad_request("Footprint editing is only valid for floor plans", code="not_floor_plan")
    project = load_project(db, inp.project_id, user, edit=True)
    analysis = dict(inp.analysis or {})
    findings = dict(analysis.get("findings") or {})
    fp_data = dict(findings.get("footprint") or {})
    fp_data["polygon_norm"] = [[round(float(x), 4), round(float(z), 4)] for x, z in body.polygon_norm]
    fp_data["is_rectangular"] = len(body.polygon_norm) == 4
    if body.courtyards_norm is not None:
        fp_data["courtyards_norm"] = [[[round(float(x), 4), round(float(z), 4)] for x, z in hole] for hole in body.courtyards_norm]
    findings["footprint"] = fp_data
    if body.walls is not None:
        findings["walls"] = body.walls
    if isinstance(analysis.get("calibration"), dict):
        cal = dict(analysis["calibration"])
        w_m = float(cal.get("scaled_width_m") or project.building_width or 10.0)
        d_m = float(cal.get("scaled_depth_m") or project.building_depth or 12.0)
        cal["polygon_m"] = [[round(nx * w_m, 3), round(nz * d_m, 3)] for nx, nz in fp_data["polygon_norm"]]
        analysis["calibration"] = cal
    analysis["findings"] = findings
    inp.analysis = analysis
    if inp.floor_plan:
        inp.floor_plan.detected_footprint = fp_data
        if body.walls is not None:
            inp.floor_plan.detected_walls = body.walls
    log_activity(db, user.id, "floorplan.footprint_edited", "building_input", inp.id, project_id=project.id)
    db.commit()
    db.refresh(inp)
    return input_out(inp)


@router.patch("/uploads/{input_id}/photo-detections", response_model=PhotoDetectionsPatchOut)
@router.patch("/uploads/{input_id}/photo-corrections", response_model=PhotoDetectionsPatchOut)
def update_photo_detections(
    input_id: str,
    body: PhotoDetectionsPatchIn,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Persist Tap-to-Fix Photo Overlay adjustments and re-sync 3D draft Structure without re-uploading."""
    inp = _load_input(db, input_id, user, edit=True)
    if inp.kind != "photo":
        raise bad_request("Photo detection editing is only valid for building photographs", code="not_photo")
    project = load_project(db, inp.project_id, user, edit=True)
    norm_facade = "front" if inp.view in ("front_left_perspective", "front_right_perspective", "other", "interior") else inp.view

    analysis = dict(inp.analysis or {})
    findings = dict(analysis.get("findings") or {})
    fbox = body.facade_box.model_dump() if body.facade_box else dict(findings.get("detected_facade_box") or {})
    x0f = float(fbox.get("x0_frac", 0.08))
    y0f = float(fbox.get("y0_frac", 0.1))
    x1f = float(fbox.get("x1_frac", 0.92))
    y1f = float(fbox.get("y1_frac", 0.9))
    span_x = max(0.1, x1f - x0f)
    span_y = max(0.1, y1f - y0f)

    overlay_boxes: list[dict] = []
    openings: list[dict] = []
    balconies: list[dict] = []
    known_w = float(project.building_width) if project.building_width else None
    est_facade_w = known_w or 10.5

    for idx, box in enumerate(body.boxes, start=1):
        prov = "USER_ENTERED" if (box.modified or box.provenance == "USER_ENTERED" or not box.id) else "IMAGE_DERIVED"
        # Assign floor from explicit box.floor or infer from bottom-up normalized vertical position
        inferred_floor = box.floor if box.modified is False and box.floor >= 0 else max(
            0, min(max(0, project.floors - 1), int(((y1f - (box.y + box.h * 0.5)) / span_y) * max(1, project.floors)))
        )
        bid = box.id or f"pb_u_{idx}"
        ob = {
            "id": bid,
            "x": round(box.x, 4),
            "y": round(box.y, 4),
            "w": round(box.w, 4),
            "h": round(box.h, 4),
            "type": box.type,
            "floor": int(inferred_floor),
            "provenance": prov,
            "confidence": round(box.confidence or (0.95 if prov == "USER_ENTERED" else 0.48), 2),
        }
        if box.occluded_inferred and prov != "USER_ENTERED":
            ob["occluded_inferred"] = True
        overlay_boxes.append(ob)

        x_frac = round(max(0.0, min(0.95, (box.x - x0f) / span_x)), 4)
        w_frac = round(max(0.04, min(0.92, box.w / span_x)), 4)
        if box.type == "balcony":
            balconies.append({
                "facade": norm_facade,
                "floor": max(1, int(inferred_floor) or 1),
                "x_frac": x_frac,
                "width_frac": max(0.12, w_frac),
                "depth_m": 1.2,
                "kind": "recessed",
                "provenance": "user_confirmed" if prov == "USER_ENTERED" else "inferred",
                "verification_status": "confirmed" if prov == "USER_ENTERED" else "detected",
                "confidence": ob["confidence"],
            })
        else:
            is_door = box.type == "door"
            height_m = round(2.1 if is_door else max(1.05, min(1.65, (box.h / span_y) * 3.1 * max(1, project.floors))), 2)
            o_item = {
                "facade": norm_facade,
                "floor": int(inferred_floor) if not is_door else 0,
                "type": box.type,
                "subtype": "main_entrance_door" if is_door else ("double_window" if w_frac >= 0.14 else "single_window"),
                "x_frac": x_frac,
                "width_frac": w_frac,
                "sill_m": 0.0 if is_door else 0.9,
                "confidence": ob["confidence"],
                "provenance": "user_confirmed" if prov == "USER_ENTERED" else "inferred",
                "verification_status": "confirmed" if prov == "USER_ENTERED" else "detected",
                "evidence_source": f"photo_{inp.view}",
                "height_known": prov == "USER_ENTERED" or bool(known_w),
                "height_m": height_m if (prov == "USER_ENTERED" or known_w) else round(max(1.2, min(2.2, est_facade_w * 0.12)), 2),
            }
            if not (prov == "USER_ENTERED" or known_w):
                o_item.pop("height_m", None)
                o_item["height_known"] = False
            openings.append(o_item)

    findings["overlay_boxes"] = overlay_boxes
    findings["openings"] = openings
    findings["detected_openings"] = openings
    if balconies:
        findings["balconies"] = balconies
    else:
        findings.pop("balconies", None)
    if body.facade_box:
        img_sz = findings.get("image_size") or {}
        iw = int(img_sz.get("width") or 800)
        ih = int(img_sz.get("height") or 640)
        findings["detected_facade_box"] = {
            "x0": int(x0f * iw),
            "y0": int(y0f * ih),
            "x1": int(x1f * iw),
            "y1": int(y1f * ih),
            "x0_frac": round(x0f, 4),
            "y0_frac": round(y0f, 4),
            "x1_frac": round(x1f, 4),
            "y1_frac": round(y1f, 4),
        }

    floors_est = max(1, len({ob["floor"] for ob in overlay_boxes}) or int((findings.get("floor_count") or {}).get("value") or 1))
    findings["floor_count"] = {
        "value": floors_est,
        "provenance": "user_confirmed" if any(ob["provenance"] == "USER_ENTERED" for ob in overlay_boxes) else "inferred",
        "confidence": 0.85 if any(ob["provenance"] == "USER_ENTERED" for ob in overlay_boxes) else 0.45,
        "note": "Updated from interactive Tap-to-Fix Photo Overlay",
    }

    # Recalculate dimensions cleanly with optional ScaleReference or standard door fallback
    img_sz = findings.get("image_size") or {}
    iw = int(img_sz.get("width") or 800)
    ih = int(img_sz.get("height") or 640)
    facade_px = (
        int(x0f * iw),
        int(y0f * ih),
        max(int(x0f * iw) + 2, int(x1f * iw)),
        max(int(y0f * ih) + 2, int(y1f * ih)),
    )
    door_ob = next((ob for ob in overlay_boxes if ob["type"] == "door"), None)
    door_px = (
        (
            int(door_ob["x"] * iw),
            int(door_ob["y"] * ih),
            max(2, int(door_ob["w"] * iw)),
            max(2, int(door_ob["h"] * ih)),
        )
        if door_ob
        else None
    )
    floor_band_px = float(facade_px[3] - facade_px[1]) / float(floors_est)
    req_ref = (
        ScaleReference(
            kind=body.scale_reference.kind,
            value_m=float(body.scale_reference.value_m),
            source=body.scale_reference.source,
        )
        if body.scale_reference is not None
        else (
            ScaleReference(kind="facade_width", value_m=known_w, source="user")
            if known_w and norm_facade not in ("left", "right")
            else None
        )
    )
    qwarns = [str(w).lower() for w in (findings.get("quality_warnings") or [])]
    has_tilt_or_blur = bool(
        findings.get("perspective_corrected")
        or ("perspective" in inp.view)
        or any("angled" in w or "sharpness" in w or "tilt" in w or "blur" in w for w in qwarns)
    )
    active_ref, px_per_m, dim_payload = compute_photo_dimensions(
        facade_box_px=facade_px,
        floor_count=floors_est,
        door_box_px=door_px,
        floor_band_height_px=floor_band_px,
        reference=req_ref,
        base_confidence=float(findings.get("confidence_score") or 0.55),
        has_tilt_or_blur=has_tilt_or_blur,
    )
    findings["dimensions"] = dim_payload
    analysis["dimensions"] = dim_payload

    if active_ref is not None and active_ref.source == "user" and px_per_m:
        cand = structure_svc.Candidate()
        for existing_key in ("width", "depth", "height", "floor_height"):
            ex = findings.get(existing_key)
            if isinstance(ex, dict) and ex.get("value") is not None:
                cand.offer(
                    existing_key,
                    ex["value"],
                    ex.get("provenance", "inferred"),
                    ex.get("confidence"),
                    inp.id,
                    ex.get("note"),
                )
        if active_ref.kind == "facade_width":
            if norm_facade in ("left", "right"):
                cand.offer("depth", round(active_ref.value_m, 3), "user_confirmed", 1.0, inp.id, "Side width entered in Tap-to-Fix")
            else:
                cand.offer("width", round(active_ref.value_m, 3), "user_confirmed", 1.0, inp.id, "Front width entered in Tap-to-Fix")
        elif active_ref.kind == "building_height":
            cand.offer("height", round(active_ref.value_m, 3), "user_confirmed", 1.0, inp.id, "Total height entered in Tap-to-Fix")
            if dim_payload.get("width_m") and norm_facade not in ("left", "right"):
                cand.offer("width", dim_payload["width_m"], "measured", 0.78, inp.id, "Derived from user height reference")
        elif active_ref.kind == "floor_height":
            cand.offer("floor_height", round(active_ref.value_m, 3), "user_confirmed", 1.0, inp.id, "Floor height entered in Tap-to-Fix")
            if dim_payload.get("width_m") and norm_facade not in ("left", "right"):
                cand.offer("width", dim_payload["width_m"], "measured", 0.78, inp.id, "Derived from user floor height")
            if dim_payload.get("height_m"):
                cand.offer("height", dim_payload["height_m"], "measured", 0.78, inp.id, "Derived from user floor height")
        elif active_ref.kind == "door_height":
            if dim_payload.get("width_m") and norm_facade not in ("left", "right"):
                cand.offer("width", dim_payload["width_m"], "measured", 0.75, inp.id, "Derived from user door height reference")
            if dim_payload.get("height_m"):
                cand.offer("height", dim_payload["height_m"], "measured", 0.75, inp.id, "Derived from user door height reference")
            if dim_payload.get("floor_height_m"):
                cand.offer("floor_height", dim_payload["floor_height_m"], "measured", 0.72, inp.id, "Derived from user door height reference")

        for k in ("width", "depth", "height", "floor_height"):
            got = cand.get(k)
            if got is not None:
                val, prov_k, conf_k, _src_k, note_k = got
                findings[k] = {"value": val, "provenance": prov_k, "confidence": conf_k, "note": note_k}

    analysis["findings"] = findings
    analysis["summary"] = f"{len(openings)} opening(s) & {len(balconies)} balcony bay(s) aligned on the {inp.view} photo overlay."
    inp.analysis = analysis

    if inp.photograph:
        inp.photograph.detected_features = {
            **(inp.photograph.detected_features or {}),
            "overlay_boxes": overlay_boxes,
            "balconies": balconies,
            "dimensions": dim_payload,
        }

    if analysis.get("overlay_key"):
        try:
            storage = get_storage()
            rerender_overlay_from_file(
                storage.path(inp.storage_key),
                (x0f, y0f, x1f, y1f),
                overlay_boxes,
                storage.path(analysis["overlay_key"]),
            )
        except Exception:
            pass

    sv_out = None
    if body.resync_structure:
        all_inputs = list(db.scalars(select(BuildingInput).where(
            BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None), BuildingInput.status == "analyzed",
        )).all())
        st = structure_svc.get_or_create_structure(db, project)
        cur = st.current_version
        geom, warns, meta = structure_svc.build_geometry(project, all_inputs)
        if cur:
            # Preserve manual dims/footprint while letting updated photo detections refresh photo-derived openings
            cg = dict(cur.geometry or {})
            geom = structure_svc.merge_manual_edits(geom, {**cg, "openings": [o for o in (cg.get("openings") or []) if o.get("evidence_source") != f"photo_{inp.view}"]})
        has_dims = bool(geom.get("width_known") and geom.get("depth_known"))
        geom["has_3d_model"] = True
        geom["preliminary"] = not has_dims
        sv = structure_svc.create_version(
            db, st, geom, user, source="analysis",
            notes="; ".join(dict.fromkeys(["Synced from photo overlay", *warns])),
            meta=meta,
        )
        if project.status == "draft":
            project.status = "structure_review"
        sv_out = version_out(db, sv)

    log_activity(db, user.id, "photo.overlay_edited", "building_input", inp.id, project_id=project.id,
                 details={"boxes": len(overlay_boxes), "resynced": body.resync_structure})
    db.commit()
    db.refresh(inp)
    return PhotoDetectionsPatchOut(input=input_out(inp), structure_version=sv_out)
