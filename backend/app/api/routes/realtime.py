"""Authenticated Server-Sent Events (SSE) and WebSocket realtime streams."""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import ACCESS_COOKIE, can_view_project, get_current_user, load_project, require_designer
from app.core.errors import not_found
from app.core.logging import reset_request_id, resolve_request_id, set_request_id
from app.core.security import decode_access_token
from app.db.session import SessionLocal, get_db
from app.models import ROLE_ADMIN, ROLE_DESIGNER, GenerationJob, Notification, Project, User
from app.schemas.api import JobOut, NotificationOut

log = logging.getLogger("app.realtime")

router = APIRouter(prefix="/realtime", tags=["realtime"])

_SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}
_KEEPALIVE_INTERVAL_SECONDS = 15.0


def _format_sse(event: str, data: Any, event_id: str | int | None = None) -> str:
    lines: list[str] = []
    if event_id is not None:
        lines.append(f"id: {event_id}")
    lines.append(f"event: {event}")
    payload = json.dumps(data, default=str)
    for line in payload.splitlines():
        lines.append(f"data: {line}")
    return "\n".join(lines) + "\n\n"


def _query_jobs(
    db: Session,
    *,
    user_id: str,
    role_name: str,
    project_id: str | None = None,
    job_id: str | None = None,
    limit: int = 50,
) -> list[GenerationJob]:
    q = select(GenerationJob)
    if job_id:
        q = q.where(GenerationJob.id == job_id)
    elif project_id:
        q = q.where(GenerationJob.project_id == project_id)
    elif role_name != ROLE_ADMIN:
        q = q.where(GenerationJob.requested_by == user_id)
    return list(db.scalars(q.order_by(GenerationJob.created_at.desc()).limit(limit)).all())


def _job_signature(job: GenerationJob) -> tuple[str, float, str | None, str | None]:
    finished = job.finished_at.isoformat() if job.finished_at else None
    return (job.status, round(float(job.progress or 0.0), 4), job.error, finished)


@router.get("/jobs/stream")
async def stream_jobs(
    request: Request,
    project_id: str | None = None,
    job_id: str | None = None,
    poll_interval: float = Query(0.5, ge=0.05, le=10.0),
    max_events: int | None = Query(None, ge=1, le=1000),
    user: User = Depends(require_designer),
    db: Session = Depends(get_db),
):
    """Stream generation job updates over Server-Sent Events (SSE)."""
    if job_id:
        job = db.get(GenerationJob, job_id)
        if not job or (project_id and job.project_id != project_id):
            raise not_found("Job")
        if user.role_name != ROLE_ADMIN:
            load_project(db, job.project_id, user, edit=True)
    elif project_id:
        load_project(db, project_id, user, edit=True)

    user_id = user.id
    role_name = user.role_name

    async def event_generator():
        seen: dict[str, tuple[str, float, str | None, str | None]] = {}
        seq = 0
        sent = 0
        last_activity = time.monotonic()

        try:
            with SessionLocal() as poll_db:
                initial_jobs = _query_jobs(
                    poll_db,
                    user_id=user_id,
                    role_name=role_name,
                    project_id=project_id,
                    job_id=job_id,
                )
            for j in initial_jobs:
                seen[j.id] = _job_signature(j)
            seq += 1
            sent += 1
            yield _format_sse(
                "snapshot",
                {"jobs": [JobOut.model_validate(j).model_dump(mode="json") for j in initial_jobs]},
                event_id=seq,
            )
            if max_events is not None and sent >= max_events:
                return

            while True:
                await asyncio.sleep(poll_interval)
                if await request.is_disconnected():
                    break

                with SessionLocal() as poll_db:
                    current_jobs = _query_jobs(
                        poll_db,
                        user_id=user_id,
                        role_name=role_name,
                        project_id=project_id,
                        job_id=job_id,
                    )

                emitted = False
                for j in reversed(current_jobs):
                    sig = _job_signature(j)
                    if seen.get(j.id) != sig:
                        seen[j.id] = sig
                        seq += 1
                        sent += 1
                        emitted = True
                        last_activity = time.monotonic()
                        yield _format_sse(
                            "job",
                            JobOut.model_validate(j).model_dump(mode="json"),
                            event_id=seq,
                        )
                        if max_events is not None and sent >= max_events:
                            return

                if not emitted and time.monotonic() - last_activity >= _KEEPALIVE_INTERVAL_SECONDS:
                    last_activity = time.monotonic()
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            return

    return StreamingResponse(event_generator(), media_type="text/event-stream", headers=_SSE_HEADERS)


