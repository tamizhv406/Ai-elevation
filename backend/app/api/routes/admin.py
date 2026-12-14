from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.routes.auth import user_out
from app.core.deps import get_current_user, require_admin
from app.core.errors import bad_request, conflict, not_found
from app.db.base import utcnow
from app.db.session import get_db
from app.models import (
    ROLE_ADMIN,
    ActivityLog,
    Elevation,
    GenerationJob,
    IssueReport,
    Plan,
    Project,
    Role,
    Subscription,
    User,
)
from app.schemas.api import AdminUserPatch, IssueIn, IssuePatch, JobOut, Page, PlanIn, PlanOut
from app.services.activity import log_activity, notify
from app.services.usage import ensure_subscription

router = APIRouter(prefix="/admin", tags=["admin"])
issues = APIRouter(prefix="/issues", tags=["issues"])


@router.get("/stats")
def stats(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    def count(model, *where):
        return db.scalar(select(func.count()).select_from(model).where(*where)) or 0

    since = utcnow() - timedelta(days=7)
    by_role = dict(db.execute(select(Role.name, func.count(User.id)).join(User, User.role_id == Role.id)
                              .where(User.deleted_at.is_(None)).group_by(Role.name)).all())
    by_status = dict(db.execute(select(GenerationJob.status, func.count()).group_by(GenerationJob.status)).all())
    return {
        "users": by_role, "projects": count(Project, Project.deleted_at.is_(None)),
        "elevations": count(Elevation, Elevation.deleted_at.is_(None)), "jobs": by_status,
        "jobs_last_7_days": count(GenerationJob, GenerationJob.created_at >= since),
        "open_issues": count(IssueReport, IssueReport.status != "resolved"),
    }


def _format_user_usage(
    db: Session,
    user: User,
    sub: Subscription | None,
    free_plan: Plan | None,
    projects_used: int,
) -> dict:
    filters = [
        GenerationJob.requested_by == user.id,
        GenerationJob.kind.in_(("elevation_batch", "concept_render")),
        GenerationJob.status != "cancelled",
    ]
    if sub is not None:
        filters.append(GenerationJob.created_at >= sub.current_period_start)
        plan = sub.plan
        plan_code, plan_name, status, max_projects, period_start = (
            plan.code, plan.name, sub.status, plan.max_projects, sub.current_period_start
        )
        limit = sub.generation_limit_override or plan.monthly_generation_limit
    else:
        plan_code = "free"
        plan_name = free_plan.name if free_plan else "Free"
        status = "active"
        limit = free_plan.monthly_generation_limit if free_plan else 10
        max_projects = free_plan.max_projects if free_plan else 3
        period_start = user.created_at
    used = db.scalar(select(func.count()).select_from(GenerationJob).where(*filters)) or 0
    return {
        "plan": plan_code,
        "plan_name": plan_name,
        "status": status,
        "generation_limit": limit,
        "generations_used": used,
        "max_projects": max_projects,
        "projects_used": projects_used,
        "period_start": period_start,
    }


@router.get("/users")
def list_users(q: str | None = Query(None, max_length=100), role: str | None = None, page: int = Query(1, ge=1),
               page_size: int = Query(25, ge=1, le=100), _: User = Depends(require_admin), db: Session = Depends(get_db)):
    query = select(User).where(User.deleted_at.is_(None))
    if q:
        like = f"%{q.lower()}%"
        query = query.where(or_(func.lower(User.email).like(like), func.lower(User.full_name).like(like)))
    if role:
        query = query.join(Role, Role.id == User.role_id).where(Role.name == role)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    users = db.scalars(query.order_by(User.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).unique().all()
    non_customers = [u for u in users if u.role_name != "customer"]
    subs_by_user: dict[str, Subscription] = {}
    proj_counts: dict[str, int] = {}
    free_plan: Plan | None = None
    if non_customers:
        uids = [u.id for u in non_customers]
        subs_by_user = {
            s.user_id: s
            for s in db.scalars(select(Subscription).where(Subscription.user_id.in_(uids))).all()
        }
        proj_counts = dict(
            db.execute(
                select(Project.designer_id, func.count())
                .where(Project.designer_id.in_(uids), Project.deleted_at.is_(None))
                .group_by(Project.designer_id)
            ).all()
        )
        if len(subs_by_user) < len(non_customers):
            free_plan = db.scalar(select(Plan).where(Plan.code == "free"))
    items = []
    for u in users:
        d = user_out(u).model_dump()
        if u.role_name != "customer":
            d["usage"] = _format_user_usage(db, u, subs_by_user.get(u.id), free_plan, proj_counts.get(u.id, 0))
        items.append(d)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.patch("/users/{user_id}")
def update_user(user_id: str, body: AdminUserPatch, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if not u or u.deleted_at is not None:
        raise not_found("User")
    if u.id == admin.id and (body.is_active is False or (body.role and body.role != ROLE_ADMIN)):
        raise bad_request("You cannot disable or demote your own admin account")
    if body.role:
        u.role_id = db.scalar(select(Role.id).where(Role.name == body.role))
        u.token_version += 1  # force re-login with the new role
    if body.is_active is not None:
        u.is_active = body.is_active
        if not body.is_active:
            u.token_version += 1
    if body.plan_code or body.generation_limit_override is not None or body.subscription_status:
        sub = ensure_subscription(db, u)
        if body.plan_code:
            plan = db.scalar(select(Plan).where(Plan.code == body.plan_code))
            if not plan:
                raise bad_request("Unknown plan")
            sub.plan_id = plan.id
            sub.current_period_start = utcnow()
        if body.generation_limit_override is not None:
            sub.generation_limit_override = body.generation_limit_override or None
        if body.subscription_status:
            sub.status = body.subscription_status
    log_activity(db, admin.id, "admin.user_updated", "user", u.id, details=body.model_dump(exclude_none=True))
    db.commit()
    db.refresh(u)
    return user_out(u)


@router.get("/projects")
def all_projects(q: str | None = Query(None, max_length=100), page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
                 _: User = Depends(require_admin), db: Session = Depends(get_db)):
    query = select(Project).where(Project.deleted_at.is_(None))
    if q:
        query = query.where(func.lower(Project.name).like(f"%{q.lower()}%"))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.scalars(query.order_by(Project.updated_at.desc()).offset((page - 1) * page_size).limit(page_size)).unique().all()
    return {"items": [{"id": p.id, "name": p.name, "status": p.status, "designer": p.designer.full_name,
                       "customer": p.customer.full_name if p.customer else None, "floors": p.floors,
                       "updated_at": p.updated_at} for p in rows], "total": total, "page": page, "page_size": page_size}


@router.get("/jobs", response_model=Page[JobOut])
def all_jobs(status: str | None = None, kind: str | None = None, page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
             _: User = Depends(require_admin), db: Session = Depends(get_db)):
    q = select(GenerationJob)
    if status:
        q = q.where(GenerationJob.status == status)
    if kind:
        q = q.where(GenerationJob.kind == kind)
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    rows = db.scalars(q.order_by(GenerationJob.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return Page(items=[JobOut.model_validate(j) for j in rows], total=total, page=page, page_size=page_size)


@router.get("/plans", response_model=list[PlanOut])
def list_plans(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [PlanOut.model_validate(p) for p in db.scalars(select(Plan).order_by(Plan.price_cents)).all()]


@router.post("/plans", response_model=PlanOut, status_code=201)
def create_plan(body: PlanIn, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    if db.scalar(select(Plan).where(Plan.code == body.code)):
        raise conflict("Plan code already exists")
    p = Plan(**body.model_dump())
    db.add(p)
    db.commit()
    return PlanOut.model_validate(p)


@router.put("/plans/{plan_id}", response_model=PlanOut)
def update_plan(plan_id: str, body: PlanIn, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    p = db.get(Plan, plan_id)
    if not p:
        raise not_found("Plan")
    for k, v in body.model_dump().items():
        setattr(p, k, v)
    db.commit()
    return PlanOut.model_validate(p)


@router.get("/subscriptions")
def subscriptions(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.scalars(select(Subscription).order_by(Subscription.created_at.desc()).limit(500)).all()
    return [{"user_id": s.user_id, "email": s.user.email, "plan": s.plan.code, "status": s.status,
             "generation_limit_override": s.generation_limit_override, "period_start": s.current_period_start} for s in rows]


@router.get("/activity")
def activity(limit: int = Query(100, ge=1, le=500), action: str | None = None, _: User = Depends(require_admin),
             db: Session = Depends(get_db)):
    q = select(ActivityLog)
    if action:
        q = q.where(ActivityLog.action.like(f"{action}%"))
    rows = db.scalars(q.order_by(ActivityLog.created_at.desc()).limit(limit)).all()
    return [{"id": a.id, "action": a.action, "entity_type": a.entity_type, "entity_id": a.entity_id,
             "project_id": a.project_id, "actor_name": a.actor.full_name if a.actor else "System",
             "ip_address": a.ip_address, "details": a.details, "created_at": a.created_at} for a in rows]


@router.get("/issues")
def list_issues(status: str | None = None, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    q = select(IssueReport)
    if status:
        q = q.where(IssueReport.status == status)
    return [_issue(i) for i in db.scalars(q.order_by(IssueReport.created_at.desc()).limit(200)).all()]


@router.patch("/issues/{issue_id}")
def update_issue(issue_id: str, body: IssuePatch, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    i = db.get(IssueReport, issue_id)
    if not i:
        raise not_found("Issue")
    i.status = body.status
    if body.admin_note is not None:
        i.admin_note = body.admin_note
    notify(db, i.reporter_id, "issue_updated", f"Your report “{i.subject}” is now {body.status.replace('_', ' ')}",
           body.admin_note or "", link="/support")
    log_activity(db, admin.id, "admin.issue_updated", "issue", i.id, details={"status": body.status})
    db.commit()
    return _issue(i)


def _issue(i: IssueReport) -> dict:
    return {"id": i.id, "subject": i.subject, "body": i.body, "status": i.status, "admin_note": i.admin_note,
            "project_id": i.project_id, "reporter": i.reporter.full_name, "reporter_email": i.reporter.email,
            "created_at": i.created_at, "updated_at": i.updated_at}


@issues.post("", status_code=201)
def report_issue(body: IssueIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.project_id:
        from app.core.deps import load_project

        load_project(db, body.project_id, user)
    i = IssueReport(reporter_id=user.id, **body.model_dump())
    db.add(i)
    db.flush()
    for admin_id in db.scalars(select(User.id).join(Role, Role.id == User.role_id).where(Role.name == ROLE_ADMIN)).all():
        notify(db, admin_id, "issue_reported", f"New issue: {body.subject}", body.body[:300], link="/admin?tab=issues")
    db.commit()
    return _issue(i)


@issues.get("/mine")
def my_issues(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [_issue(i) for i in db.scalars(select(IssueReport).where(IssueReport.reporter_id == user.id)
                                          .order_by(IssueReport.created_at.desc())).all()]
