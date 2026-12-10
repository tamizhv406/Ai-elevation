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
    assert res["method"] == "opencv_photo_v4"
    f = res["findings"]
    assert "detected_facade_box" in f
    assert "detected_openings" in f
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
    assert all(not o.get("height_known") for o in res_skew["findings"]["openings"])

    blur_path = _make_synthetic_facade_photo(tmp_path / "blur.png", blurry=True)
    res_blur = analyze_photo(blur_path, facade="front", known_facade_width=None)
    assert any("sharpness" in w.lower() for w in res_blur["findings"]["quality_warnings"])
