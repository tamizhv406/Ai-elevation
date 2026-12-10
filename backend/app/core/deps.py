"""Request dependencies: authentication, role checks and project-level authorization."""
from __future__ import annotations

from collections.abc import Callable

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, forbidden, not_found
from app.core.security import decode_access_token
from app.db.session import get_db
from app.models import ROLE_ADMIN, ROLE_CUSTOMER, ROLE_DESIGNER, Customer, Elevation, Project, User

ACCESS_COOKIE = "aes_access"
REFRESH_COOKIE = "aes_refresh"
CSRF_HEADER = "x-requested-with"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def _token_from_request(request: Request) -> tuple[str | None, bool]:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip(), False
    cookie = request.cookies.get(ACCESS_COOKIE)
    return (cookie, True) if cookie else (None, False)


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token, via_cookie = _token_from_request(request)
    if not token:
        raise AppError(401, "unauthorized", "Authentication required")
    # CSRF mitigation for cookie-based sessions: state-changing requests must carry a custom header,
    # which browsers do not send cross-site without a CORS preflight.
    if via_cookie and request.method not in SAFE_METHODS and not request.headers.get(CSRF_HEADER):
        raise AppError(403, "csrf", "Missing X-Requested-With header")
    data = decode_access_token(token)
    if not data:
        raise AppError(401, "token_invalid", "Session expired or invalid")
    user = db.get(User, data["sub"])
    if not user or user.deleted_at is not None or not user.is_active or user.token_version != data.get("tv"):
        raise AppError(401, "token_invalid", "Session expired or invalid")
    request.state.user_id = user.id
    return user


def require_roles(*roles: str) -> Callable[..., User]:
    def dep(user: User = Depends(get_current_user)) -> User:
        if user.role_name not in roles:
            raise forbidden("Your role cannot perform this action")
        return user

    return dep


require_designer = require_roles(ROLE_DESIGNER, ROLE_ADMIN)
require_admin = require_roles(ROLE_ADMIN)


# ------------------------------------------------------------------ project-level authorization
def can_view_project(user: User, project: Project) -> bool:
    role = user.role_name
    if role == ROLE_ADMIN:
        return True
    if role == ROLE_DESIGNER:
        return project.designer_id == user.id
    if role == ROLE_CUSTOMER:
        return (
            project.shared_with_customer_at is not None
            and project.customer is not None
            and project.customer.user_id == user.id
            and project.customer.deleted_at is None
        )
    return False


def can_edit_project(user: User, project: Project) -> bool:
    return user.role_name == ROLE_ADMIN or (user.role_name == ROLE_DESIGNER and project.designer_id == user.id)


def load_project(db: Session, project_id: str, user: User, *, edit: bool = False) -> Project:
    project = db.get(Project, project_id)
    # Return 404 (not 403) when the user cannot view, to avoid leaking project existence.
    if not project or project.deleted_at is not None or not can_view_project(user, project):
        raise not_found("Project")
    if edit and not can_edit_project(user, project):
        raise forbidden("Only the project's designer can modify it")
    return project


def customer_visible_elevation(e: Elevation) -> bool:
    return e.shared_at is not None and e.deleted_at is None


def load_elevation(db: Session, elevation_id: str, user: User, *, edit: bool = False) -> tuple[Elevation, Project]:
    e = db.get(Elevation, elevation_id)
    if not e or e.deleted_at is not None:
        raise not_found("Elevation")
    project = load_project(db, e.project_id, user, edit=edit)
    if user.role_name == ROLE_CUSTOMER and not customer_visible_elevation(e):
        raise not_found("Elevation")
    return e, project


def visible_project_ids_query(user: User):
    """SELECT of project ids the user may view (used for list endpoints)."""
    q = select(Project.id).where(Project.deleted_at.is_(None))
    if user.role_name == ROLE_DESIGNER:
        q = q.where(Project.designer_id == user.id)
    elif user.role_name == ROLE_CUSTOMER:
        q = q.join(Customer, Customer.id == Project.customer_id).where(
            Customer.user_id == user.id, Customer.deleted_at.is_(None), Project.shared_with_customer_at.is_not(None)
        )
    return q
