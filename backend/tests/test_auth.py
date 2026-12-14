from __future__ import annotations

from tests.conftest import login, register_designer, unique_email


def test_register_login_me_and_verify(client):
    email = unique_email()
    r = client.post("/api/auth/register", json={"email": email, "password": "Passw0rd!x", "full_name": "Neha"})
    assert r.status_code == 201
    token = r.json()["dev_token"]
    assert token
    r = client.post("/api/auth/login", json={"email": email, "password": "Passw0rd!x"})
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    client.cookies.clear()
    me = client.get("/api/auth/me", headers=h).json()
    assert me["role"] == "designer" and me["email_verified"] is False and me["usage"]["plan"] == "free"
    assert client.post("/api/auth/verify-email", json={"token": token}).status_code == 200
    assert client.get("/api/auth/me", headers=h).json()["email_verified"] is True
    assert client.post("/api/auth/verify-email", json={"token": token}).status_code == 400  # single use


def test_register_validation(client):
    r = client.post("/api/auth/register", json={"email": unique_email(), "password": "password", "full_name": "X Y"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "weak_password"
    r = client.post("/api/auth/register", json={"email": "not-an-email", "password": "Passw0rd!x", "full_name": "X Y"})
    assert r.status_code == 422 and "email" in r.json()["error"]["details"]["fields"]
    r = client.post("/api/auth/register", json={"email": "designer@demo.example.com", "password": "Passw0rd!x", "full_name": "X Y"})
    assert r.status_code == 409


def test_bad_login(client):
    r = client.post("/api/auth/login", json={"email": "designer@demo.example.com", "password": "wrong"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"
    r = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrong"})
    assert r.status_code == 401


def test_protected_requires_auth(client):
    assert client.get("/api/projects").status_code == 401
    assert client.get("/api/projects", headers={"Authorization": "Bearer garbage"}).status_code == 401


def test_refresh_rotation_and_reuse_detection(client):
    r = client.post("/api/auth/login", json={"email": "designer@demo.example.com", "password": "Elevation123"})
    client.cookies.clear()
    rt = r.json()["refresh_token"]
    r2 = client.post("/api/auth/refresh", json={"refresh_token": rt})
    assert r2.status_code == 200
    client.cookies.clear()
    new_access = r2.json()["access_token"]
    # reusing the old (rotated) token revokes all sessions
    assert client.post("/api/auth/refresh", json={"refresh_token": rt}).status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {new_access}"}).status_code == 401


def test_logout_revokes_refresh(client):
    r = client.post("/api/auth/login", json={"email": "admin@demo.example.com", "password": "Elevation123"})
    client.cookies.clear()
    rt = r.json()["refresh_token"]
    assert client.post("/api/auth/logout", json={"refresh_token": rt}).status_code == 200
    assert client.post("/api/auth/refresh", json={"refresh_token": rt}).status_code == 401


def test_forgot_and_reset_password(client):
    h, data = register_designer(client)
    email = data["user"]["email"]
    r = client.post("/api/auth/forgot-password", json={"email": email})
    token = r.json()["dev_token"]
    r_unknown = client.post("/api/auth/forgot-password", json={"email": "ghost@example.com"})
    assert r_unknown.status_code == 200 and r_unknown.json()["message"] == r.json()["message"]  # no enumeration
    assert client.post("/api/auth/reset-password", json={"token": token, "password": "N3wPassword"}).status_code == 200
    assert client.get("/api/auth/me", headers=h).status_code == 401  # old sessions revoked
    login(client, email, "N3wPassword")


def test_cookie_session_requires_csrf_header(client):
    r = client.post("/api/auth/login", json={"email": "designer@demo.example.com", "password": "Elevation123"})
    assert "aes_access" in r.cookies
    assert client.get("/api/projects").status_code == 200  # cookie auth works for GET
    body = {"name": "Csrf test", "floors": 1}
    assert client.post("/api/projects", json=body).status_code == 403
    assert client.post("/api/projects", json=body, headers={"X-Requested-With": "fetch"}).status_code == 201
    client.cookies.clear()


def test_rate_limit(client, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "rate_limit_auth_per_minute", 3)
    codes = [client.post("/api/auth/login", json={"email": "x@example.com", "password": "y"}).status_code for _ in range(5)]
    assert codes[:3] == [401, 401, 401] and codes[3] == 429


def test_change_password_returns_fresh_tokens(client):
    h, data = register_designer(client)
    r = client.post("/api/auth/change-password", headers=h, json={"current_password": "Passw0rd!x", "new_password": "Another1pass"})
    assert r.status_code == 200
    client.cookies.clear()
    assert client.get("/api/auth/me", headers=h).status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"}).status_code == 200


def test_timestamps_are_serialised_with_utc_offset(client):
    """Datetimes read back from the database must carry a UTC offset, otherwise browsers treat them as local time."""
    h, _ = register_designer(client)
    project = client.post("/api/projects", headers=h, json={"name": "TZ check", "floors": 1, "building_type": "residential"}).json()
    fetched = client.get(f"/api/projects/{project['id']}", headers=h).json()  # re-read from the database
    me = client.get("/api/auth/me", headers=h).json()
    for value in (fetched["created_at"], fetched["updated_at"], me["created_at"]):
        assert value.endswith("Z") or value.endswith("+00:00"), value


def test_health_and_cookie_attributes_and_idempotent_seed(client, db):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok"}

    r = client.post(
        "/api/auth/login",
        json={"email": "designer@demo.example.com", "password": "Elevation123"},
        headers={"X-Forwarded-Proto": "https"},
    )
    assert r.status_code == 200
    set_cookies = [v for k, v in r.headers.multi_items() if k.lower() == "set-cookie"]
    assert len(set_cookies) == 2
    for header in set_cookies:
        lower = header.lower()
        assert "httponly" in lower
        assert "samesite=lax" in lower
        assert "secure" in lower
        assert "domain=" not in lower
    client.cookies.clear()

    from sqlalchemy import func, select

    from app.models import Elevation, Material, Project, User
    from app.seed import seed_demo, seed_reference
    from app.services.catalog import MATERIALS

    seed_reference(db)
    seed_demo(db)
    seed_demo(db)
    assert db.scalar(select(func.count()).select_from(Material)) == len(MATERIALS)
    for code in (
        "roof_terracotta_mangalore_tile",
        "cladding_wpc_teak_fluted",
        "cladding_charcoal_ribbed",
        "stone_flame_granite",
        "stone_kadappa_black",
        "texture_weather_coat",
        "tile_athangudi_veranda",
        "glass_tinted_frosted",
    ):
        assert db.scalar(select(Material).where(Material.code == code)) is not None
    demo_count = db.scalar(
        select(func.count()).select_from(User).where(
            User.email.in_(["designer@demo.example.com", "admin@demo.example.com", "customer@demo.example.com"])
        )
    )
    assert demo_count == 3
    designer = db.scalar(select(User).where(User.email == "designer@demo.example.com"))
    chennai = db.scalar(
        select(Project).where(Project.designer_id == designer.id, Project.name == "Suresh 2-BHK Modern Villa — Chennai")
    )
    kochi = db.scalar(
        select(Project).where(Project.designer_id == designer.id, Project.name == "Kochi Tropical Duplex — G+1")
    )
    assert chennai is not None and chennai.structure is not None and chennai.structure.current_version.status == "confirmed"
    assert kochi is not None and kochi.structure is not None and kochi.structure.current_version.status == "confirmed"
    assert db.scalar(select(func.count()).select_from(Elevation).where(Elevation.project_id == chennai.id)) == 6
    assert db.scalar(select(func.count()).select_from(Elevation).where(Elevation.project_id == kochi.id)) == 3
