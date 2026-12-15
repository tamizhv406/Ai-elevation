"""Tests for curated Zone Options registry, apply-zone immutability, and design zone mixing."""
from __future__ import annotations

import copy

from sqlalchemy import select

from app.models import Elevation, ElevationVersion, Material
from app.seed import MATERIALS
from app.services.elevation_engine import generate_design, verify_design
from app.services.zones import apply_zone_option, get_zone_catalog, mix_design_zones
from tests.conftest import login, register_designer


def _sample_geometry() -> dict:
    return {
        "width": 10.5,
        "depth": 12.0,
        "plinth_height": 0.45,
        "floors": [
            {"index": 0, "height": 3.0, "label": "Ground Floor"},
            {"index": 1, "height": 3.0, "label": "First Floor"},
        ],
        "roof": {"type": "flat", "pitch_deg": 0, "overhang": 0.3, "parapet_height": 0.9},
        "openings": [
            {"id": "d1", "facade": "front", "floor": 0, "type": "door", "x": 4.5, "width": 1.2, "sill": 0.0, "height": 2.1},
            {"id": "w1", "facade": "front", "floor": 0, "type": "window", "x": 1.2, "width": 1.6, "sill": 0.9, "height": 1.35},
            {"id": "w2", "facade": "front", "floor": 1, "type": "window", "x": 1.2, "width": 1.6, "sill": 0.9, "height": 1.35},
            {"id": "w3", "facade": "front", "floor": 1, "type": "window", "x": 7.2, "width": 1.8, "sill": 0.9, "height": 1.35},
            {"id": "w4", "facade": "right", "floor": 0, "type": "window", "x": 3.0, "width": 1.5, "sill": 0.9, "height": 1.35},
        ],
        "balconies": [
            {"id": "b1", "facade": "front", "floor": 1, "x": 4.0, "width": 2.6, "depth": 1.2},
        ],
        "porches": [],
        "pillars": [],
        "provenance": {
            "width": "user_confirmed",
            "depth": "user_confirmed",
            "floor_height": "user_confirmed",
        },
    }


def _create_project_with_elevations(client, db, designer_headers: dict, designer_id: str | None = None):
    proj_resp = client.post(
        "/api/projects",
        json={"name": "Zone Mixer Test Villa", "floors": 2, "width": 10.5, "depth": 12.0},
        headers=designer_headers,
    )
    assert proj_resp.status_code == 201, proj_resp.text
    project_id = proj_resp.json()["id"]

    geom = _sample_geometry()
    sv_resp = client.post(
        f"/api/projects/{project_id}/structure/versions",
        json={"geometry": geom, "confirm": True, "notes": "Confirmed test structure"},
        headers=designer_headers,
    )
    assert sv_resp.status_code == 201, sv_resp.text
    sv_id = sv_resp.json()["id"]

    owner_id = designer_id or client.get("/api/auth/me", headers=designer_headers).json()["id"]
    base_design = generate_design(geom, "modern", seed=1)
    donor_design = generate_design(geom, "traditional_indian", seed=2)

    e1 = Elevation(project_id=project_id, structure_version_id=sv_id, name="Modern Base", style="modern", created_by=owner_id)
    e2 = Elevation(project_id=project_id, structure_version_id=sv_id, name="Heritage Donor", style="traditional_indian", created_by=owner_id)
    db.add_all([e1, e2])
    db.flush()
    v1 = ElevationVersion(elevation_id=e1.id, version_number=1, design=base_design, change_summary="Initial", created_by=owner_id)
    v2 = ElevationVersion(elevation_id=e2.id, version_number=1, design=donor_design, change_summary="Initial", created_by=owner_id)
    db.add_all([v1, v2])
    db.flush()
    e1.current_version_id = v1.id
    e2.current_version_id = v2.id
    db.commit()

    return project_id, sv_id, e1.id, e2.id


def test_all_zone_options_verify_cleanly_on_sample_structure():
    catalog = get_zone_catalog()
    assert len(catalog) == 7
    geom = _sample_geometry()
    known = {m[0] for m in MATERIALS}
    base = generate_design(geom, "modern", seed=0)

    for zone in catalog:
        assert len(zone["options"]) >= 4, f"Zone {zone['id']} must have at least 4 options"
        for opt in zone["options"]:
            for scope in ("front", "all"):
                updated = apply_zone_option(
                    copy.deepcopy(base),
                    geom,
                    zone["id"],
                    opt["id"],
                    facade=scope,
                    known_materials=known,
                )
                verify_design(updated, geom, known)


