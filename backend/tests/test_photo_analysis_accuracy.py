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
    assert res["method"] == "opencv_photo_v6"
    f = res["findings"]
    assert f["analysis_engine"] == "opencv_photo_v6"
    assert "line_grid" in f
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
    assert res["method"] == "opencv_photo_v6"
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


def test_rtfp_line_grid_snaps_drifted_window_sills(tmp_path: Path):
    from app.services.analysis.photo import _align_openings_to_line_grid

    img = np.full((600, 800, 3), (225, 220, 210), dtype=np.uint8)
    # Strong architectural lintel & sill guide lines at y=150 and y=250
    cv2.line(img, (120, 150), (680, 150), (35, 35, 35), 3)
    cv2.line(img, (120, 250), (680, 250), (35, 35, 35), 3)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    drifted = [(200, 154, 100, 92), (350, 150, 100, 100), (500, 147, 100, 106)]
    aligned, stats = _align_openings_to_line_grid(gray, drifted, (100, 80, 700, 520))
    assert stats["horiz_lines"] >= 2
    tops = [r[1] for r in aligned]
    bots = [r[1] + r[3] for r in aligned]
    assert max(tops) - min(tops) <= 4
    assert max(bots) - min(bots) <= 4


def test_occfacade_infers_occluded_symmetric_bay_and_clears_on_edit(tmp_path: Path):
    from app.services.analysis.photo import _infer_occluded_bay_openings

    h, w = 600, 800
    occ_mask = np.zeros((h, w), dtype=np.uint8)
    # Foliage covers right symmetric window bay around x=520..630, y=150..250
    occ_mask[135:265, 510:645] = 255
    bands = [[(170, 150, 100, 100)], [(170, 360, 100, 100), (530, 360, 100, 100)]]
    inferred = _infer_occluded_bay_openings(bands, occ_mask, (h, w), fx0=120, fx1=680)
    assert len(inferred) >= 1
    assert inferred[0]["occluded_inferred"] is True
    ix, _iy, iw, _ih = inferred[0]["rect"]
    assert 480 <= ix <= 560 and iw >= 60


def test_hf_segformer_pass2_integration_and_graceful_fallback(monkeypatch, tmp_path: Path):
    import base64

    from app.services.analysis import photo as photo_mod

    photo_path = _make_synthetic_facade_photo(tmp_path / "hf_facade.png")
    mask = np.zeros((160, 220), dtype=np.uint8)
    mask[30:95, 70:150] = 255
    _, mask_png = cv2.imencode(".png", mask)
    b64_mask = base64.b64encode(mask_png.tobytes()).decode("ascii")

    class _OkResp:
        status_code = 200

        def json(self):
            return [{"label": "balcony", "score": 0.91, "mask": b64_mask}]

    monkeypatch.setattr(photo_mod.get_settings(), "hf_token", "hf_test_token")
    monkeypatch.setattr(photo_mod.httpx, "post", lambda *a, **k: _OkResp())
    res_ok = analyze_photo(photo_path, facade="front", known_facade_width=10.0)
    assert res_ok["method"] == "segformer_b0_line_grid_v6"
    assert res_ok["findings"]["analysis_engine"] == "segformer_b0_line_grid_v6"

    # Error/cold-start fallback -> local opencv_photo_v6 with zero errors
    def _boom(*_a, **_k):
        raise TimeoutError("HF cold start")

    monkeypatch.setattr(photo_mod.httpx, "post", _boom)
    res_fb = analyze_photo(photo_path, facade="front", known_facade_width=10.0)
    assert res_fb["method"] == "opencv_photo_v6"
    assert res_fb["findings"]["analysis_engine"] == "opencv_photo_v6"


def test_v7_detects_bright_glare_windows_and_filters_street_awnings(tmp_path: Path):
    """Bright sky-reflecting windows are detected while wide horizontal street awnings (`h/w < 1.1`) are not labeled as doors."""
    h, w = 640, 800
    # Warm mid-dark terracotta wall so glare windows stand out brighter than the wall
    img = np.full((h, w, 3), (235, 228, 218), dtype=np.uint8)
    cv2.rectangle(img, (120, 80), (680, 560), (95, 108, 128), -1)
    cv2.rectangle(img, (120, 80), (680, 560), (40, 40, 45), 3)

    # Upper floor bright glare windows (much lighter than wall, framed)
    for wx in (190, 470):
        cv2.rectangle(img, (wx, 145), (wx + 115, 245), (235, 240, 246), -1)
        cv2.rectangle(img, (wx, 145), (wx + 115, 245), (45, 50, 55), 3)

    # Ground floor: wide horizontal street awning on left (h/w < 1.1) + tall door on right (h/w >= 1.45)
    cv2.rectangle(img, (175, 445), (365, 540), (195, 200, 205), -1)
    cv2.rectangle(img, (175, 445), (365, 540), (30, 30, 35), 3)
    cv2.rectangle(img, (485, 365), (565, 545), (35, 28, 24), -1)
    cv2.rectangle(img, (485, 365), (565, 545), (15, 15, 18), 3)

    p = tmp_path / "glare_and_awning.png"
    cv2.imencode(".png", img)[1].tofile(str(p))

    res = analyze_photo(p, facade="front", known_facade_width=10.0)
    assert res["findings"]["detector_version"] == "opencv_photo_v7"
    openings = res["findings"]["openings"]
    wins = [o for o in openings if o["type"] == "window"]
    doors = [o for o in openings if o["type"] == "door"]
    assert len(wins) >= 2
    assert len(doors) == 1
    assert doors[0]["x_frac"] > 0.5  # Right-side tall portal is the only door, never left horizontal awning


def test_local_facade_seg_backend_falls_back_cleanly_when_ml_packages_absent(monkeypatch, tmp_path: Path):
    """FACADE_SEG_BACKEND='local' must fall back seamlessly to OpenCV if transformers/torch are not installed."""
    import builtins

    from app.services.analysis import photo as photo_mod

    photo_path = _make_synthetic_facade_photo(tmp_path / "local_fallback.png")
    real_import = builtins.__import__

    def _missing_ml(name, *args, **kwargs):
        if name in ("transformers", "torch") or name.startswith(("transformers.", "torch.")):
            raise ImportError(f"Simulated missing optional ML package: {name}")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(photo_mod.get_settings(), "facade_seg_backend", "local")
    monkeypatch.setattr(photo_mod.get_settings(), "hf_token", "")
    monkeypatch.setattr(builtins, "__import__", _missing_ml)

    res = analyze_photo(photo_path, facade="front", known_facade_width=10.0)
    assert res["method"] == "opencv_photo_v6"
    assert res["findings"]["detector_version"] == "opencv_photo_v7"
    assert len(res["findings"]["openings"]) >= 3
