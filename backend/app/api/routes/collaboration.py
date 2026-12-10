from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.api.serializers import comment_out, elevation_out
from app.core.deps import get_current_user, load_elevation, load_project
from app.core.errors import AppError, bad_request, forbidden, not_found
from app.db.base import utcnow
from app.db.session import get_db
from app.models import ROLE_ADMIN, ROLE_CUSTOMER, Approval, Comment, Elevation, Notification, User
from app.schemas.api import CommentIn, CommentOut, DecisionIn, ElevationOut, NotificationOut, Page
from app.services.activity import log_activity, notify

router = APIRouter(tags=["collaboration"])


def _counterparty(user: User, project) -> str | None:
    """Who should be notified about an action: customer -> designer, designer -> customer."""
    if user.role_name == ROLE_CUSTOMER:
        return project.designer_id
    if project.customer and project.customer.user_id and project.shared_with_customer_at:
        return project.customer.user_id
    return None


# ------------------------------------------------------------------ comments & modification requests
@router.get("/projects/{project_id}/comments", response_model=list[CommentOut])
def list_comments(project_id: str, elevation_id: str | None = None, user: User = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    project = load_project(db, project_id, user)
    q = select(Comment).where(Comment.project_id == project.id, Comment.deleted_at.is_(None))
    if elevation_id:
        q = q.where(Comment.elevation_id == elevation_id)
    if user.role_name == ROLE_CUSTOMER:
        hidden = select(Elevation.id).where(Elevation.project_id == project.id, Elevation.shared_at.is_(None))
        q = q.where((Comment.elevation_id.is_(None)) | (Comment.elevation_id.not_in(hidden)))
    return [comment_out(c) for c in db.scalars(q.order_by(Comment.created_at)).all()]


@router.post("/projects/{project_id}/comments", response_model=CommentOut, status_code=201)
def create_comment(project_id: str, body: CommentIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    project = load_project(db, project_id, user)
    e = None
    if body.elevation_id:
        e, _ = load_elevation(db, body.elevation_id, user)
        if e.project_id != project.id:
            raise bad_request("Design does not belong to this project", code="invalid_elevation")
    if body.kind == "modification_request":
        if user.role_name != ROLE_CUSTOMER:
            raise forbidden("Only the customer can request modifications")
        if not e:
            raise bad_request("Choose the design you want changed", code="elevation_required")
    c = Comment(project_id=project.id, elevation_id=e.id if e else None,
                elevation_version_id=e.current_version_id if e else None, author_id=user.id, kind=body.kind, body=body.body)
    db.add(c)
    if e and body.kind == "modification_request":
        e.status = "changes_requested"
    db.flush()
    target = _counterparty(user, project)
    title = (f"Modification requested on “{e.name}”" if body.kind == "modification_request"
             else f"New comment from {user.full_name}")
    notify(db, target, body.kind, title, body.body[:300],
           link=f"/projects/{project.id}/elevations/{e.id}" if e else f"/projects/{project.id}", project_id=project.id)
    log_activity(db, user.id, "modification.requested" if body.kind == "modification_request" else "comment.created",
                 "comment", c.id, project_id=project.id, details={"elevation_id": e.id if e else None})
    db.commit()
    return comment_out(c)


@router.post("/comments/{comment_id}/resolve", response_model=CommentOut)
def resolve_comment(comment_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = db.get(Comment, comment_id)
    if not c or c.deleted_at is not None:
        raise not_found("Comment")
    project = load_project(db, c.project_id, user)
    if user.role_name == ROLE_CUSTOMER and c.author_id != user.id:
        raise forbidden()
    c.status, c.resolved_at = "resolved", utcnow()
    log_activity(db, user.id, "comment.resolved", "comment", c.id, project_id=project.id)
    db.commit()
    return comment_out(c)


@router.delete("/comments/{comment_id}", status_code=204)
def delete_comment(comment_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = db.get(Comment, comment_id)
    if not c or c.deleted_at is not None:
        raise not_found("Comment")
    load_project(db, c.project_id, user)
    if c.author_id != user.id and user.role_name != ROLE_ADMIN:
        raise forbidden("You can only delete your own comments")
    c.deleted_at = utcnow()
    db.commit()


# ------------------------------------------------------------------ approvals
@router.post("/elevations/{elevation_id}/decision", response_model=ElevationOut)
def decide(elevation_id: str, body: DecisionIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role_name != ROLE_CUSTOMER:
        raise forbidden("Only the customer can approve or reject a design")
    e, project = load_elevation(db, elevation_id, user)
    if not e.current_version_id:
        raise bad_request("This design has no version to decide on")
    if body.decision == "approved":
        other = db.scalar(select(Elevation).where(Elevation.project_id == project.id, Elevation.status == "approved",
                                                  Elevation.id != e.id, Elevation.deleted_at.is_(None)))
        if other:
            raise AppError(409, "already_approved", f"“{other.name}” is already approved for this project. "
                                                    "Ask your designer to reopen it first.")
    db.add(Approval(elevation_id=e.id, elevation_version_id=e.current_version_id, decided_by=user.id,
                    decision=body.decision, note=body.note))
    e.status = body.decision
    if body.decision == "approved":
        project.status = "approved"
    notify(db, project.designer_id, f"design_{body.decision}",
           f"{user.full_name} {body.decision} “{e.name}”", body.note or "",
           link=f"/projects/{project.id}/elevations/{e.id}", project_id=project.id)
    log_activity(db, user.id, f"elevation.{body.decision}", "elevation", e.id, project_id=project.id,
                 details={"version_id": e.current_version_id, "note": body.note})
    db.commit()
    return elevation_out(db, e, user)


@router.post("/elevations/{elevation_id}/reopen", response_model=ElevationOut)
def reopen(elevation_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    e, project = load_elevation(db, elevation_id, user, edit=True)
    if e.status not in ("approved", "rejected"):
        raise bad_request("Only decided designs can be reopened")
    e.status = "shared" if e.shared_at else "draft"
    if project.status == "approved":
        project.status = "shared" if project.shared_with_customer_at else "designing"
    log_activity(db, user.id, "elevation.reopened", "elevation", e.id, project_id=project.id)
    db.commit()
    return elevation_out(db, e, user)


@router.get("/projects/{project_id}/approvals")
def list_approvals(project_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    project = load_project(db, project_id, user)
    rows = db.execute(select(Approval, Elevation).join(Elevation, Elevation.id == Approval.elevation_id)
                      .where(Elevation.project_id == project.id).order_by(Approval.created_at.desc())).all()
    return [{"id": a.id, "elevation_id": e.id, "elevation_name": e.name, "elevation_version_id": a.elevation_version_id,
             "decision": a.decision, "note": a.note, "by": a.decider.full_name, "created_at": a.created_at} for a, e in rows]


# ------------------------------------------------------------------ notifications
@router.get("/notifications", response_model=Page[NotificationOut])
def list_notifications(unread: bool = False, page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    q = select(Notification).where(Notification.user_id == user.id)
    if unread:
        q = q.where(Notification.read_at.is_(None))
    total = db.scalar(select(func.count()).select_from(q.subquery()))
    items = db.scalars(q.order_by(Notification.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return Page(items=[NotificationOut.model_validate(n) for n in items], total=total, page=page, page_size=page_size)


@router.get("/notifications/unread-count")
def unread_count(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"count": db.scalar(select(func.count()).select_from(Notification).where(
        Notification.user_id == user.id, Notification.read_at.is_(None))) or 0}


@router.post("/notifications/{notification_id}/read", response_model=NotificationOut)
def mark_read(notification_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n or n.user_id != user.id:
        raise not_found("Notification")
    n.read_at = n.read_at or utcnow()
    db.commit()
    return NotificationOut.model_validate(n)


@router.post("/notifications/read-all")
def mark_all_read(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    res = db.execute(update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None))
                     .values(read_at=utcnow()))
    db.commit()
    return {"updated": res.rowcount}
