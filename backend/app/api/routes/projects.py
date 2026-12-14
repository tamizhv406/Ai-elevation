from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.serializers import project_out, projects_out
from app.core.deps import get_current_user, load_project, require_designer, visible_project_ids_query
from app.core.errors import bad_request
from app.core.ratelimit import client_ip
from app.db.base import utcnow
from app.db.session import get_db
from app.models import ROLE_ADMIN, ROLE_CUSTOMER, ActivityLog, Customer, Elevation, Project, User
from app.schemas.api import MessageOut, Page, ProjectIn, ProjectOut, ProjectPatch
from app.services.activity import log_activity, notify

router = APIRouter(prefix="/projects", tags=["projects"])

SORTS = {"created_at": Project.created_at, "updated_at": Project.updated_at, "name": Project.name, "status": Project.status}


def _check_customer(db: Session, customer_id: str | None, designer_id: str) -> None:
    if customer_id is None:
        return
    c = db.get(Customer, customer_id)
    if not c or c.deleted_at is not None or c.designer_id != designer_id:
        raise bad_request("Customer not found", code="invalid_customer")


def _validate_plot_bounds(
    plot_width: float | None,
    plot_depth: float | None,
    building_width: float | None,
    building_depth: float | None,
) -> None:
    if plot_width and building_width and building_width > plot_width:
        raise bad_request("Building width cannot exceed plot width", code="invalid_dimensions")
    if plot_depth and building_depth and building_depth > plot_depth:
        raise bad_request("Building depth cannot exceed plot depth", code="invalid_dimensions")