@router.get("/notifications/stream")
async def stream_notifications(
    request: Request,
    unread_only: bool = False,
    poll_interval: float = Query(0.5, ge=0.05, le=10.0),
    max_events: int | None = Query(None, ge=1, le=1000),
    user: User = Depends(get_current_user),
):
    """Stream authenticated user's notifications and unread count over SSE."""
    user_id = user.id

    def _fetch_notifications(poll_db: Session) -> tuple[int, list[Notification]]:
        unread = (
            poll_db.scalar(
                select(func.count())
                .select_from(Notification)
                .where(Notification.user_id == user_id, Notification.read_at.is_(None))
            )
            or 0
        )
        q = select(Notification).where(Notification.user_id == user_id)
        if unread_only:
            q = q.where(Notification.read_at.is_(None))
        rows = list(poll_db.scalars(q.order_by(Notification.created_at.desc()).limit(30)).all())
        return unread, rows

    async def event_generator():
        seq = 0
        sent = 0
        last_activity = time.monotonic()
        seen_ids: set[str] = set()
        last_unread: int | None = None

        try:
            with SessionLocal() as poll_db:
                unread, rows = _fetch_notifications(poll_db)
            seen_ids.update(n.id for n in rows)
            last_unread = unread
            seq += 1
            sent += 1
            yield _format_sse(
                "snapshot",
                {
                    "unread_count": unread,
                    "notifications": [NotificationOut.model_validate(n).model_dump(mode="json") for n in rows],
                },
                event_id=seq,
            )
            if max_events is not None and sent >= max_events:
                return

            while True:
                await asyncio.sleep(poll_interval)
                if await request.is_disconnected():
                    break

                with SessionLocal() as poll_db:
                    unread, rows = _fetch_notifications(poll_db)

                emitted = False
                for n in reversed(rows):
                    if n.id not in seen_ids:
                        seen_ids.add(n.id)
                        seq += 1
                        sent += 1
                        emitted = True
                        last_activity = time.monotonic()
                        yield _format_sse(
                            "notification",
                            NotificationOut.model_validate(n).model_dump(mode="json"),
                            event_id=seq,
                        )
                        if max_events is not None and sent >= max_events:
                            return

                if unread != last_unread:
                    last_unread = unread
                    seq += 1
                    sent += 1
                    emitted = True
                    last_activity = time.monotonic()
                    yield _format_sse("unread_count", {"count": unread}, event_id=seq)
                    if max_events is not None and sent >= max_events:
                        return

                if not emitted and time.monotonic() - last_activity >= _KEEPALIVE_INTERVAL_SECONDS:
                    last_activity = time.monotonic()
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            return

    return StreamingResponse(event_generator(), media_type="text/event-stream", headers=_SSE_HEADERS)


def _extract_ws_token(websocket: WebSocket, token: str | None) -> str | None:
    auth = websocket.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    if token:
        return token.strip()
    return websocket.cookies.get(ACCESS_COOKIE)


def _authenticate_ws(websocket: WebSocket, token: str | None) -> tuple[str, str] | None:
    raw = _extract_ws_token(websocket, token)
    if not raw:
        return None
    data = decode_access_token(raw)
    if not data:
        return None
    with SessionLocal() as db:
        user = db.get(User, data["sub"])
        if not user or user.deleted_at is not None or not user.is_active or user.token_version != data.get("tv"):
            return None
        return user.id, user.role_name


def _can_access_project_ws(user_id: str, project_id: str) -> bool:
    with SessionLocal() as db:
        user = db.get(User, user_id)
        project = db.get(Project, project_id)
        if not user or not project or project.deleted_at is not None:
            return False
        return can_view_project(user, project)


