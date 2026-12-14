"""Tests for Task 2: Natural-Language AI Design Copilot (POST /api/elevations/{id}/copilot)."""
from __future__ import annotations

import copy

from tests.conftest import login, register_designer, run_jobs


def _setup_elevation(client):
    dh, _ = register_designer(client, "Copilot Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "Copilot Villa", "building_type": "residential", "floors": 2, "building_width": 9.0, "building_depth": 11.0},
    ).json()
    v1 = client.post(f"/api/projects/{p['id']}/structure/from-project", headers=dh).json()
    g1 = copy.deepcopy(v1["geometry"])
    g1["openings"] = [
        {"id": "d_front", "facade": "front", "floor": 0, "type": "door", "x": 3.9, "width": 1.2, "sill": 0.0, "height": 2.1, "provenance": "user_confirmed"},
        {"id": "w_front", "facade": "front", "floor": 0, "type": "window", "x": 1.1, "width": 1.5, "sill": 0.9, "height": 1.2, "provenance": "user_confirmed"},
    ]
    g1["provenance"].update({"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"})
    sv = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g1, "confirm": True, "notes": "Confirmed 9x11 structure"},
    ).json()

    gen = client.post(
        f"/api/projects/{p['id']}/elevations/generate",
        headers=dh,
        json={"styles": ["modern"], "count": 1, "structure_version_id": sv["id"]},
    )
    assert gen.status_code == 202
    assert run_jobs() == 1
    el = client.get(f"/api/projects/{p['id']}/elevations", headers=dh).json()[0]
    detail = client.get(f"/api/elevations/{el['id']}", headers=dh).json()
    return dh, p["id"], el["id"], detail["structure"], detail["elevation"]["current_version"]["design"]


