"""Tests for upgraded OpenCV building photo analysis accuracy and blueprint non-override."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

from app.services.analysis.photo import analyze_photo


def _make_synthetic_facade_photo(path: Path, *, blurry: bool = False, skew: bool = False) -> Path:
    h, w = 640, 800
    img = np.full((h, w, 3), (235, 225, 210), dtype=np.uint8)
    # Bright sky top strip + green tree margin on left
    img[0:70, :] = (242, 232, 218)
    img[60:580, 0:75] = (40, 145, 55)
    # Primary building facade rectangle
    fx0, fy0, fx1, fy1 = 140, 90, 680, 560
    cv2.rectangle(img, (fx0, fy0), (fx1, fy1), (205, 198, 188), -1)
    cv2.rectangle(img, (fx0, fy0), (fx1, fy1), (60, 60, 65), 3)
    # Upper floor 2 windows
    for wx in (210, 490):
        cv2.rectangle(img, (wx, 150), (wx + 110, 250), (45, 55, 65), -1)
        cv2.rectangle(img, (wx, 150), (wx + 110, 250), (25, 25, 30), 3)
    # Ground floor window + tall entrance door
    cv2.rectangle(img, (210, 360), (320, 460), (45, 55, 65), -1)
    cv2.rectangle(img, (210, 360), (320, 460), (25, 25, 30), 3)
    cv2.rectangle(img, (480, 355), (565, 545), (55, 42, 35), -1)
    cv2.rectangle(img, (480, 355), (565, 545), (25, 20, 18), 3)

    if skew:
        src = np.array([[140, 90], [680, 90], [680, 560], [140, 560]], dtype=np.float32)
        dst = np.array([[195, 105], [625, 105], [685, 560], [135, 560]], dtype=np.float32)
        m = cv2.getPerspectiveTransform(src, dst)
        img = cv2.warpPerspective(img, m, (w, h), borderValue=(235, 225, 210))

    if blurry:
        img = cv2.GaussianBlur(img, (27, 27), 9.0)

    cv2.imencode(".png", img)[1].tofile(str(path))
    return path


def test_photo_analysis_extracts_aligned_openings_and_confidence(tmp_path: Path):
    photo_path = _make_synthetic_facade_photo(tmp_path / "front.png")
    res = analyze_photo(photo_path, facade="front", known_facade_width=10.0)
    assert res["method"] == "opencv_photo_v5"
    f = res["findings"]
    assert "detected_facade_box" in f
    assert "detected_openings" in f
    assert "overlay_boxes" in f and len(f["overlay_boxes"]) >= 3
    assert all(b["provenance"] == "IMAGE_DERIVED" for b in f["overlay_boxes"])
    assert 0.0 < f["confidence_score"] <= 0.88
    assert f["confidence_summary"]["facade"] > 0
    assert f["confidence_summary"]["facade"] <= 0.55
    assert f["floor_count"]["value"] >= 2
    assert len(f["openings"]) >= 3
    types = {o["type"] for o in f["openings"]}
    assert "window" in types


def test_photo_analysis_rectifies_perspective_and_warns_on_blur(tmp_path: Path):
    skew_path = _make_synthetic_facade_photo(tmp_path / "persp.png", skew=True)
    res_skew = analyze_photo(skew_path, facade="front_left_perspective", known_facade_width=None)
    assert res_skew["findings"]["perspective_corrected"] is True
    assert any("angled shot corrected" in w.lower() for w in res_skew["findings"]["quality_warnings"])
    assert all(not o.get("height_known") for o in res_skew["findings"]["openings"])

    blur_path = _make_synthetic_facade_photo(tmp_path / "blur.png", blurry=True)
    res_blur = analyze_photo(blur_path, facade="front", known_facade_width=None)
    assert any("sharpness" in w.lower() for w in res_blur["findings"]["quality_warnings"])


def test_photo_analysis_filters_foreground_gate_and_overlay_resync_endpoint(client, tmp_path: Path):
    from tests.conftest import register_designer, run_jobs

    photo_path = tmp_path / "gated.png"
    _make_synthetic_facade_photo(photo_path)
    img = cv2.imdecode(np.fromfile(str(photo_path), dtype=np.uint8), cv2.IMREAD_COLOR)
    # Paint dense vertical iron compound gate grille across bottom 18% of image
    h, w = img.shape[:2]
    cv2.rectangle(img, (90, int(h * 0.83)), (w - 90, h - 6), (225, 225, 225), -1)
    for gx in range(100, w - 100, 14):
        cv2.line(img, (gx, int(h * 0.83)), (gx, h - 6), (25, 25, 30), 3)
    cv2.line(img, (95, int(h * 0.86)), (w - 95, int(h * 0.86)), (25, 25, 30), 3)
    cv2.line(img, (95, int(h * 0.94)), (w - 95, int(h * 0.94)), (25, 25, 30), 3)
    cv2.imencode(".png", img)[1].tofile(str(photo_path))

    res = analyze_photo(photo_path, facade="front", known_facade_width=10.0)
    assert res["method"] == "opencv_photo_v5"
    assert any("foreground gate filtered" in w.lower() for w in res["findings"]["quality_warnings"])

    dh, _ = register_designer(client, "Photo Overlay Designer")
    p = client.post(
        "/api/projects",
        headers=dh,
        json={"name": "Overlay Photo Villa", "floors": 2, "building_width": 10.0, "building_depth": 12.0},
    ).json()
    with open(photo_path, "rb") as fh:
        up = client.post(
            f"/api/projects/{p['id']}/uploads",
            headers=dh,
            files={"file": ("gated.png", fh, "image/png")},
            data={"kind": "photo", "view": "front"},
        )
    assert up.status_code == 201, up.text
    inp_id = up.json()["id"]
    run_jobs()
    inputs = client.get(f"/api/projects/{p['id']}/uploads", headers=dh).json()
    analyzed = next(i for i in inputs if i["id"] == inp_id)
    boxes = analyzed["analysis"]["findings"]["overlay_boxes"]
    assert len(boxes) >= 2

    # Modify first box + append one new balcony box while keeping rest untouched -> provenance check & 3D resync
    patched_boxes = [
        {**boxes[0], "x": min(0.8, boxes[0]["x"] + 0.02), "modified": True},
        *boxes[1:],
        {"x": 0.4, "y": 0.24, "w": 0.24, "h": 0.14, "type": "balcony", "floor": 1, "modified": True},
    ]
    patch_resp = client.patch(
        f"/api/uploads/{inp_id}/photo-detections",
        headers=dh,
        json={"boxes": patched_boxes, "resync_structure": True},
    )
    assert patch_resp.status_code == 200, patch_resp.text
    out = patch_resp.json()
    out_boxes = out["input"]["analysis"]["findings"]["overlay_boxes"]
    assert out_boxes[0]["provenance"] == "USER_ENTERED"
    assert out_boxes[1]["provenance"] == "IMAGE_DERIVED"
    assert out_boxes[-1]["type"] == "balcony" and out_boxes[-1]["provenance"] == "USER_ENTERED"
    assert out["structure_version"] is not None
    assert len(out["structure_version"]["geometry"]["openings"]) >= 1
