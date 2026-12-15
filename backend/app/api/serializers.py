"""ORM -> API model conversion helpers (computed fields, access-aware views)."""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    ROLE_CUSTOMER,
    BuildingInput,
    BuildingStructure,
    Comment,
    Customer,
    DesignFeedback,
    Elevation,
    ElevationVersion,
    Favorite,
    Project,
    StructureVersion,
    User,
)
from app.schemas.api import CommentOut, CustomerOut, ElevationOut, ElevationVersionOut, ProjectOut


def customers_out(db: Session, customers: Sequence[Customer]) -> list[CustomerOut]:
    if not customers:
        return []
    cids = [c.id for c in customers]
    project_counts = dict(
        db.execute(
            select(Project.customer_id, func.count())
            .where(Project.customer_id.in_(cids), Project.deleted_at.is_(None))
            .group_by(Project.customer_id)
        ).all()
    )
    user_ids = list({c.user_id for c in customers if c.user_id})
    activated_user_ids = (
        set(
            db.scalars(
                select(User.id).where(
                    User.id.in_(user_ids),
                    User.password_hash.is_not(None),
                    User.password_hash != "",
                )
            ).all()
        )
        if user_ids
        else set()
    )
    results: list[CustomerOut] = []
    for c in customers:
        out = CustomerOut.model_validate(c)
        out.has_portal_access = c.user_id is not None
        out.portal_activated = c.user_id in activated_user_ids if c.user_id else False
        out.project_count = project_counts.get(c.id, 0)
        results.append(out)
    return results


def customer_out(db: Session, c: Customer) -> CustomerOut:
    return customers_out(db, [c])[0]


def projects_out(db: Session, projects: Sequence[Project], viewer: User | None = None) -> list[ProjectOut]:
    if not projects:
        return []
    pids = [p.id for p in projects]
    eq = (
        select(
            Elevation.project_id,
            Elevation.id,
            Elevation.status,
            Elevation.current_version_id,
            ElevationVersion.snapshot_key,
        )
        .outerjoin(ElevationVersion, ElevationVersion.id == Elevation.current_version_id)
        .where(Elevation.project_id.in_(pids), Elevation.deleted_at.is_(None))
        .order_by(Elevation.updated_at.desc())
    )
    if viewer is not None and viewer.role_name == ROLE_CUSTOMER:
        eq = eq.where(Elevation.shared_at.is_not(None))
    els_by_project: dict[str, list[tuple[str, str, str | None, str | None]]] = defaultdict(list)
    for pid, eid, status, cv_id, snapshot_key in db.execute(eq).all():
        els_by_project[pid].append((eid, status, cv_id, snapshot_key))

    show_inputs = viewer is None or viewer.role_name != ROLE_CUSTOMER
    input_counts: dict[str, int] = (
        dict(
            db.execute(
                select(BuildingInput.project_id, func.count())
                .where(BuildingInput.project_id.in_(pids), BuildingInput.deleted_at.is_(None))
                .group_by(BuildingInput.project_id)
            ).all()
        )
        if show_inputs
        else {}
    )

    results: list[ProjectOut] = []
    for p in projects:
        out = ProjectOut.model_validate(p)
        out.customer_name = p.customer.full_name if p.customer else None
        out.designer_name = p.designer.full_name if p.designer else None
        out.shared_with_customer = p.shared_with_customer_at is not None
        els = els_by_project.get(p.id, [])
        out.elevation_count = len(els)
        approved = next((row for row in els if row[1] == "approved"), None)
        out.approved_elevation_id = approved[0] if approved else None
        # Thumbnail: the approved design, else the most recently updated one, using only a version that has a
        # rendered snapshot (clients would otherwise request an image that does not exist).
        with_snapshot = [row for row in els if row[2] is not None and row[3]]
        thumb = approved if (approved is not None and approved in with_snapshot) else (with_snapshot[0] if with_snapshot else None)
        out.thumbnail_version_id = thumb[2] if thumb else None
        if show_inputs:
            out.input_count = input_counts.get(p.id, 0)
        results.append(out)
    return results


