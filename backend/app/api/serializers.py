"""ORM -> API model conversion helpers (computed fields, access-aware views)."""
from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    ROLE_CUSTOMER,
    BuildingInput,
    BuildingStructure,
    Comment,
    Customer,
    Elevation,
    ElevationVersion,
    Favorite,
    Project,
    StructureVersion,
    User,
)
from app.schemas.api import CommentOut, CustomerOut, ElevationOut, ElevationVersionOut, ProjectOut


def customer_out(db: Session, c: Customer) -> CustomerOut:
    out = CustomerOut.model_validate(c)
    out.has_portal_access = c.user_id is not None
    out.portal_activated = bool(c.user and c.user.password_hash)
    out.project_count = db.scalar(select(func.count()).select_from(Project).where(
        Project.customer_id == c.id, Project.deleted_at.is_(None))) or 0
    return out


def project_out(db: Session, p: Project, viewer: User | None = None) -> ProjectOut:
    out = ProjectOut.model_validate(p)
    out.customer_name = p.customer.full_name if p.customer else None
    out.designer_name = p.designer.full_name if p.designer else None
    out.shared_with_customer = p.shared_with_customer_at is not None
    eq = select(Elevation).where(Elevation.project_id == p.id, Elevation.deleted_at.is_(None))
    if viewer is not None and viewer.role_name == ROLE_CUSTOMER:
        eq = eq.where(Elevation.shared_at.is_not(None))
    els = db.scalars(eq.order_by(Elevation.updated_at.desc())).all()
    out.elevation_count = len(els)
    approved = next((e for e in els if e.status == "approved"), None)
    out.approved_elevation_id = approved.id if approved else None
    # Thumbnail: the approved design, else the most recently updated one, using only a version that has a
    # rendered snapshot (clients would otherwise request an image that does not exist).
    with_snapshot = [e for e in els if e.current_version is not None and e.current_version.snapshot_key]
    thumb = approved if approved in with_snapshot else (with_snapshot[0] if with_snapshot else None)
    out.thumbnail_version_id = thumb.current_version_id if thumb else None
    if viewer is None or viewer.role_name != ROLE_CUSTOMER:
        out.input_count = db.scalar(select(func.count()).select_from(BuildingInput).where(
            BuildingInput.project_id == p.id, BuildingInput.deleted_at.is_(None))) or 0
    return out


def version_out(v: ElevationVersion) -> ElevationVersionOut:
    out = ElevationVersionOut.model_validate(v)
    out.has_snapshot = bool(v.snapshot_key)
    out.has_concept = bool(v.concept_image_key)
    return out


def elevation_out(db: Session, e: Elevation, viewer: User) -> ElevationOut:
    out = ElevationOut.model_validate(e)
    out.shared = e.shared_at is not None
    out.structure_version_number = e.structure_version.version_number if e.structure_version else None
    st = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == e.project_id))
    latest_confirmed = db.scalar(select(StructureVersion).where(
        StructureVersion.structure_id == st.id, StructureVersion.status == "confirmed")
        .order_by(StructureVersion.version_number.desc()).limit(1)) if st else None
    latest_version = db.scalar(select(StructureVersion).where(
        StructureVersion.structure_id == st.id)
        .order_by(StructureVersion.version_number.desc()).limit(1)) if st else None
    out.structure_outdated = bool(latest_confirmed and latest_confirmed.id != e.structure_version_id)
    out.requires_review = bool(
        out.structure_outdated
        or (latest_version and e.structure_version and latest_version.version_number > e.structure_version.version_number)
    )
    out.is_favorite = db.scalar(select(Favorite.id).where(Favorite.user_id == viewer.id, Favorite.elevation_id == e.id)) is not None
    out.favorite_count = db.scalar(select(func.count()).select_from(Favorite).where(Favorite.elevation_id == e.id)) or 0
    out.version_count = db.scalar(select(func.count()).select_from(ElevationVersion).where(ElevationVersion.elevation_id == e.id)) or 0
    if e.current_version:
        out.current_version = version_out(e.current_version)
    return out


def comment_out(c: Comment) -> CommentOut:
    out = CommentOut.model_validate(c)
    out.author_name = c.author.full_name if c.author else ""
    out.author_role = c.author.role_name if c.author else ""
    return out
