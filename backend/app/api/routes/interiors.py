from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.routes.structures import latest_confirmed
from app.core.deps import get_current_user, load_project, require_designer
from app.core.errors import AppError, bad_request, not_found
from app.db.base import utcnow
from app.db.session import get_db
from app.models import BuildingStructure, InteriorDesign, StructureVersion, User
from app.schemas.api import (
    InteriorAiFurnishIn,
    InteriorAiFurnishOut,
    InteriorCatalogOut,
    InteriorDesignIn,
    InteriorDesignOut,
)
from app.services.activity import log_activity
from app.services.interior_catalog import (
    ai_furnish_interior as build_ai_furnish,
)
from app.services.interior_catalog import (
    auto_initialize_rooms,
    get_interior_catalog,
    validate_interior_layout,
)

router = APIRouter(tags=["interiors"])


def _resolve_structure_version(
    db: Session,
    project_id: str,
    user: User,
    requested_version_id: str | None = None,
) -> StructureVersion:
    st = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project_id))
    if not st:
        raise bad_request("Create or confirm the building structure first before opening Interior Studio.")
    if requested_version_id:
        sv = db.get(StructureVersion, requested_version_id)
        if not sv or sv.structure_id != st.id:
            raise not_found("Structure version")
        if user.role_name == "customer" and sv.status != "confirmed":
            raise not_found("Structure version")
        return sv
    lc = latest_confirmed(db, st)
    if user.role_name == "customer":
        if not lc:
            raise not_found("Confirmed structure")
        return lc
    sv = lc or st.current_version
    if not sv:
        raise bad_request("Create or confirm the building structure first before opening Interior Studio.")
    return sv


def _interior_out(rec: InteriorDesign) -> InteriorDesignOut:
    return InteriorDesignOut(
        id=rec.id,
        project_id=rec.project_id,
        structure_version_id=rec.structure_version_id,
        rooms=rec.rooms_json or [],
        elements=rec.elements_json or [],
        updated_by=rec.updated_by,
        created_at=rec.created_at,
        updated_at=rec.updated_at,
    )


def _get_or_init_interior(db: Session, project_id: str, sv: StructureVersion, actor_id: str | None = None) -> InteriorDesign:
    rec = db.scalar(
        select(InteriorDesign).where(
            InteriorDesign.project_id == project_id,
            InteriorDesign.structure_version_id == sv.id,
        )
    )
    if rec:
        return rec
    rooms = auto_initialize_rooms(sv.geometry or {})
    rec = InteriorDesign(
        project_id=project_id,
        structure_version_id=sv.id,
        rooms_json=rooms,
        elements_json=[],
        updated_by=actor_id,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return rec


@router.get("/interiors/catalog", response_model=InteriorCatalogOut)
def get_catalog(_user: User = Depends(get_current_user)):
    return get_interior_catalog()


@router.get("/projects/{project_id}/interior", response_model=InteriorDesignOut)
def get_project_interior(
    project_id: str,
    structure_version_id: str | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = load_project(db, project_id, user)
    sv = _resolve_structure_version(db, project.id, user, structure_version_id)
    rec = _get_or_init_interior(db, project.id, sv, actor_id=user.id if user.role_name != "customer" else None)
    return _interior_out(rec)


@router.put("/projects/{project_id}/interior", response_model=InteriorDesignOut)
def save_project_interior(
    project_id: str,
    body: InteriorDesignIn,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    project = load_project(db, project_id, user)
    sv = _resolve_structure_version(db, project.id, user, body.structure_version_id)
    rooms_payload = [r.model_dump() for r in body.rooms]
    elements_payload = [el.model_dump() for el in body.elements]

    errors = validate_interior_layout(sv.geometry or {}, rooms_payload, elements_payload)
    if errors:
        raise AppError(422, "interior_validation_failed", "; ".join(errors[:5]), {"errors": errors})

    rec = _get_or_init_interior(db, project.id, sv, actor_id=user.id)
    rec.rooms_json = rooms_payload
    rec.elements_json = elements_payload
    rec.updated_by = user.id
    rec.updated_at = utcnow()
    log_activity(
        db,
        user.id,
        "interior.saved",
        "interior_design",
        rec.id,
        project_id=project.id,
        details={"rooms": len(rooms_payload), "elements": len(elements_payload)},
    )
    db.commit()
    db.refresh(rec)
    return _interior_out(rec)


@router.post("/projects/{project_id}/interior/ai-furnish", response_model=InteriorAiFurnishOut)
def ai_furnish_project_interior(
    project_id: str,
    body: InteriorAiFurnishIn,
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    project = load_project(db, project_id, user)
    sv = _resolve_structure_version(db, project.id, user, body.structure_version_id)
    rec = _get_or_init_interior(db, project.id, sv, actor_id=user.id)
    rooms, placed, summary = build_ai_furnish(
        sv.geometry or {},
        list(rec.rooms_json or []),
        list(rec.elements_json or []),
        preset=body.preset,
    )
    rec.rooms_json = rooms
    rec.elements_json = placed
    rec.updated_by = user.id
    rec.updated_at = utcnow()
    log_activity(
        db,
        user.id,
        "interior.ai_furnish",
        "interior_design",
        rec.id,
        project_id=project.id,
        details={"preset": body.preset, "elements": len(placed)},
    )
    db.commit()
    db.refresh(rec)
    return InteriorAiFurnishOut(interior=_interior_out(rec), summary=summary)