def test_apply_zone_creates_new_version_and_preserves_old_and_locked(client, db):
    dh, _ = register_designer(client, "Zone Designer")
    _, _, elev_id, _ = _create_project_with_elevations(client, db, dh)

    ev_row = db.get(Elevation, elev_id)
    orig_v1_id = ev_row.current_version_id
    orig_design = copy.deepcopy(ev_row.current_version.design)
    orig_design["elements"].append(
        {
            "id": "locked_parapet_1",
            "type": "parapet_decor",
            "facade": "front",
            "x": 0.4,
            "width": 1.8,
            "y": 6.45,
            "height": 0.55,
            "depth": 0.2,
            "material": "paint_charcoal",
            "locked": True,
        }
    )
    save_lock = client.post(
        f"/api/elevations/{elev_id}/versions",
        json={"design": orig_design, "change_summary": "Add locked parapet"},
        headers=dh,
    )
    assert save_lock.status_code == 201
    v2_id = save_lock.json()["id"]
    snapshot_v2_before = copy.deepcopy(db.get(ElevationVersion, v2_id).design)

    cat_resp = client.get("/api/elevations/zone-options", headers=dh)
    assert cat_resp.status_code == 200
    assert len(cat_resp.json()) == 7

    resp = client.post(
        f"/api/elevations/{elev_id}/apply-zone",
        json={"zone": "parapet", "option_id": "par_stepped_pergola_line", "facade": "front"},
        headers=dh,
    )
    assert resp.status_code == 201, resp.text
    new_v = resp.json()
    assert new_v["id"] != orig_v1_id
    assert new_v["id"] != v2_id
    assert new_v["version_number"] == 3
    db.expire_all()
    assert db.get(ElevationVersion, v2_id).design == snapshot_v2_before
    assert any(el["id"] == "locked_parapet_1" for el in new_v["design"]["elements"])


def test_mix_drops_colliding_elements_explicitly(client, db):
    geom = _sample_geometry()
    known = set(db.scalars(select(Material.code)).all()) | {m[0] for m in MATERIALS}
    base = generate_design(geom, "modern", seed=0)
    donor = generate_design(geom, "traditional_indian", seed=1)

    base["elements"] = [
        {
            "id": "locked_pier",
            "type": "feature_wall",
            "facade": "front",
            "x": 9.15,
            "width": 1.2,
            "y": 0.45,
            "height": 5.5,
            "depth": 0.3,
            "material": "stone_sandstone_beige",
            "locked": True,
        }
    ]
    donor["elements"] = [
        {
            "id": "donor_colliding_pier",
            "type": "cladding_panel",
            "facade": "front",
            "x": 9.2,
            "width": 1.1,
            "y": 0.45,
            "height": 5.5,
            "depth": 0.22,
            "material": "cladding_charcoal_ribbed",
        },
        {
            "id": "donor_covers_window",
            "type": "cladding_panel",
            "facade": "front",
            "x": 1.2,
            "width": 1.5,
            "y": 0.45,
            "height": 5.5,
            "depth": 0.22,
            "material": "cladding_wpc_teak_fluted",
        },
        {
            "id": "donor_valid_pilaster",
            "type": "pilaster",
            "facade": "front",
            "x": 0.0,
            "width": 0.34,
            "y": 0.45,
            "height": 5.8,
            "depth": 0.18,
            "material": "stone_sandstone_beige",
        },
    ]

    merged, dropped = mix_design_zones(
        base,
        donor,
        geom,
        ["columns"],
        facade="front",
        known_materials=known,
    )
    dropped_ids = {item["element"]["id"]: item["reason"] for item in dropped}
    assert "donor_colliding_pier" in dropped_ids
    assert "locked" in dropped_ids["donor_colliding_pier"].lower()
    assert "donor_covers_window" in dropped_ids
    assert "opening" in dropped_ids["donor_covers_window"].lower()

    kept_ids = {el["id"] for el in merged["elements"]}
    assert "locked_pier" in kept_ids
    assert "donor_valid_pilaster" in kept_ids
    assert "donor_colliding_pier" not in kept_ids


def test_mix_mismatched_structure_version_returns_400(client, db):
    dh, _ = register_designer(client, "Mismatch Designer")
    project_id, _, base_id, donor_id = _create_project_with_elevations(client, db, dh)

    geom2 = _sample_geometry()
    geom2["width"] = 11.2
    sv2_resp = client.post(
        f"/api/projects/{project_id}/structure/versions",
        json={"geometry": geom2, "confirm": True, "notes": "Adjusted width"},
        headers=dh,
    )
    assert sv2_resp.status_code == 201
    sv2_id = sv2_resp.json()["id"]

    donor_row = db.get(Elevation, donor_id)
    donor_row.structure_version_id = sv2_id
    db.commit()

    resp = client.post(
        "/api/elevations/mix",
        json={"base_id": base_id, "donor_id": donor_id, "zones": ["roof"], "facade": "front"},
        headers=dh,
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["error"]["code"] == "structure_version_mismatch"


def test_customer_cannot_apply_zone_or_mix_403(client, db):
    dh, _ = register_designer(client, "Owner For Customer")
    _, _, base_id, donor_id = _create_project_with_elevations(client, db, dh)
    ch = login(client, "customer@demo.example.com")

    assert client.get("/api/elevations/zone-options", headers=ch).status_code == 200

    apply_resp = client.post(
        f"/api/elevations/{base_id}/apply-zone",
        json={"zone": "balcony", "option_id": "bal_frosted_glass", "facade": "front"},
        headers=ch,
    )
    assert apply_resp.status_code == 403

    mix_resp = client.post(
        "/api/elevations/mix",
        json={"base_id": base_id, "donor_id": donor_id, "zones": ["balcony"], "facade": "front"},
        headers=ch,
    )
    assert mix_resp.status_code == 403
