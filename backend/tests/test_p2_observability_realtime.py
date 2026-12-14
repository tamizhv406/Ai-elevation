"""Tests for P2 observability, purge maintenance, runtime proxy, and realtime streams."""
from __future__ import annotations

import io
import json
import logging
import os
import sys
import threading
import time
import types
from datetime import timedelta
from pathlib import Path

import pytest
from starlette.websockets import WebSocketDisconnect

from app import worker
from app.core.config import Settings
from app.core.logging import (
    JsonLogFormatter,
    RequestIdFilter,
    get_request_id,
    reset_request_id,
    set_request_id,
)
from app.core.observability import get_tracer, setup_observability
from app.db.base import utcnow
from app.models import AuthToken, BuildingInput, Elevation, ElevationVersion, GenerationJob, Notification, Project
from app.services.jobs import purge_expired_tokens, purge_orphaned_blobs
from app.services.storage import LocalStorage
from tests.conftest import login, register_designer


def _parse_sse(text: str) -> list[dict[str, object]]:
    events: list[dict[str, object]] = []
    cur: dict[str, object] = {}
    data_lines: list[str] = []
    for raw in text.splitlines():
        if raw == "":
            if cur or data_lines:
                if data_lines:
                    cur["data"] = json.loads("\n".join(data_lines))
                events.append(cur)
                cur = {}
                data_lines = []
            continue
        if raw.startswith(":"):
            continue
        if raw.startswith("id: "):
            cur["id"] = raw[4:]
        elif raw.startswith("event: "):
            cur["event"] = raw[7:]
        elif raw.startswith("data: "):
            data_lines.append(raw[6:])
    if cur or data_lines:
        if data_lines:
            cur["data"] = json.loads("\n".join(data_lines))
        events.append(cur)
    return events


def test_runtime_proxy_replaces_build_time_rewrites() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    next_cfg = (repo_root / "apps" / "web" / "next.config.ts").read_text(encoding="utf-8")
    assert "rewrites()" not in next_cfg
    assert "process.env.BACKEND_URL" not in next_cfg

    proxy_route = repo_root / "apps" / "web" / "src" / "app" / "api" / "[...path]" / "route.ts"
    assert proxy_route.exists()
    src = proxy_route.read_text(encoding="utf-8")
    assert 'cache: "no-store"' in src
    assert "process.env.BACKEND_URL" in src
    assert "getSetCookie" in src
    for method in ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"):
        assert f"export const {method}" in src


def test_structured_json_logging_and_request_id_middleware(client) -> None:
    buf = io.StringIO()
    handler = logging.StreamHandler(buf)
    handler.addFilter(RequestIdFilter())
    handler.setFormatter(JsonLogFormatter())

    http_logger = logging.getLogger("app.http")
    app_logger = logging.getLogger("app.test.ctx")
    http_logger.addHandler(handler)
    app_logger.addHandler(handler)
    old_level = http_logger.level
    http_logger.setLevel(logging.INFO)
    app_logger.setLevel(logging.INFO)

    try:
        token = set_request_id("ctx-req-1")
        try:
            assert get_request_id() == "ctx-req-1"
            app_logger.info("inside context")
        finally:
            reset_request_id(token)
        assert get_request_id() is None

        dh, _ = register_designer(client, "Log Designer")

        # Provided valid X-Request-ID is echoed back and emitted in structured JSON logs.
        r1 = client.get("/api/materials", headers={**dh, "X-Request-ID": "req-abc-123"})
        assert r1.status_code == 200
        assert r1.headers.get("X-Request-ID") == "req-abc-123"

        # Invalid or missing X-Request-ID falls back to generated hex ID.
        r2 = client.get("/api/materials", headers={**dh, "X-Request-ID": "bad\nvalue"})
        assert r2.status_code == 200
        generated_id = r2.headers.get("X-Request-ID")
        assert generated_id and generated_id != "bad\nvalue"

        lines = [json.loads(line) for line in buf.getvalue().strip().splitlines() if line.strip()]
        ctx_logs = [entry for entry in lines if entry["message"] == "inside context"]
        assert len(ctx_logs) == 1
        assert ctx_logs[0]["request_id"] == "ctx-req-1"

        http_logs = [entry for entry in lines if entry["logger"] == "app.http" and entry.get("path") == "/api/materials"]
        assert len(http_logs) >= 2
        for entry in http_logs:
            for key in ("timestamp", "level", "logger", "message", "request_id", "method", "path", "status", "duration_ms"):
                assert key in entry
        assert any(entry["request_id"] == "req-abc-123" and entry["status"] == 200 for entry in http_logs)
    finally:
        http_logger.removeHandler(handler)
        app_logger.removeHandler(handler)
        http_logger.setLevel(old_level)


