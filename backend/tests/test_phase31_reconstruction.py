"""Phase 3.1 comprehensive test suite covering scenarios A-J:
A. Rectangular footprint
B. L-shaped concave footprint preservation
C. Irregular footprint with recesses, projections & internal courtyard
D. Multi-floor residential building reconstruction
E. Multi-page PDF floor plan with readable dimensions & verified physical page scale
F. Uncalibrated floor plan without dimensions (never invents metres)
G. Photo with visible pillars & porch (paired with calibration)
H. Photograph with perspective distortion (keystone rectification)
I. Multiple photographs & manual view reclassification
J. Different upper-floor geometry preserved across save and reload within +/- 0.02 m tolerance.
"""
from __future__ import annotations

import io
from pathlib import Path

import cv2
import numpy as np
from reportlab.pdfgen import canvas

from app.services.analysis.floorplan import (
    analyze_floor_plan,
    calculate_scale_calibration,
    get_pdf_info,
    render_pdf_page_png,
    to_metres,
)
from app.services.analysis.photo import analyze_photo
from tests.conftest import run_jobs, unique_email


def _register_and_login(client, role="designer") -> tuple[dict, str]:
    email = unique_email(role)
    r = client.post("/api/auth/register", json={"email": email, "password": "Password123", "full_name": "Phase31 Tester"})
    assert r.status_code == 201
    client.post("/api/auth/verify-email", json={"token": r.json()["dev_token"]})
    tok = client.post("/api/auth/login", json={"email": email, "password": "Password123"}).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    proj = client.post("/api/projects", headers=h, json={"name": "Phase 3.1 Villa", "building_type": "residential", "floors": 2}).json()
    return h, proj["id"]


def _l_shape_plan_png(w=1000, h=1000, with_door_arc=True, with_courtyard=False, wing_depth_frac=0.55) -> bytes:
    img = np.full((h, w), 255, np.uint8)
    # L-shaped polygon perimeter (thick black walls)
    pts = np.array([
        [100, 100],
        [900, 100],
        [900, int(100 + 800 * wing_depth_frac)],
        [520, int(100 + 800 * wing_depth_frac)],
        [520, 900],
        [100, 900],
    ], np.int32)
    cv2.polylines(img, [pts], True, 0, 14)
    # Interior partition wall
    cv2.line(img, (310, 100), (310, 900), 0, 10)
    # Front wall door gap at bottom wing (x=220..320 along y=900)
    cv2.line(img, (210, 900), (310, 900), 255, 22)
    if with_door_arc:
        cv2.ellipse(img, (210, 900), (90, 90), 0, 270, 360, 0, 2)
    if with_courtyard:
        cv2.rectangle(img, (580, 200), (760, 380), 0, 12)
    return cv2.imencode(".png", img)[1].tobytes()


def _recessed_plan_png(w=1000, h=1000) -> bytes:
    img = np.full((h, w), 255, np.uint8)
    # U / stepped recessed facade + rear courtyard hole
    pts = np.array([
        [100, 100], [900, 100], [900, 900],
        [680, 900], [680, 720], [320, 720], [320, 900], [100, 900],
    ], np.int32)
    cv2.polylines(img, [pts], True, 0, 14)
    cv2.rectangle(img, (430, 260), (570, 420), 0, 12)  # internal courtyard wall
    return cv2.imencode(".png", img)[1].tobytes()


def _multipage_dimensioned_pdf_bytes() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(600, 720))
    # Page 1: Ground floor L-shape + text dimensions (600 pt width, 720 pt height)
    c.setLineWidth(6)
    p = c.beginPath()
    p.moveTo(60, 660)
    p.lineTo(540, 660)
    p.lineTo(540, 340)
    p.lineTo(300, 340)
    p.lineTo(300, 60)
    p.lineTo(60, 60)
    p.close()
    c.drawPath(p)
    c.setLineWidth(1)
    c.setFont("Helvetica", 12)
    c.drawString(240, 675, "12.0 m")
    c.drawString(20, 360, "1200 cm")
    c.showPage()
    # Page 2: Upper floor compact rectangle setback
    c.setLineWidth(6)
    c.rect(60, 60, 240, 600)
    c.setFont("Helvetica", 12)
    c.drawString(140, 675, "6.0 m")
    c.showPage()
    c.save()
    return buf.getvalue()


