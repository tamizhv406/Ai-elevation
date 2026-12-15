"""Database-backed background job queue (no Redis required).

Claiming is atomic on both PostgreSQL and SQLite: a conditional UPDATE ... WHERE status='queued' only
succeeds for one worker. Run `python -m app.worker` as a separate process in production; in development the
API can run an inline worker thread (RUN_INLINE_WORKER=true).
"""
from __future__ import annotations

import json
import logging
import traceback
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.db.base import utcnow
from app.models import (
    AuthToken,
    BuildingInput,
    BuildingPhotograph,
    BuildingStructure,
    Elevation,
    ElevationVersion,
    FloorPlan,
    GenerationJob,
    Material,
    Project,
    ScaleCalibration,
    StructureAnalysis,
    StructureVersion,
    User,
)
from app.services import structure as structure_svc
from app.services.activity import log_activity, notify
from app.services.analysis.floorplan import analyze_floor_plan, calculate_scale_calibration
from app.services.analysis.model3d import analyze_model
from app.services.analysis.photo import analyze_photo
from app.services.elevation_engine import STYLES, design_fingerprint, generate_batch, verify_design
from app.services.image_provider import ProviderError, ProviderUnavailable, build_prompt, render_concept
from app.services.storage import LocalStorage, get_storage
from app.services.templates_feedback import aggregate_user_feedback

log = logging.getLogger("app.jobs")
MAX_ATTEMPTS = 3
STALE_AFTER = timedelta(minutes=15)


def enqueue(db: Session, *, project_id: str, user_id: str, kind: str, params: dict) -> GenerationJob:
    job = GenerationJob(project_id=project_id, requested_by=user_id, kind=kind, params=params, status="queued")
    db.add(job)
    db.flush()
    return job


def claim_next(db: Session) -> GenerationJob | None:
    for _ in range(5):
        jid = db.scalar(select(GenerationJob.id).where(GenerationJob.status == "queued")
                        .order_by(GenerationJob.created_at).limit(1))
        if not jid:
            return None
        res = db.execute(update(GenerationJob).where(GenerationJob.id == jid, GenerationJob.status == "queued")
                         .values(status="running", started_at=utcnow(), attempts=GenerationJob.attempts + 1))
        db.commit()
        if res.rowcount == 1:
            return db.get(GenerationJob, jid)
    return None


def requeue_stale(db: Session) -> int:
    cutoff = utcnow() - STALE_AFTER
    stale = db.scalars(select(GenerationJob).where(GenerationJob.status == "running", GenerationJob.started_at < cutoff)).all()
    for j in stale:
        if j.attempts >= MAX_ATTEMPTS:
            j.status, j.error, j.finished_at = "failed", "Job timed out repeatedly", utcnow()
        else:
            j.status = "queued"
    db.commit()
    return len(stale)


def purge_expired_tokens(db: Session, *, now: datetime | None = None) -> int:
    """Delete expired AuthToken rows to prevent unbounded table growth."""
    cutoff = now or utcnow()
    res = db.execute(delete(AuthToken).where(AuthToken.expires_at < cutoff))
    db.commit()
    return int(res.rowcount or 0)


