"""Regression tests for P1 Item 6: backend performance and hygiene fixes."""
from __future__ import annotations

import ast
import threading
from contextlib import contextmanager
from pathlib import Path

from sqlalchemy import event, select

from app import worker
from app.api.serializers import (
    customer_out,
    customers_out,
    elevation_out,
    elevations_out,
    project_out,
    projects_out,
)
from app.core.ratelimit import SlidingWindow
from app.models import (
    BuildingStructure,
    Customer,
    Elevation,
    ElevationVersion,
    Project,
    Role,
    StructureVersion,
    User,
)
from tests.conftest import login, register_designer, unique_email


def test_ratelimit_evicts_expired_and_bounds_keys(monkeypatch) -> None:
    clock = {"now": 100.0}
    monkeypatch.setattr("app.core.ratelimit.time.monotonic", lambda: clock["now"])

    sw = SlidingWindow(max_keys=3, cleanup_interval=10.0)
    assert sw.hit("ip1", limit=2, window=5.0)
    clock["now"] = 101.0
    assert sw.hit("ip2", limit=2, window=5.0)
    clock["now"] = 102.0
    assert sw.hit("ip3", limit=2, window=5.0)
    assert len(sw) == 3

    # Touch ip1 so ip2 becomes least-recently-used; inserting ip4 must evict ip2.
    clock["now"] = 103.0
    assert sw.hit("ip1", limit=2, window=5.0)
    assert not sw.hit("ip1", limit=2, window=5.0)
    assert sw.hit("ip4", limit=2, window=5.0)
    assert len(sw) == 3
    assert "ip2" not in sw._hits
    assert {"ip1", "ip3", "ip4"} == set(sw._hits.keys())

    # After TTL + cleanup_interval elapses, hitting a fresh key purges expired keys.
    clock["now"] = 120.0
    assert sw.hit("ip5", limit=2, window=5.0)
    assert list(sw._hits.keys()) == ["ip5"]


@contextmanager
def _count_queries(engine):
    counts = {"n": 0}

    def _before_cursor_execute(*_args, **_kwargs):
        counts["n"] += 1

    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        yield counts
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)


def test_batched_serializers_avoid_n_plus_one(client, db) -> None:
    dh, me = register_designer(client, "Batch Designer")
    designer = db.get(User, me["user"]["id"])

    # Create 4 customers and 4 projects with elevations so N=4 vs N=1 would expose N+1 queries.
    cids = []
    pids = []
    for idx in range(4):
        c = client.post(
            "/api/customers",
            headers=dh,
            json={"full_name": f"Cust {idx}", "email": unique_email(f"batch{idx}")},
        ).json()["id"]
        cids.append(c)
        p = client.post(
            "/api/projects",
            headers=dh,
            json={"name": f"Proj {idx}", "customer_id": c, "floors": 1, "building_width": 8, "building_depth": 10},
        )
        # Free plan caps at 3 projects; upgrade designer to studio after 1st or use admin.
        if p.status_code == 402:
            ah = login(client, "admin@demo.example.com")
            client.patch(f"/api/admin/users/{designer.id}", headers=ah, json={"plan_code": "studio"})
            p = client.post(
                "/api/projects",
                headers=dh,
                json={"name": f"Proj {idx}", "customer_id": c, "floors": 1, "building_width": 8, "building_depth": 10},
            )
        assert p.status_code == 201, p.text
        pids.append(p.json()["id"])

    # Create a structure + 4 elevations on the first project.
    p0_id = pids[0]
    st_row = client.post(f"/api/projects/{p0_id}/structure/from-project", headers=dh).json()
    geom = dict(st_row["geometry"])
    geom["provenance"] = {**geom["provenance"], "floor_height": "user_confirmed"}
    sv_id = client.post(
        f"/api/projects/{p0_id}/structure/versions",
        headers=dh,
        json={"geometry": geom, "confirm": True},
    ).json()["id"]

    for i in range(4):
        e = Elevation(
            project_id=p0_id,
            structure_version_id=sv_id,
            name=f"Design {i}",
            style="modern",
            created_by=designer.id,
        )
        db.add(e)
        db.flush()
        v = ElevationVersion(
            elevation_id=e.id,
            version_number=1,
            design={"style": "modern", "zones": {"walls_primary": "paint_white"}, "elements": []},
            change_summary="init",
            created_by=designer.id,
        )
        db.add(v)
        db.flush()
        e.current_version_id = v.id
    db.commit()

    customers = list(db.scalars(select(Customer).where(Customer.id.in_(cids))).all())
    projects = list(db.scalars(select(Project).where(Project.id.in_(pids))).unique().all())
    elevations = list(db.scalars(select(Elevation).where(Elevation.project_id == p0_id)).unique().all())
    assert len(customers) == 4 and len(projects) == 4 and len(elevations) == 4

    with _count_queries(db.get_bind()) as q_cust:
        batched_c = customers_out(db, customers)
    assert q_cust["n"] <= 2
    assert [x.model_dump() for x in batched_c] == [customer_out(db, c).model_dump() for c in customers]

    with _count_queries(db.get_bind()) as q_proj:
        batched_p = projects_out(db, projects, designer)
    assert q_proj["n"] <= 2
    assert [x.model_dump() for x in batched_p] == [project_out(db, p, designer).model_dump() for p in projects]

    with _count_queries(db.get_bind()) as q_el:
        batched_e = elevations_out(db, elevations, designer)
    assert q_el["n"] <= 5
    assert [x.model_dump() for x in batched_e] == [elevation_out(db, e, designer).model_dump() for e in elevations]

    # Cleanup test structure row reference check
    assert db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == p0_id)) is not None
    assert db.scalar(select(StructureVersion).where(StructureVersion.id == sv_id)) is not None