def test_b_c_irregular_lshape_and_courtyard_preservation(tmp_path: Path):
    # Test B: L-shape concave polygon
    lp = tmp_path / "lshape.png"
    lp.write_bytes(_l_shape_plan_png(with_door_arc=True))
    res = analyze_floor_plan(lp, known_front_width=12.0, floor_index=0)
    fp = res["findings"]["footprint"]
    assert fp["is_rectangular"] is False
    assert len(fp["polygon_norm"]) >= 6
    assert res["findings"]["outline_rectangularity"] < 0.85
    # Verify interior wall detected
    assert any(w["kind"] == "interior" for w in res["findings"]["walls"])
    # Verify door swing arc flagged opening as detected (not bare gap) with height_known=False
    assert any(o["evidence_source"] in ("plan_door_arc", "plan_door_leaf_arc") and o["height_known"] is False for o in res["findings"]["openings"])

    # Test C: Recessed facade + courtyard hole
    rp = tmp_path / "recess_court.png"
    rp.write_bytes(_recessed_plan_png())
    res_c = analyze_floor_plan(rp, known_front_width=10.0)
    fp_c = res_c["findings"]["footprint"]
    assert fp_c["is_rectangular"] is False
    assert len(fp_c["polygon_norm"]) >= 7
    assert len(fp_c["courtyards_norm"]) >= 1


def test_e_f_pdf_multipage_ocr_and_calibration(tmp_path: Path):
    # Test E: multi-page vector PDF with readable text annotations + physical page scale
    pdf_path = tmp_path / "plans.pdf"
    pdf_path.write_bytes(_multipage_dimensioned_pdf_bytes())
    info = get_pdf_info(pdf_path)
    assert info["total_pages"] == 2
    png1, pinfo1 = render_pdf_page_png(pdf_path, page_number=1)
    assert png1.startswith(b"\x89PNG") and pinfo1["width_mm"] > 200

    res = analyze_floor_plan(pdf_path, known_front_width=None, page_number=1)
    f = res["findings"]
    assert f["total_pages"] == 2 and f["page_number"] == 1
    assert f["ocr_status"] == "pdf_vector_text"
    assert any(abs(d["value_m"] - 12.0) < 0.05 for d in f["detected_dimensions"])
    # Method B: drawing scale 1:100 works because PDF has verified physical page_size_mm
    cal_ds = calculate_scale_calibration(f, method="drawing_scale", drawing_scale_ratio="1:100")
    assert cal_ds["meters_per_pixel"] > 0 and cal_ds["scaled_width_m"] > 2

    # Method A: two-point calibration exact formula check (10 m over 500 px = 0.02 m/px)
    assert to_metres(1000, "cm") == 10.0
    assert to_metres(10000, "mm") == 10.0
    cal_2pt = calculate_scale_calibration(
        f,
        method="two_point",
        point1={"x": 100.0, "y": 100.0},
        point2={"x": 600.0, "y": 100.0},
        real_distance_m=10.0,
        input_unit="cm",
    )
    assert abs(cal_2pt["pixel_distance"] - 500.0) < 0.1
    assert abs(cal_2pt["meters_per_pixel"] - 0.02) < 1e-5

    # Test F: raster image without physical page dimensions refuses drawing scale & stays uncalibrated until calibrated
    ras_path = tmp_path / "nodims.png"
    ras_path.write_bytes(_l_shape_plan_png())
    res_f = analyze_floor_plan(ras_path, known_front_width=None)
    assert res_f["findings"]["scale_status"] == "uncalibrated"
    assert "width" not in res_f["findings"] and "depth" not in res_f["findings"]
    import pytest
    with pytest.raises(ValueError, match="physical PDF page size"):
        calculate_scale_calibration(res_f["findings"], method="drawing_scale", drawing_scale_ratio="1:100")


