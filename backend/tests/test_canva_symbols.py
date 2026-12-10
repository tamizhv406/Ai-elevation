"""Backend schema, DesignChange diffing, persistence & HomeScene tests for the 8 new symbols."""
from __future__ import annotations

import copy

from tests.conftest import register_designer, run_jobs


def test_new_architectural_symbols_validate_diff_persist_and_export_homescene(client):
    dh, _ = register_designer(client, "Canva Symbols Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "Canva Symbols House", "building_type": "residential", "floors": 1, "building_width": 10.0, "building_depth": 8.0},
    ).json()
    v1 = client.post(f"/api/projects/{p['id']}/structure/from-project", headers=dh).json()
    g1 = copy.deepcopy(v1["geometry"])
    g1["openings"] = [
        {"id": "d_main", "facade": "front", "floor": 0, "type": "door", "x": 1.2, "width": 1.1, "sill": 0.0, "height": 2.1, "provenance": "user_confirmed"},
        {"id": "w_main", "facade": "front", "floor": 0, "type": "window", "x": 3.4, "width": 1.6, "sill": 0.9, "height": 1.2, "provenance": "user_confirmed"},
    ]
    g1["provenance"].update({"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"})
    sv_conf = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g1, "confirm": True, "notes": "Confirmed 10x8 structure"},
    ).json()

    gen = client.post(
        f"/api/projects/{p['id']}/elevations/generate",
        headers=dh,
        json={"styles": ["modern"], "count": 1, "structure_version_id": sv_conf["id"]},
    )
    assert gen.status_code == 202
    assert run_jobs() == 1

    el = client.get(f"/api/projects/{p['id']}/elevations", headers=dh).json()[0]
    detail_before = client.get(f"/api/elevations/{el['id']}", headers=dh).json()
    struct_before = copy.deepcopy(detail_before["structure"])
    edited = copy.deepcopy(detail_before["elevation"]["current_version"]["design"])

    # Reject opaque corner_pilaster / green_wall covering confirmed window w_main
    bad = copy.deepcopy(edited)
    bad["elements"].append({
        "id": "bad_green",
        "type": "green_wall",
        "facade": "front",
        "x": 3.6,
        "width": 1.2,
        "y": 0.8,
        "height": 1.4,
        "depth": 0.16,
        "material": "paint_sage",
    })
    assert client.post(f"/api/elevations/{el['id']}/versions", headers=dh, json={"design": bad, "change_summary": "Overlap"}).status_code == 400

    # Place all 8 new architectural symbols cleanly along valid facade bays
    new_elements = [
        {"id": "sym_arch", "type": "arched_portal", "facade": "front", "x": 0.9, "width": 1.7, "y": 0.45, "height": 2.6, "depth": 0.36, "material": "stone_sandstone_beige", "variant": "portal"},
        {"id": "sym_planter", "type": "planter_box", "facade": "front", "x": 3.5, "width": 1.4, "y": 0.5, "height": 0.45, "depth": 0.38, "material": "stone_sandstone_beige"},
        {"id": "sym_sconce", "type": "wall_sconce", "facade": "front", "x": 5.5, "width": 0.24, "y": 1.8, "height": 0.42, "depth": 0.14, "material": "metal_bronze_anodised"},
        {"id": "sym_cnc", "type": "cnc_screen", "facade": "right", "x": 1.0, "width": 1.4, "y": 0.5, "height": 2.4, "depth": 0.12, "material": "metal_decorative_screen"},
        {"id": "sym_chajja", "type": "sloped_chajja", "facade": "front", "x": 3.2, "width": 2.0, "y": 2.6, "height": 0.34, "depth": 0.62, "material": "concrete_exposed"},
        {"id": "sym_quoin", "type": "corner_pilaster", "facade": "front", "x": 0.0, "width": 0.42, "y": 0.45, "height": 2.9, "depth": 0.18, "material": "stone_cladding_ashlar"},
        {"id": "sym_green", "type": "green_wall", "facade": "front", "x": 6.4, "width": 1.5, "y": 0.6, "height": 2.2, "depth": 0.16, "material": "paint_sage"},
        {"id": "sym_plaque", "type": "nameplate_plaque", "facade": "front", "x": 8.4, "width": 0.56, "y": 1.6, "height": 0.3, "depth": 0.08, "material": "metal_black_ms"},
    ]
    edited["elements"].extend(new_elements)

    saved = client.post(
        f"/api/elevations/{el['id']}/versions",
        headers=dh,
        json={"design": edited, "change_summary": "Placed 8 new Canva architectural symbols"},
    )
    assert saved.status_code == 201, saved.text
    saved_payload = saved.json()
    saved_ids = {item["id"] for item in saved_payload["design"]["elements"]}
    for item in new_elements:
        assert item["id"] in saved_ids

    # Check DesignChange diff records, sealed Structure unchanged, and HomeScene serialization
    detail_after = client.get(f"/api/elevations/{el['id']}", headers=dh).json()
    assert detail_after["structure"] == struct_before
    latest_diff = detail_after["changes"][0]["diff"]
    for item in new_elements:
        assert item["id"] in latest_diff["elements_added"]

    hs_resp = client.get(f"/api/elevations/{el['id']}/home-scene", headers=dh)
    assert hs_resp.status_code == 200
    hs = hs_resp.json()
    assert hs["schema_version"] == "1.0"
    assert len(hs["openings"]) == 2
    assert {item["id"] for item in hs["elevation_design"]["elements"]} >= {item["id"] for item in new_elements}


def test_design_element_locked_flag_persists_and_roundtrips_cleanly(client):
    dh, _ = register_designer(client, "Canva Lock Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "Canva Lock House", "building_type": "residential", "floors": 1, "building_width": 8.0, "building_depth": 10.0},
    ).json()
    v1 = client.post(f"/api/projects/{p['id']}/structure/from-project", headers=dh).json()
    g1 = copy.deepcopy(v1["geometry"])
    g1["provenance"].update({"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"})
    sv_conf = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g1, "confirm": True, "notes": "Confirmed 8x10 structure"},
    ).json()

    gen = client.post(
        f"/api/projects/{p['id']}/elevations/generate",
        headers=dh,
        json={"styles": ["modern"], "count": 1, "structure_version_id": sv_conf["id"]},
    )
    assert gen.status_code == 202
    assert run_jobs() == 1

    el = client.get(f"/api/projects/{p['id']}/elevations", headers=dh).json()[0]
    detail_before = client.get(f"/api/elevations/{el['id']}", headers=dh).json()
    edited = copy.deepcopy(detail_before["elevation"]["current_version"]["design"])
    edited["elements"].append({
        "id": "locked_fin_1",
        "type": "vertical_fins",
        "facade": "front",
        "x": 1.0,
        "width": 1.4,
        "y": 0.45,
        "height": 2.4,
        "depth": 0.25,
        "material": "metal_bronze_anodised",
        "locked": True,
        "visible": True,
    })

    saved = client.post(
        f"/api/elevations/{el['id']}/versions",
        headers=dh,
        json={"design": edited, "change_summary": "Add locked vertical fins"},
    )
    assert saved.status_code == 201, saved.text
    saved_el = next(item for item in saved.json()["design"]["elements"] if item["id"] == "locked_fin_1")
    assert saved_el["locked"] is True

    hs = client.get(f"/api/elevations/{el['id']}/home-scene", headers=dh).json()
    hs_el = next(item for item in hs["elevation_design"]["elements"] if item["id"] == "locked_fin_1")
    assert hs_el["locked"] is True
