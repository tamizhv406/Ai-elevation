from __future__ import annotations

from tests.conftest import login, register_designer


def test_admin_only(client):
    dh = login(client, "designer@demo.example.com")
    assert client.get("/api/admin/stats", headers=dh).status_code == 403
    ch = login(client, "customer@demo.example.com")
    assert client.get("/api/admin/users", headers=ch).status_code == 403


def test_admin_manage_users_plans_jobs_issues(client):
    ah = login(client, "admin@demo.example.com")
    s = client.get("/api/admin/stats", headers=ah).json()
    assert s["users"]["admin"] >= 1
    dh, data = register_designer(client)
    uid = data["user"]["id"]
    r = client.patch(f"/api/admin/users/{uid}", headers=ah, json={"plan_code": "studio", "generation_limit_override": 5})
    assert r.status_code == 200
    me = client.get("/api/auth/me", headers=dh).json()
    assert me["usage"]["plan"] == "studio" and me["usage"]["generation_limit"] == 5
    # deactivate -> sessions revoked, login refused
    client.patch(f"/api/admin/users/{uid}", headers=ah, json={"is_active": False})
    assert client.get("/api/auth/me", headers=dh).status_code == 401
    r = client.post("/api/auth/login", json={"email": data["user"]["email"], "password": "Passw0rd!x"})
    assert r.status_code == 403
    # cannot demote self
    admin_id = client.get("/api/auth/me", headers=ah).json()["id"]
    assert client.patch(f"/api/admin/users/{admin_id}", headers=ah, json={"role": "designer"}).status_code == 400
    # plans
    r = client.post("/api/admin/plans", headers=ah, json={"code": "enterprise", "name": "Enterprise",
                                                         "monthly_generation_limit": 99999, "max_projects": 99999})
    assert r.status_code == 201
    assert any(p["code"] == "enterprise" for p in client.get("/api/admin/plans", headers=ah).json())
    assert client.get("/api/admin/jobs", headers=ah).status_code == 200
    # issues
    ch = login(client, "customer@demo.example.com")
    r = client.post("/api/issues", headers=ch, json={"subject": "3D view blank", "body": "On my phone the viewer is empty"})
    assert r.status_code == 201
    iid = r.json()["id"]
    assert client.patch(f"/api/admin/issues/{iid}", headers=ah, json={"status": "resolved", "admin_note": "Fixed"}).status_code == 200
    assert client.get("/api/issues/mine", headers=ch).json()[0]["status"] == "resolved"
    assert any(a["action"] == "admin.issue_updated" for a in client.get("/api/admin/activity", headers=ah).json())


def test_materials_and_styles(client):
    h = login(client, "designer@demo.example.com")
    mats = client.get("/api/materials", headers=h).json()
    cats = {m["category"] for m in mats}
    assert cats == {"paint", "texture", "stone", "wood", "glass", "metal", "concrete", "tile", "cladding", "roofing"}
    styles = client.get("/api/elevations/styles", headers=h).json()
    assert len(styles) >= 10
    assert {"modern", "contemporary", "minimalist", "luxury", "traditional_indian", "neo_classical", "industrial", "tropical", "scandinavian", "premium_duplex"} <= {s["key"] for s in styles}
    assert client.get("/api/elevations/ai-status", headers=h).json()["available"] is False
    assert client.post("/api/materials", headers=h, json={}).status_code in (403, 422)


def test_health(client):
    assert client.get("/api/health").json() == {"status": "ok"}


def test_create_admin_command(client, db):
    import pytest

    from app.seed import create_admin

    with pytest.raises(SystemExit):
        create_admin(db, "ops@example.com", "Ops", "short")
    create_admin(db, "ops@example.com", "Ops Person", "Str0ngAdminPass!")
    r = client.post("/api/auth/login", json={"email": "ops@example.com", "password": "Str0ngAdminPass!"})
    assert r.status_code == 200 and r.json()["user"]["role"] == "admin"
    # Re-running promotes/resets instead of duplicating
    create_admin(db, "ops@example.com", "Ops Person", "An0therStrongPass!")
    assert client.post("/api/auth/login", json={"email": "ops@example.com", "password": "Str0ngAdminPass!"}).status_code == 401