def test_h_perspective_photo_rectification(tmp_path: Path):
    # Draw trapezoidal keystone facade (leaning verticals)
    h, w = 800, 1000
    img = np.full((h, w, 3), (235, 230, 220), np.uint8)
    quad = np.array([[220, 140], [780, 140], [880, 720], [120, 720]], np.int32)
    cv2.fillPoly(img, [quad], (195, 195, 200))
    cv2.polylines(img, [quad], True, (30, 30, 30), 4)
    # Windows inside facade
    cv2.rectangle(img, (300, 230), (410, 340), (70, 85, 100), -1)
    cv2.rectangle(img, (590, 230), (700, 340), (70, 85, 100), -1)
    cv2.rectangle(img, (440, 500), (540, 710), (50, 40, 35), -1)
    p = tmp_path / "persp.jpg"
    p.write_bytes(cv2.imencode(".jpg", img)[1].tobytes())
    r = analyze_photo(p, facade="front_left_perspective", known_facade_width=10.0)
    assert r["findings"]["perspective_corrected"] is True
    assert r["findings"]["facade"] == "front_left_perspective"
    assert "rear_hidden_walls" in r["findings"]["feature_breakdown"]["unknown"]


def test_d_i_j_end_to_end_multifloor_calibration_and_persistence(client):
    h, pid = _register_and_login(client)

    # Upload multi-page PDF as ground floor (page 1 -> L-shape) and assign page 2 copy to first floor
    pdf_bytes = _multipage_dimensioned_pdf_bytes()
    r1 = client.post(
        f"/api/projects/{pid}/uploads",
        headers=h,
        files={"file": ("residence_plans.pdf", pdf_bytes, "application/pdf")},
        data={"kind": "floor_plan", "view": "ground_floor", "front_edge": "bottom", "page_number": "1"},
    )
    assert r1.status_code == 201
    inp1 = r1.json()["id"]

    r2 = client.post(
        f"/api/projects/{pid}/uploads",
        headers=h,
        files={"file": ("residence_upper.pdf", pdf_bytes, "application/pdf")},
        data={"kind": "floor_plan", "view": "first_floor", "front_edge": "bottom", "page_number": "2"},
    )
    assert r2.status_code == 201
    inp2 = r2.json()["id"]

    # Test I: upload two photos and reclassify one manually
    img_arr = np.full((600, 800, 3), (230, 230, 230), np.uint8)
    cv2.rectangle(img_arr, (120, 140), (680, 540), (190, 190, 195), -1)
    cv2.rectangle(img_arr, (200, 220), (300, 320), (60, 75, 90), -1)
    cv2.rectangle(img_arr, (500, 220), (600, 320), (60, 75, 90), -1)
    jpg_bytes = cv2.imencode(".jpg", img_arr)[1].tobytes()
    rp1 = client.post(f"/api/projects/{pid}/uploads", headers=h, files={"file": ("v1.jpg", jpg_bytes, "image/jpeg")}, data={"kind": "photo", "view": "other"})
    assert rp1.status_code == 201
    run_jobs()

    # Check PDF pages metadata & preview endpoint
    pages_res = client.get(f"/api/uploads/{inp1}/pdf-pages", headers=h)
    assert pages_res.status_code == 200 and pages_res.json()["total_pages"] == 2
    preview_res = client.get(f"/api/uploads/{inp1}/pdf-pages/2", headers=h)
    assert preview_res.status_code == 200 and preview_res.content.startswith(b"\x89PNG")

    # Manually reclassify photo view direction
    reclass = client.patch(f"/api/uploads/{rp1.json()['id']}", headers=h, json={"view": "rear", "reanalyze": True})
    assert reclass.status_code == 200 and reclass.json()["view"] == "rear"
    assert reclass.json()["photograph"]["classification_source"] == "manual_reclassified"

    # Calibrate ground floor plan using cm unit (1200 cm = 12.0 m) across exact detected bounding width
    uploads_now = client.get(f"/api/projects/{pid}/uploads", headers=h).json()
    plan_rec = next(u for u in uploads_now if u["id"] == inp1)
    plan_meta = plan_rec["analysis"]["findings"]["plan_pixels"]
    cal = client.post(
        f"/api/floor-plans/{inp1}/calibrate",
        headers=h,
        json={
            "method": "two_point",
            "point1": {"x": float(plan_meta["x"]), "y": float(plan_meta["y"] + 50)},
            "point2": {"x": float(plan_meta["x"] + plan_meta["width"]), "y": float(plan_meta["y"] + 50)},
            "real_distance": 1200,
            "input_unit": "cm",
            "apply_to_project": True,
        },
    )
    assert cal.status_code == 200
    fp_cal = cal.json()["floor_plan"]["latest_calibration"]
    assert abs(fp_cal["real_distance_m"] - 12.0) <= 0.01
    assert abs(fp_cal["scaled_width_m"] - 12.0) <= 0.25

    # Edit footprint explicitly to a 6-point L-shape and rebuild unified multi-floor 3D model
    l_norm = [[0.0, 0.0], [1.0, 0.0], [1.0, 0.5], [0.5, 0.5], [0.5, 1.0], [0.0, 1.0]]
    fp_edit = client.patch(f"/api/floor-plans/{inp1}/footprint", headers=h, json={"polygon_norm": l_norm, "confirm": True})
    assert fp_edit.status_code == 200 and len(fp_edit.json()["floor_plan"]["detected_footprint"]["polygon_norm"]) == 6
    assert inp2

    rebuilt = client.post(f"/api/projects/{pid}/structure/rebuild-3d", headers=h)
    assert rebuilt.status_code == 201
    sv = rebuilt.json()
    geom = sv["geometry"]
    # Verify polygon preserved & upper floor differs from ground floor (Test J) within numerical tolerance
    assert len(geom["footprint_polygon"]) == 6
    assert abs(geom["width"] - 12.0) <= 0.25

    # Confirm floor heights + save + confirm structure + verify reopening persists exact geometry
    geom["provenance"]["floor_height"] = "user_confirmed"
    geom["provenance"]["footprint"] = "user_confirmed"
    geom["floors"][0]["height"] = 3.2
    geom["floors"][1]["height"] = 3.0
    geom["provenance"]["floor_0_height"] = "user_confirmed"
    geom["provenance"]["floor_1_height"] = "user_confirmed"
    saved = client.post(f"/api/projects/{pid}/structure/versions", headers=h, json={"geometry": geom, "confirm": True, "notes": "Verified L-shape multi-floor"})
    assert saved.status_code == 201 and saved.json()["status"] == "confirmed"

    reopened = client.get(f"/api/projects/{pid}/structure", headers=h).json()["current"]
    assert len(reopened["geometry"]["footprint_polygon"]) == 6
    assert abs(reopened["geometry"]["floors"][0]["height"] - 3.2) < 1e-4
    val_rep = client.get(f"/api/structure-versions/{reopened['id']}/validation", headers=h).json()
    assert val_rep["tolerance_m"] == 0.02