@router.websocket("/ws")
async def realtime_ws(
    websocket: WebSocket,
    project_id: str | None = None,
    token: str | None = None,
    poll_interval: float = Query(0.5, ge=0.05, le=10.0),
):
    """Authenticated WebSocket channel pushing project job and user notification updates."""
    auth = _authenticate_ws(websocket, token)
    if auth is None:
        await websocket.close(code=1008, reason="Authentication required")
        return
    user_id, role_name = auth

    if project_id and not _can_access_project_ws(user_id, project_id):
        await websocket.close(code=1008, reason="Project not found or forbidden")
        return

    req_id = resolve_request_id(websocket.headers.get("x-request-id"))
    rid_token = set_request_id(req_id)
    subscribed_project_id = project_id
    can_stream_jobs = role_name in (ROLE_DESIGNER, ROLE_ADMIN)

    seen_jobs: dict[str, tuple[str, float, str | None, str | None]] = {}
    seen_notifications: set[str] = set()

    try:
        with SessionLocal() as db:
            initial_notifs = list(
                db.scalars(
                    select(Notification)
                    .where(Notification.user_id == user_id)
                    .order_by(Notification.created_at.desc())
                    .limit(30)
                ).all()
            )
            seen_notifications.update(n.id for n in initial_notifs)
            if can_stream_jobs:
                for j in _query_jobs(
                    db,
                    user_id=user_id,
                    role_name=role_name,
                    project_id=subscribed_project_id,
                ):
                    seen_jobs[j.id] = _job_signature(j)

        await websocket.accept()
        await websocket.send_json(
            {
                "type": "connected",
                "user_id": user_id,
                "project_id": subscribed_project_id,
                "request_id": req_id,
            }
        )

        while True:
            try:
                raw_msg = await asyncio.wait_for(websocket.receive_text(), timeout=poll_interval)
                try:
                    msg = json.loads(raw_msg)
                except json.JSONDecodeError:
                    await websocket.send_json({"type": "error", "code": "invalid_json", "message": "Expected JSON payload"})
                    continue

                if not isinstance(msg, dict):
                    continue

                msg_type = msg.get("type")
                if msg_type == "ping":
                    await websocket.send_json({"type": "pong"})
                elif msg_type == "subscribe":
                    next_pid = msg.get("project_id")
                    if next_pid is None or isinstance(next_pid, str) and _can_access_project_ws(user_id, next_pid):
                        subscribed_project_id = next_pid
                        seen_jobs.clear()
                        await websocket.send_json({"type": "subscribed", "project_id": subscribed_project_id})
                    else:
                        await websocket.send_json(
                            {"type": "error", "code": "forbidden", "message": "Cannot access project"}
                        )
            except asyncio.TimeoutError:
                with SessionLocal() as db:
                    notifs = list(
                        db.scalars(
                            select(Notification)
                            .where(Notification.user_id == user_id)
                            .order_by(Notification.created_at.desc())
                            .limit(30)
                        ).all()
                    )
                    jobs = (
                        _query_jobs(
                            db,
                            user_id=user_id,
                            role_name=role_name,
                            project_id=subscribed_project_id,
                        )
                        if can_stream_jobs
                        else []
                    )

                for n in reversed(notifs):
                    if n.id not in seen_notifications:
                        seen_notifications.add(n.id)
                        await websocket.send_json(
                            {
                                "type": "notification",
                                "data": NotificationOut.model_validate(n).model_dump(mode="json"),
                            }
                        )

                for j in reversed(jobs):
                    sig = _job_signature(j)
                    if seen_jobs.get(j.id) != sig:
                        seen_jobs[j.id] = sig
                        await websocket.send_json(
                            {
                                "type": "job",
                                "data": JobOut.model_validate(j).model_dump(mode="json"),
                            }
                        )
    except (WebSocketDisconnect, asyncio.CancelledError):
        log.debug("WebSocket disconnected (user_id=%s)", user_id)
    finally:
        reset_request_id(rid_token)
