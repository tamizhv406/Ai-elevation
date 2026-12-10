"""Tests for Task 3: 3D-Locked Photorealistic AI Render Pass & Render History."""
from __future__ import annotations

import base64
import copy
import io

from PIL import Image

from tests.conftest import login, register_designer, run_jobs


def _make_sample_3d_png_data_url(width: int = 160, height: int = 100) -> str:
    """Create a synthetic 3D viewport PNG (flat sky top, facade box below) as a data URL."""
    img = Image.new("RGB", (width, height), (238, 241, 244))  # Daylight sky
    for y in range(int(height * 0.35), int(height * 0.85)):
        for x in range(int(width * 0.25), int(width * 0.75)):
            img.putpixel((x, y), (220, 206, 184))  # Warm limestone facade
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _setup_elevation(client):
    dh, _ = register_designer(client, "Photoreal Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "Photoreal Villa", "building_type": "residential", "floors": 2, "building_width": 9.0, "building_depth": 10.0},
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
    return dh, el["id"], detail["structure"]


def test_photoreal_render_creates_valid_png_history_and_preserves_structure(client):
    dh, eid, struct_before = _setup_elevation(client)
    snap_url = _make_sample_3d_png_data_url(160, 100)

    resp = client.post(
        f"/api/elevations/{eid}/photoreal-render",
        headers=dh,
        json={
            "snapshot_data_url": snap_url,
            "lighting_mood": "golden_hour",
            "environment_preset": "tropical_garden",
            "control_strength": 0.85,
            "custom_notes": "soft morning shadows, lush tropical palms",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["engine"] == "studio_photoreal_local_v1"
    assert body["lighting_mood"] == "golden_hour"
    assert body["environment_preset"] == "tropical_garden"
    assert body["control_strength"] == 0.85
    assert "Preserve exact 3D camera perspective" in body["prompt_used"]

    # Source and Photoreal PNGs both serve cleanly with exact matching dimensions
    src_resp = client.get(body["source_snapshot_url"], headers=dh)
    out_resp = client.get(body["photoreal_url"], headers=dh)
    assert src_resp.status_code == 200
    assert out_resp.status_code == 200
    assert out_resp.content.startswith(b"\x89PNG\r\n\x1a\n")
    with Image.open(io.BytesIO(out_resp.content)) as out_img:
        assert out_img.size == (160, 100)

    # Render history GET returns saved entry
    hist_resp = client.get(f"/api/elevations/{eid}/photoreal-renders", headers=dh)
    assert hist_resp.status_code == 200
    hist = hist_resp.json()
    assert len(hist) == 1
    assert hist[0]["id"] == body["id"]

    # StructureVersion stays untouched
    detail_after = client.get(f"/api/elevations/{eid}", headers=dh).json()
    assert detail_after["structure"] == struct_before


def test_photoreal_render_validation_and_customer_isolation(client):
    dh, eid, _ = _setup_elevation(client)
    ch = login(client, "customer@demo.example.com")

    # Customers cannot trigger photoreal render
    c_resp = client.post(
        f"/api/elevations/{eid}/photoreal-render",
        headers=ch,
        json={"snapshot_data_url": _make_sample_3d_png_data_url()},
    )
    assert c_resp.status_code == 403

    # Corrupt / non-PNG base64 payloads are rejected cleanly (400 / 422)
    bad_payloads = [
        "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD=",
        "data:image/png;base64,not-valid-base64!!!",
        "data:image/png;base64," + base64.b64encode(b"not a png header at all").decode("ascii"),
    ]
    for bad in bad_payloads:
        r = client.post(
            f"/api/elevations/{eid}/photoreal-render",
            headers=dh,
            json={"snapshot_data_url": bad},
        )
        assert r.status_code in (400, 422)
