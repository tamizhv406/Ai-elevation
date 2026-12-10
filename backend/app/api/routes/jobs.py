from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import load_project, require_designer
from app.core.errors import AppError, not_found
from app.db.base import utcnow
from app.db.session import get_db
from app.models import ROLE_ADMIN, GenerationJob, User
from app.schemas.api import JobOut

router = APIRouter(prefix="/generation-jobs", tags=["generation-jobs"])


def _load(db: Session, job_id: str, user: User) -> GenerationJob:
    j = db.get(GenerationJob, job_id)
    if not j:
        raise not_found("Job")
    if user.role_name != ROLE_ADMIN:
        load_project(db, j.project_id, user, edit=True)
    return j


@router.get("", response_model=list[JobOut])
def list_jobs(project_id: str | None = None, status: str | None = None, limit: int = Query(50, ge=1, le=200),
              user: User = Depends(require_designer), db: Session = Depends(get_db)):
    q = select(GenerationJob)
    if project_id:
        load_project(db, project_id, user, edit=True)
        q = q.where(GenerationJob.project_id == project_id)
    elif user.role_name != ROLE_ADMIN:
        q = q.where(GenerationJob.requested_by == user.id)
    if status:
        q = q.where(GenerationJob.status == status)
    return [JobOut.model_validate(j) for j in db.scalars(q.order_by(GenerationJob.created_at.desc()).limit(limit)).all()]


@router.get("/{job_id}", response_model=JobOut)
def get_job(job_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    return JobOut.model_validate(_load(db, job_id, user))


@router.post("/{job_id}/cancel", response_model=JobOut)
def cancel(job_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    j = _load(db, job_id, user)
    if j.status != "queued":
        raise AppError(409, "not_cancellable", "Only queued jobs can be cancelled")
    j.status, j.finished_at = "cancelled", utcnow()
    db.commit()
    return JobOut.model_validate(j)


@router.post("/{job_id}/retry", response_model=JobOut)
def retry(job_id: str, user: User = Depends(require_designer), db: Session = Depends(get_db)):
    j = _load(db, job_id, user)
    if j.status not in ("failed", "cancelled"):
        raise AppError(409, "not_retryable", "Only failed or cancelled jobs can be retried")
    j.status, j.error, j.progress, j.started_at, j.finished_at = "queued", None, 0.0, None, None
    db.commit()
    return JobOut.model_validate(j)