def test_observability_optional_and_configurable(monkeypatch) -> None:
    s_off = Settings(env="test", sentry_dsn=None, otel_exporter_otlp_endpoint=None)
    assert setup_observability(None, s_off) == {"sentry": False, "otel": False}

    # Noop tracer works when no SDK is configured.
    with get_tracer("test").start_as_current_span("noop-span") as span:
        span.set_attribute("k", "v")

    # Missing packages with env vars set degrades gracefully without raising.
    s_on = Settings(
        env="test",
        sentry_dsn="https://public@example.invalid/1",
        otel_exporter_otlp_endpoint="http://localhost:4318/v1/traces",
        otel_service_name="aes-test-svc",
    )
    monkeypatch.setitem(sys.modules, "sentry_sdk", None)
    monkeypatch.setitem(sys.modules, "opentelemetry.sdk.trace", None)
    assert setup_observability(None, s_on) == {"sentry": False, "otel": False}

    # With mock SDK modules installed, both Sentry and OTel initialize with expected settings.
    recorded: dict[str, object] = {}

    fake_sentry = types.ModuleType("sentry_sdk")
    fake_sentry.init = lambda **kwargs: recorded.setdefault("sentry", kwargs)  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "sentry_sdk", fake_sentry)

    fake_otel_sdk = types.ModuleType("opentelemetry.sdk")
    fake_resources = types.ModuleType("opentelemetry.sdk.resources")
    fake_trace_mod = types.ModuleType("opentelemetry.sdk.trace")
    fake_export_mod = types.ModuleType("opentelemetry.sdk.trace.export")
    fake_otlp_http = types.ModuleType("opentelemetry.exporter.otlp.proto.http.trace_exporter")

    class _FakeResource:
        @staticmethod
        def create(attrs):
            recorded["otel_resource"] = attrs
            return attrs

    class _FakeProvider:
        def __init__(self, resource=None):
            self.resource = resource

        def add_span_processor(self, proc):
            recorded["otel_processor"] = proc

    class _FakeBatch:
        def __init__(self, exporter):
            self.exporter = exporter

    class _FakeExporter:
        def __init__(self, endpoint):
            recorded["otel_endpoint"] = endpoint

    fake_resources.Resource = _FakeResource  # type: ignore[attr-defined]
    fake_trace_mod.TracerProvider = _FakeProvider  # type: ignore[attr-defined]
    fake_export_mod.BatchSpanProcessor = _FakeBatch  # type: ignore[attr-defined]
    fake_otlp_http.OTLPSpanExporter = _FakeExporter  # type: ignore[attr-defined]

    monkeypatch.setitem(sys.modules, "opentelemetry.sdk", fake_otel_sdk)
    monkeypatch.setitem(sys.modules, "opentelemetry.sdk.resources", fake_resources)
    monkeypatch.setitem(sys.modules, "opentelemetry.sdk.trace", fake_trace_mod)
    monkeypatch.setitem(sys.modules, "opentelemetry.sdk.trace.export", fake_export_mod)
    monkeypatch.setitem(sys.modules, "opentelemetry.exporter.otlp.proto.http.trace_exporter", fake_otlp_http)
    monkeypatch.setattr("opentelemetry.trace.set_tracer_provider", lambda p: recorded.setdefault("otel_provider", p))

    res = setup_observability(None, s_on)
    assert res == {"sentry": True, "otel": True}
    assert recorded["sentry"]["dsn"] == "https://public@example.invalid/1"  # type: ignore[index]
    assert recorded["otel_endpoint"] == "http://localhost:4318/v1/traces"
    assert recorded["otel_resource"]["service.name"] == "aes-test-svc"  # type: ignore[index]


