from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, load_project, require_designer
from app.core.errors import bad_request, not_found
from app.db.session import get_db
from app.models import BuildingInput, BuildingStructure, Elevation, Project, StructureVersion, User
from app.schemas.api import (
    AnalyzeIn,
    JobOut,
    MeasurementOut,
    Rebuild3dIn,
    StructureOut,
    StructureSaveIn,
    StructureValidationOut,
    StructureVersionOut,
)
from app.schemas.geometry import StructureGeometry
from app.services import home_scene as home_scene_svc
from app.services import structure as svc
from app.services.activity import log_activity
from app.services.jobs import enqueue

router = APIRouter(tags=["structures"])


def _build_version_home_scene(db: Session, v: StructureVersion) -> dict | None:
    try:
        st = db.get(BuildingStructure, v.structure_id)
        project = db.get(Project, st.project_id) if st else None
        inputs = (
            list(db.scalars(select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None))).all())
            if project
            else []
        )
        return home_scene_svc.build_home_scene(v.geometry or {}, project=project, version=v, inputs=inputs)
    except Exception:
        return None


def version_out(db: Session, v: StructureVersion) -> StructureVersionOut:
    out = StructureVersionOut.model_validate(v)
    out.measurements = [MeasurementOut.model_validate(m) for m in v.measurements]
    out.missing = svc.missing_requirements(v.geometry) if v.status == "draft" else []
    out.elevation_count = db.scalar(select(func.count()).select_from(Elevation).where(
        Elevation.structure_version_id == v.id, Elevation.deleted_at.is_(None))) or 0
    if v.validation:
        out.validation = StructureValidationOut.model_validate(v.validation)
    out.home_scene = _build_version_home_scene(db, v)
    return out


def _structure(db: Session, project: Project) -> BuildingStructure | None:
    return db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project.id))


def latest_confirmed(db: Session, st: BuildingStructure | None) -> StructureVersion | None:
    if not st:
        return None
    return db.scalar(select(StructureVersion).where(StructureVersion.structure_id == st.id, StructureVersion.status == "confirmed")
                     .order_by(StructureVersion.version_number.desc()).limit(1))