@router.get("", response_model=Page[ProjectOut])
def list_projects(q: str | None = Query(None, max_length=100), status: str | None = Query(None, max_length=30),
                  customer_id: str | None = None, building_type: str | None = Query(None, max_length=40),
                  sort: str = Query("-updated_at", pattern="^-?(created_at|updated_at|name|status)$"),
                  page: int = Query(1, ge=1), page_size: int = Query(12, ge=1, le=100),
                  user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    query = select(Project).where(Project.id.in_(visible_project_ids_query(user)))
    if q:
        like = f"%{q.lower()}%"
        query = query.outerjoin(Customer, Customer.id == Project.customer_id).where(
            or_(func.lower(Project.name).like(like), func.lower(Project.location).like(like), func.lower(Customer.full_name).like(like)))
    if status:
        query = query.where(Project.status == status)
    if customer_id:
        query = query.where(Project.customer_id == customer_id)
    if building_type:
        query = query.where(Project.building_type == building_type)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    col = SORTS[sort.lstrip("-")]
    query = query.order_by(col.desc() if sort.startswith("-") else col.asc())
    items = db.scalars(query.offset((page - 1) * page_size).limit(page_size)).unique().all()
    return Page(items=projects_out(db, items, user), total=total, page=page, page_size=page_size)


@router.post("", response_model=ProjectOut, status_code=201)
def create_project(body: ProjectIn, request: Request, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    from app.services.usage import check_project_quota

    check_project_quota(db, user)
    _check_customer(db, body.customer_id, user.id)
    _validate_plot_bounds(body.plot_width, body.plot_depth, body.building_width, body.building_depth)
    p = Project(designer_id=user.id, **body.model_dump())
    db.add(p)
    db.flush()
    log_activity(db, user.id, "project.created", "project", p.id, project_id=p.id, ip=client_ip(request))
    db.commit()
    return project_out(db, p, user)


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return project_out(db, load_project(db, project_id, user), user)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(project_id: str, body: ProjectPatch, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    p = load_project(db, project_id, user, edit=True)
    data = body.model_dump(exclude_unset=True)
    _validate_plot_bounds(
        data["plot_width"] if "plot_width" in data else p.plot_width,
        data["plot_depth"] if "plot_depth" in data else p.plot_depth,
        data["building_width"] if "building_width" in data else p.building_width,
        data["building_depth"] if "building_depth" in data else p.building_depth,
    )
    if "customer_id" in data:
        _check_customer(db, data["customer_id"], p.designer_id)
        if data["customer_id"] != p.customer_id:
            p.shared_with_customer_at = None  # never leak to a newly assigned customer automatically
    for k, v in data.items():
        if k in ("name", "floors", "building_type") and v is None:
            continue
        setattr(p, k, v)
    log_activity(db, user.id, "project.updated", "project", p.id, project_id=p.id, details={"fields": sorted(data)})
    db.commit()
    return project_out(db, p, user)


@router.delete("/{project_id}", status_code=204)
def delete_project(project_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    p = load_project(db, project_id, user, edit=True)
    p.deleted_at = utcnow()
    log_activity(db, user.id, "project.deleted", "project", p.id, project_id=p.id)
    db.commit()


@router.post("/{project_id}/share", response_model=MessageOut)
def share_project(project_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    p = load_project(db, project_id, user, edit=True)
    if not p.customer:
        raise bad_request("Assign a customer to this project first", code="no_customer")
    if not p.customer.user_id:
        raise bad_request("Invite the customer to the portal first", code="customer_not_invited")
    p.shared_with_customer_at = p.shared_with_customer_at or utcnow()
    if p.status in ("draft", "structure_review", "designing"):
        p.status = "shared"
    notify(db, p.customer.user_id, "project_shared", f"{user.full_name} shared “{p.name}” with you",
           "Open the project to view your building and design options.", link=f"/projects/{p.id}", project_id=p.id)
    log_activity(db, user.id, "project.shared", "project", p.id, project_id=p.id)
    db.commit()
    return MessageOut(message="Project shared with customer")


@router.post("/{project_id}/unshare", response_model=MessageOut)
def unshare_project(project_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    p = load_project(db, project_id, user, edit=True)
    p.shared_with_customer_at = None
    log_activity(db, user.id, "project.unshared", "project", p.id, project_id=p.id)
    db.commit()
    return MessageOut(message="Customer access revoked")


@router.get("/{project_id}/activity")
def project_activity(project_id: str, limit: int = Query(50, ge=1, le=200), user: User = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    p = load_project(db, project_id, user)
    q = select(ActivityLog).where(ActivityLog.project_id == p.id)
    if user.role_name == ROLE_CUSTOMER:
        q = q.where(ActivityLog.action.in_(("project.shared", "elevation.shared", "elevation.version_saved", "comment.created",
                                            "elevation.approved", "elevation.rejected", "modification.requested")))
    rows = db.scalars(q.order_by(ActivityLog.created_at.desc()).limit(limit)).all()
    return [{"id": a.id, "action": a.action, "entity_type": a.entity_type, "entity_id": a.entity_id, "details": a.details,
             "actor_name": a.actor.full_name if a.actor else "System", "created_at": a.created_at} for a in rows]


dash = APIRouter(tags=["dashboard"])


@dash.get("/dashboard")
def dashboard(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Real counts from the database for the current user's scope."""
    ids = visible_project_ids_query(user)
    base = select(func.count()).select_from(Project).where(Project.id.in_(ids))
    total = db.scalar(base) or 0
    completed = db.scalar(base.where(Project.status.in_(("approved", "completed")))) or 0
    archived = db.scalar(base.where(Project.status == "archived")) or 0
    eq = select(func.count()).select_from(Elevation).where(Elevation.project_id.in_(ids), Elevation.deleted_at.is_(None))
    if user.role_name == ROLE_CUSTOMER:
        eq = eq.where(Elevation.shared_at.is_not(None))
    customers = 0
    if user.role_name != ROLE_CUSTOMER:
        cq = select(func.count()).select_from(Customer).where(Customer.deleted_at.is_(None))
        if user.role_name != ROLE_ADMIN:
            cq = cq.where(Customer.designer_id == user.id)
        customers = db.scalar(cq) or 0
    recent = db.scalars(select(Project).where(Project.id.in_(ids)).order_by(Project.updated_at.desc()).limit(6)).all()
    aq = select(ActivityLog).where(ActivityLog.project_id.in_(ids))
    if user.role_name == ROLE_CUSTOMER:
        aq = aq.where(ActivityLog.action.in_(("project.shared", "elevation.shared", "elevation.version_saved")))
    activity = db.scalars(aq.order_by(ActivityLog.created_at.desc()).limit(10)).all()
    awaiting = db.scalar(select(func.count()).select_from(Elevation).where(
        Elevation.project_id.in_(ids), Elevation.status == "shared", Elevation.deleted_at.is_(None))) or 0
    return {
        "stats": {"total_projects": total, "active_projects": total - completed - archived, "completed_projects": completed,
                  "total_customers": customers, "generated_elevations": db.scalar(eq) or 0, "awaiting_decision": awaiting},
        "recent_projects": projects_out(db, recent, user),
        "recent_activity": [{"id": a.id, "action": a.action, "entity_type": a.entity_type, "project_id": a.project_id,
                             "details": a.details, "actor_name": a.actor.full_name if a.actor else "System",
                             "created_at": a.created_at} for a in activity],
    }