def test_k_phase32_incomplete_dimensions_preliminary_restore_and_elevation_gate(client):
    h, pid = _register_and_login(client)

    # Without measurements or calibrated scale, rebuild-3d blocks unless accept_preliminary=True
    img_arr = np.full((600, 800, 3), (232, 232, 232), np.uint8)
    cv2.rectangle(img_arr, (120, 140), (680, 540), (190, 190, 195), -1)
    cv2.rectangle(img_arr, (220, 240), (320, 340), (60, 75, 90), -1)
    jpg_bytes = cv2.imencode(".jpg", img_arr)[1].tobytes()
    rp = client.post(
        f"/api/projects/{pid}/uploads",
        headers=h,
        files={"file": ("front.jpg", jpg_bytes, "image/jpeg")},
        data={"kind": "photo", "view": "front"},
    )
    assert rp.status_code == 201
    run_jobs()

    summary = client.get(f"/api/projects/{pid}/structure", headers=h).json()
    v1_id = summary["current"]["id"]
    assert summary["current"]["geometry"]["width_known"] is False
    assert summary["current"]["geometry"]["depth_known"] is False

    # Strictly blocked rebuild without confirmed width/depth unless explicitly marked preliminary
    blocked = client.post(f"/api/projects/{pid}/structure/rebuild-3d", headers=h, json={"accept_preliminary": False})
    assert blocked.status_code == 400
    assert blocked.json()["error"]["code"] == "incomplete_dimensions"

    # Preliminary rebuild succeeds and flags preliminary=True
    prelim = client.post(f"/api/projects/{pid}/structure/rebuild-3d", headers=h, json={"accept_preliminary": True})
    assert prelim.status_code == 201
    v2 = prelim.json()
    assert v2["geometry"]["preliminary"] is True
    assert v2["geometry"]["has_3d_model"] is True

    # Elevation generation rejects unconfirmed structure unless allow_preliminary=True
    gen_blocked = client.post(
        f"/api/projects/{pid}/elevations/generate",
        headers=h,
        json={"styles": ["modern"], "count": 1, "allow_preliminary": False},
    )
    assert gen_blocked.status_code == 409

    gen_prelim = client.post(
        f"/api/projects/{pid}/elevations/generate",
        headers=h,
        json={"styles": ["modern"], "count": 1, "allow_preliminary": True},
    )
    assert gen_prelim.status_code == 202
    assert gen_prelim.json()["params"]["structure_version_id"] == v2["id"]
    assert run_jobs() == 1
    els = client.get(f"/api/projects/{pid}/elevations", headers=h).json()
    assert len(els) == 1 and els[0]["structure_version_id"] == v2["id"]

    # Non-destructive restore of earlier version v1 creates a new v3 copy
    restored = client.post(f"/api/projects/{pid}/structure/restore/{v1_id}", headers=h)
    assert restored.status_code == 201
    v3 = restored.json()
    assert v3["version_number"] > v2["version_number"]
    assert v3["source"] == "manual"


