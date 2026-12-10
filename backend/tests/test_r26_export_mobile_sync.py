"""Backend integration tests for Milestone R2.6: Structure + Elevation HomeScene v1.0 payloads for GLB & mobile sync."""
from __future__ import annotations

import copy

from tests.conftest import run_jobs


def _login(client, email: str, password: str = "Elevation123") -> dict[str, str]:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    client.cookies.clear()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_r26_structure_and_elevation_home_scene_sync(client):
    designer = _login(client, "designer@demo.example.com")
    customer = _login(client, "customer@demo.example.com")

    cust_res = client.get("/api/customers", headers=designer)
    assert cust_res.status_code == 200
    customer_id = cust_res.json()["items"][0]["id"]

    pr = client.post(
        "/api/projects",
        headers=designer,
        json={
            "name": "R26 Sync Villa",
            "building_type": "residential",
            "floors": 2,
            "building_width": 12.0,
            "building_depth": 15.0,
            "customer_id": customer_id,
        },
    )
    assert pr.status_code == 201, pr.text
    project_id = pr.json()["id"]

    fp = client.post(f"/api/projects/{project_id}/structure/from-project", headers=designer)
    assert fp.status_code == 201, fp.text
    geom = copy.deepcopy(fp.json()["geometry"])
    for idx in range(len(geom["floors"])):
        geom["provenance"][f"floor_{idx}_height"] = "user_confirmed"
    geom["provenance"]["floor_height"] = "user_confirmed"

    save_sv = client.post(
        f"/api/projects/{project_id}/structure/versions",
        headers=designer,
        json={"geometry": geom, "confirm": True, "notes": "Confirmed 2-floor structure"},
    )
    assert save_sv.status_code == 201, save_sv.text
    sv_id = save_sv.json()["id"]

    gen = client.post(
        f"/api/projects/{project_id}/elevations/generate",
        headers=designer,
        json={"styles": ["modern"], "count": 1, "preferences": {"budget": "standard"}},
    )
    assert gen.status_code == 202, gen.text
    run_jobs()
    el_id = client.get(f"/api/projects/{project_id}/elevations", headers=designer).json()[0]["id"]

    # Add visible + hidden modular facade elements + roof/parapet overrides
    el_detail = client.get(f"/api/elevations/{el_id}", headers=designer).json()
    design = copy.deepcopy(el_detail["elevation"]["current_version"]["design"])
    design["elements"] = [
        {
            "id": "mod_vis_1",
            "type": "vertical_fins",
            "facade": "front",
            "floor": 1,
            "visible": True,
            "x": 0.4,
            "width": 1.2,
            "y": 3.5,
            "height": 2.4,
            "depth": 0.25,
            "material": "metal_bronze_anodised",
            "count": 5,
            "spacing_m": 0.24,
            "rotation_deg": 15,
        },
        {
            "id": "mod_hid_1",
            "type": "jaali_screen",
            "facade": "rear",
            "floor": 1,
            "visible": False,
            "x": 0.4,
            "width": 1.2,
            "y": 3.5,
            "height": 2.2,
            "depth": 0.14,
            "material": "tile_terracotta_jaali",
        },
    ]
    design["roof_override"] = {
        "profile": "hip",
        "pitch_deg": 22,
        "overhang_m": 0.65,
        "roof_material": "roof_slate_grey",
    }
    design["parapet_config"] = {
        "style": "glass_railing",
        "height_m": 1.0,
        "coping_cap": True,
    }
    sv_el = client.post(
        f"/api/elevations/{el_id}/versions",
        headers=designer,
        json={"design": design, "change_summary": "Add visible + hidden modules & hip roof override"},
    )
    assert sv_el.status_code == 201, sv_el.text

    # Compare structure HomeScene vs elevation HomeScene
    struct_hs_res = client.get(f"/api/structure-versions/{sv_id}/home-scene", headers=designer)
    assert struct_hs_res.status_code == 200, struct_hs_res.text
    struct_hs = struct_hs_res.json()

    elev_hs_res = client.get(f"/api/elevations/{el_id}/home-scene", headers=designer)
    assert elev_hs_res.status_code == 200, elev_hs_res.text
    elev_hs = elev_hs_res.json()

    assert struct_hs["schema_version"] == "1.0"
    assert elev_hs["schema_version"] == "1.0"
    assert struct_hs["groups"]["structural_ids"] == elev_hs["groups"]["structural_ids"]
    assert struct_hs["groups"]["opening_ids"] == elev_hs["groups"]["opening_ids"]
    assert elev_hs["groups"]["decoration_ids"] == ["mod_vis_1"]
    assert elev_hs["elevation_design"]["roof_override"]["profile"] == "hip"
    assert elev_hs["elevation_design"]["parapet_config"]["style"] == "glass_railing"
    assert elev_hs["roof"]["type"] == "flat"

    # Sharing enables customer HomeScene fetch cleanly
    assert client.post(f"/api/projects/{project_id}/share", headers=designer).status_code == 200
    assert client.post(f"/api/elevations/{el_id}/share", headers=designer).status_code == 200
    cust_struct = client.get(f"/api/structure-versions/{sv_id}/home-scene", headers=customer)
    cust_elev = client.get(f"/api/elevations/{el_id}/home-scene", headers=customer)
    assert cust_struct.status_code == 200
    assert cust_elev.status_code == 200
    assert cust_elev.json()["groups"]["decoration_ids"] == ["mod_vis_1"]