def test_copilot_tropical_dusk_glass_railing_and_structure_untouched(client):
    dh, pid, eid, struct_before, design = _setup_elevation(client)

    resp = client.post(
        f"/api/elevations/{eid}/copilot",
        headers=dh,
        json={
            "prompt": "Kerala tropical front elevation with teak wood louvers, warm dusk lights and glass railing",
            "current_design": design,
            "facade_scope": "front",
            "budget_tier": "standard",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["engine"] == "deterministic_architectural_v1"
    assert body["lighting_mood"] == "dusk"
    prop = body["proposed_design"]
    assert prop["style"] == "tropical"
    assert prop["parapet_config"]["style"] == "glass_railing"
    assert prop["balcony_style"] == "glass"
    assert prop["lighting"]["facade_uplights"] is True
    assert any(el["type"] in ("vertical_fins", "horizontal_louvers") and "teak" in el["material"] for el in prop["elements"])
    assert len(body["changes"]) >= 3

    # StructureVersion stays completely untouched
    detail_after = client.get(f"/api/elevations/{eid}", headers=dh).json()
    assert detail_after["structure"] == struct_before
    # Copilot never auto-saves a new ElevationVersion
    assert len(detail_after["versions"]) == 1


def test_copilot_indian_jaali_sandstone_respects_free_strips(client):
    dh, _, eid, struct_before, design = _setup_elevation(client)

    resp = client.post(
        f"/api/elevations/{eid}/copilot",
        headers=dh,
        json={
            "prompt": "Indian contemporary facade with terracotta jaali screen, beige sandstone portal and sloped chajja hoods",
            "current_design": design,
            "facade_scope": "front",
            "budget_tier": "standard",
        },
    )
    assert resp.status_code == 200, resp.text
    prop = resp.json()["proposed_design"]
    assert prop["style"] == "traditional_indian"
    types = {el["type"] for el in prop["elements"]}
    assert "jaali_screen" in types
    assert "arched_portal" in types or "sloped_chajja" in types

    # Confirm opaque elements never overlap front openings (door x=3.9..5.1, window x=1.1..2.6)
    for el in prop["elements"]:
        if el["facade"] == "front" and el["type"] in ("cladding_panel", "feature_wall", "pilaster", "corner_pilaster", "green_wall"):
            ex1, ex2 = el["x"], el["x"] + el["width"]
            assert ex2 <= 1.1 + 1e-4 or (ex1 >= 2.6 - 1e-4 and ex2 <= 3.9 + 1e-4) or ex1 >= 5.1 - 1e-4
    assert client.get(f"/api/elevations/{eid}", headers=dh).json()["structure"] == struct_before


def test_copilot_remove_and_locked_element_protection(client):
    dh, _, eid, _, design = _setup_elevation(client)
    seeded = copy.deepcopy(design)
    seeded["elements"] = [
        {
            "id": "lock_fin",
            "type": "vertical_fins",
            "facade": "front",
            "x": 6.2,
            "width": 1.2,
            "y": 0.45,
            "height": 2.4,
            "depth": 0.25,
            "material": "wood_teak",
            "locked": True,
            "visible": True,
        },
        {
            "id": "free_pergola",
            "type": "pergola",
            "facade": "front",
            "x": 1.0,
            "width": 3.0,
            "y": 6.0,
            "height": 2.0,
            "depth": 2.2,
            "material": "wood_teak",
            "locked": False,
            "visible": True,
        },
    ]

    resp = client.post(
        f"/api/elevations/{eid}/copilot",
        headers=dh,
        json={
            "prompt": "remove pergola and no louvers",
            "current_design": seeded,
            "facade_scope": "front",
            "budget_tier": "standard",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    ids = {el["id"] for el in body["proposed_design"]["elements"]}
    assert "free_pergola" not in ids
    assert "lock_fin" in ids
    assert any("locked" in w.lower() for w in body["warnings"])


def test_copilot_free_strips_guard_on_tight_windowed_facade(client):
    dh, _ = register_designer(client, "Copilot Tight Facade")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "Glass Front Box", "building_type": "residential", "floors": 1, "building_width": 6.0, "building_depth": 8.0},
    ).json()
    v1 = client.post(f"/api/projects/{p['id']}/structure/from-project", headers=dh).json()
    g1 = copy.deepcopy(v1["geometry"])
    g1["openings"] = [
        {"id": "huge_win", "facade": "front", "floor": 0, "type": "window", "x": 0.15, "width": 5.7, "sill": 0.2, "height": 2.4, "provenance": "user_confirmed"},
    ]
    g1["provenance"].update({"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"})
    sv = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g1, "confirm": True, "notes": "Full glazed front"},
    ).json()
    assert client.post(
        f"/api/projects/{p['id']}/elevations/generate",
        headers=dh,
        json={"styles": ["modern"], "count": 1, "structure_version_id": sv["id"]},
    ).status_code == 202
    assert run_jobs() == 1
    el = client.get(f"/api/projects/{p['id']}/elevations", headers=dh).json()[0]
    design = client.get(f"/api/elevations/{el['id']}", headers=dh).json()["elevation"]["current_version"]["design"]

    resp = client.post(
        f"/api/elevations/{el['id']}/copilot",
        headers=dh,
        json={
            "prompt": "add stone cladding feature wall and green wall on front",
            "current_design": design,
            "facade_scope": "front",
            "budget_tier": "luxury",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    # Opaque elements could not fit on the full-glazed front, so they were safely skipped with a warning
    front_opaque = [
        e for e in body["proposed_design"]["elements"]
        if e["facade"] == "front" and e["type"] in ("cladding_panel", "feature_wall", "green_wall")
    ]
    assert front_opaque == []
    assert len(body["warnings"]) >= 1


def test_copilot_auth_isolation_and_validation(client):
    dh, _, eid, _, design = _setup_elevation(client)
    ch = login(client, "customer@demo.example.com")

    # Customers receive 403
    c_resp = client.post(
        f"/api/elevations/{eid}/copilot",
        headers=ch,
        json={"prompt": "Kerala tropical", "current_design": design},
    )
    assert c_resp.status_code == 403

    # Empty / short prompt rejected with 422
    for bad_prompt in ("", "  ", "hi"):
        v_resp = client.post(
            f"/api/elevations/{eid}/copilot",
            headers=dh,
            json={"prompt": bad_prompt, "current_design": design},
        )
        assert v_resp.status_code == 422


def test_copilot_bold_architectural_chettinad_and_indian_symbols(client):
    dh, _, eid, struct_before, design = _setup_elevation(client)

    resp = client.post(
        f"/api/elevations/{eid}/copilot",
        headers=dh,
        json={
            "prompt": "Chettinad heritage villa with compound wall, parking pergola, rooftop solar panel array and ac screen",
            "current_design": design,
            "facade_scope": "front",
            "budget_tier": "premium",
            "creativity_level": "bold",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    prop = body["proposed_design"]
    assert prop["style"] == "traditional_indian"
    assert prop["lighting"]["facade_uplights"] is True
    assert prop["lighting"]["cove_lighting"] is True
    el_types = {el["type"] for el in prop["elements"]}
    assert "compound_wall_gate" in el_types
    assert "parking_pergola" in el_types
    assert "rooftop_solar_array" in el_types
    assert len(prop["elements"]) >= 3
    assert client.get(f"/api/elevations/{eid}", headers=dh).json()["structure"] == struct_before
