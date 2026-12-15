"""Backend integration & unit tests for Interior 3D Studio (catalog, migration, RBAC, doorway guard, AI furnish)."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from tests.conftest import login, run_jobs


def test_alembic_upgrade_head_on_fresh_sqlite(tmp_path: Path):
    db_file = tmp_path / "fresh_interior_alembic.db"
    backend_dir = Path(__file__).resolve().parents[1]
    env = dict(os.environ)
    env["DATABASE_URL"] = f"sqlite:///{db_file.as_posix()}"
    proc = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(backend_dir),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "a4f8d2c19e01" in (proc.stderr + proc.stdout)


def test_interior_catalog_has_20_symbols_and_20plus_materials(client):
    dh = login(client, "designer@demo.example.com", "Elevation123")
    res = client.get("/api/interiors/catalog", headers=dh)
    assert res.status_code == 200, res.text
    body = res.json()
    assert len(body["categories"]) == 5
    assert len(body["symbols"]) == 20
    assert len(body["materials"]) >= 20
    sym_ids = {s["id"] for s in body["symbols"]}
    assert {"sofa_l_shape", "bed_king", "pooja_mandap_unit", "kitchen_counter_l", "rug_woven_area"}.issubset(sym_ids)


def test_interior_auto_init_save_doorway_validation_and_ai_furnish_rbac(client):
    dh = login(client, "designer@demo.example.com", "Elevation123")
    ch = login(client, "customer@demo.example.com", "Elevation123")

    items = client.get("/api/customers", headers=dh).json()["items"]
    cust_row = next((c for c in items if c["email"] == "customer@demo.example.com"), items[0])
    cust_id = cust_row["id"]

    p_res = client.post(
        "/api/projects",
        headers=dh,
        json={
            "name": "Interior Villa",
            "customer_id": cust_id,
            "floors": 2,
            "building_width": 10.0,
            "building_depth": 12.0,
            "shared_with_customer": True,
        },
    )
    assert p_res.status_code == 201, p_res.text
    pid = p_res.json()["id"]

    an = client.post(f"/api/projects/{pid}/structure/analyze", headers=dh, json={})
    assert an.status_code in (200, 202), an.text
    run_jobs()
    # Ensure explicit ground front door opening & confirmed floor_height provenance, then confirm structure
    st_res = client.get(f"/api/projects/{pid}/structure", headers=dh).json()
    geom = dict(st_res["current"]["geometry"])
    geom["provenance"] = {**(geom.get("provenance") or {}), "width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"}
    if not any(o.get("type") == "door" and o.get("floor") == 0 for o in geom.get("openings", [])):
        geom["openings"] = [
            *geom.get("openings", []),
            {"id": "d_front", "facade": "front", "floor": 0, "type": "door", "x": 4.4, "width": 1.2, "sill": 0.0, "height": 2.1},
        ]
    conf = client.post(
        f"/api/projects/{pid}/structure/versions",
        headers=dh,
        json={"geometry": geom, "confirm": True},
    )
    assert conf.status_code == 201, conf.text
    sv = conf.json()

    # Auto-initializes rooms cleanly without modifying StructureVersion
    get_res = client.get(f"/api/projects/{pid}/interior", headers=dh)
    assert get_res.status_code == 200, get_res.text
    interior = get_res.json()
    assert interior["structure_version_id"] == sv["id"]
    assert len(interior["rooms"]) >= 4
    assert interior["elements"] == []

    # Rejects furniture overlapping a doorway clearance on ground floor
    door_op = next(o for o in sv["geometry"]["openings"] if o["type"] == "door" and o["floor"] == 0)
    door_world_x = -sv["geometry"]["width"] / 2.0 + door_op["x"] + door_op["width"] / 2.0
    door_world_z = sv["geometry"]["depth"] / 2.0 - 0.5
    bad_save = client.put(
        f"/api/projects/{pid}/interior",
        headers=dh,
        json={
            "structure_version_id": sv["id"],
            "rooms": interior["rooms"],
            "elements": [
                {
                    "id": "bad_sofa",
                    "symbol_id": "sofa_l_shape",
                    "floor": 0,
                    "x_m": door_world_x,
                    "z_m": door_world_z,
                    "width": 2.0,
                    "depth": 1.2,
                    "height": 0.8,
                    "rotation_deg": 0,
                }
            ],
        },
    )
    assert bad_save.status_code == 422, bad_save.text

    # AI Furnish deterministically populates rooms & finishes, keeping locked items
    furnish_res = client.post(
        f"/api/projects/{pid}/interior/ai-furnish",
        headers=dh,
        json={"preset": "Chettinad Classic", "structure_version_id": sv["id"]},
    )
    assert furnish_res.status_code == 200, furnish_res.text
    f_out = furnish_res.json()
    furnished = f_out["interior"]
    assert len(furnished["elements"]) >= 6
    assert any(r["flooring"] == "int_floor_athangudi" for r in furnished["rooms"])

    # Valid designer save persists edited room + element cleanly
    edited_rooms = [{**r, "wall_paint": "int_paint_pastel_sage"} if i == 0 else r for i, r in enumerate(furnished["rooms"])]
    save_ok = client.put(
        f"/api/projects/{pid}/interior",
        headers=dh,
        json={"structure_version_id": sv["id"], "rooms": edited_rooms, "elements": furnished["elements"]},
    )
    assert save_ok.status_code == 200, save_ok.text
    assert save_ok.json()["rooms"][0]["wall_paint"] == "int_paint_pastel_sage"

    # Customer can read shared project's interior, and receives 403 on write/furnish
    sh = client.post(f"/api/projects/{pid}/share", headers=dh)
    assert sh.status_code == 200, sh.text
    c_get = client.get(f"/api/projects/{pid}/interior", headers=ch)
    assert c_get.status_code == 200
    c_put = client.put(
        f"/api/projects/{pid}/interior",
        headers=ch,
        json={"structure_version_id": sv["id"], "rooms": edited_rooms, "elements": furnished["elements"]},
    )
    assert c_put.status_code == 403
    c_furnish = client.post(
        f"/api/projects/{pid}/interior/ai-furnish",
        headers=ch,
        json={"preset": "Minimalist Studio"},
    )
    assert c_furnish.status_code == 403