@router.get("/projects/{project_id}/structure", response_model=StructureOut)
def get_structure(project_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    project = load_project(db, project_id, user)
    st = _structure(db, project)
    lc = latest_confirmed(db, st)
    if user.role_name == "customer":
        # Customers see only the confirmed structure.
        return StructureOut(project_id=project.id, current=version_out(db, lc) if lc else None, versions=[],
                            latest_confirmed_id=lc.id if lc else None)
    versions = [{"id": v.id, "version_number": v.version_number, "status": v.status, "source": v.source,
                 "created_at": v.created_at, "confirmed_at": v.confirmed_at} for v in (st.versions if st else [])]
    cur = st.current_version if st else None
    return StructureOut(project_id=project.id, current=version_out(db, cur) if cur else None, versions=versions[::-1],
                        latest_confirmed_id=lc.id if lc else None)


@router.get("/structure-versions/{version_id}", response_model=StructureVersionOut)
def get_version(version_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    v = db.get(StructureVersion, version_id)
    if not v:
        raise not_found("Structure version")
    st = db.get(BuildingStructure, v.structure_id)
    load_project(db, st.project_id, user)
    if user.role_name == "customer" and v.status != "confirmed":
        raise not_found("Structure version")
    return version_out(db, v)


@router.post("/projects/{project_id}/structure/analyze", response_model=JobOut, status_code=202)
def analyze(project_id: str, body: AnalyzeIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Queue analysis of uploaded inputs. With `rebuild`, a new *draft* is built even if a confirmed version exists;
    confirmed versions are never changed."""
    project = load_project(db, project_id, user, edit=True)
    job = enqueue(db, project_id=project.id, user_id=user.id, kind="structure_analysis",
                  params={"input_ids": body.input_ids or [], "rebuild": body.rebuild})
    db.commit()
    return JobOut.model_validate(job)


@router.post("/projects/{project_id}/structure/from-project", response_model=StructureVersionOut, status_code=201)
def create_from_project(project_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Start a draft structure from the project's entered dimensions plus any analysed inputs (synchronous)."""
    project = load_project(db, project_id, user, edit=True)
    inputs = db.scalars(select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None),
                                                    BuildingInput.status == "analyzed")).all()
    geometry, warnings, meta = svc.build_geometry(project, list(inputs))
    st = svc.get_or_create_structure(db, project)
    v = svc.create_version(db, st, geometry, user, source="project_fields", notes="; ".join(dict.fromkeys(warnings)) or None, meta=meta)
    if project.status == "draft":
        project.status = "structure_review"
    log_activity(db, user.id, "structure.draft_created", "structure_version", v.id, project_id=project.id)
    db.commit()
    return version_out(db, v)


@router.post("/projects/{project_id}/structure/versions", response_model=StructureVersionOut, status_code=201)
def save_version(project_id: str, body: StructureSaveIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Save the designer's reviewed geometry as a new version (optionally confirming it)."""
    project = load_project(db, project_id, user, edit=True)
    st = svc.get_or_create_structure(db, project)
    base = st.current_version.geometry if st.current_version else {}
    geometry = svc.apply_designer_edit(base, body.geometry) if base else body.geometry
    try:
        StructureGeometry.model_validate(geometry)
    except ValidationError as e:
        raise bad_request("The structure geometry is invalid", code="invalid_geometry",
                          details={"errors": [f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in e.errors()][:20]}) from e
    v = svc.create_version(db, st, geometry, user, source="manual", notes=body.notes)
    if body.confirm:
        svc.confirm_version(db, v, user)
    log_activity(db, user.id, "structure.confirmed" if body.confirm else "structure.saved", "structure_version", v.id,
                 project_id=project.id, details={"version": v.version_number})
    db.commit()
    return version_out(db, v)


@router.post("/structure-versions/{version_id}/confirm", response_model=StructureVersionOut)
def confirm(version_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    v = db.get(StructureVersion, version_id)
    if not v:
        raise not_found("Structure version")
    st = db.get(BuildingStructure, v.structure_id)
    project = load_project(db, st.project_id, user, edit=True)
    svc.confirm_version(db, v, user)
    log_activity(db, user.id, "structure.confirmed", "structure_version", v.id, project_id=project.id,
                 details={"version": v.version_number})
    db.commit()
    return version_out(db, v)


@router.post("/projects/{project_id}/structure/rebuild-3d", response_model=StructureVersionOut, status_code=201)
def rebuild_3d_model(project_id: str, body: Rebuild3dIn | None = None, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Validate structure inputs, optionally require explicit preliminary acceptance if dims missing, and build 3D geometry."""
    opts = body or Rebuild3dIn()
    project = load_project(db, project_id, user, edit=True)
    all_inputs = list(db.scalars(select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None))).all())
    analyzed = [i for i in all_inputs if i.status == "analyzed"]
    st = svc.get_or_create_structure(db, project)
    cur = st.current_version

    geometry, warnings, meta = svc.build_geometry(project, analyzed)
    if opts.preserve_manual_edits and cur:
        cg = cur.geometry or {}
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

    has_dims = bool(geometry.get("width_known") and geometry.get("depth_known"))
    if not has_dims and not opts.accept_preliminary:
        missing = []
        if not geometry.get("width_known"):
            missing.append("Front building width")
        if not geometry.get("depth_known"):
            missing.append("Building depth")
        raise bad_request(
            f"Cannot build a dimensionally scaled 3D model without {', '.join(missing)}. "
            "Enter dimensions, calibrate a floor plan, or explicitly accept preliminary estimates.",
            code="incomplete_dimensions",
            details={"missing": missing, "can_accept_preliminary": True},
        )

    geometry["has_3d_model"] = True
    geometry["preliminary"] = not has_dims
    v = svc.create_version(db, st, geometry, user, source="analysis", notes="; ".join(dict.fromkeys(warnings)) or None, meta=meta)
    if project.status == "draft":
        project.status = "structure_review"
    log_activity(db, user.id, "structure.rebuilt_3d", "structure_version", v.id, project_id=project.id,
                 details={"version": v.version_number, "preliminary": geometry["preliminary"]})
    db.commit()
    return version_out(db, v)


@router.post("/projects/{project_id}/structure/restore/{version_id}", response_model=StructureVersionOut, status_code=201)
def restore_structure_version(project_id: str, version_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Restore an earlier structure version as a new non-destructive draft version."""
    project = load_project(db, project_id, user, edit=True)
    st = _structure(db, project)
    src = db.get(StructureVersion, version_id)
    if not st or not src or src.structure_id != st.id:
        raise not_found("Structure version")
    restored = svc.create_version(
        db, st, dict(src.geometry), user, source="manual",
        notes=f"Restored from v{src.version_number}",
    )
    log_activity(db, user.id, "structure.restored", "structure_version", restored.id,
                 project_id=project.id, details={"from_version": src.version_number, "to_version": restored.version_number})
    db.commit()
    return version_out(db, restored)


@router.get("/structure-versions/{version_id}/validation", response_model=StructureValidationOut)
def get_validation(version_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    v = db.get(StructureVersion, version_id)
    if not v:
        raise not_found("Structure version")
    st = db.get(BuildingStructure, v.structure_id)
    load_project(db, st.project_id, user)
    inputs = list(db.scalars(select(BuildingInput).where(BuildingInput.project_id == st.project_id, BuildingInput.deleted_at.is_(None))).all())
    return StructureValidationOut.model_validate(svc.evaluate_validation(v.geometry, inputs))


@router.get("/structure-versions/{version_id}/home-scene")
def get_home_scene(version_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Return canonical validated HomeScene JSON v1.0 for a structure version."""
    v = db.get(StructureVersion, version_id)
    if not v:
        raise not_found("Structure version")
    st = db.get(BuildingStructure, v.structure_id)
    project = load_project(db, st.project_id, user)
    if user.role_name == "customer" and v.status != "confirmed":
        raise not_found("Structure version")
    inputs = list(db.scalars(select(BuildingInput).where(BuildingInput.project_id == st.project_id, BuildingInput.deleted_at.is_(None))).all())
    return home_scene_svc.build_home_scene(v.geometry or {}, project=project, version=v, inputs=inputs)


@router.post("/projects/{project_id}/structure/suggest-openings")
def suggest(project_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Return a typical opening layout for the current geometry. Not saved; marked `inferred` for review."""
    project = load_project(db, project_id, user, edit=True)
    st = _structure(db, project)
    if not st or not st.current_version:
        raise bad_request("Create a structure draft first", code="no_structure")
    return {"openings": svc.suggest_openings(st.current_version.geometry),
            "note": "Suggested typical layout. Positions are not derived from your inputs; adjust to match the real building."}