def purge_orphaned_blobs(
    db: Session,
    *,
    storage: LocalStorage | None = None,
    soft_delete_grace: timedelta = timedelta(days=7),
    min_age_seconds: float = 300.0,
    now: datetime | None = None,
) -> int:
    """Delete storage files not referenced by any active (or within-grace soft-deleted) DB record."""
    target_storage = storage or get_storage()
    current_time = now or utcnow()
    grace_cutoff = current_time - soft_delete_grace

    def _keep(deleted_at: datetime | None) -> bool:
        return deleted_at is None or deleted_at >= grace_cutoff

    referenced: set[str] = set()

    input_rows = db.execute(
        select(BuildingInput.storage_key, BuildingInput.analysis, BuildingInput.deleted_at, Project.deleted_at)
        .join(Project, Project.id == BuildingInput.project_id)
    ).all()
    for storage_key, analysis, inp_deleted, proj_deleted in input_rows:
        if _keep(inp_deleted) and _keep(proj_deleted):
            if storage_key:
                referenced.add(storage_key)
            if isinstance(analysis, dict):
                overlay_key = analysis.get("overlay_key")
                if isinstance(overlay_key, str) and overlay_key:
                    referenced.add(overlay_key)

    version_rows = db.execute(
        select(ElevationVersion.snapshot_key, ElevationVersion.concept_image_key, Elevation.deleted_at, Project.deleted_at)
        .join(Elevation, Elevation.id == ElevationVersion.elevation_id)
        .join(Project, Project.id == Elevation.project_id)
    ).all()
    for snapshot_key, concept_key, el_deleted, proj_deleted in version_rows:
        if _keep(el_deleted) and _keep(proj_deleted):
            if snapshot_key:
                referenced.add(snapshot_key)
            if concept_key:
                referenced.add(concept_key)

    elevation_rows = db.execute(
        select(Elevation.project_id, Elevation.id, Elevation.deleted_at, Project.deleted_at)
        .join(Project, Project.id == Elevation.project_id)
    ).all()
    for project_id, elevation_id, el_deleted, proj_deleted in elevation_rows:
        if not (_keep(el_deleted) and _keep(proj_deleted)):
            continue
        manifest_key = f"projects/{project_id}/photoreal/{elevation_id}/manifest.json"
        if not target_storage.exists(manifest_key):
            continue
        referenced.add(manifest_key)
        try:
            items = json.loads(target_storage.read_bytes(manifest_key).decode("utf-8"))
        except Exception:  # noqa: BLE001
            items = []
        if isinstance(items, list):
            for item in items:
                if isinstance(item, dict) and isinstance(item.get("id"), str):
                    rid = item["id"]
                    base = f"projects/{project_id}/photoreal/{elevation_id}/{rid}"
                    referenced.add(f"{base}_source.png")
                    referenced.add(f"{base}_photoreal.png")
                    referenced.add(f"{base}_depth.png")
                    referenced.add(f"{base}_normal.png")

    return target_storage.purge_unreferenced(
        referenced,
        min_age_seconds=min_age_seconds,
        now=current_time.timestamp(),
    )


def run_maintenance(
    db: Session,
    *,
    soft_delete_grace: timedelta = timedelta(days=7),
    min_age_seconds: float = 300.0,
) -> dict[str, int]:
    """Run periodic token and storage maintenance."""
    expired_tokens = purge_expired_tokens(db)
    purged_blobs = purge_orphaned_blobs(
        db,
        soft_delete_grace=soft_delete_grace,
        min_age_seconds=min_age_seconds,
    )
    return {"expired_tokens": expired_tokens, "purged_blobs": purged_blobs}


def run_job(db: Session, job: GenerationJob) -> None:
    handlers = {"structure_analysis": _run_analysis, "elevation_batch": _run_elevation_batch, "concept_render": _run_concept}
    try:
        handler = handlers[job.kind]
        job.result = handler(db, job)
        job.status = "succeeded"
        job.progress = 1.0
        job.error = None
    except (ProviderUnavailable, ProviderError, ValueError) as e:
        db.rollback()
        job = db.get(GenerationJob, job.id)
        job.status, job.error = "failed", str(e)
    except Exception as e:  # noqa: BLE001
        db.rollback()
        log.error("Job %s crashed: %s", job.id, traceback.format_exc())
        job = db.get(GenerationJob, job.id)
        job.status, job.error = "failed", f"Internal error: {e.__class__.__name__}"
    job.finished_at = utcnow()
    if job.status == "failed":
        notify(db, job.requested_by, "job_failed", f"{job.kind.replace('_', ' ').title()} failed", job.error or "",
               link=f"/projects/{job.project_id}", project_id=job.project_id)
    db.commit()


def run_pending(db: Session, limit: int = 50) -> int:
    n = 0
    while n < limit:
        job = claim_next(db)
        if not job:
            break
        run_job(db, job)
        n += 1
    return n


