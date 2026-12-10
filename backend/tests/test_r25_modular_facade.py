"""Tests for Milestone R2.5: Modular Facade Layer & Roof/Terrace/Parapet Studio."""
from __future__ import annotations

import copy

from tests.conftest import register_designer, run_jobs


def test_r25_modular_facade_and_roof_parapet_persistence_preserves_structure(client):
    dh, _ = register_designer(client, "R25 Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "R25 Modular Villa", "building_type": "residential", "floors": 2, "building_width": 9.0, "building_depth": 11.0},
    ).json()
    v1 = client.post(f"/api/projects/{p['id']}/structure/from-project", headers=dh).json()
    g1 = copy.deepcopy(v1["geometry"])
    g1["openings"] = [
        {"id": "d_front", "facade": "front", "floor": 0, "type": "door", "x": 3.8, "width": 1.2, "sill": 0.0, "height": 2.1, "provenance": "user_confirmed"},
        {"id": "w_front", "facade": "front", "floor": 0, "type": "window", "x": 1.2, "width": 1.4, "sill": 0.9, "height": 1.2, "provenance": "user_confirmed"},
    ]
    g1["provenance"].update({"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"})
    sv_conf = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g1, "confirm": True, "notes": "Confirmed structure"},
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
    base_design = copy.deepcopy(detail_before["elevation"]["current_version"]["design"])

    # Reject opaque cladding covering confirmed door
    bad_design = copy.deepcopy(base_design)
    bad_design["elements"].append({
        "id": "bad_clad",
        "type": "cladding_panel",
        "facade": "front",
        "x": 3.9,
        "width": 1.0,
        "y": 0.45,
        "height": 2.4,
        "depth": 0.12,
        "material": "stone_slate_stack",
        "surface_treatment": "ribbed",
    })
    bad_resp = client.post(
        f"/api/elevations/{el['id']}/versions",
        headers=dh,
        json={"design": bad_design, "change_summary": "Should fail clearance"},
    )
    assert bad_resp.status_code == 400

    # Valid modular facade + roof & parapet studio edit
    edited = copy.deepcopy(base_design)
    edited["elements"].extend([
        {
            "id": "mod_louvers",
            "type": "vertical_fins",
            "facade": "front",
            "x": 6.2,
            "width": 1.8,
            "y": 0.45,
            "height": 5.8,
            "depth": 0.35,
            "material": "metal_bronze_anodised",
            "spacing_m": 0.22,
            "rotation_deg": 35,
            "visible": True,
            "floor": 0,
        },
        {
            "id": "mod_jaali",
            "type": "jaali_screen",
            "facade": "right",
            "x": 1.0,
            "width": 1.4,
            "y": 0.5,
            "height": 3.0,
            "depth": 0.14,
            "material": "tile_terracotta_jaali",
            "lattice_density": 1.4,
            "frame_thickness": 0.08,
            "visible": False,
        },
    ])
    edited["roof_override"] = {
        "profile": "gable",
        "pitch_deg": 26,
        "overhang_m": 0.75,
        "roof_material": "roof_clay_mangalore",
        "fascia_material": "metal_bronze_anodised",
        "soffit_material": "wood_teak",
        "ridge_trim": True,
    }
    edited["parapet_config"] = {
        "style": "louvered",
        "height_m": 0.95,
        "coping_cap": True,
        "coping_material": "stone_travertine",
        "terrace_railing_style": "glass",
        "terrace_railing_material": "glass_clear",
    }

    save_resp = client.post(
        f"/api/elevations/{el['id']}/versions",
        headers=dh,
        json={"design": edited, "change_summary": "Added modular louvers, jaali & gable roof override"},
    )
    assert save_resp.status_code == 201
    v_saved = save_resp.json()
    assert v_saved["version_number"] == 2
    assert v_saved["home_scene"] is not None
    assert "mod_louvers" in v_saved["home_scene"]["groups"]["decoration_ids"]
    assert "mod_jaali" not in v_saved["home_scene"]["groups"]["decoration_ids"]  # visible=False
    assert v_saved["home_scene"]["elevation_design"]["roof_override"]["profile"] == "gable"
    assert v_saved["home_scene"]["elevation_design"]["parapet_config"]["style"] == "louvered"

    detail_after = client.get(f"/api/elevations/{el['id']}", headers=dh).json()
    assert detail_after["structure"] == struct_before  # Sealed Structure untouched
    latest_change = detail_after["changes"][0]
    assert set(latest_change["diff"]["elements_added"]) == {"mod_louvers", "mod_jaali"}
    assert "roof_override" in latest_change["diff"]["other"]
    assert "parapet_config" in latest_change["diff"]["other"]

    hs_ep = client.get(f"/api/elevations/{el['id']}/home-scene", headers=dh)
    assert hs_ep.status_code == 200
    assert hs_ep.json()["roof"]["type"] == "flat"  # Structure roof stays flat
    assert hs_ep.json()["elevation_design"]["roof_override"]["profile"] == "gable"
