"""Unit, API, and real-blueprint validation tests for Milestone R2.2: Canonical HomeScene JSON."""
from __future__ import annotations

from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.schemas.home_scene import HOMESCENE_SCHEMA_VERSION, HomeScene, validate_home_scene
from app.services.analysis.floorplan import analyze_floor_plan
from app.services.home_scene import build_home_scene
from app.services.structure import build_geometry
from tests.conftest import register_designer, run_jobs
from tests.fixtures import floor_plan_png, resolve_sample_blueprint

BLUEPRINT_PATH = resolve_sample_blueprint()


def _base_geom(**over):
    g = {
        "units": "m",
        "width": 8.5,
        "depth": 11.0,
        "plinth_height": 0.45,
        "wall_thickness": 0.23,
        "floors": [
            {"index": 0, "height": 3.1, "label": "Ground Floor"},
            {"index": 1, "height": 3.0, "label": "First Floor"},
        ],
        "roof": {"type": "flat", "pitch_deg": 0.0, "overhang": 0.3, "parapet_height": 1.0},
        "walls": [],
        "openings": [
            {"id": "d1", "facade": "front", "floor": 0, "type": "door", "x": 3.5, "width": 1.2, "sill": 0.0, "height": 2.1, "provenance": "user_confirmed"},
            {"id": "w1", "facade": "front", "floor": 1, "type": "window", "x": 1.2, "width": 1.5, "sill": 0.9, "height": 1.2, "provenance": "inferred", "height_known": False},
        ],
        "balconies": [{"id": "b1", "facade": "front", "floor": 1, "x": 3.0, "width": 2.5, "depth": 1.2, "kind": "projected", "provenance": "inferred"}],
        "pillars": [{"id": "p1", "facade": "front", "floor": 0, "x": 0.5, "width": 0.35, "depth": 0.35, "offset": 0.3, "style": "square", "provenance": "user_confirmed"}],
        "porches": [],
        "staircase": {"position": "rear_left", "shape": "l_shaped", "width": 1.2, "depth": 3.0, "provenance": "inferred"},
        "provenance": {"width": "user_confirmed", "depth": "inferred", "floor_height": "inferred"},
        "width_known": True,
        "depth_known": True,
        "has_3d_model": True,
    }
    g.update(over)
    return g


def test_home_scene_schema_validation_and_sources():
    hs = build_home_scene(_base_geom())
    validated = HomeScene.model_validate(hs)
    assert validated.schema_version == HOMESCENE_SCHEMA_VERSION
    assert validated.units == "m"
    # Strict distinction: confirmed vs inferred must never silently promote
    assert validated.building.width.source == "DESIGNER_CONFIRMED"
    assert validated.building.width.verification_status == "confirmed"
    assert validated.building.depth.source == "AI_INFERRED"
    assert validated.building.depth.verification_status == "needs_review"
    assert len(validated.floors) == 2
    assert len(validated.slabs) == 2
    assert len(validated.beams) >= 8
    assert len(validated.columns) == 1
    assert len(validated.staircases) == 1
    assert len(validated.balconies) == 1
    assert len(validated.parapets) == 4
    # Unknown opening height preserved honestly
    w1 = next(o for o in validated.openings if o.id == "w1")
    assert w1.height_known is False
    assert w1.height.value is None


def test_home_scene_rejects_invalid_dimensions():
    hs = build_home_scene(_base_geom())
    hs["building"]["width"]["value"] = 0.5  # < 2.0 m minimum
    with pytest.raises(ValidationError):
        validate_home_scene(hs)

    hs2 = build_home_scene(_base_geom())
    hs2["walls"][1]["id"] = hs2["walls"][0]["id"]  # duplicate ID
    with pytest.raises(ValidationError):
        validate_home_scene(hs2)


def test_home_scene_missing_dimensions_stay_unknown():
    geom = _base_geom(width=6.0, depth=6.0, width_known=False, depth_known=False, provenance={"width": "inferred", "depth": "inferred"})
    hs = build_home_scene(geom)
    assert hs["building"]["width"]["value"] is None
    assert hs["building"]["width"]["verification_status"] == "unknown"
    assert hs["building"]["depth"]["value"] is None
    assert hs["building"]["depth"]["verification_status"] == "unknown"


