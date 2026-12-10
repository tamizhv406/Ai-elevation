from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.routes.auth import issue_one_time_token
from app.api.serializers import customer_out, project_out
from app.core.config import get_settings
from app.core.deps import require_designer
from app.core.errors import AppError, conflict, not_found
from app.core.ratelimit import client_ip
from app.db.base import utcnow
from app.db.session import get_db
from app.models import ROLE_ADMIN, ROLE_CUSTOMER, Approval, Customer, Elevation, Project, Role, User
from app.schemas.api import CustomerIn, CustomerOut, CustomerPatch, MessageOut, Page
from app.services.activity import log_activity
from app.services.email import link, send_email

router = APIRouter(prefix="/customers", tags=["customers"])


def _load(db: Session, cid: str, user: User) -> Customer:
    c = db.get(Customer, cid)
    if not c or c.deleted_at is not None or (user.role_name != ROLE_ADMIN and c.designer_id != user.id):
        raise not_found("Customer")
    return c


@router.get("", response_model=Page[CustomerOut])
def list_customers(q: str | None = Query(None, max_length=100), page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                   sort: str = Query("-created_at", pattern="^-?(created_at|full_name)$"),
                   user: User = Depends(require_designer), db: Session = Depends(get_db)):
    query = select(Customer).where(Customer.deleted_at.is_(None))
    if user.role_name != ROLE_ADMIN:
        query = query.where(Customer.designer_id == user.id)
    if q:
        like = f"%{q.lower()}%"
        query = query.where(or_(func.lower(Customer.full_name).like(like), func.lower(Customer.email).like(like),
                                Customer.phone.like(f"%{q}%")))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    col = getattr(Customer, sort.lstrip("-"))
    query = query.order_by(col.desc() if sort.startswith("-") else col.asc())
    items = db.scalars(query.offset((page - 1) * page_size).limit(page_size)).all()
    return Page(items=[customer_out(db, c) for c in items], total=total, page=page, page_size=page_size)


@router.post("", response_model=CustomerOut, status_code=201)
def create_customer(body: CustomerIn, request: Request, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    email = body.email.lower()
    if db.scalar(select(Customer).where(Customer.designer_id == user.id, func.lower(Customer.email) == email,
                                        Customer.deleted_at.is_(None))):
        raise conflict("You already have a customer with this email", code="customer_exists")
    c = Customer(designer_id=user.id, **{**body.model_dump(), "email": email})
    db.add(c)
    db.flush()
    log_activity(db, user.id, "customer.created", "customer", c.id, ip=client_ip(request))
    db.commit()
    return customer_out(db, c)


@router.get("/{customer_id}", response_model=CustomerOut)
def get_customer(customer_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    return customer_out(db, _load(db, customer_id, user))


@router.patch("/{customer_id}", response_model=CustomerOut)
def update_customer(customer_id: str, body: CustomerPatch, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    c = _load(db, customer_id, user)
    data = body.model_dump(exclude_unset=True)
    if "email" in data and data["email"]:
        data["email"] = data["email"].lower()
        if c.user_id and data["email"] != c.email:
            raise AppError(400, "email_locked", "This customer already has portal access; their email cannot be changed here")
        dup = db.scalar(select(Customer).where(Customer.designer_id == c.designer_id, func.lower(Customer.email) == data["email"],
                                               Customer.id != c.id, Customer.deleted_at.is_(None)))
        if dup:
            raise conflict("You already have a customer with this email", code="customer_exists")
    for k, v in data.items():
        if k in ("full_name", "email") and not v:
            continue
        setattr(c, k, v)
    log_activity(db, user.id, "customer.updated", "customer", c.id)
    db.commit()
    return customer_out(db, c)


@router.delete("/{customer_id}", status_code=204)
def delete_customer(customer_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    c = _load(db, customer_id, user)
    active = db.scalar(select(func.count()).select_from(Project).where(Project.customer_id == c.id, Project.deleted_at.is_(None)))
    if active:
        raise conflict("Reassign or delete this customer's projects first", code="customer_has_projects")
    c.deleted_at = utcnow()
    log_activity(db, user.id, "customer.deleted", "customer", c.id)
    db.commit()


@router.get("/{customer_id}/history")
def customer_history(customer_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    c = _load(db, customer_id, user)
    projects = db.scalars(select(Project).where(Project.customer_id == c.id, Project.deleted_at.is_(None))
                          .order_by(Project.created_at.desc())).all()
    decisions = []
    if projects:
        rows = db.execute(select(Approval, Elevation).join(Elevation, Elevation.id == Approval.elevation_id)
                          .where(Elevation.project_id.in_([p.id for p in projects])).order_by(Approval.created_at.desc())).all()
        decisions = [{"id": a.id, "elevation_id": e.id, "elevation_name": e.name, "project_id": e.project_id,
                      "decision": a.decision, "note": a.note, "created_at": a.created_at} for a, e in rows]
    return {"customer": customer_out(db, c), "projects": [project_out(db, p) for p in projects], "decisions": decisions}


@router.post("/{customer_id}/invite", response_model=MessageOut)
def invite_customer(customer_id: str, request: Request, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    """Create (or link) the customer's portal account and email them a link to set their password."""
    c = _load(db, customer_id, user)
    account = c.user or db.scalar(select(User).where(func.lower(User.email) == c.email.lower(), User.deleted_at.is_(None)))
    if account and account.role_name != ROLE_CUSTOMER:
        raise conflict("This email belongs to a non-customer account and cannot be linked", code="email_role_conflict")
    if not account:
        role = db.scalar(select(Role).where(Role.name == ROLE_CUSTOMER))
        account = User(email=c.email.lower(), full_name=c.full_name, phone=c.phone, role_id=role.id, password_hash=None)
        db.add(account)
        db.flush()
    c.user_id = account.id
    token = None
    if account.password_hash:
        send_email(account.email, f"{user.full_name} shared a project with you",
                   f"You can now see your projects from {user.full_name} at {link('/login')}.")
        msg = "Customer linked to their existing account and notified."
    else:
        token = issue_one_time_token(db, account, "invite", hours=24 * 7)
        send_email(account.email, f"{user.full_name} invited you to AI Elevation Studio",
                   f"Hello {c.full_name},\n\n{user.full_name} has invited you to review your building's elevation designs.\n"
                   f"Set your password to get started (valid 7 days):\n{link('/reset-password?invite=1&token=' + token)}")
        msg = "Invitation sent."
    log_activity(db, user.id, "customer.invited", "customer", c.id, ip=client_ip(request))
    db.commit()
    return MessageOut(message=msg, dev_token=token if token and get_settings().expose_dev_tokens else None)