def test_purge_expired_tokens_and_orphaned_blobs(client, db, tmp_path) -> None:
    _, me = register_designer(client, "Purge Designer")
    uid = me["user"]["id"]

    expired = AuthToken(
        user_id=uid,
        purpose="refresh",
        token_hash=f"expired-{utcnow().timestamp()}",
        expires_at=utcnow() - timedelta(hours=2),
    )
    active = AuthToken(
        user_id=uid,
        purpose="refresh",
        token_hash=f"active-{utcnow().timestamp()}",
        expires_at=utcnow() + timedelta(days=2),
    )
    db.add_all([expired, active])
    db.commit()

    removed_tokens = purge_expired_tokens(db)
    assert removed_tokens >= 1
    assert db.get(AuthToken, expired.id) is None
    assert db.get(AuthToken, active.id) is not None

    # Create project + active/soft-deleted inputs and photoreal manifest in isolated storage.
    proj = Project(designer_id=uid, name="Purge Storage Project", floors=1)
    db.add(proj)
    db.flush()

    storage = LocalStorage(tmp_path / "files")
    active_input_key = storage.new_key(f"projects/{proj.id}/inputs", "png")
    active_overlay_key = storage.new_key(f"projects/{proj.id}/analysis", "png")
    stale_deleted_key = storage.new_key(f"projects/{proj.id}/inputs", "png")
    orphan_old_key = storage.new_key(f"projects/{proj.id}/orphan", "png")
    orphan_fresh_key = storage.new_key(f"projects/{proj.id}/fresh", "png")

    for k in (active_input_key, active_overlay_key, stale_deleted_key, orphan_old_key, orphan_fresh_key):
        storage.save_bytes(k, b"data")

    inp_active = BuildingInput(
        project_id=proj.id,
        uploaded_by=uid,
        kind="floor_plan",
        view="ground_floor",
        original_filename="active.png",
        storage_key=active_input_key,
        mime_type="image/png",
        file_format="png",
        size_bytes=4,
        sha256="a" * 64,
        analysis={"overlay_key": active_overlay_key},
    )
    inp_deleted = BuildingInput(
        project_id=proj.id,
        uploaded_by=uid,
        kind="floor_plan",
        view="ground_floor",
        original_filename="deleted.png",
        storage_key=stale_deleted_key,
        mime_type="image/png",
        file_format="png",
        size_bytes=4,
        sha256="b" * 64,
        deleted_at=utcnow() - timedelta(days=10),
    )
    db.add_all([inp_active, inp_deleted])
    db.flush()

    # Active elevation with photoreal manifest and snapshot
    el = Elevation(project_id=proj.id, structure_version_id="dummy-sv", name="El", style="modern", created_by=uid)
    # Create valid StructureVersion first to satisfy FK
    from app.models import BuildingStructure, StructureVersion

    bs = BuildingStructure(project_id=proj.id)
    db.add(bs)
    db.flush()
    sv = StructureVersion(structure_id=bs.id, version_number=1, status="draft", source="manual", geometry={}, created_by=uid)
    db.add(sv)
    db.flush()
    el.structure_version_id = sv.id
    db.add(el)
    db.flush()

    snap_key = storage.new_key(f"projects/{proj.id}/snapshots", "png")
    storage.save_bytes(snap_key, b"snap")
    ev = ElevationVersion(elevation_id=el.id, version_number=1, design={}, snapshot_key=snap_key, created_by=uid)
    db.add(ev)
    db.commit()

    manifest_key = f"projects/{proj.id}/photoreal/{el.id}/manifest.json"
    pr_src = f"projects/{proj.id}/photoreal/{el.id}/abc123_source.png"
    pr_out = f"projects/{proj.id}/photoreal/{el.id}/abc123_photoreal.png"
    storage.save_bytes(manifest_key, json.dumps([{"id": "abc123"}]).encode("utf-8"))
    storage.save_bytes(pr_src, b"src")
    storage.save_bytes(pr_out, b"out")

    # Age old orphan & deleted blob past min_age_seconds; keep orphan_fresh_key young.
    old_ts = time.time() - 3600
    os.utime(storage.path(orphan_old_key), (old_ts, old_ts))
    os.utime(storage.path(stale_deleted_key), (old_ts, old_ts))

    purged = purge_orphaned_blobs(db, storage=storage, soft_delete_grace=timedelta(days=7), min_age_seconds=300.0)
    assert purged == 2
    assert storage.exists(active_input_key)
    assert storage.exists(active_overlay_key)
    assert storage.exists(snap_key)
    assert storage.exists(manifest_key)
    assert storage.exists(pr_src)
    assert storage.exists(pr_out)
    assert storage.exists(orphan_fresh_key)
    assert not storage.exists(orphan_old_key)
    assert not storage.exists(stale_deleted_key)


def test_worker_loop_runs_periodic_maintenance(monkeypatch) -> None:
    calls = {"maintenance": 0, "pending": 0}
    clock = {"now": 0.0}
    stop = threading.Event()

    class _DummySession:
        def __enter__(self):
            return object()

        def __exit__(self, *args):
            return False

    def _fake_maintenance(_db):
        calls["maintenance"] += 1
        return {"expired_tokens": 1, "purged_blobs": 0}

    def _fake_run_pending(_db, limit: int = 10) -> int:
        calls["pending"] += 1
        if calls["pending"] == 1:
            clock["now"] = 120.0
        elif calls["pending"] >= 2:
            stop.set()
        return 1

    monkeypatch.setattr(worker, "SessionLocal", lambda: _DummySession())
    monkeypatch.setattr(worker, "requeue_stale", lambda _db: 0)
    monkeypatch.setattr(worker, "run_maintenance", _fake_maintenance)
    monkeypatch.setattr(worker, "run_pending", _fake_run_pending)
    monkeypatch.setattr(worker.time, "monotonic", lambda: clock["now"])

    worker.loop(stop, stale_check_interval=3600.0, purge_interval=60.0)
    assert calls["maintenance"] == 1