def project_out(db: Session, p: Project, viewer: User | None = None) -> ProjectOut:
    return projects_out(db, [p], viewer)[0]


def version_out(v: ElevationVersion) -> ElevationVersionOut:
    out = ElevationVersionOut.model_validate(v)
    out.has_snapshot = bool(v.snapshot_key)
    out.has_concept = bool(v.concept_image_key)
    return out


def elevations_out(db: Session, elevations: Sequence[Elevation], viewer: User) -> list[ElevationOut]:
    if not elevations:
        return []
    eids = [e.id for e in elevations]
    pids = list({e.project_id for e in elevations})

    sv_rows = db.execute(
        select(
            BuildingStructure.project_id,
            StructureVersion.id,
            StructureVersion.status,
            StructureVersion.version_number,
        )
        .join(StructureVersion, StructureVersion.structure_id == BuildingStructure.id)
        .where(BuildingStructure.project_id.in_(pids))
        .order_by(StructureVersion.version_number.desc())
    ).all()
    latest_version: dict[str, tuple[str, int]] = {}
    latest_confirmed: dict[str, str] = {}
    for pid, sv_id, sv_status, sv_num in sv_rows:
        if pid not in latest_version:
            latest_version[pid] = (sv_id, sv_num)
        if sv_status == "confirmed" and pid not in latest_confirmed:
            latest_confirmed[pid] = sv_id

    fav_ids: set[str] = set()
    fav_counts: dict[str, int] = defaultdict(int)
    for feid, fuid in db.execute(
        select(Favorite.elevation_id, Favorite.user_id).where(Favorite.elevation_id.in_(eids))
    ).all():
        fav_counts[feid] += 1
        if fuid == viewer.id:
            fav_ids.add(feid)
    feedback_by_elev = dict(
        db.execute(
            select(DesignFeedback.elevation_id, DesignFeedback.value).where(
                DesignFeedback.user_id == viewer.id,
                DesignFeedback.elevation_id.in_(eids),
            )
        ).all()
    )
    ver_counts = dict(
        db.execute(
            select(ElevationVersion.elevation_id, func.count())
            .where(ElevationVersion.elevation_id.in_(eids))
            .group_by(ElevationVersion.elevation_id)
        ).all()
    )
    cv_ids = list({e.current_version_id for e in elevations if e.current_version_id})
    versions_by_id = (
        {v.id: v for v in db.scalars(select(ElevationVersion).where(ElevationVersion.id.in_(cv_ids))).all()}
        if cv_ids
        else {}
    )

    results: list[ElevationOut] = []
    for e in elevations:
        out = ElevationOut.model_validate(e)
        out.shared = e.shared_at is not None
        out.structure_version_number = e.structure_version.version_number if e.structure_version else None
        lc_id = latest_confirmed.get(e.project_id)
        out.structure_outdated = bool(lc_id and lc_id != e.structure_version_id)
        lv = latest_version.get(e.project_id)
        out.requires_review = bool(
            out.structure_outdated
            or (lv and e.structure_version and lv[1] > e.structure_version.version_number)
        )
        out.is_favorite = e.id in fav_ids
        out.favorite_count = fav_counts.get(e.id, 0)
        fb = feedback_by_elev.get(e.id)
        out.user_feedback = fb if fb in ("like", "dislike") else None
        out.version_count = ver_counts.get(e.id, 0)
        cv = versions_by_id.get(e.current_version_id) if e.current_version_id else None
        if cv:
            out.current_version = version_out(cv)
        results.append(out)
    return results


def elevation_out(db: Session, e: Elevation, viewer: User) -> ElevationOut:
    return elevations_out(db, [e], viewer)[0]


def comment_out(c: Comment) -> CommentOut:
    out = CommentOut.model_validate(c)
    out.author_name = c.author.full_name if c.author else ""
    out.author_role = c.author.role_name if c.author else ""
    return out