def test_worker_loop_calls_requeue_stale_periodically(monkeypatch) -> None:
    calls = {"requeue": 0, "pending": 0}
    clock = {"now": 0.0}
    stop = threading.Event()

    class _DummySession:
        def __enter__(self):
            return object()

        def __exit__(self, *args):
            return False

    def _fake_requeue(_db) -> int:
        calls["requeue"] += 1
        return 0

    def _fake_run_pending(_db, limit: int = 10) -> int:
        calls["pending"] += 1
        if calls["pending"] == 1:
            clock["now"] = 65.0
        elif calls["pending"] >= 2:
            stop.set()
        return 1

    monkeypatch.setattr(worker, "SessionLocal", lambda: _DummySession())
    monkeypatch.setattr(worker, "requeue_stale", _fake_requeue)
    monkeypatch.setattr(worker, "run_pending", _fake_run_pending)
    monkeypatch.setattr(worker.time, "monotonic", lambda: clock["now"])

    worker.loop(stop, stale_check_interval=60.0)
    # Startup sweep + periodic sweep after monotonic clock advances past interval.
    assert calls["requeue"] == 2
    assert calls["pending"] == 2


def test_no_db_commit_in_get_route_handlers() -> None:
    routes_dir = Path(__file__).resolve().parents[1] / "app" / "api" / "routes"
    offenders: list[str] = []
    for path in sorted(routes_dir.glob("*.py")):
        src = path.read_text(encoding="utf-8")
        tree = ast.parse(src)
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                decs = [ast.unparse(d) for d in node.decorator_list]
                if any(".get(" in d for d in decs):
                    for sub in ast.walk(node):
                        if isinstance(sub, ast.Attribute) and sub.attr == "commit":
                            offenders.append(f"{path.name}:{node.name}:{sub.lineno}")
    assert offenders == []


def test_get_me_and_admin_users_do_not_write_subscriptions(client, db) -> None:
    from app.models import Subscription

    admin_role_id = db.scalar(select(Role.id).where(Role.name == "admin"))
    admin_user = db.scalar(select(User).where(User.role_id == admin_role_id))
    assert admin_user is not None
    assert db.scalar(select(Subscription).where(Subscription.user_id == admin_user.id)) is None

    ah = login(client, "admin@demo.example.com")
    me = client.get("/api/auth/me", headers=ah)
    assert me.status_code == 200
    assert me.json()["usage"]["plan"] == "free"

    users = client.get("/api/admin/users", headers=ah)
    assert users.status_code == 200
    assert any(u["email"] == "admin@demo.example.com" and u["usage"]["plan"] == "free" for u in users.json()["items"])

    db.expire_all()
    assert db.scalar(select(Subscription).where(Subscription.user_id == admin_user.id)) is None


def test_patch_project_enforces_plot_bounds(client) -> None:
    dh, _ = register_designer(client, "Plot Bounds Designer")
    created = client.post(
        "/api/projects",
        headers=dh,
        json={
            "name": "Bounded Villa",
            "floors": 2,
            "plot_width": 10.0,
            "plot_depth": 15.0,
            "building_width": 8.0,
            "building_depth": 10.0,
        },
    )
    assert created.status_code == 201, created.text
    pid = created.json()["id"]

    # Exceeding existing plot_width or plot_depth must fail.
    r1 = client.patch(f"/api/projects/{pid}", headers=dh, json={"building_width": 11.0})
    assert r1.status_code == 400 and r1.json()["error"]["code"] == "invalid_dimensions"

    r2 = client.patch(f"/api/projects/{pid}", headers=dh, json={"building_depth": 16.0})
    assert r2.status_code == 400 and r2.json()["error"]["code"] == "invalid_dimensions"

    # Shrinking plot below existing building dimensions must also fail.
    r3 = client.patch(f"/api/projects/{pid}", headers=dh, json={"plot_width": 7.5})
    assert r3.status_code == 400 and r3.json()["error"]["code"] == "invalid_dimensions"

    r4 = client.patch(f"/api/projects/{pid}", headers=dh, json={"plot_depth": 9.0})
    assert r4.status_code == 400 and r4.json()["error"]["code"] == "invalid_dimensions"

    # Raising plot and building together within bounds succeeds.
    r5 = client.patch(f"/api/projects/{pid}", headers=dh, json={"plot_width": 12.0, "building_width": 11.0})
    assert r5.status_code == 200
    assert r5.json()["plot_width"] == 12.0 and r5.json()["building_width"] == 11.0


def test_web_gitignore_tracks_env_example() -> None:
    gitignore = Path(__file__).resolve().parents[2] / "apps" / "web" / ".gitignore"
    lines = [line.strip() for line in gitignore.read_text(encoding="utf-8").splitlines()]
    assert ".env*" in lines
    assert "!.env.example" in lines
    assert lines.index("!.env.example") > lines.index(".env*")