# ----------------------------------------------------------------------------------- handlers
def _sync_floor_plan_record(db: Session, inp: BuildingInput, project: Project, floor_index: int, page_number: int,
                            result: dict | None, status: str) -> None:
    fp = inp.floor_plan
    if not fp:
        fp = FloorPlan(building_input_id=inp.id, project_id=project.id)
        db.add(fp)
    f = (result or {}).get("findings") or {}
    px = f.get("plan_pixels") or {}
    fp.page_number = f.get("page_number", page_number)
    fp.total_pages = f.get("total_pages", 1)
    fp.assigned_floor = floor_index
    fp.orientation_deg = int(round(f.get("deskew_angle_deg", 0) or 0))
    fp.image_width = px.get("image_width")
    fp.image_height = px.get("image_height")
    fp.analysis_status = status
    fp.detected_footprint = f.get("footprint")
    fp.detected_walls = f.get("walls")
    fp.detected_openings = f.get("openings")
    fp.detected_dimensions = f.get("detected_dimensions")
    if f.get("wall_iou") is not None or f.get("segmentation_source"):
        fp.confidence_summary = {
            "segmentation_source": f.get("segmentation_source", "opencv_fallback"),
            "wall_iou": f.get("wall_iou"),
            "wall_precision": f.get("wall_precision"),
            "wall_recall": f.get("wall_recall"),
            "needs_review": bool(f.get("segmentation_needs_review")),
        }
    # Preserve existing confirmed calibration if present and recompute scaled footprint on re-analysis
    cal_row = db.scalar(select(ScaleCalibration).where(ScaleCalibration.floor_plan_id == fp.id)
                        .order_by(ScaleCalibration.updated_at.desc()).limit(1)) if fp.id else None
    if cal_row and result:
        try:
            recal = calculate_scale_calibration(
                f, method=cal_row.method, point1=cal_row.point1, point2=cal_row.point2,
                real_distance_m=cal_row.real_distance_m, input_unit=cal_row.input_unit,
                drawing_scale_ratio=cal_row.drawing_scale_ratio,
            )
            result["calibration"] = recal
            fp.scale_status = "calibrated"
        except ValueError:
            fp.scale_status = "uncalibrated"
    elif result and isinstance(result.get("calibration"), dict):
        fp.scale_status = "calibrated"
    else:
        fp.scale_status = f.get("scale_status", "uncalibrated")
    db.flush()


def _sync_photo_record(db: Session, inp: BuildingInput, project: Project, result: dict | None) -> None:
    ph = inp.photograph
    if not ph:
        ph = BuildingPhotograph(building_input_id=inp.id, project_id=project.id)
        db.add(ph)
    f = (result or {}).get("findings") or {}
    sz = f.get("image_size") or {}
    ph.view_direction = inp.view
    ph.resolution_width = sz.get("width")
    ph.resolution_height = sz.get("height")
    ph.perspective_corrected = bool(f.get("perspective_corrected"))
    ph.detected_features = f.get("feature_breakdown") or {
        "openings": len(f.get("openings") or []),
        "pillars": len(f.get("pillars") or []),
        "porches": len(f.get("porches") or []),
        "balconies": len(f.get("balconies") or []),
    }
    db.flush()


def analyze_input(db: Session, inp: BuildingInput, project: Project) -> None:
    storage = get_storage()
    path = storage.path(inp.storage_key)
    overlay_key = storage.new_key(f"projects/{project.id}/analysis", "png")
    overlay = storage.path(overlay_key)
    params = (inp.analysis or {}).get("params", {}) if inp.analysis else {}
    existing_cal = (inp.analysis or {}).get("calibration") if inp.analysis else None
    inp.status = "analyzing"
    try:
        if inp.kind == "floor_plan":
            floor_map = {"basement": 0, "ground_floor": 0, "first_floor": 1, "second_floor": 2, "third_floor": 3}
            floor_index = int(params.get("assigned_floor", floor_map.get(inp.view, 0)))
            page_number = int(params.get("page_number", 1))
            result = analyze_floor_plan(
                path, known_front_width=project.building_width, floor_index=floor_index,
                front_edge=params.get("front_edge", "bottom"), page_number=page_number, overlay_out=overlay,
            )
            if existing_cal:
                result["calibration"] = existing_cal
            _sync_floor_plan_record(db, inp, project, floor_index, page_number, result, "analyzed")
        elif inp.kind == "photo":
            facade = inp.view
            known = project.building_width if facade in ("front", "rear", "front_left_perspective", "front_right_perspective") else project.building_depth
            result = analyze_photo(path, facade=facade, known_facade_width=known, overlay_out=overlay)
            _sync_photo_record(db, inp, project, result)
        elif inp.kind == "model3d":
            result = analyze_model(path, inp.file_format)
            overlay_key = None
        else:
            raise ValueError(f"Unknown input kind {inp.kind}")
        if overlay_key and not overlay.exists():
            overlay_key = None
        result["overlay_key"] = overlay_key
        result["params"] = params
        inp.analysis = result
        inp.status = "analyzed"
        inp.error = None
    except ValueError as e:
        inp.status = "failed"
        inp.error = str(e)
        inp.analysis = {"params": params}
        if inp.kind == "floor_plan":
            _sync_floor_plan_record(db, inp, project, int(params.get("assigned_floor", 0)), int(params.get("page_number", 1)), None, "failed")