def test_realtime_sse_jobs_and_notifications_auth_and_streaming(client, db) -> None:
    # Unauthenticated requests are rejected.
    assert client.get("/api/realtime/jobs/stream").status_code == 401
    assert client.get("/api/realtime/notifications/stream").status_code == 401

    # Customer cannot stream designer generation jobs, but can stream their own notifications.
    ch = login(client, "customer@demo.example.com")
    assert client.get("/api/realtime/jobs/stream", headers=ch).status_code == 403

    dh1, me1 = register_designer(client, "SSE Designer 1")
    dh2, _ = register_designer(client, "SSE Designer 2")

    p1 = client.post("/api/projects", headers=dh1, json={"name": "SSE Project", "floors": 1}).json()
    job = GenerationJob(project_id=p1["id"], requested_by=me1["user"]["id"], kind="elevation_batch", status="queued")
    db.add(job)
    notif = Notification(user_id=me1["user"]["id"], type="info", title="Hello SSE", body="Body", project_id=p1["id"])
    db.add(notif)
    db.commit()

    # Cross-tenant authorization check on project_id and job_id.
    assert client.get(f"/api/realtime/jobs/stream?project_id={p1['id']}", headers=dh2).status_code == 404
    assert client.get(f"/api/realtime/jobs/stream?job_id={job.id}", headers=dh2).status_code == 404

    # Snapshot + incremental job update in SSE stream.
    def _mutate_job():
        from app.db.session import SessionLocal

        time.sleep(0.15)
        with SessionLocal() as s:
            j = s.get(GenerationJob, job.id)
            j.status = "succeeded"
            j.progress = 1.0
            s.commit()

    t = threading.Thread(target=_mutate_job, daemon=True)
    t.start()
    with client.stream(
        "GET",
        f"/api/realtime/jobs/stream?project_id={p1['id']}&poll_interval=0.05&max_events=2",
        headers=dh1,
    ) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        body = "".join(resp.iter_text())
    t.join(timeout=2)

    events = _parse_sse(body)
    assert events[0]["event"] == "snapshot"
    assert events[0]["data"]["jobs"][0]["id"] == job.id  # type: ignore[index]
    assert events[1]["event"] == "job"
    assert events[1]["data"]["status"] == "succeeded"  # type: ignore[index]

    # Notification stream snapshot + isolation.
    with client.stream(
        "GET",
        "/api/realtime/notifications/stream?poll_interval=0.05&max_events=1",
        headers=dh1,
    ) as resp:
        assert resp.status_code == 200
        n_body = "".join(resp.iter_text())
    n_events = _parse_sse(n_body)
    assert n_events[0]["event"] == "snapshot"
    assert n_events[0]["data"]["unread_count"] >= 1  # type: ignore[index]
    assert any(n["id"] == notif.id for n in n_events[0]["data"]["notifications"])  # type: ignore[index]


def test_realtime_websocket_auth_project_checks_and_push(client, db) -> None:
    # Unauthenticated WS connection is rejected.
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect("/api/realtime/ws"):
            pass
    assert exc_info.value.code == 1008

    dh1, me1 = register_designer(client, "WS Designer 1")
    dh2, _ = register_designer(client, "WS Designer 2")
    p1 = client.post("/api/projects", headers=dh1, json={"name": "WS Project", "floors": 1}).json()

    # Unauthorized project_id on WS handshake is rejected.
    with pytest.raises(WebSocketDisconnect) as exc_forbidden:
        with client.websocket_connect(f"/api/realtime/ws?project_id={p1['id']}", headers=dh2):
            pass
    assert exc_forbidden.value.code == 1008

    # Valid WS connection supports ping/pong, rejects unauthorized subscribe, and pushes notifications.
    tok1 = dh1["Authorization"].split(" ", 1)[1]
    p2 = client.post("/api/projects", headers=dh2, json={"name": "WS Other Project", "floors": 1}).json()

    with client.websocket_connect(f"/api/realtime/ws?project_id={p1['id']}&token={tok1}&poll_interval=0.05") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "connected"
        assert hello["user_id"] == me1["user"]["id"]
        assert hello["project_id"] == p1["id"]

        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong"}

        ws.send_json({"type": "subscribe", "project_id": p2["id"]})
        err = ws.receive_json()
        assert err["type"] == "error" and err["code"] == "forbidden"

        # Insert a notification for user 1 and verify push delivery.
        notif = Notification(user_id=me1["user"]["id"], type="job_done", title="WS Push", body="Ready", project_id=p1["id"])
        db.add(notif)
        db.commit()

        pushed = ws.receive_json()
        assert pushed["type"] == "notification"
        assert pushed["data"]["id"] == notif.id
        assert pushed["data"]["title"] == "WS Push"