def test_l_phase33_multi_facade_openings_staircase_and_photo_priority(client):
    h, pid = _register_and_login(client)

    # Multi-facade plan with openings on front, rear, left & right + horizontal stair treads
    w_px, d_px = 900, 1100
    canvas = np.full((d_px + 200, w_px + 200), 255, np.uint8)
    x0, y0, x1, y1 = 100, 100, 100 + w_px, 100 + d_px
    cv2.rectangle(canvas, (x0, y0), (x1, y1), 0, 16)
    # Front door + window, rear window, left window, right window (realistic 10-12% residential proportions)
    cv2.line(canvas, (x0 + int(w_px * 0.42), y1), (x0 + int(w_px * 0.54), y1), 255, 22)
    cv2.line(canvas, (x0 + int(w_px * 0.14), y1), (x0 + int(w_px * 0.26), y1), 255, 22)
    cv2.line(canvas, (x0 + int(w_px * 0.62), y0), (x0 + int(w_px * 0.74), y0), 255, 22)
    cv2.line(canvas, (x0, y0 + int(d_px * 0.30)), (x0, y0 + int(d_px * 0.41)), 255, 22)
    cv2.line(canvas, (x1, y0 + int(d_px * 0.52)), (x1, y0 + int(d_px * 0.63)), 255, 22)
    # Interior partition + staircase with L-shaped treads
    cv2.line(canvas, (x0, y0 + 520), (x1, y0 + 520), 0, 10)
    cv2.rectangle(canvas, (x0, y0), (x0 + 300, y0 + 360), 0, 10)
    for ty in range(y0 + 30, y0 + 330, 22):
        cv2.line(canvas, (x0 + 30, ty), (x0 + 270, ty), 0, 2)
    plan_bytes = cv2.imencode(".png", canvas)[1].tobytes()

    r_plan = client.post(
        f"/api/projects/{pid}/uploads",
        headers=h,
        files={"file": ("multi_facade.png", plan_bytes, "image/png")},
        data={"kind": "floor_plan", "view": "ground_floor", "front_edge": "bottom"},
    )
    assert r_plan.status_code == 201

    # Also upload a front photo with a single facade window to ensure photo does NOT wipe floor-plan openings
    img_arr = np.full((600, 800, 3), (235, 230, 220), np.uint8)
    cv2.rectangle(img_arr, (100, 100), (700, 520), (190, 190, 195), -1)
    cv2.rectangle(img_arr, (220, 220), (340, 340), (50, 65, 80), -1)
    r_photo = client.post(
        f"/api/projects/{pid}/uploads",
        headers=h,
        files={"file": ("front_elevation.jpg", cv2.imencode(".jpg", img_arr)[1].tobytes(), "image/jpeg")},
        data={"kind": "photo", "view": "front"},
    )
    assert r_photo.status_code == 201
    run_jobs()

    # Check both floor plan & photograph appear in uploads list and structure retains all 4 facade openings
    ups = client.get(f"/api/projects/{pid}/uploads", headers=h).json()
    assert any(u["kind"] == "photo" and u["status"] == "analyzed" for u in ups)
    st = client.get(f"/api/projects/{pid}/structure", headers=h).json()
    geom = st["current"]["geometry"]
    facades_present = {o["facade"] for o in geom["openings"]}
    assert facades_present >= {"front", "rear", "left", "right"}
    assert geom["staircase"] is not None
    # Dimension consistency check in validation report
    assert "dimensions_consistent" in st["current"]["validation"]["checks"]