def _run_analysis(db: Session, job: GenerationJob) -> dict:
    project = db.get(Project, job.project_id)
    ids = job.params.get("input_ids") or []
    inputs = db.scalars(select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None))).all()
    targets = [i for i in inputs if not ids or i.id in ids]
    for k, inp in enumerate(targets):
        analyze_input(db, inp, project)
        job.progress = (k + 1) / max(1, len(targets)) * 0.8
        db.commit()
    created = None
    structure = structure_svc.get_or_create_structure(db, project)
    has_confirmed = any(v.status == "confirmed" for v in structure.versions)
    if not has_confirmed or job.params.get("rebuild"):
        user = db.get(User, job.requested_by)
        analyzed = [i for i in inputs if i.status == "analyzed"]
        geometry, warnings, meta = structure_svc.build_geometry(project, analyzed)
        # Preserve elements the designer already entered on the current draft.
        cur = structure.current_version
        if cur and cur.status == "draft":
            manual = [o for o in cur.geometry.get("openings", []) if o.get("provenance") == "user_confirmed"]
            if manual:
                geometry["openings"] = structure_svc._drop_overlaps(manual + geometry["openings"])
            for key in ("balconies", "pillars", "porches"):
                manual_items = [x for x in cur.geometry.get(key, []) if x.get("provenance") == "user_confirmed"]
                if manual_items:
                    geometry[key] = manual_items + [x for x in geometry.get(key, []) if x.get("id") not in {m["id"] for m in manual_items}]
            if cur.geometry.get("staircase") and cur.geometry["staircase"].get("provenance") == "user_confirmed":
                geometry["staircase"] = cur.geometry["staircase"]
            if cur.geometry.get("provenance", {}).get("footprint") == "user_confirmed" and cur.geometry.get("footprint_polygon"):
                geometry["footprint_polygon"] = cur.geometry["footprint_polygon"]
                geometry["provenance"]["footprint"] = "user_confirmed"
        notes = "; ".join(dict.fromkeys(warnings)) or None
        if cur and cur.status == "draft" and cur.source in ("analysis", "project_fields"):
            v = structure_svc.refresh_auto_draft(db, cur, geometry, notes=notes, meta=meta)
        else:
            v = structure_svc.create_version(db, structure, geometry, user, source="analysis", notes=notes, meta=meta)
        created = v.id
        if project.status == "draft":
            project.status = "structure_review"
    sa = db.scalar(select(StructureAnalysis).where(StructureAnalysis.project_id == project.id))
    ev = {"inputs_analyzed": len([i for i in inputs if i.status == "analyzed"]), "kinds": [i.kind for i in inputs]}
    if sa:
        sa.status = "completed"
        sa.evidence_summary = ev
    else:
        db.add(StructureAnalysis(project_id=project.id, status="completed", evidence_summary=ev))
    failed = [i.original_filename for i in targets if i.status == "failed"]
    notify(db, job.requested_by, "analysis_complete", "Building analysis complete",
           f"{len(targets) - len(failed)} file(s) analysed" + (f", {len(failed)} failed" if failed else "") + ". Review the structure.",
           link=f"/projects/{project.id}/structure", project_id=project.id)
    return {"analyzed": len(targets) - len(failed), "failed": failed, "structure_version_id": created}


