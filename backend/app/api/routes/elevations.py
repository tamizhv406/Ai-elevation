from __future__ import annotations

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import Response
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.routes.structures import latest_confirmed
from app.api.serializers import elevation_out, elevations_out, version_out
from app.core.deps import get_current_user, load_elevation, load_project, require_designer
from app.core.errors import AppError, bad_request, not_found
from app.db.base import utcnow
from app.db.session import get_db
from app.models import (
    ROLE_CUSTOMER,
    BuildingInput,
    BuildingStructure,
    Comment,
    DesignChange,
    DesignFeedback,
    DesignTemplate,
    Elevation,
    ElevationVersion,
    Favorite,
    Material,
    StructureVersion,
    User,
)
from app.schemas.api import (
    ApplyTemplateOut,
    ApplyZoneIn,
    CopilotParseRequest,
    CopilotParseResponse,
    CopilotRequest,
    CopilotResponse,
    DesignTemplateOut,
    ElevationFeedbackIn,
    ElevationFeedbackOut,
    ElevationOut,
    ElevationPatch,
    ElevationSaveIn,
    ElevationVersionOut,
    FacadeAdvisorRequest,
    FacadeAdvisorResponse,
    GenerateIn,
    JobOut,
    MessageOut,
    MixDesignsIn,
    MixDesignsOut,
    PhotorealRenderOut,
    PhotorealRenderRequest,
    SaveTemplateIn,
    StyleTransferRequest,
    StyleTransferResponse,
    ZoneDefinitionOut,
)
from app.schemas.geometry import ElevationDesign
from app.services import home_scene as home_scene_svc
from app.services.activity import log_activity, notify
from app.services.ai_copilot import resolve_design_intent, run_design_copilot
from app.services.elevation_engine import (
    STYLES,
    DesignViolation,
    design_fingerprint,
    generate_batch,
    recipe_catalog_summary,
    verify_design,
)
from app.services.facade_advisor import run_facade_advisor
from app.services.image_provider import provider_status
from app.services.jobs import enqueue
from app.services.llm_intent import build_allowed_catalog
from app.services.photoreal_renderer import (
    SnapshotValidationError,
    generate_photoreal_render,
    list_photoreal_renders,
    load_photoreal_image,
)
from app.services.storage import get_storage
from app.services.style_transfer import StyleImageValidationError, run_style_transfer
from app.services.templates_feedback import apply_template_to_structure, extract_template_payload
from app.services.usage import check_generation_quota
from app.services.zones import apply_zone_option, find_zone_option, get_zone_catalog, mix_design_zones

router = APIRouter(tags=["elevations"])


@router.get("/elevations/recipe-catalog")
def recipe_catalog(_: User = Depends(get_current_user)):
    """Return the size and variation dimensions of the editable design recipe library."""
    return recipe_catalog_summary()


@router.get("/elevations/styles")
def styles(_: User = Depends(get_current_user)):
    return [{"key": k, "label": v["label"], "treatments": v["treatments"], "default_budget": v["budget"],
             "balcony": v["balcony"]} for k, v in STYLES.items()]


@router.get("/elevations/ai-status")
def ai_status(_: User = Depends(get_current_user)):
    return provider_status()


@router.get("/elevations/zone-options", response_model=list[ZoneDefinitionOut])
def zone_options(_: User = Depends(get_current_user)):
    """Return every supported architectural zone with its curated Indian residential options."""
    return get_zone_catalog()


