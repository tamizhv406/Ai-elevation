from __future__ import annotations

import pytest

from app.services.analysis.floorplan import analyze_floor_plan
from app.services.analysis.model3d import ModelError, analyze_model_bytes
from app.services.analysis.photo import analyze_photo
from tests.fixtures import facade_photo_jpg, floor_plan_png, glb_box, obj_box, stl_box


def test_floor_plan_outline_and_scaled_depth(tmp_path):
    p = tmp_path / "plan.png"
    p.write_bytes(floor_plan_png(800, 1000))
    r = analyze_floor_plan(p, known_front_width=8.0, overlay_out=tmp_path / "ov.png")
    f = r["findings"]
    assert abs(f["aspect_ratio_depth_over_width"] - 1.25) < 0.05
    assert f["depth"]["provenance"] == "inferred"
    assert abs(f["depth"]["value"] - 10.0) < 0.5
    assert (tmp_path / "ov.png").exists()
    # door gap 0.40-0.55 and window gaps should be detected on the front edge
    xs = sorted(o["x_frac"] for o in f["openings"])
    assert len(xs) == 3
    assert any(abs(x - 0.40) < 0.04 for x in xs)


def test_floor_plan_without_width_has_no_metric_depth(tmp_path):
    p = tmp_path / "plan.png"
    p.write_bytes(floor_plan_png())
    r = analyze_floor_plan(p, known_front_width=None)
    assert "depth" not in r["findings"]
    assert any("cannot be converted" in w for w in r["warnings"])


def test_floor_plan_rejects_blank(tmp_path):
    import cv2
    import numpy as np

    p = tmp_path / "blank.png"
    p.write_bytes(cv2.imencode(".png", np.full((400, 400), 255, np.uint8))[1].tobytes())
    with pytest.raises(ValueError):
        analyze_floor_plan(p, known_front_width=10)


def test_floor_plan_pdf(tmp_path):
    import io

    from PIL import Image

    img = Image.open(io.BytesIO(floor_plan_png()))
    p = tmp_path / "plan.pdf"
    img.convert("RGB").save(p, "PDF", resolution=100)
    r = analyze_floor_plan(p, known_front_width=8.0)
    assert abs(r["findings"]["aspect_ratio_depth_over_width"] - 1.25) < 0.06


def test_photo_detects_floors_and_openings(tmp_path):
    p = tmp_path / "front.jpg"
    p.write_bytes(facade_photo_jpg(floors=2, windows_per_floor=3))
    r = analyze_photo(p, facade="front", known_facade_width=None, overlay_out=tmp_path / "o.png")
    f = r["findings"]
    assert f["floor_count"]["value"] == 2
    assert f["floor_count"]["provenance"] == "inferred"
    assert len(f["openings"]) >= 4
    assert any(o["type"] == "door" for o in f["openings"])
    assert all(0 <= o["x_frac"] <= 1 for o in f["openings"])
    assert all("height_m" not in o for o in f["openings"])  # no metric values without calibration


def test_photo_with_calibration_gives_inferred_heights(tmp_path):
    p = tmp_path / "front.jpg"
    p.write_bytes(facade_photo_jpg())
    r = analyze_photo(p, facade="front", known_facade_width=10.0)
    assert all("height_m" in o for o in r["findings"]["openings"])


def test_glb_bbox_with_node_transform():
    r = analyze_model_bytes("glb", glb_box(9, 7, 12, translate=(5, 0, 3), scale=2.0))
    f = r["findings"]
    assert f["width"]["value"] == 18.0 and f["height"]["value"] == 14.0 and f["depth"]["value"] == 24.0
    assert f["width"]["provenance"] == "model_import"


def test_obj_millimetres_converted_and_flagged():
    r = analyze_model_bytes("obj", obj_box(9000, 7000, 12000))
    f = r["findings"]
    assert f["width"]["value"] == 9.0 and f["depth"]["value"] == 12.0
    assert f["width"]["provenance"] == "inferred"
    assert any("millimetres" in w for w in r["warnings"])


def test_stl_binary_z_up():
    r = analyze_model_bytes("stl", stl_box(9, 12, 7))
    f = r["findings"]
    assert (f["width"]["value"], f["depth"]["value"], f["height"]["value"]) == (9.0, 12.0, 7.0)


@pytest.mark.parametrize("fmt,data", [("glb", b"glTF\x01\x00\x00\x00"), ("gltf", b"{}"), ("obj", b"hello"), ("stl", b"x" * 100)])
def test_invalid_models_rejected(fmt, data):
    with pytest.raises((ModelError, ValueError)):
        analyze_model_bytes(fmt, data)


