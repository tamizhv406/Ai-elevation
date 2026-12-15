"""Unit and integration tests for Milestone R2.1: floor plan segmentation, thinning, deskew, and Wall IoU."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import pytest

from app.services.analysis.floorplan import analyze_floor_plan
from app.services.analysis.segmentation import (
    CLASS_TO_ID,
    CLASSES,
    LOW_IOU_THRESHOLD,
    compute_wall_iou,
    letterbox_rgb,
    mask_to_polygons,
    segment_floor_plan_mask,
    unletterbox_mask,
    zhang_suen_thin,
)
from tests.fixtures import floor_plan_png, resolve_sample_blueprint

BLUEPRINT_PATH = resolve_sample_blueprint()


def test_letterbox_unletterbox_roundtrip():
    rgb = np.zeros((300, 600, 3), dtype=np.uint8)
    rgb[50:250, 100:500] = (255, 0, 0)
    padded, rect = letterbox_rgb(rgb, size=512)
    assert padded.shape == (512, 512, 3)

    mask = np.zeros((512, 512), dtype=np.uint8)
    x0, y0, cw, ch = rect
    mask[y0 + ch // 4 : y0 + 3 * ch // 4, x0 + cw // 4 : x0 + 3 * cw // 4] = CLASS_TO_ID["wall"]

    restored = unletterbox_mask(mask, rect, (600, 300))
    assert restored.shape == (300, 600)
    assert restored[150, 300] == CLASS_TO_ID["wall"]
    assert restored[10, 10] == CLASS_TO_ID["floor"]


def test_mask_to_polygons_extracts_holes_and_filters_speckle():
    mask = np.zeros((240, 320), dtype=np.uint8)
    # Outer wall square with a door-cut interior hole + tiny speckle
    mask[30:210, 40:280] = CLASS_TO_ID["wall"]
    mask[60:180, 70:250] = CLASS_TO_ID["floor"]
    mask[5:8, 5:8] = CLASS_TO_ID["wall"]  # 9 px^2 < 30 px^2 speckle -> dropped
    mask[190:210, 140:180] = CLASS_TO_ID["door"]

    polys = mask_to_polygons(mask, classes=CLASSES[1:])
    assert len(polys["wall"]) == 1
    assert len(polys["wall"][0]["holes"]) == 1
    assert len(polys["wall"][0]["outer"]) >= 4
    assert len(polys["door"]) == 1


def test_zhang_suen_thin_reduces_bar_to_centerline():
    mask = np.zeros((80, 120), dtype=np.uint8)
    mask[30:42, 15:105] = 255
    mask[15:65, 55:65] = 255  # cross junction
    before = int(np.count_nonzero(mask))
    skel = zhang_suen_thin(mask)
    after = int(np.count_nonzero(skel))
    assert 0 < after < before * 0.25
    # Centerline preserves horizontal & vertical medial-axis extent (~w/2 inset at square endcaps)
    ys, xs = np.where(skel > 0)
    assert xs.min() <= 24 and xs.max() >= 96
    assert ys.min() <= 24 and ys.max() >= 56


def test_compute_wall_iou_distinguishes_matched_vs_mismatched():
    wall_mask = np.zeros((200, 200), dtype=np.uint8)
    cv2.rectangle(wall_mask, (20, 20), (180, 180), 255, 8)
    detected = [
        {"x1_norm": 0.0, "z1_norm": 0.0, "x2_norm": 1.0, "z2_norm": 0.0},
        {"x1_norm": 1.0, "z1_norm": 0.0, "x2_norm": 1.0, "z2_norm": 1.0},
        {"x1_norm": 1.0, "z1_norm": 1.0, "x2_norm": 0.0, "z2_norm": 1.0},
        {"x1_norm": 0.0, "z1_norm": 1.0, "x2_norm": 0.0, "z2_norm": 0.0},
    ]
    good = compute_wall_iou(wall_mask, detected, (20, 20, 160, 160), "bottom", wall_thickness_px=8.0)
    assert good["wall_iou"] >= 0.70
    assert good["needs_review"] is False

    bad = compute_wall_iou(wall_mask, [], (20, 20, 160, 160), "bottom", wall_thickness_px=8.0)
    assert bad["wall_iou"] == 0.0
    assert bad["needs_review"] is True

    shifted = [{"x1_norm": 0.25, "z1_norm": 0.25, "x2_norm": 0.75, "z2_norm": 0.75}]
    miss = compute_wall_iou(wall_mask, shifted, (20, 20, 160, 160), "bottom", wall_thickness_px=8.0)
    assert miss["wall_iou"] < LOW_IOU_THRESHOLD
    assert miss["needs_review"] is True


def test_segment_floor_plan_mask_uses_honest_opencv_fallback():
    gray = cv2.imdecode(np.frombuffer(floor_plan_png(), np.uint8), cv2.IMREAD_GRAYSCALE)
    assert gray is not None
    walls_bin = np.where(gray < 140, np.uint8(255), np.uint8(0))
    res = segment_floor_plan_mask(gray, None, walls_bin, weights_path=Path("/nonexistent/unet.onnx"))
    assert res["segmentation_source"] == "opencv_fallback"
    assert res["weights_used"] is None
    assert res["label_mask"].shape == gray.shape
    assert res["polygon_counts"]["wall"] >= 1


def test_analyze_floor_plan_deskews_13deg_and_emits_wall_iou(tmp_path):
    raw = cv2.imdecode(np.frombuffer(floor_plan_png(700, 900), np.uint8), cv2.IMREAD_GRAYSCALE)
    assert raw is not None
    h, w = raw.shape
    m = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), 13.0, 1.0)
    rotated = cv2.warpAffine(raw, m, (w, h), borderValue=255)
    plan_path = tmp_path / "skewed_13deg.png"
    plan_path.write_bytes(cv2.imencode(".png", rotated)[1].tobytes())

    res = analyze_floor_plan(plan_path, known_front_width=8.0)
    f = res["findings"]
    assert f["segmentation_source"] == "opencv_fallback"
    assert 0.0 <= f["wall_iou"] <= 1.0
    assert abs(f["deskew_angle_deg"]) > 5.0
    assert abs(f["aspect_ratio_depth_over_width"] - (900 / 700)) < 0.08


@pytest.mark.skipif(not BLUEPRINT_PATH.exists(), reason="sample blueprint not available")
def test_suresh_blueprint_segmentation_and_iou():
    pdf_path = BLUEPRINT_PATH
    if not pdf_path.exists():
        pytest.skip("sample blueprint not available")
    res = analyze_floor_plan(pdf_path, known_front_width=6.096)
    f = res["findings"]
    assert f["segmentation_source"] == "opencv_fallback"
    assert f["wall_iou"] >= LOW_IOU_THRESHOLD, f"Expected clean blueprint wall_iou >= {LOW_IOU_THRESHOLD}, got {f['wall_iou']}"
    assert f["segmentation_needs_review"] is False
    assert f["segmentation_polygon_counts"]["wall"] >= 1