def test_home_scene_irregular_polygon_and_migration():
    l_poly = [(0.0, 10.0), (10.0, 10.0), (10.0, 4.0), (5.0, 4.0), (5.0, 0.0), (0.0, 0.0)]
    hs = build_home_scene(_base_geom(width=10.0, depth=10.0, footprint_polygon=l_poly, courtyards=[[(1.5, 8.5), (3.5, 8.5), (3.5, 6.5), (1.5, 6.5)]]))
    assert hs["footprint"]["is_rectangular"] is False
    assert len(hs["footprint"]["outer_polygon"]) == 6
    assert len(hs["footprint"]["holes"]) == 1
    assert hs["building"]["footprint_area_m2"] == pytest.approx(76.0, abs=0.2)

    legacy = dict(hs)
    legacy["schema_version"] = "0.8"
    legacy.pop("beams", None)
    migrated = validate_home_scene(legacy)
    assert migrated.schema_version == HOMESCENE_SCHEMA_VERSION
    assert migrated.beams == []


def test_home_scene_zero_openings_not_fabricated():
    hs = build_home_scene(_base_geom(openings=[]))
    assert hs["openings"] == []
    assert hs["groups"]["opening_ids"] == []


@pytest.mark.skipif(not BLUEPRINT_PATH.exists(), reason="sample blueprint not available")
def test_suresh_blueprint_home_scene_integration():
    pdf_path = BLUEPRINT_PATH
    if not pdf_path.exists():
        pytest.skip("sample blueprint not available")
    analysis = analyze_floor_plan(pdf_path, known_front_width=6.096)
    f = analysis["findings"]
    mock_input = SimpleNamespace(
        id="fp_suresh",
        kind="floor_plan",
        view="ground_floor",
        status="analyzed",
        analysis=analysis,
        floor_plan=SimpleNamespace(
            assigned_floor=0,
            page_number=1,
            orientation_deg=int(round(float(f.get("deskew_angle_deg") or 0))),
            confidence_summary={
                "segmentation_source": f.get("segmentation_source"),
                "wall_iou": f.get("wall_iou"),
                "wall_precision": f.get("wall_precision"),
                "wall_recall": f.get("wall_recall"),
            },
        ),
    )
    project = SimpleNamespace(
        id="proj_suresh",
        name="suresh - 2 BHK Smart Home",
        building_type="residential",
        floors=2,
        building_width=None,
        building_depth=None,
        plot_width=6.096,
        plot_depth=9.144,
    )
    geom, _warnings, _meta = build_geometry(project, [mock_input])
    hs = build_home_scene(geom, project=project, inputs=[mock_input])
    assert hs["building"]["floor_count"] == 2
    assert hs["building"]["constructed_floor_count"] == 1  # unverified Floor 1 not falsely constructed
    assert hs["r21_analysis"]["segmentation_source"] == "opencv_fallback"
    assert hs["r21_analysis"]["wall_iou"] == f["wall_iou"]
    assert len(hs["walls"]) == len(geom["walls"])
    assert len(hs["openings"]) == len(geom["openings"])


def test_home_scene_api_endpoint_compatibility(client):
    dh, _ = register_designer(client, "R22 Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "R22 Villa", "building_type": "residential", "floors": 2, "building_width": 9.0, "building_depth": 11.0},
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
    cur = st["current"]
    assert cur["home_scene"]["schema_version"] == HOMESCENE_SCHEMA_VERSION
    assert cur["home_scene"]["r21_analysis"]["segmentation_source"] == "opencv_fallback"

    hs_resp = client.get(f"/api/structure-versions/{cur['id']}/home-scene", headers=dh)
    assert hs_resp.status_code == 200
    body = hs_resp.json()
    assert body["project"]["structure_version_id"] == cur["id"]
    assert body["building"]["width"]["value"] == 9.0
    assert body["building"]["width"]["source"] == "DESIGNER_CONFIRMED"
