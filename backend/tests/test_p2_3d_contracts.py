"""Backend contracts for P2 3D/AI alignment (Copilot budget & Photoreal depth/normal conditioning)."""
from __future__ import annotations

import base64
import copy
import io

from PIL import Image

from app.schemas.api import CopilotRequest, PhotorealRenderRequest
from tests.conftest import register_designer, run_jobs


def _png_data_url(width: int = 96, height: int = 64, color: tuple[int, int, int] = (220, 206, 184)) -> str:
    img = Image.new("RGB", (width, height), (238, 241, 244))
    for y in range(int(height * 0.35), int(height * 0.85)):
        for x in range(int(width * 0.2), int(width * 0.8)):
            img.putpixel((x, y), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _setup_elevation(client):
    dh, _ = register_designer(client, "P2 Contracts Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "P2 Contracts Villa", "building_type": "residential", "floors": 2, "building_width": 9.0, "building_depth": 10.0},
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
    return dh, el["id"], detail["elevation"]["current_version"]["design"]


def test_copilot_budget_alignment_accepts_all_design_tiers_and_aliases(client):
    dh, eid, design = _setup_elevation(client)

    # Schema accepts both `budget` and `budget_tier` and normalizes legacy "economy" -> "budget"
    r_legacy = CopilotRequest(prompt="Modern facade", current_design=design, budget_tier="economy")
    assert r_legacy.budget_tier == "budget"
    assert r_legacy.budget == "budget"

    r_alias = CopilotRequest.model_validate({"prompt": "Modern facade", "current_design": design, "budget": "premium"})
    assert r_alias.budget_tier == "premium"

    # Endpoint honors budget="premium" and budget="budget" and reflects in proposed_design.budget
    for sent_key, sent_val, expected_budget in (
        ("budget", "premium", "premium"),
        ("budget_tier", "budget", "budget"),
        ("budget_tier", "economy", "budget"),
        ("budget", "luxury", "luxury"),
    ):
        resp = client.post(
            f"/api/elevations/{eid}/copilot",
            headers=dh,
            json={
                "prompt": "Contemporary facade with clean lines",
                "current_design": design,
                "facade_scope": "front",
                sent_key: sent_val,
            },
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["proposed_design"]["budget"] == expected_budget


def test_photoreal_render_accepts_depth_and_normal_conditioning_maps(client):
    dh, eid, _ = _setup_elevation(client)
    snap = _png_data_url(96, 64, (215, 200, 180))
    depth = _png_data_url(96, 64, (90, 90, 90))
    normal = _png_data_url(96, 64, (128, 128, 255))

    req = PhotorealRenderRequest(
        snapshot_data_url=snap,
        depth_image_base64=depth,
        normal_image_base64=normal,
    )
    assert req.depth_image_base64 is not None
    assert req.normal_image_base64 is not None

    resp = client.post(
        f"/api/elevations/{eid}/photoreal-render",
        headers=dh,
        json={
            "snapshot_data_url": snap,
            "depth_image_base64": depth,
            "normal_image_base64": normal,
            "lighting_mood": "daylight",
            "environment_preset": "indian_residential",
            "control_strength": 0.86,
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["conditioning_maps"] == ["depth", "normal"]
    assert "depth + normal conditioned" in body["structure_lock_note"]

    # Stored depth & normal maps are retrievable as valid PNGs
    for kind in ("source", "photoreal", "depth", "normal"):
        img_resp = client.get(f"/api/elevations/{eid}/photoreal-renders/{body['id']}/{kind}", headers=dh)
        assert img_resp.status_code == 200
        assert img_resp.content.startswith(b"\x89PNG\r\n\x1a\n")

    # Invalid depth map is cleanly rejected with 400
    bad_resp = client.post(
        f"/api/elevations/{eid}/photoreal-render",
        headers=dh,
        json={
            "snapshot_data_url": snap,
            "depth_image_base64": "data:image/png;base64,not_valid_base64!!!",
        },
    )
    assert bad_resp.status_code == 400
