"""Tests for Task 4: Reference Photo Style DNA Transfer & Smart Indian-Climate Facade Advisor."""
from __future__ import annotations

import base64
import copy
import io

from PIL import Image

from app.services.catalog import MATERIALS
from tests.conftest import login, register_designer, run_jobs

CATALOG_CODES = {row[0] for row in MATERIALS}


def _make_inspiration_photo_data_url(fmt: str = "PNG") -> str:
    """Create a synthetic tropical-modern house photo with sky band, greenery, warm cream stucco, and teak wood."""
    w, h = 120, 90
    img = Image.new("RGB", (w, h), (235, 228, 214))
    px = img.load()
    for y in range(h):
        for x in range(w):
            if y < 22:
                px[x, y] = (120, 175, 232)  # Blue sky (masked out)
            elif x < 18 and y > 40:
                px[x, y] = (46, 138, 52)  # Foliage greenery (masked out)
            elif 26 <= y <= 52 and 34 <= x <= 82:
                px[x, y] = (142, 88, 44)  # Warm teak wood band
            elif y >= 76:
                px[x, y] = (48, 52, 58)  # Charcoal plinth/base
            else:
                px[x, y] = (238, 232, 218)  # Warm cream stucco wall
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    mime = "image/jpeg" if fmt.upper() == "JPEG" else "image/png"
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def _setup_elevation(client):
    dh, _ = register_designer(client, "Style DNA Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={
            "name": "Style Transfer Residence",
            "building_type": "residential",
            "floors": 2,
            "building_width": 9.0,
            "building_depth": 10.0,
        },
    ).json()
    v1 = client.post(f"/api/projects/{p['id']}/structure/from-project", headers=dh).json()
    g1 = copy.deepcopy(v1["geometry"])
    g1["provenance"].update({"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"})
    sv = client.post(
        f"/api/projects/{p['id']}/structure/versions",
        headers=dh,
        json={"geometry": g1, "confirm": True, "notes": "Confirmed structure"},
    ).json()
    assert client.post(
        f"/api/projects/{p['id']}/elevations/generate",
        headers=dh,
        json={"styles": ["modern"], "count": 1, "structure_version_id": sv["id"]},
    ).status_code == 202
    assert run_jobs() == 1
    el = client.get(f"/api/projects/{p['id']}/elevations", headers=dh).json()[0]
    detail = client.get(f"/api/elevations/{el['id']}", headers=dh).json()
    return dh, el["id"], detail["elevation"]["current_version"]["design"], detail["structure"]


