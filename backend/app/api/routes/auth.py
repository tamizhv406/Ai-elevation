from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.deps import ACCESS_COOKIE, REFRESH_COOKIE, get_current_user
from app.core.errors import AppError, bad_request
from app.core.ratelimit import client_ip
from app.core.security import (
    create_access_token,
    hash_password,
    hash_token,
    new_opaque_token,
    password_problems,
    verify_password,
)
from app.db.base import utcnow
from app.db.session import get_db
from app.models import ROLE_DESIGNER, AuthToken, GenerationJob, Plan, Project, Role, User
from app.schemas.api import (
    AuthOut,
    ChangePasswordIn,
    EmailIn,
    LoginIn,
    MessageOut,
    ProfileIn,
    RefreshIn,
    RegisterIn,
    ResetPasswordIn,
    TokenIn,
    UserOut,
)
from app.services.activity import log_activity
from app.services.email import link, send_email
from app.services.usage import ensure_subscription, get_subscription, usage_summary

router = APIRouter(prefix="/auth", tags=["auth"])


def user_out(u: User) -> UserOut:
    out = UserOut.model_validate(u)
    out.email_verified = u.email_verified_at is not None
    return out


def issue_one_time_token(db: Session, user: User, purpose: str, hours: int | None = None) -> str:
    s = get_settings()
    # Invalidate previous unused tokens of the same purpose.
    for t in db.scalars(select(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == purpose,
                                                AuthToken.used_at.is_(None))).all():
        t.used_at = utcnow()
    token, h = new_opaque_token()
    db.add(AuthToken(user_id=user.id, purpose=purpose, token_hash=h,
                     expires_at=utcnow() + timedelta(hours=hours or s.email_token_hours)))
    return token


def consume_token(db: Session, token: str, purposes: tuple[str, ...]) -> AuthToken:
    t = db.scalar(select(AuthToken).where(AuthToken.token_hash == hash_token(token)))
    if not t or t.purpose not in purposes or t.used_at is not None or _aware(t.expires_at) < utcnow():
        raise bad_request("This link is invalid or has expired", code="token_invalid")
    t.used_at = utcnow()
    return t


def _aware(dt):
    from datetime import timezone

    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _cookie_secure(request: Request) -> bool:
    s = get_settings()
    if s.cookie_secure or s.env == "production":
        return True
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or proto == "https"


def _issue_session(db: Session, user: User, response: Response, *, secure: bool | None = None) -> AuthOut:
    s = get_settings()
    access = create_access_token(user.id, user.role_name, user.token_version)
    refresh, h = new_opaque_token()
    db.add(AuthToken(user_id=user.id, purpose="refresh", token_hash=h,
                     expires_at=utcnow() + timedelta(days=s.refresh_token_days)))
    is_secure = s.cookie_secure if secure is None else secure
    cookie = dict(httponly=True, secure=is_secure, samesite="lax", path="/")
    response.set_cookie(ACCESS_COOKIE, access, max_age=s.access_token_minutes * 60, **cookie)
    response.set_cookie(REFRESH_COOKIE, refresh, max_age=s.refresh_token_days * 86400, **{**cookie, "path": "/api/auth"})
    return AuthOut(user=user_out(user), access_token=access, refresh_token=refresh, expires_in=s.access_token_minutes * 60)


def _send_verification(db: Session, user: User) -> str:
    token = issue_one_time_token(db, user, "verify_email")
    send_email(user.email, "Verify your email — AI Elevation Studio",
               f"Hello {user.full_name},\n\nConfirm your email address:\n{link('/verify-email?token=' + token)}\n\n"
               "If you did not create an account, ignore this message.")
    return token


