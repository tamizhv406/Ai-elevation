from __future__ import annotations

from sqlalchemy.orm import Session

from app.models import ActivityLog, Notification


def log_activity(db: Session, actor_id: str | None, action: str, entity_type: str, entity_id: str | None = None, *,
                 project_id: str | None = None, details: dict | None = None, ip: str | None = None) -> None:
    db.add(ActivityLog(actor_id=actor_id, action=action, entity_type=entity_type, entity_id=entity_id,
                       project_id=project_id, details=details or {}, ip_address=ip))


def notify(db: Session, user_id: str | None, type_: str, title: str, body: str = "", *, link: str | None = None,
           project_id: str | None = None) -> None:
    if not user_id:
        return
    db.add(Notification(user_id=user_id, type=type_, title=title, body=body[:1000], link=link, project_id=project_id))