def test_photo_detects_pillars_porch_and_gable_roof(tmp_path):
    import cv2
    import numpy as np

    h, w = 900, 1200
    img = np.full((h, w, 3), (235, 225, 210), np.uint8)
    cv2.rectangle(img, (0, 780), (w, h), (90, 110, 90), -1)  # ground
    bx0, bx1, by0, by1 = 200, 1000, 260, 780
    cv2.rectangle(img, (bx0, by0), (bx1, by1), (200, 200, 205), -1)
    cv2.rectangle(img, (bx0, by0), (bx1, by1), (60, 60, 60), 3)
    # Gable roof triangle
    pts = np.array([[bx0 - 20, by0], [(bx0 + bx1) // 2, 110], [bx1 + 20, by0]], np.int32)
    cv2.fillPoly(img, [pts], (120, 70, 50))
    cv2.polylines(img, [pts], True, (30, 30, 30), 3)
    # Windows + door
    cv2.rectangle(img, (320, 330), (440, 440), (70, 85, 100), -1)
    cv2.rectangle(img, (760, 330), (880, 440), (70, 85, 100), -1)
    cv2.rectangle(img, (555, 580), (645, 775), (50, 40, 35), -1)
    # Two strong ground-floor porch pillars flanking the door
    cv2.rectangle(img, (440, 530), (464, 778), (245, 245, 245), -1)
    cv2.rectangle(img, (440, 530), (464, 778), (30, 30, 30), 2)
    cv2.rectangle(img, (736, 530), (760, 778), (245, 245, 245), -1)
    cv2.rectangle(img, (736, 530), (760, 778), (30, 30, 30), 2)

    p = tmp_path / "porch_house.jpg"
    p.write_bytes(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes())
    r = analyze_photo(p, facade="front", known_facade_width=10.0, overlay_out=tmp_path / "ov.png")
    f = r["findings"]
    assert f["roof_type"]["value"] == "gable"
    assert len(f.get("pillars", [])) >= 2
    assert len(f.get("porches", [])) >= 1


def test_floor_plan_detects_staircase_and_single_view_warns(tmp_path):
    import cv2
    import numpy as np

    from app.models import BuildingInput, Project
    from app.services.structure import build_geometry

    img = np.full((1200, 1000), 255, np.uint8)
    cv2.rectangle(img, (100, 100), (900, 1100), 0, 14)
    cv2.line(img, (420, 1100), (540, 1100), 255, 18)  # front door gap
    # Staircase room in rear-left with dense parallel stair treads
    cv2.rectangle(img, (100, 100), (350, 420), 0, 10)
    for y in range(130, 390, 22):
        cv2.line(img, (120, y), (330, y), 0, 3)

    p = tmp_path / "stair_plan.png"
    p.write_bytes(cv2.imencode(".png", img)[1].tobytes())
    r = analyze_floor_plan(p, known_front_width=10.0)
    assert "staircase" in r["findings"]
    assert r["findings"]["staircase"]["provenance"] == "inferred"

    # Single photo input without dimensions triggers missing-views warning
    proj = Project(designer_id="u1", name="Test", floors=2)
    inp = BuildingInput(project_id="p1", uploaded_by="u1", kind="photo", view="front", original_filename="a.jpg",
                        storage_key="k", mime_type="image/jpeg", file_format="jpg", size_bytes=100, sha256="x",
                        status="analyzed", analysis={"findings": {"floor_count": {"value": 2, "provenance": "inferred"}}, "warnings": []})
    _g, warnings, _meta = build_geometry(proj, [inp])
    assert any("Only one facade photo" in w for w in warnings)


def test_ccomp_hole_extractor_filters_speckles_and_extracts_courtyard():
    import cv2
    import numpy as np

    from app.services.analysis.floorplan import _extract_ccomp_hole_rings

    # Create solid outer shell wall ring with 1 large interior courtyard hole and 1 tiny 10px speckle
    walls = np.zeros((500, 500), dtype=np.uint8)
    cv2.rectangle(walls, (40, 40), (460, 460), 255, -1)
    cv2.rectangle(walls, (180, 180), (320, 320), 0, -1)  # courtyard ~140x140 = 19,600 px^2
    cv2.rectangle(walls, (95, 95), (99, 99), 0, -1)      # tiny 16 px^2 speckle -> must be filtered
    filled = np.full((500, 500), 255, dtype=np.uint8)
    courtyards_norm, courtyard_px = _extract_ccomp_hole_rings(
        walls,
        bbox=(40, 40, 420, 420),
        front_edge="bottom",
        filled_canvas=filled,
    )
    assert len(courtyard_px) == 1
    assert len(courtyards_norm) == 1
    assert len(courtyard_px[0]) >= 3
    assert filled[250, 250] == 0
    assert filled[97, 97] == 255
