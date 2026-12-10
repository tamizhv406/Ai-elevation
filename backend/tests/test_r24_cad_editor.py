"""Tests for Milestone R2.4: Interactive 2D-to-3D CAD persistence, provenance & elevation review flags."""
from __future__ import annotations

import copy

from tests.conftest import register_designer, run_jobs
from tests.fixtures import floor_plan_png


def test_r24_cad_save_preserves_untouched_provenance_and_updates_home_scene(client):
    dh, _ = register_designer(client, "R24 CAD Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "R24 CAD House", "building_type": "residential", "floors": 1, "building_width": 9.0, "building_depth": 11.0},
    ).json()
    up = client.post(
        f"/api/projects/{p['id']}/uploads",
        headers=dh,
        files={"file": ("plan.png", floor_plan_png())},
        data={"kind": "floor_plan", "view": "ground_floor"},
    )
    assert up.status_code == 201
    assert run_jobs() == 1

    st = client.get(f"/api/projects/{p['id']}/structure", headers=dh).json()
    v1 = st["current"]
    geom = copy.deepcopy(v1["geometry"])
    geom["walls"].extend([
        {
            "id": "iw_untouched",
            "floor": 0,
            "kind": "interior",
            "x1": 3.0,
            "z1": 0.0,
            "x2": 3.0,
            "z2": 5.0,
            "thickness": 0.15,
            "provenance": "inferred",
            "verification_status": "detected",
        },
        {
            "id": "iw_edited",
            "floor": 0,
            "kind": "interior",
            "x1": 6.0,
            "z1": 0.0,
            "x2": 6.0,
            "z2": 6.25,
            "thickness": 0.15,
            "provenance": "measured",
            "verification_status": "confirmed",
        },
    ])
    geom["openings"] = [
        {
            "id": "op_untouched",
            "facade": "front",
            "floor": 0,
            "type": "window",
            "x": 1.2,
            "width": 1.2,
            "sill": 0.9,
            "height": 1.2,
            "height_known": False,
            "provenance": "inferred",
            "verification_status": "unknown",
        },
        {
            "id": "op_moved_unverified_h",
            "facade": "front",
            "floor": 0,
            "type": "door",
            "x": 4.2,
            "width": 1.0,
            "sill": 0.0,
            "height": 2.1,
            "height_known": False,
            "swing_direction": "inward_right",
            "provenance": "measured",
            "verification_status": "needs_review",
        },
        {
            "id": "op_confirmed",
            "facade": "rear",
            "floor": 0,
            "type": "window",
            "x": 3.5,
            "width": 1.5,
            "sill": 0.9,
            "height": 1.3,
            "height_known": True,
            "provenance": "user_confirmed",
            "verification_status": "confirmed",
        },
    ]

    save_resp = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": geom, "confirm": False, "notes": "CAD interior partition + opening slide"},
    )
    assert save_resp.status_code == 201
    v2 = save_resp.json()
    assert v2["version_number"] == v1["version_number"] + 1
    assert v2["id"] != v1["id"]

    hs = v2["home_scene"]
    assert hs is not None
    walls_by_id = {w["id"]: w for w in hs["walls"]}
    assert walls_by_id["iw_untouched"]["source"] == "IMAGE_DERIVED"
    assert walls_by_id["iw_edited"]["source"] == "USER_ENTERED"
    assert walls_by_id["iw_edited"]["length_m"] == 6.25

    ops_by_id = {o["id"]: o for o in hs["openings"]}
    assert ops_by_id["op_untouched"]["source"] == "IMAGE_DERIVED"
    assert ops_by_id["op_moved_unverified_h"]["source"] == "USER_ENTERED"
    assert ops_by_id["op_moved_unverified_h"]["x_m"] == 4.2
    assert ops_by_id["op_moved_unverified_h"]["swing_direction"] == "inward_right"
    assert ops_by_id["op_moved_unverified_h"]["height_known"] is False
    assert ops_by_id["op_moved_unverified_h"]["height"]["value"] is None
    assert ops_by_id["op_moved_unverified_h"]["height"]["verification_status"] == "unknown"
    assert ops_by_id["op_confirmed"]["source"] == "DESIGNER_CONFIRMED"
    assert ops_by_id["op_confirmed"]["height"]["value"] == 1.3


def test_r24_structural_edit_marks_existing_elevations_requires_review_without_deleting(client):
    dh, _ = register_designer(client, "R24 Separation Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "R24 Separation", "building_type": "residential", "floors": 1, "building_width": 9.0, "building_depth": 10.0},
    ).json()
    s_resp = client.post(f"/api/projects/{p['id']}/structure/from-project", headers=dh)
    assert s_resp.status_code == 201
    v1 = s_resp.json()

    g1 = copy.deepcopy(v1["geometry"])
    g1["provenance"].update({"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"})
    v_conf = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g1, "confirm": True, "notes": "Initial confirmed"},
    ).json()
    assert v_conf["status"] == "confirmed"

    gen = client.post(
        f"/api/projects/{p['id']}/elevations/generate",
        headers=dh,
        json={"styles": ["minimalist"], "count": 1, "structure_version_id": v_conf["id"]},
    )
    assert gen.status_code == 202
    assert run_jobs() == 1

    els_before = client.get(f"/api/projects/{p['id']}/elevations", headers=dh).json()
    assert len(els_before) == 1
    assert els_before[0]["requires_review"] is False
    assert els_before[0]["structure_outdated"] is False
    orig_el_id = els_before[0]["id"]
    orig_design = els_before[0]["current_version"]["design"]

    # Edit structure via CAD save (non-destructive draft)
    g2 = copy.deepcopy(v_conf["geometry"])
    g2["width"] = 10.2
    g2["walls"].append({
        "id": "iw_cad_1",
        "floor": 0,
        "kind": "interior",
        "x1": 5.0,
        "z1": 0.0,
        "x2": 5.0,
        "z2": 10.0,
        "thickness": 0.15,
        "provenance": "measured",
        "verification_status": "confirmed",
    })
    v_edit = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g2, "confirm": False, "notes": "CAD resize"},
    )
    assert v_edit.status_code == 201

    els_after = client.get(f"/api/projects/{p['id']}/elevations", headers=dh).json()
    assert len(els_after) == 1
    assert els_after[0]["id"] == orig_el_id
    assert els_after[0]["current_version"]["design"] == orig_design  # never deleted or mutated
    assert els_after[0]["requires_review"] is True