def test_style_transfer_extracts_palette_maps_catalog_preserves_locked_and_structure(client):
    dh, eid, design, struct_before = _setup_elevation(client)

    # Place a locked element that must survive style transfer untouched
    locked_el = {
        "id": "locked_keep_1",
        "type": "planter_box",
        "facade": "front",
        "x": 0.4,
        "width": 1.2,
        "y": 0.45,
        "height": 0.45,
        "depth": 0.35,
        "material": "stone_sandstone_beige",
        "visible": True,
        "locked": True,
    }
    design_with_lock = copy.deepcopy(design)
    design_with_lock["elements"] = [locked_el]

    # PNG balanced transfer
    png_url = _make_inspiration_photo_data_url("PNG")
    resp = client.post(
        f"/api/elevations/{eid}/style-transfer",
        headers=dh,
        json={
            "image_data_url": png_url,
            "current_design": design_with_lock,
            "facade_scope": "front",
            "intensity": "balanced",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["engine"] == "style_dna_local_v1"
    assert 3 <= len(body["extracted_palette"]) <= 5
    assert all(hx.startswith("#") and len(hx) == 7 for hx in body["extracted_palette"])
    assert len(body["matched_materials"]) >= 4
    for m in body["matched_materials"]:
        assert m["material_id"] in CATALOG_CODES

    proposed_els = body["proposed_design"]["elements"]
    assert any(el["id"] == "locked_keep_1" and el.get("locked") is True for el in proposed_els)

    # JPEG subtle transfer also succeeds
    jpg_url = _make_inspiration_photo_data_url("JPEG")
    resp_jpg = client.post(
        f"/api/elevations/{eid}/style-transfer",
        headers=dh,
        json={
            "image_data_url": jpg_url,
            "current_design": design_with_lock,
            "facade_scope": "all",
            "intensity": "subtle",
        },
    )
    assert resp_jpg.status_code == 200, resp_jpg.text
    assert len(resp_jpg.json()["proposed_design"]["elements"]) == 1

    # StructureVersion stays untouched
    detail_after = client.get(f"/api/elevations/{eid}", headers=dh).json()
    assert detail_after["structure"] == struct_before


def test_style_transfer_validation_and_customer_isolation(client):
    dh, eid, design, _ = _setup_elevation(client)

    bad_resp = client.post(
        f"/api/elevations/{eid}/style-transfer",
        headers=dh,
        json={
            "image_data_url": "data:image/png;base64,bm90LWEtdmFsaWQtcG5n",
            "current_design": design,
        },
    )
    assert bad_resp.status_code in (400, 422)

    ch = login(client, "customer@demo.example.com")
    cust_resp = client.post(
        f"/api/elevations/{eid}/style-transfer",
        headers=ch,
        json={
            "image_data_url": _make_inspiration_photo_data_url("PNG"),
            "current_design": design,
        },
    )
    assert cust_resp.status_code == 403


def test_facade_advisor_scores_unshaded_west_lower_than_shaded_and_checks_auth(client):
    dh, eid, design, struct_before = _setup_elevation(client)

    bare_design = copy.deepcopy(design)
    bare_design["elements"] = []
    bare_design["roof_override"] = None
    bare_design["zones"]["glass"] = "glass_clear"

    unshaded_resp = client.post(
        f"/api/elevations/{eid}/advisor",
        headers=dh,
        json={
            "current_design": bare_design,
            "facing_direction": "West",
            "climate_zone": "hot_dry",
        },
    )
    assert unshaded_resp.status_code == 200, unshaded_resp.text
    unshaded = unshaded_resp.json()
    assert 0 <= unshaded["sun_shading_score"] <= 100
    assert 0 <= unshaded["visual_balance_score"] <= 100
    assert unshaded["finish_tier"] in ("Economy", "Standard", "Luxury")
    assert any(r["severity"] == "warning" and r["quick_fix_prompt"] for r in unshaded["recommendations"])

    shaded_design = copy.deepcopy(bare_design)
    shaded_design["zones"]["glass"] = "glass_tinted_grey"
    shaded_design["roof_override"] = {"profile": "gable", "pitch_deg": 24.0, "overhang_m": 0.75}
    shaded_design["elements"] = [
        {
            "id": "sh_1",
            "type": "sloped_chajja",
            "facade": "front",
            "x": 1.2,
            "width": 1.8,
            "y": 2.4,
            "height": 0.3,
            "depth": 0.65,
            "material": "concrete_exposed",
            "visible": True,
        },
        {
            "id": "sh_2",
            "type": "vertical_fins",
            "facade": "front",
            "x": 4.2,
            "width": 1.6,
            "y": 0.45,
            "height": 2.6,
            "depth": 0.28,
            "material": "wood_teak",
            "visible": True,
        },
    ]

    shaded_resp = client.post(
        f"/api/elevations/{eid}/advisor",
        headers=dh,
        json={
            "current_design": shaded_design,
            "facing_direction": "West",
            "climate_zone": "hot_dry",
        },
    )
    assert shaded_resp.status_code == 200, shaded_resp.text
    shaded = shaded_resp.json()
    assert shaded["sun_shading_score"] > unshaded["sun_shading_score"]

    # Customer cannot access studio advisor endpoint
    ch = login(client, "customer@demo.example.com")
    cust_resp = client.post(
        f"/api/elevations/{eid}/advisor",
        headers=ch,
        json={"current_design": bare_design, "facing_direction": "West", "climate_zone": "hot_humid"},
    )
    assert cust_resp.status_code == 403

    # StructureVersion stays untouched
    detail_after = client.get(f"/api/elevations/{eid}", headers=dh).json()
    assert detail_after["structure"] == struct_before
