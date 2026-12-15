"""Validation & Suresh blueprint tests for Milestone R2.3: Parametric Building Geometry Engine."""
from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.schemas.geometry import StructureGeometry
from app.services.analysis.floorplan import analyze_floor_plan
from app.services.home_scene import build_home_scene
from app.services.structure import build_geometry, evaluate_validation
from tests.conftest import register_designer, run_jobs
from tests.fixtures import floor_plan_png, resolve_sample_blueprint

BLUEPRINT_PATH = resolve_sample_blueprint()


def test_evaluate_validation_detects_overlapping_openings_and_computes_wwr():
    geom = StructureGeometry.model_validate({
        "units": "m",
        "width": 9.0,
        "depth": 11.0,
        "plinth_height": 0.45,
        "floors": [{"index": 0, "height": 3.0, "label": "Ground Floor", "plan_verified": True}],
        "roof": {"type": "flat", "pitch_deg": 0.0, "overhang": 0.3, "parapet_height": 1.0},
        "openings": [
            {"id": "w1", "facade": "front", "floor": 0, "type": "window", "x": 1.0, "width": 1.6, "sill": 0.9, "height": 1.2, "provenance": "user_confirmed"},
            {"id": "w2", "facade": "front", "floor": 0, "type": "window", "x": 1.8, "width": 1.6, "sill": 0.9, "height": 1.2, "provenance": "user_confirmed"},
        ],
        "balconies": [],
        "staircase": None,
        "provenance": {"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"},
    })
    rep = evaluate_validation(geom.model_dump(), [])
    assert any(w["code"] == "overlapping_openings" for w in rep["warnings"])
    assert rep["checks"]["overlapping_opening_count"] == 1
    assert rep["checks"]["footprint_area_m2"] == pytest.approx(99.0, abs=0.05)
    assert rep["checks"]["net_wall_area_m2"] < rep["checks"]["gross_wall_area_m2"]
    assert 0.0 < rep["checks"]["window_to_wall_ratio"] < 0.25


@pytest.mark.skipif(not BLUEPRINT_PATH.exists(), reason="sample blueprint not available")
def test_suresh_blueprint_r23_parametric_validation():
    pdf_path = BLUEPRINT_PATH
    if not pdf_path.exists():
        pytest.skip("sample blueprint not available")
    analysis = analyze_floor_plan(pdf_path, known_front_width=6.096)
    f = analysis["findings"]
    inp = SimpleNamespace(
        id="fp_suresh_r23",
        kind="floor_plan",
        view="ground_floor",
        status="analyzed",
        deleted_at=None,
        analysis=analysis,
        floor_plan=SimpleNamespace(
            assigned_floor=0,
            page_number=1,
            scale_status="relative_to_width",
            orientation_deg=int(round(float(f.get("deskew_angle_deg") or 0))),
            confidence_summary={
                "segmentation_source": f.get("segmentation_source"),
                "wall_iou": f.get("wall_iou"),
            },
        ),
    )
    proj = SimpleNamespace(
        id="proj_suresh_r23",
        name="suresh - 2 BHK Smart Home",
        building_type="residential",
        floors=2,
        building_width=None,
        building_depth=None,
        plot_width=6.096,
        plot_depth=9.144,
    )
    geom_dict, _warnings, _meta = build_geometry(proj, [inp])
    StructureGeometry.model_validate(geom_dict)
    rep = evaluate_validation(geom_dict, [inp])
    hs = build_home_scene(geom_dict, project=proj, inputs=[inp])

    assert rep["checks"]["floor_count"] == 2
    assert rep["checks"]["missing_floor_plan_count"] == 1
    assert rep["checks"]["unverified_opening_count"] == 18
    assert rep["checks"]["wall_iou"] == pytest.approx(f["wall_iou"], abs=0.001)
    assert rep["checks"]["footprint_area_m2"] == pytest.approx(6.096 * 9.04, abs=0.3)
    assert hs["building"]["constructed_floor_count"] == 1
    assert all(not o["height_known"] for o in hs["openings"])


def test_r21_r22_r23_full_pipeline_regression(client):
    dh, _ = register_designer(client, "R23 Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "R23 Sloped Multi", "building_type": "residential", "floors": 2, "building_width": 8.0, "building_depth": 10.0},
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
    assert cur["validation"]["checks"]["footprint_area_m2"] == pytest.approx(80.0, abs=0.5)
    assert cur["validation"]["checks"]["window_to_wall_ratio"] >= 0.0
    assert cur["home_scene"]["schema_version"] == "1.0"