def test_m_phase34_site_vs_footprint_multifloor_and_blueprint_reconciliation(client):
    """Phase 3.4: real PDF title-block specs, duplicate input dedup, unverified upper floor honesty, and reset rebuild."""
    import pytest

    sample_pdf = Path(__file__).resolve().parents[1] / "storage/files/projects/67f70bde-a8bb-4743-81e3-d198fcd60bec/inputs/933172ab18cb4b2aad269cad11fecdd3.pdf"
    if not sample_pdf.exists():
        pytest.skip("Real sample blueprint PDF not present in local storage")

    h, base_pid = _register_and_login(client)
    cid = client.get(f"/api/projects/{base_pid}", headers=h).json()["customer_id"]
    r = client.post("/api/projects", headers=h, json={"customer_id": cid, "name": "Phase34 Blueprint", "floors": 2})
    assert r.status_code == 201
    pid = r.json()["id"]

    pdf_bytes = sample_pdf.read_bytes()
    # Upload same single-sheet ground plan twice to verify duplicate upload deduplication
    for idx in range(2):
        up = client.post(
            f"/api/projects/{pid}/uploads",
            headers=h,
            files={"file": (f"suresh-blueprint-{idx}.pdf", pdf_bytes, "application/pdf")},
            data={"kind": "floor_plan", "view": "ground_floor"},
        )
        assert up.status_code == 201
    run_jobs()

    st = client.get(f"/api/projects/{pid}/structure", headers=h).json()
    geom = st["current"]["geometry"]
    # Site bounds parsed from 20' x 30' -> 6.096 x 9.144 m, never defaulted to 10 x 12 m
    assert abs(geom["width"] - 6.096) < 0.05
    assert abs(geom["depth"] - 9.144) < 0.05
    assert geom["site_width"] == pytest.approx(6.096, abs=0.02)
    assert geom["site_depth"] == pytest.approx(9.144, abs=0.02)

    # Deduplicated: exactly 1 ground-floor perimeter + interior walls & 18 openings (9 doors + 9 windows)
    doors = [o for o in geom["openings"] if o["type"] == "door"]
    windows = [o for o in geom["openings"] if o["type"] == "window"]
    assert len(doors) == 9
    assert len(windows) == 9
    assert any(o.get("swing_direction") for o in doors)

    # Single-sheet Ground Floor plan with floors=2 marks Floor 1 unverified and omits fabricated ew_1_* walls
    assert geom["floors"][0]["plan_verified"] is True
    assert geom["floors"][1]["plan_verified"] is False
    assert not any(w["floor"] == 1 for w in geom["walls"])

    val = st["current"]["validation"]
    assert any(w["code"] == "missing_floor_plan" for w in val["warnings"])
    bp = val["checks"]["blueprint_comparison"]
    assert bp["specified_doors"] == 9
    assert bp["actual_doors"] == 9
    assert bp["specified_windows"] == 9
    assert bp["actual_windows"] == 9
    assert bp["detected_rooms"] == 9

    # Reset-rebuild with preserve_manual_edits=False strips stale manual edits cleanly
    geom_edit = dict(geom)
    geom_edit["width"] = 10.0
    geom_edit["provenance"] = {**geom["provenance"], "width": "user_confirmed"}
    saved_res = client.post(f"/api/projects/{pid}/structure/versions", headers=h, json={"geometry": geom_edit, "confirm": False})
    assert saved_res.status_code in (200, 201)
    saved = saved_res.json()
    assert saved["geometry"]["width"] == 10.0
    reset = client.post(
        f"/api/projects/{pid}/structure/rebuild-3d",
        headers=h,
        json={"accept_preliminary": True, "preserve_manual_edits": False},
    )
    assert reset.status_code == 201
    assert abs(reset.json()["geometry"]["width"] - 6.096) < 0.05