@router.post("/register", response_model=MessageOut, status_code=201)
def register(body: RegisterIn, request: Request, db: Session = Depends(get_db)):
    """Self-registration creates a designer account. Customers are invited by designers; admins are seeded."""
    problems = password_problems(body.password)
    if problems:
        raise bad_request("Password must contain " + ", ".join(problems), code="weak_password")
    email = body.email.lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise AppError(409, "email_taken", "An account with this email already exists")
    role = db.scalar(select(Role).where(Role.name == ROLE_DESIGNER))
    user = User(email=email, password_hash=hash_password(body.password), full_name=body.full_name,
                company=body.company, role_id=role.id)
    db.add(user)
    db.flush()
    ensure_subscription(db, user)
    token = _send_verification(db, user)
    log_activity(db, user.id, "auth.register", "user", user.id, ip=client_ip(request))
    db.commit()
    s = get_settings()
    return MessageOut(message="Account created. Check your email to verify your address.",
                      dev_token=token if s.expose_dev_tokens else None)


@router.post("/login", response_model=AuthOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower(), User.deleted_at.is_(None)))
    if not user or not verify_password(body.password, user.password_hash):
        raise AppError(401, "invalid_credentials", "Incorrect email or password")
    if not user.is_active:
        raise AppError(403, "account_disabled", "This account has been disabled. Contact support.")
    if get_settings().require_email_verification and not user.email_verified_at:
        raise AppError(403, "email_unverified", "Please verify your email address before signing in")
    user.last_login_at = utcnow()
    out = _issue_session(db, user, response, secure=_cookie_secure(request))
    log_activity(db, user.id, "auth.login", "user", user.id, ip=client_ip(request))
    db.commit()
    return out


@router.post("/refresh", response_model=AuthOut)
def refresh(request: Request, response: Response, body: RefreshIn | None = None, db: Session = Depends(get_db)):
    token = (body.refresh_token if body else None) or request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise AppError(401, "unauthorized", "No refresh token")
    t = db.scalar(select(AuthToken).where(AuthToken.token_hash == hash_token(token), AuthToken.purpose == "refresh"))
    if not t or _aware(t.expires_at) < utcnow():
        raise AppError(401, "token_invalid", "Session expired, please sign in again")
    user = db.get(User, t.user_id)
    if t.used_at is not None:
        # Refresh token reuse: likely theft. Revoke every session for this user.
        if user:
            user.token_version += 1
            for other in db.scalars(select(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == "refresh",
                                                            AuthToken.used_at.is_(None))).all():
                other.used_at = utcnow()
            db.commit()
        raise AppError(401, "token_invalid", "Session expired, please sign in again")
    if not user or not user.is_active or user.deleted_at is not None:
        raise AppError(401, "token_invalid", "Session expired, please sign in again")
    t.used_at = utcnow()  # rotation
    out = _issue_session(db, user, response, secure=_cookie_secure(request))
    db.commit()
    return out


@router.post("/logout", response_model=MessageOut)
def logout(request: Request, response: Response, body: RefreshIn | None = None, db: Session = Depends(get_db)):
    token = (body.refresh_token if body else None) or request.cookies.get(REFRESH_COOKIE)
    if token:
        t = db.scalar(select(AuthToken).where(AuthToken.token_hash == hash_token(token), AuthToken.purpose == "refresh"))
        if t and t.used_at is None:
            t.used_at = utcnow()
            db.commit()
    is_secure = _cookie_secure(request)
    response.delete_cookie(ACCESS_COOKIE, path="/", httponly=True, secure=is_secure, samesite="lax")
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth", httponly=True, secure=is_secure, samesite="lax")
    return MessageOut(message="Signed out")