def _run_elevation_batch(db: Session, job: GenerationJob) -> dict:
    p = job.params
    project = db.get(Project, job.project_id)
    sv = db.get(StructureVersion, p["structure_version_id"])
    allow_prelim = bool(p.get("allow_preliminary") and sv and (sv.geometry or {}).get("has_3d_model"))
    if not sv or (sv.status != "confirmed" and not allow_prelim):
        raise ValueError("Elevations can only be generated from a confirmed or preliminary 3D structure version")
    known = set(db.scalars(select(Material.code).where(Material.is_active.is_(True))).all())
    photo_inputs = db.scalars(
        select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.kind == "photo", BuildingInput.deleted_at.is_(None))
    ).all()
    photo_hints = [((pi.analysis or {}).get("findings") or {}) for pi in photo_inputs if pi.status == "analyzed"]
    previous_designs = db.scalars(
        select(ElevationVersion.design)
        .join(Elevation, Elevation.id == ElevationVersion.elevation_id)
        .where(Elevation.project_id == project.id, Elevation.deleted_at.is_(None))
    ).all()
    excluded = {design_fingerprint(design) for design in previous_designs}
    requested_count = int(p.get("count", 6))
    user_feedback = aggregate_user_feedback(db, job.requested_by)
    designs = generate_batch(
        sv.geometry,
        p.get("styles") or ["modern"],
        requested_count,
        p.get("preferences"),
        seed_base=int(p.get("seed_base", 0)),
        photo_hints=photo_hints,
        excluded_fingerprints=excluded,
        feedback=user_feedback,
    )
    if not designs:
        raise ValueError("No new, structurally valid designs are available for this request. Change the style or preferences and try again.")
    ids = []
    for k, d in enumerate(designs):
        verify_design(d, sv.geometry, known)
        label = STYLES[d["style"]]["label"]
        title_suffix = d.get("concept_title") or f"option {chr(65 + k)}"
        e = Elevation(project_id=project.id, structure_version_id=sv.id, generation_job_id=job.id,
                      name=f"{label} — {title_suffix}"[:180], style=d["style"], created_by=job.requested_by)
        db.add(e)
        db.flush()
        v = ElevationVersion(elevation_id=e.id, version_number=1, design=d, change_summary="Generated concept",
                             created_by=job.requested_by)
        db.add(v)
        db.flush()
        e.current_version_id = v.id
        ids.append(e.id)
        job.progress = (k + 1) / len(designs)
        db.flush()
    if project.status in ("draft", "structure_review"):
        project.status = "designing"
    log_activity(db, job.requested_by, "elevations.generated", "project", project.id, project_id=project.id,
                 details={"count": len(ids), "requested_count": requested_count, "styles": p.get("styles")})
    shortfall = requested_count - len(ids)
    detail = f"{shortfall} fewer than requested; no duplicate designs were added." if shortfall else f"New concepts for {project.name}"
    notify(db, job.requested_by, "elevations_ready", f"{len(ids)} unique elevation concepts ready",
           detail, link=f"/projects/{project.id}/elevations", project_id=project.id)
    return {"elevation_ids": ids, "requested_count": requested_count, "generated_count": len(ids), "shortfall": shortfall}


def _run_concept(db: Session, job: GenerationJob) -> dict:
    p = job.params
    v = db.get(ElevationVersion, p["elevation_version_id"])
    if not v or not v.snapshot_key:
        raise ValueError("The design version has no 3D snapshot to render from")
    e = db.get(Elevation, v.elevation_id)
    sv = db.get(StructureVersion, e.structure_version_id)
    names = dict(db.execute(select(Material.code, Material.name)).all())
    prompt, negative = build_prompt(v.design, sv.geometry, names)
    storage = get_storage()
    png = render_concept(storage.read_bytes(v.snapshot_key), prompt, negative)
    key = storage.new_key(f"projects/{e.project_id}/concepts", "png")
    storage.save_bytes(key, png)
    v.concept_image_key = key
    notify(db, job.requested_by, "concept_ready", "AI concept preview ready", e.name,
           link=f"/projects/{e.project_id}/elevations/{e.id}", project_id=e.project_id)
    return {"concept_image_key": key, "prompt": prompt}


def structure_for_project(db: Session, project_id: str) -> BuildingStructure | None:
    return db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project_id))


def storage_path(key: str) -> Path:
    return get_storage().path(key)
