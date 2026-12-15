"""Subscription usage limits."""
from __future__ import annotations

from datetime import timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError
from app.db.base import utcnow
from app.models import ROLE_ADMIN, ActivityLog, GenerationJob, Plan, Project, Subscription, User


def get_subscription(db: Session, user: User) -> Subscription | None:
    return db.scalar(select(Subscription).where(Subscription.user_id == user.id))


def ensure_subscription(db: Session, user: User, plan_code: str = "free") -> Subscription:
    sub = get_subscription(db, user)
    if sub:
        return sub
    plan = db.scalar(select(Plan).where(Plan.code == plan_code))
    if not plan:
        plan = Plan(code=plan_code, name=plan_code.title(), monthly_generation_limit=10, max_projects=3)
        db.add(plan)
        db.flush()
    sub = Subscription(user_id=user.id, plan_id=plan.id)
    db.add(sub)
    db.flush()
    return sub


def usage_summary(db: Session, user: User) -> dict:
    sub = ensure_subscription(db, user)
    limit = sub.generation_limit_override or sub.plan.monthly_generation_limit
    used = db.scalar(select(func.count()).select_from(GenerationJob).where(
        GenerationJob.requested_by == user.id, GenerationJob.kind.in_(("elevation_batch", "concept_render")),
        GenerationJob.created_at >= sub.current_period_start, GenerationJob.status != "cancelled")) or 0
    projects = db.scalar(select(func.count()).select_from(Project).where(
        Project.designer_id == user.id, Project.deleted_at.is_(None))) or 0
    return {"plan": sub.plan.code, "plan_name": sub.plan.name, "status": sub.status, "generation_limit": limit,
            "generations_used": used, "max_projects": sub.plan.max_projects, "projects_used": projects,
            "period_start": sub.current_period_start}


def check_generation_quota(db: Session, user: User) -> None:
    if user.role_name == ROLE_ADMIN:
        return
    u = usage_summary(db, user)
    if u["status"] != "active":
        raise AppError(402, "subscription_inactive", "Your subscription is not active")
    if u["generations_used"] >= u["generation_limit"]:
        raise AppError(402, "quota_exceeded", f"Monthly generation limit reached ({u['generation_limit']}). Upgrade your plan.")


def check_project_quota(db: Session, user: User) -> None:
    if user.role_name == ROLE_ADMIN:
        return
    u = usage_summary(db, user)
    if u["projects_used"] >= u["max_projects"]:
        raise AppError(402, "quota_exceeded", f"Project limit reached ({u['max_projects']}) for your plan.")


def get_daily_llm_calls(db: Session, user: User) -> int:
    today_start = utcnow().astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    return int(
        db.scalar(
            select(func.count())
            .select_from(ActivityLog)
            .where(
                ActivityLog.actor_id == user.id,
                ActivityLog.action == "copilot.llm_call",
                ActivityLog.created_at >= today_start,
            )
        )
        or 0
    )


def check_llm_copilot_quota(db: Session, user: User, *, limit: int | None = None, strict: bool = True) -> bool:
    """Enforce daily per-user LLM Copilot intent limit (returns True if allowed)."""
    eff_limit = limit if limit is not None else int(get_settings().llm_daily_user_limit)
    if eff_limit <= 0:
        if strict:
            raise AppError(429, "llm_daily_limit_reached", "Daily AI intent limit reached (0/day).")
        return False
    used = get_daily_llm_calls(db, user)
    if used >= eff_limit:
        if strict:
            raise AppError(
                429,
                "llm_daily_limit_reached",
                f"Daily AI intent limit reached ({eff_limit}/day). Try again tomorrow or switch to Studio AI Instant rules.",
            )
        return False
    return True


def record_llm_copilot_call(
    db: Session,
    user: User,
    *,
    project_id: str | None = None,
    elevation_id: str | None = None,
    provider: str = "gemini",
) -> None:
    """Record one billed LLM intent parse attempt for daily quota tracking."""
    db.add(
        ActivityLog(
            actor_id=user.id,
            project_id=project_id,
            action="copilot.llm_call",
            entity_type="elevation",
            entity_id=elevation_id,
            details={"provider": provider},
        )
    )
    db.flush()