@router.post("/logout-all", response_model=MessageOut)
def logout_all(request: Request, response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user.token_version += 1
    for t in db.scalars(select(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == "refresh",
                                                AuthToken.used_at.is_(None))).all():
        t.used_at = utcnow()
    db.commit()
    is_secure = _cookie_secure(request)
    response.delete_cookie(ACCESS_COOKIE, path="/", httponly=True, secure=is_secure, samesite="lax")
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth", httponly=True, secure=is_secure, samesite="lax")
    return MessageOut(message="Signed out of all devices")


def _readonly_usage(db: Session, user: User) -> dict:
    sub = get_subscription(db, user)
    if sub:
        return usage_summary(db, user)
    plan = db.scalar(select(Plan).where(Plan.code == "free"))
    used = db.scalar(
        select(func.count())
        .select_from(GenerationJob)
        .where(
            GenerationJob.requested_by == user.id,
            GenerationJob.kind.in_(("elevation_batch", "concept_render")),
            GenerationJob.status != "cancelled",
        )
    ) or 0
    projects = db.scalar(
        select(func.count())
        .select_from(Project)
        .where(Project.designer_id == user.id, Project.deleted_at.is_(None))
    ) or 0
    return {
        "plan": "free",
        "plan_name": plan.name if plan else "Free",
        "status": "active",
        "generation_limit": plan.monthly_generation_limit if plan else 10,
        "generations_used": used,
        "max_projects": plan.max_projects if plan else 3,
        "projects_used": projects,
        "period_start": user.created_at,
    }


@router.get("/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    data = user_out(user).model_dump()
    if user.role_name != "customer":
        data["usage"] = _readonly_usage(db, user)
    return data


@router.patch("/me", response_model=UserOut)
def update_me(body: ProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    for k, v in body.model_dump(exclude_unset=True).items():
        if k == "full_name" and not v:
            continue
        setattr(user, k, v)
    db.commit()
    return user_out(user)


@router.post("/verify-email", response_model=MessageOut)
def verify_email(body: TokenIn, db: Session = Depends(get_db)):
    t = consume_token(db, body.token, ("verify_email",))
    user = db.get(User, t.user_id)
    user.email_verified_at = user.email_verified_at or utcnow()
    db.commit()
    return MessageOut(message="Email verified")


@router.post("/resend-verification", response_model=MessageOut)
def resend_verification(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.email_verified_at:
        return MessageOut(message="Email already verified")
    token = _send_verification(db, user)
    db.commit()
    return MessageOut(message="Verification email sent", dev_token=token if get_settings().expose_dev_tokens else None)


@router.post("/forgot-password", response_model=MessageOut)
def forgot_password(body: EmailIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower(), User.deleted_at.is_(None)))
    token = None
    if user and user.is_active:
        token = issue_one_time_token(db, user, "reset_password", hours=2)
        send_email(user.email, "Reset your password — AI Elevation Studio",
                   f"Reset your password (valid for 2 hours):\n{link('/reset-password?token=' + token)}\n\n"
                   "If you did not request this, you can ignore this email.")
        db.commit()
    # Same response whether or not the account exists (no user enumeration).
    return MessageOut(message="If an account exists for that email, a reset link has been sent.",
                      dev_token=token if get_settings().expose_dev_tokens else None)


@router.post("/reset-password", response_model=MessageOut)
def reset_password(body: ResetPasswordIn, request: Request, db: Session = Depends(get_db)):
    problems = password_problems(body.password)
    if problems:
        raise bad_request("Password must contain " + ", ".join(problems), code="weak_password")
    t = consume_token(db, body.token, ("reset_password", "invite"))
    user = db.get(User, t.user_id)
    user.password_hash = hash_password(body.password)
    user.token_version += 1  # sign out other sessions
    if t.purpose == "invite":
        user.email_verified_at = user.email_verified_at or utcnow()  # invite link proves mailbox ownership
    log_activity(db, user.id, "auth.password_reset" if t.purpose != "invite" else "auth.invite_accepted", "user", user.id,
                 ip=client_ip(request))
    db.commit()
    return MessageOut(message="Password updated. You can now sign in.")


@router.post("/change-password", response_model=AuthOut)
def change_password(
    body: ChangePasswordIn,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(body.current_password, user.password_hash):
        raise bad_request("Current password is incorrect", code="invalid_credentials")
    problems = password_problems(body.new_password)
    if problems:
        raise bad_request("Password must contain " + ", ".join(problems), code="weak_password")
    user.password_hash = hash_password(body.new_password)
    user.token_version += 1
    out = _issue_session(db, user, response, secure=_cookie_secure(request))  # other sessions are revoked; this device gets fresh tokens
    db.commit()
    return out