@router.post("/elevations/mix", response_model=MixDesignsOut, status_code=201)
def mix_elevations(body: MixDesignsIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Mix selected zone elements and finishes from a donor concept into a base concept as a new version."""
    base_e, project = load_elevation(db, body.base_id, user, edit=True)
    donor_e, _ = load_elevation(db, body.donor_id, user)
    if base_e.structure_version_id != donor_e.structure_version_id:
        raise bad_request(
            "Base and donor designs belong to different structure versions; select concepts built on the same structure version.",
            code="structure_version_mismatch",
        )
    if not base_e.current_version or not donor_e.current_version:
        raise bad_request("Both base and donor elevations must have a saved design version.", code="missing_design_version")
    sv = db.get(StructureVersion, base_e.structure_version_id)
    known = set(db.scalars(select(Material.code)).all())
    try:
        merged, dropped = mix_design_zones(
            base_e.current_version.design,
            donor_e.current_version.design,
            sv.geometry,
            list(body.zones),
            facade=body.facade,
            known_materials=known,
        )
    except ValueError as ex:
        raise bad_request(str(ex), code="invalid_mix_request") from ex
    except DesignViolation as ex:
        raise bad_request(str(ex), code="structure_violation") from ex

    summary = f"Mixed {', '.join(z.replace('_', ' ') for z in body.zones)} from “{donor_e.name}”"
    out = _commit_new_version(db, base_e, project, sv, user, merged, summary[:500])
    return {"version": out, "dropped": dropped}


@router.post("/projects/{project_id}/elevations/generate", response_model=JobOut, status_code=202)
def generate(project_id: str, body: GenerateIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    project = load_project(db, project_id, user, edit=True)
    st = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project.id))
    if body.structure_version_id:
        sv = db.get(StructureVersion, body.structure_version_id)
        if not sv or not st or sv.structure_id != st.id:
            raise bad_request("Structure version not found for this project", code="invalid_structure_version")
    else:
        sv = latest_confirmed(db, st) or (st.current_version if body.allow_preliminary and st else None)
    if not sv or (sv.status != "confirmed" and not (body.allow_preliminary and (sv.geometry or {}).get("has_3d_model"))):
        raise AppError(409, "structure_not_confirmed",
                       "Confirm the building structure before generating elevations, so designs match the real building.")
    known = set(db.scalars(select(Material.code).where(Material.is_active.is_(True))).all())
    prefs = body.preferences.model_dump(exclude_none=True)
    pref_codes = set((prefs.get("materials") or {}).values())
    for fz in (prefs.get("facade_zones") or {}).values():
        if isinstance(fz, dict):
            pref_codes |= set(fz.values())
    unknown = {c for c in pref_codes if c not in known}
    if unknown:
        raise bad_request(f"Unknown material codes: {', '.join(sorted(unknown))}", code="unknown_material")
    check_generation_quota(db, user)
    existing = db.scalar(select(func.count()).select_from(Elevation).where(Elevation.project_id == project.id)) or 0
    job = enqueue(db, project_id=project.id, user_id=user.id, kind="elevation_batch",
                  params={"structure_version_id": sv.id, "styles": body.styles, "count": body.count, "preferences": prefs,
                          "seed_base": existing, "allow_preliminary": bool(body.allow_preliminary)})
    log_activity(db, user.id, "elevations.requested", "generation_job", job.id, project_id=project.id,
                 details={"styles": body.styles, "count": body.count})
    db.commit()
    return JobOut.model_validate(job)


@router.get("/projects/{project_id}/elevations", response_model=list[ElevationOut])
def list_elevations(project_id: str, status: str | None = None, favorites: bool = False,
                    user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    project = load_project(db, project_id, user)
    q = select(Elevation).where(Elevation.project_id == project.id, Elevation.deleted_at.is_(None))
    if user.role_name == ROLE_CUSTOMER:
        q = q.where(Elevation.shared_at.is_not(None))
    if status:
        q = q.where(Elevation.status == status)
    if favorites:
        q = q.join(Favorite, (Favorite.elevation_id == Elevation.id) & (Favorite.user_id == user.id))
    return elevations_out(db, db.scalars(q.order_by(Elevation.created_at)).all(), user)


@router.get("/elevations/compare", response_model=list[ElevationOut])
def compare(ids: str = Query(..., description="Comma-separated elevation ids (2-6)"), user: User = Depends(get_current_user),
            db: Session = Depends(get_db)):
    id_list = [i for i in ids.split(",") if i][:6]
    if len(id_list) < 2:
        raise bad_request("Select at least two designs to compare", code="compare_min")
    loaded: list[Elevation] = []
    project_ids = set()
    for i in id_list:
        e, p = load_elevation(db, i, user)
        project_ids.add(p.id)
        loaded.append(e)
    if len(project_ids) > 1:
        raise bad_request("Designs must belong to the same project", code="compare_projects")
    return elevations_out(db, loaded, user)


@router.get("/elevations/{elevation_id}")
def get_elevation(elevation_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    e, project = load_elevation(db, elevation_id, user)
    versions = db.scalars(select(ElevationVersion).where(ElevationVersion.elevation_id == e.id)
                          .order_by(ElevationVersion.version_number.desc())).all()
    changes = db.scalars(select(DesignChange).where(DesignChange.elevation_id == e.id).order_by(DesignChange.created_at.desc())).all()
    sv = db.get(StructureVersion, e.structure_version_id)
    return {
        "elevation": elevation_out(db, e, user),
        "versions": [version_out(v) for v in versions],
        "changes": [{"id": c.id, "from_version_id": c.from_version_id, "to_version_id": c.to_version_id, "summary": c.summary,
                     "diff": c.diff, "created_at": c.created_at} for c in changes],
        "structure": {"id": sv.id, "version_number": sv.version_number, "geometry": sv.geometry, "status": sv.status},
        "project": {"id": project.id, "name": project.name, "allow_customer_downloads": project.allow_customer_downloads},
    }


def _diff(old: dict, new: dict) -> dict:
    zones = {k: {"from": old.get("zones", {}).get(k), "to": v} for k, v in new.get("zones", {}).items()
             if old.get("zones", {}).get(k) != v}
    oe = {e["id"]: e for e in old.get("elements", [])}
    ne = {e["id"]: e for e in new.get("elements", [])}
    return {
        "zones": zones,
        "elements_added": [i for i in ne if i not in oe],
        "elements_removed": [i for i in oe if i not in ne],
        "elements_changed": [i for i in ne if i in oe and ne[i] != oe[i]],
        "other": [
            k
            for k in ("balcony_style", "lighting", "palette", "budget", "facade_zones", "roof_override", "parapet_config")
            if old.get(k) != new.get(k)
        ],
    }


def _commit_new_version(
    db: Session,
    e: Elevation,
    project,
    sv: StructureVersion,
    user: User,
    design: dict,
    change_summary: str,
    resolves_comment_id: str | None = None,
) -> ElevationVersionOut:
    """Persist an immutable ElevationVersion, record DesignChange/activity, and attach HomeScene."""
    cur = e.current_version
    n = (db.scalar(select(func.max(ElevationVersion.version_number)).where(ElevationVersion.elevation_id == e.id)) or 0) + 1
    v = ElevationVersion(elevation_id=e.id, version_number=n, design=design, change_summary=change_summary, created_by=user.id)
    db.add(v)
    db.flush()
    resolved = None
    if resolves_comment_id:
        c = db.get(Comment, resolves_comment_id)
        if c and c.project_id == project.id and c.status == "open":
            c.status, c.resolved_at = "resolved", utcnow()
            resolved = c.id
            notify(db, c.author_id, "modification_done", f"Your requested change to “{e.name}” was made",
                   change_summary, link=f"/projects/{project.id}/elevations/{e.id}", project_id=project.id)
    db.add(DesignChange(elevation_id=e.id, from_version_id=cur.id if cur else None, to_version_id=v.id, changed_by=user.id,
                        summary=change_summary, diff=_diff(cur.design if cur else {}, design), resolves_comment_id=resolved))
    e.current_version_id = v.id
    if e.status in ("changes_requested", "rejected", "approved"):
        # A new version needs a fresh customer decision.
        e.status = "shared" if e.shared_at else "draft"
    e.updated_at = utcnow()
    if e.shared_at and project.customer and project.customer.user_id and project.shared_with_customer_at:
        notify(db, project.customer.user_id, "design_updated", f"“{e.name}” was updated", change_summary,
               link=f"/projects/{project.id}/elevations/{e.id}", project_id=project.id)
    log_activity(db, user.id, "elevation.version_saved", "elevation", e.id, project_id=project.id,
                 details={"version": n, "summary": change_summary})
    db.commit()
    inputs = list(db.scalars(select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None))).all())
    out = version_out(v)
    out.home_scene = home_scene_svc.build_home_scene(sv.geometry or {}, project=project, version=sv, inputs=inputs, design=design)
    return out


@router.post("/elevations/{elevation_id}/versions", response_model=ElevationVersionOut, status_code=201)
def save_version(elevation_id: str, body: ElevationSaveIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    e, project = load_elevation(db, elevation_id, user, edit=True)
    sv = db.get(StructureVersion, e.structure_version_id)
    try:
        design = ElevationDesign.model_validate(body.design).model_dump()
        known = set(db.scalars(select(Material.code)).all())
        verify_design(design, sv.geometry, known)
    except ValidationError as ex:
        raise bad_request("The design is invalid", code="invalid_design",
                          details={"errors": [f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in ex.errors()][:20]}) from ex
    except DesignViolation as ex:
        raise bad_request(str(ex), code="structure_violation") from ex
    return _commit_new_version(db, e, project, sv, user, design, body.change_summary, body.resolves_comment_id)


@router.post("/elevations/{elevation_id}/apply-zone", response_model=ElevationVersionOut, status_code=201)
def apply_zone(elevation_id: str, body: ApplyZoneIn, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Apply a curated zone option and persist the result as a new immutable version."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    if not e.current_version:
        raise bad_request("Elevation has no saved design version", code="missing_design_version")
    sv = db.get(StructureVersion, e.structure_version_id)
    known = set(db.scalars(select(Material.code)).all())
    try:
        opt = find_zone_option(body.zone, body.option_id)
        updated = apply_zone_option(
            e.current_version.design,
            sv.geometry,
            body.zone,
            body.option_id,
            facade=body.facade,
            known_materials=known,
        )
    except ValueError as ex:
        raise bad_request(str(ex), code="invalid_zone_option") from ex
    except DesignViolation as ex:
        raise bad_request(str(ex), code="structure_violation") from ex
    summary = f"Applied {body.zone.replace('_', ' ')}: {opt['label']} ({body.facade})"
    return _commit_new_version(db, e, project, sv, user, updated, summary[:500])


@router.get("/elevations/{elevation_id}/home-scene")
def elevation_home_scene(elevation_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Return canonical HomeScene JSON v1.0 combining the sealed Structure and current ElevationDesign."""
    e, project = load_elevation(db, elevation_id, user)
    sv = db.get(StructureVersion, e.structure_version_id)
    v = e.current_version
    inputs = list(db.scalars(select(BuildingInput).where(BuildingInput.project_id == project.id, BuildingInput.deleted_at.is_(None))).all())
    return home_scene_svc.build_home_scene(
        (sv.geometry if sv else {}) or {},
        project=project,
        version=sv,
        inputs=inputs,
        design=(v.design if v else None),
    )


@router.post("/elevations/{elevation_id}/restore/{version_id}", response_model=ElevationVersionOut, status_code=201)
def restore_version(elevation_id: str, version_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    e, _ = load_elevation(db, elevation_id, user, edit=True)
    old = db.get(ElevationVersion, version_id)
    if not old or old.elevation_id != e.id:
        raise not_found("Version")
    return save_version(elevation_id, ElevationSaveIn(design=old.design, change_summary=f"Restored version {old.version_number}"),
                        user, db)


@router.patch("/elevations/{elevation_id}", response_model=ElevationOut)
def rename(elevation_id: str, body: ElevationPatch, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    e, _ = load_elevation(db, elevation_id, user, edit=True)
    e.name = body.name
    db.commit()
    return elevation_out(db, e, user)


@router.delete("/elevations/{elevation_id}", status_code=204)
def delete_elevation(elevation_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    e, project = load_elevation(db, elevation_id, user, edit=True)
    if e.status == "approved":
        raise AppError(409, "approved_locked", "An approved design cannot be deleted")
    e.deleted_at = utcnow()
    log_activity(db, user.id, "elevation.deleted", "elevation", e.id, project_id=project.id)
    db.commit()


@router.post("/elevations/{elevation_id}/share", response_model=ElevationOut)
def share(elevation_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    e, project = load_elevation(db, elevation_id, user, edit=True)
    e.shared_at = e.shared_at or utcnow()
    if e.status == "draft":
        e.status = "shared"
    if project.customer and project.customer.user_id and project.shared_with_customer_at:
        notify(db, project.customer.user_id, "design_shared", f"New design option: {e.name}", f"Project {project.name}",
               link=f"/projects/{project.id}/elevations/{e.id}", project_id=project.id)
    log_activity(db, user.id, "elevation.shared", "elevation", e.id, project_id=project.id)
    db.commit()
    return elevation_out(db, e, user)


@router.post("/elevations/{elevation_id}/unshare", response_model=ElevationOut)
def unshare(elevation_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    e, project = load_elevation(db, elevation_id, user, edit=True)
    if e.status == "approved":
        raise AppError(409, "approved_locked", "An approved design stays visible to the customer")
    e.shared_at = None
    e.status = "draft"
    db.commit()
    return elevation_out(db, e, user)


@router.post("/elevations/{elevation_id}/favorite", response_model=ElevationOut)
def toggle_favorite(elevation_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    e, _ = load_elevation(db, elevation_id, user)
    fav = db.scalar(select(Favorite).where(Favorite.user_id == user.id, Favorite.elevation_id == e.id))
    if fav:
        db.delete(fav)
    else:
        db.add(Favorite(user_id=user.id, elevation_id=e.id))
    db.commit()
    return elevation_out(db, e, user)


# ------------------------------------------------------------------ snapshots & AI concept renders
def _load_version(db: Session, version_id: str, user: User, edit: bool = False) -> tuple[ElevationVersion, Elevation]:
    v = db.get(ElevationVersion, version_id)
    if not v:
        raise not_found("Version")
    e, _ = load_elevation(db, v.elevation_id, user, edit=edit)
    return v, e


@router.put("/elevation-versions/{version_id}/snapshot", response_model=ElevationVersionOut)
async def upload_snapshot(version_id: str, file: UploadFile = File(...), user: User = Depends(require_designer),
                          db: Session = Depends(get_db)):
    """Attach a PNG render of the 3D design (captured in the workspace) to a version."""
    v, e = _load_version(db, version_id, user, edit=True)
    data = await file.read(15 * 1024 * 1024 + 1)
    if len(data) > 15 * 1024 * 1024:
        raise AppError(413, "file_too_large", "Snapshot exceeds 15 MB")
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise bad_request("Snapshot must be a PNG image", code="invalid_file")
    storage = get_storage()
    key = storage.new_key(f"projects/{e.project_id}/snapshots", "png")
    storage.save_bytes(key, data)
    if v.snapshot_key:
        storage.delete(v.snapshot_key)
    v.snapshot_key = key
    db.commit()
    return version_out(v)


def _image_response(key: str | None) -> Response:
    if not key or not get_storage().exists(key):
        raise not_found("Image")
    return Response(get_storage().read_bytes(key), media_type="image/png",
                    headers={"Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff"})


@router.get("/elevation-versions/{version_id}/snapshot")
def get_snapshot(version_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    v, _ = _load_version(db, version_id, user)
    return _image_response(v.snapshot_key)


@router.get("/elevation-versions/{version_id}/concept")
def get_concept(version_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    v, _ = _load_version(db, version_id, user)
    return _image_response(v.concept_image_key)


@router.post("/elevation-versions/{version_id}/concept-render", response_model=JobOut, status_code=202)
def concept_render(version_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    v, e = _load_version(db, version_id, user, edit=True)
    status = provider_status()
    if not status["available"]:
        raise AppError(503, "ai_unavailable", status["reason"])
    if not v.snapshot_key:
        raise bad_request("Save a 3D snapshot of this version first (open it in the workspace and save)", code="no_snapshot")
    check_generation_quota(db, user)
    job = enqueue(db, project_id=e.project_id, user_id=user.id, kind="concept_render", params={"elevation_version_id": v.id})
    db.commit()
    return JobOut.model_validate(job)


@router.post("/elevations/{elevation_id}/rebase", response_model=MessageOut)
def rebase(elevation_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Explicitly move a design onto the latest confirmed structure (designer-approved structural change)."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    st = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project.id))
    lc = latest_confirmed(db, st)
    if not lc or lc.id == e.structure_version_id:
        return MessageOut(message="Design already uses the latest confirmed structure")
    design = e.current_version.design
    try:
        verify_design(design, lc.geometry)
    except (DesignViolation, ValidationError) as ex:
        # Drop elements that no longer fit instead of silently moving them; the summary records what was removed.
        original = design.get("elements", [])
        kept = []
        for el in original:
            try:
                verify_design({**design, "elements": [el]}, lc.geometry)
                kept.append(el)
            except (DesignViolation, ValidationError):
                pass
        design = {**design, "elements": kept}
        note = f" ({len(original) - len(kept)} element(s) no longer fit and were removed: {ex})"
    else:
        note = ""
    e.structure_version_id = lc.id
    db.flush()
    save_version(e.id, ElevationSaveIn(design=design, change_summary=f"Moved to structure v{lc.version_number}{note}"[:500]), user, db)
    return MessageOut(message=f"Design now uses structure version {lc.version_number}")


@router.post("/elevations/{elevation_id}/duplicate", response_model=ElevationOut, status_code=201)
def duplicate_elevation(elevation_id: str, body: ElevationPatch | None = None, user: User = Depends(require_designer),
                        db: Session = Depends(get_db)):
    """Create a standalone editable copy of an existing elevation design on the same structure version."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    cur = e.current_version
    if not cur:
        raise bad_request("Design has no version to duplicate", code="empty_design")
    copy_name = (body.name if body and body.name else f"{e.name} (Copy)")[:200]
    dup = Elevation(
        project_id=project.id,
        structure_version_id=e.structure_version_id,
        generation_job_id=e.generation_job_id,
        name=copy_name,
        style=e.style,
        status="draft",
        created_by=user.id,
    )
    db.add(dup)
    db.flush()
    v = ElevationVersion(
        elevation_id=dup.id,
        version_number=1,
        design=dict(cur.design),
        change_summary=f"Duplicated from {e.name} (v{cur.version_number})",
        created_by=user.id,
    )
    db.add(v)
    db.flush()
    dup.current_version_id = v.id
    log_activity(db, user.id, "elevation.duplicated", "elevation", dup.id, project_id=project.id,
                 details={"source_elevation_id": e.id})
    db.commit()
    return elevation_out(db, dup, user)


@router.post("/elevations/{elevation_id}/regenerate", response_model=ElevationVersionOut, status_code=201)
def regenerate_elevation(elevation_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Regenerate a fresh architectural variant on the same structure as a new version (preserving prior versions)."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    sv = db.get(StructureVersion, e.structure_version_id)
    cur = e.current_version
    seed_next = int((cur.design if cur else {}).get("variant_seed", 0)) + (cur.version_number if cur else 0) + 1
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
    style = e.style if e.style in STYLES else "modern"
    fresh_designs = generate_batch(
        sv.geometry,
        [style],
        1,
        seed_base=seed_next,
        photo_hints=photo_hints,
        excluded_fingerprints=excluded,
    )
    if not fresh_designs:
        raise bad_request(
            "No new, structurally valid designs are available for this style. Choose another style or adjust the design preferences.",
            code="no_unique_design",
        )
    fresh = fresh_designs[0]
    return save_version(
        e.id,
        ElevationSaveIn(design=fresh, change_summary=f"Regenerated {STYLES.get(e.style, {}).get('label', e.style)} variant (seed {seed_next})"),
        user,
        db,
    )


@router.post("/elevations/{elevation_id}/copilot/parse", response_model=CopilotParseResponse)
def design_copilot_parse(
    elevation_id: str,
    body: CopilotParseRequest,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Parse English/Tamil/Tanglish prompt into strict DesignIntent JSON without applying geometry yet."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    known = set(db.scalars(select(Material.code)).all())
    intent, source, warnings = resolve_design_intent(
        body.prompt,
        facade_scope=body.facade_scope,
        budget_tier=body.budget_tier,
        known_materials=known,
        mode=body.mode,
        db=db,
        user=user,
        project_id=project.id,
        elevation_id=e.id,
    )
    if source == "llm":
        db.commit()
    return CopilotParseResponse(
        understood_intent=intent.model_dump(),
        intent_source=source,
        warnings=warnings,
        allowed_catalog=build_allowed_catalog(known),
    )


@router.post("/elevations/{elevation_id}/copilot", response_model=CopilotResponse)
def design_copilot(
    elevation_id: str,
    body: CopilotRequest,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Natural-language AI Design Copilot: propose a clearance-safe 3D ElevationDesign without mutating Structure."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    sv = db.get(StructureVersion, e.structure_version_id)
    known = set(db.scalars(select(Material.code)).all())
    try:
        result = run_design_copilot(
            body.prompt,
            (sv.geometry if sv else {}) or {},
            body.current_design.model_dump(),
            facade_scope=body.facade_scope,
            budget_tier=body.budget_tier,
            creativity_level=body.creativity_level,
            known_materials=known,
            confirmed_intent=body.confirmed_intent,
            mode=body.mode,
            db=db,
            user=user,
            project_id=project.id,
            elevation_id=e.id,
        )
    except ValueError as ex:
        raise bad_request(str(ex), code="invalid_design_intent") from ex
    if result.get("intent_source") == "llm":
        db.commit()
    return CopilotResponse.model_validate(result)


@router.post("/elevations/{elevation_id}/style-transfer", response_model=StyleTransferResponse)
def style_transfer(
    elevation_id: str,
    body: StyleTransferRequest,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Extract architectural Style DNA from a reference photo and map cleanly to the 3D design."""
    e, _ = load_elevation(db, elevation_id, user, edit=True)
    sv = db.get(StructureVersion, e.structure_version_id)
    known = set(db.scalars(select(Material.code)).all())
    try:
        result = run_style_transfer(
            body.image_data_url,
            (sv.geometry if sv else {}) or {},
            body.current_design.model_dump(),
            facade_scope=body.facade_scope,
            intensity=body.intensity,
            known_materials=known,
        )
    except StyleImageValidationError as ex:
        raise bad_request(str(ex), code="invalid_reference_image") from ex
    return StyleTransferResponse.model_validate(result)


@router.post("/elevations/{elevation_id}/advisor", response_model=FacadeAdvisorResponse)
def facade_advisor(
    elevation_id: str,
    body: FacadeAdvisorRequest,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Smart Indian-Climate & Architectural Facade Advisor audit."""
    e, _ = load_elevation(db, elevation_id, user, edit=True)
    sv = db.get(StructureVersion, e.structure_version_id)
    mat_tiers = {m.code: m.cost_tier for m in db.scalars(select(Material)).all()}
    result = run_facade_advisor(
        (sv.geometry if sv else {}) or {},
        body.current_design.model_dump(),
        facing_direction=body.facing_direction,
        climate_zone=body.climate_zone,
        material_tiers=mat_tiers,
    )
    return FacadeAdvisorResponse.model_validate(result)


@router.post("/elevations/{elevation_id}/photoreal-render", response_model=PhotorealRenderOut)
def create_photoreal_render(
    elevation_id: str,
    body: PhotorealRenderRequest,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Generate a 3D-locked photorealistic render from the live viewport PNG snapshot."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    sv = db.get(StructureVersion, e.structure_version_id)
    v = e.current_version
    mat_names = {m.code: m.name for m in db.scalars(select(Material)).all()}
    try:
        record = generate_photoreal_render(
            project_id=project.id,
            elevation_id=e.id,
            design=(v.design if v else {}) or {},
            geometry=(sv.geometry if sv else {}) or {},
            material_names=mat_names,
            snapshot_data_url=body.snapshot_data_url,
            depth_image_base64=body.depth_image_base64,
            normal_image_base64=body.normal_image_base64,
            lighting_mood=body.lighting_mood,
            environment_preset=body.environment_preset,
            control_strength=body.control_strength,
            custom_notes=body.custom_notes,
        )
    except SnapshotValidationError as ex:
        raise bad_request(str(ex), code="invalid_snapshot") from ex
    log_activity(
        db,
        user.id,
        "elevation.photoreal_rendered",
        "elevation",
        e.id,
        project_id=project.id,
        details={
            "render_id": record["id"],
            "mood": body.lighting_mood,
            "engine": record["engine"],
            "conditioning_maps": record.get("conditioning_maps", []),
        },
    )
    db.commit()
    return PhotorealRenderOut.model_validate(record)


@router.get("/elevations/{elevation_id}/photoreal-renders", response_model=list[PhotorealRenderOut])
def get_photoreal_renders(
    elevation_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List saved photoreal renders for an elevation."""
    e, project = load_elevation(db, elevation_id, user)
    return [PhotorealRenderOut.model_validate(item) for item in list_photoreal_renders(project.id, e.id)]


@router.get("/elevations/{elevation_id}/photoreal-renders/{render_id}/{kind}")
def get_photoreal_render_image(
    elevation_id: str,
    render_id: str,
    kind: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Serve source 3D snapshot or photoreal PNG for a saved render."""
    e, project = load_elevation(db, elevation_id, user)
    data = load_photoreal_image(project.id, e.id, render_id, kind)
    if data is None:
        raise not_found("Photoreal render image")
    return Response(
        data,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/elevations/{elevation_id}/schedule")
def elevation_schedule(elevation_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Structured material & dimension schedule for technical export."""
    e, project = load_elevation(db, elevation_id, user)
    v = e.current_version
    sv = db.get(StructureVersion, e.structure_version_id)
    mats = {m.code: m for m in db.scalars(select(Material)).all()}
    design = v.design if v else {}
    geom = sv.geometry if sv else {}
    zones = []
    for zone, code in (design.get("zones") or {}).items():
        m = mats.get(code)
        zones.append({
            "zone": zone,
            "material_code": code,
            "material_name": m.name if m else code,
            "category": m.category if m else None,
            "color_hex": (design.get("palette") or {}).get(zone) or (m.color_hex if m else None),
            "cost_tier": m.cost_tier if m else None,
        })
    elements = []
    for el in (design.get("elements") or []):
        m = mats.get(el.get("material", ""))
        elements.append({
            **el,
            "material_name": m.name if m else el.get("material"),
        })
    return {
        "disclaimer": "Concept design schedule — not an architect-stamped construction document.",
        "project": {"id": project.id, "name": project.name, "location": project.location},
        "elevation": {"id": e.id, "name": e.name, "style": e.style, "version_number": v.version_number if v else 1, "budget": design.get("budget")},
        "structure": {
            "version_number": sv.version_number if sv else None,
            "status": sv.status if sv else None,
            "width_m": geom.get("width"),
            "depth_m": geom.get("depth"),
            "floors": len(geom.get("floors") or []),
            "openings": len(geom.get("openings") or []),
            "width_known": geom.get("width_known", True),
            "depth_known": geom.get("depth_known", True),
        },
        "zones": zones,
        "facade_zones": design.get("facade_zones") or {},
        "elements": elements,
    }


@router.post("/elevations/{elevation_id}/feedback", response_model=ElevationFeedbackOut)
def submit_feedback(
    elevation_id: str,
    body: ElevationFeedbackIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Record or update a like/dislike vote on an elevation so future recommendations adapt."""
    e, project = load_elevation(db, elevation_id, user)
    recipe_id = None
    if e.current_version and isinstance(e.current_version.design, dict):
        recipe_id = e.current_version.design.get("recipe_id")

    existing = db.scalar(
        select(DesignFeedback).where(
            DesignFeedback.user_id == user.id,
            DesignFeedback.elevation_id == e.id,
        )
    )
    if existing:
        existing.value = body.value
        existing.recipe_id = recipe_id or existing.recipe_id
        existing.created_at = utcnow()
        row = existing
    else:
        row = DesignFeedback(
            user_id=user.id,
            project_id=project.id,
            elevation_id=e.id,
            recipe_id=recipe_id,
            value=body.value,
        )
        db.add(row)
    db.flush()
    log_activity(
        db,
        user.id,
        "elevation.feedback",
        "elevation",
        e.id,
        project_id=project.id,
        details={"value": body.value, "recipe_id": row.recipe_id},
    )
    db.commit()
    db.refresh(row)
    return row


@router.post("/elevations/{elevation_id}/save-as-template", response_model=DesignTemplateOut, status_code=201)
def save_as_template(
    elevation_id: str,
    body: SaveTemplateIn,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Save an elevation design as a plot-independent personal template."""
    e, project = load_elevation(db, elevation_id, user, edit=True)
    if not e.current_version:
        raise bad_request("Elevation has no saved design version", code="missing_design_version")
    sv = db.get(StructureVersion, e.structure_version_id)
    payload = extract_template_payload(e.current_version.design, sv.geometry, body.name)
    tpl = DesignTemplate(
        owner_id=user.id,
        name=payload["name"],
        recipe_params=payload["recipe_params"],
        zone_choices=payload["zone_choices"],
        custom_elements=payload["custom_elements"],
    )
    db.add(tpl)
    db.flush()
    log_activity(db, user.id, "template.saved", "design_template", tpl.id, project_id=project.id, details={"name": tpl.name})
    db.commit()
    db.refresh(tpl)
    return tpl


@router.get("/templates", response_model=list[DesignTemplateOut])
def list_templates(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Return ONLY the authenticated user's personal design templates."""
    return list(
        db.scalars(
            select(DesignTemplate)
            .where(DesignTemplate.owner_id == user.id)
            .order_by(DesignTemplate.created_at.desc())
        ).all()
    )


@router.post("/projects/{project_id}/apply-template/{template_id}", response_model=ApplyTemplateOut, status_code=201)
def apply_template(
    project_id: str,
    template_id: str,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Re-fit a personal template cleanly onto a target project's structure as a new elevation."""
    project = load_project(db, project_id, user, edit=True)
    tpl = db.get(DesignTemplate, template_id)
    if not tpl or tpl.owner_id != user.id:
        raise not_found("Design template")
    st = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project.id))
    sv = latest_confirmed(db, st) or (st.current_version if st and (st.current_version and (st.current_version.geometry or {}).get("has_3d_model")) else None)
    if not sv:
        raise AppError(
            409,
            "structure_not_confirmed",
            "Build or confirm the target project's building structure before applying a template.",
        )

    known = set(db.scalars(select(Material.code).where(Material.is_active.is_(True))).all())
    try:
        design_dict, dropped = apply_template_to_structure(tpl, sv.geometry, known_materials=known)
    except DesignViolation as ex:
        raise bad_request(str(ex), code="structure_violation") from ex

    e_new = Elevation(
        project_id=project.id,
        structure_version_id=sv.id,
        name=f"{tpl.name} — Re-fitted"[:180],
        style=design_dict["style"],
        created_by=user.id,
    )
    db.add(e_new)
    db.flush()
    v_new = ElevationVersion(
        elevation_id=e_new.id,
        version_number=1,
        design=design_dict,
        change_summary=f"Applied template “{tpl.name}”",
        created_by=user.id,
    )
    db.add(v_new)
    db.flush()
    e_new.current_version_id = v_new.id
    if project.status in ("draft", "structure_review"):
        project.status = "designing"
    log_activity(
        db,
        user.id,
        "template.applied",
        "elevation",
        e_new.id,
        project_id=project.id,
        details={"template_id": tpl.id, "dropped_count": len(dropped)},
    )
    db.commit()
    return {
        "elevation": elevation_out(db, e_new, user),
        "version": version_out(v_new),
        "dropped": dropped,
    }
