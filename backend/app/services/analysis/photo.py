"""Building photograph analysis with OpenCV.

Detects rectangular openings (window/door candidates), groups them into horizontal bands to estimate the
floor count, isolates the primary facade from sky/vegetation, rectifies tilt and perspective convergence,
and expresses opening positions as *fractions* of the detected facade extent.

Photographs have perspective distortion and no scale. Therefore:
- No metric value is produced unless a known front width is supplied, and even then it is `inferred`.
- All results are candidates for designer review and never overwrite blueprint or user-confirmed dimensions.
"""
from __future__ import annotations

import math
from pathlib import Path

import cv2
import numpy as np

MAX_SIDE = 1400


def _load(path: Path) -> np.ndarray:
    data = np.fromfile(str(path), dtype=np.uint8)
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode image")
    h, w = img.shape[:2]
    s = MAX_SIDE / max(h, w)
    if s < 1:
        img = cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
    return img


def _iou(a, b) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix = max(0, min(ax + aw, bx + bw) - max(ax, bx))
    iy = max(0, min(ay + ah, by + bh) - max(ay, by))
    inter = ix * iy
    return inter / float(aw * ah + bw * bh - inter + 1e-9)


def _contains(a, b) -> bool:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return ax <= bx and ay <= by and ax + aw >= bx + bw and ay + ah >= by + bh


def _green_foliage_mask(img: np.ndarray) -> np.ndarray:
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    # Typical foliage hue in OpenCV [0..179] range
    return cv2.inRange(hsv, np.array([32, 42, 32], dtype=np.uint8), np.array([94, 255, 255], dtype=np.uint8))


def _foreground_occlusion_mask(img: np.ndarray, gray: np.ndarray) -> tuple[np.ndarray, int, list[str]]:
    """Build mask for foliage/shadows/bottom compound gates & parked vehicles; returns (mask, safe_bottom_y, warnings)."""
    h, w = gray.shape[:2]
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    # Typical foliage hue [30..96] + soft tree shadow foliage
    green = cv2.inRange(hsv, np.array([30, 38, 28], dtype=np.uint8), np.array([96, 255, 255], dtype=np.uint8))
    gate_warnings: list[str] = []

    mask = green.copy()
    safe_y1 = h

    # Detect bottom-22% compound wall / iron gate grille / parked car silhouette
    band_top = int(h * 0.78)
    if band_top < h - 18:
        bottom_gray = gray[band_top:h, :]
        edges_b = cv2.Canny(cv2.GaussianBlur(bottom_gray, (3, 3), 0), 45, 135)
        vx = np.abs(cv2.Sobel(bottom_gray, cv2.CV_32F, 1, 0, ksize=3))
        edge_row_density = (edges_b > 0).mean(axis=1)
        vert_row_strength = vx.mean(axis=1)
        # Gate grilles & compound railings show dense vertical bars + high local edge crossings near bottom strip
        split_t = (float(bottom_gray.mean()) + float(bottom_gray.min())) * 0.52
        col_transitions = np.abs(np.diff((bottom_gray > split_t).astype(np.int8), axis=1)).mean(axis=1)
        dense_gate_rows = np.where((col_transitions > 0.05) & (edge_row_density > 0.07) & (vert_row_strength > 11.0))[0]
        if len(dense_gate_rows) >= max(5, int((h - band_top) * 0.2)):
            gate_start = band_top + int(dense_gate_rows.min())
            if gate_start > int(h * 0.72):
                safe_y1 = min(safe_y1, gate_start)
                mask[gate_start:h, :] = 255
                gate_warnings.append("Foreground gate filtered")

    return mask, safe_y1, gate_warnings


def _isolate_facade_roi(img: np.ndarray, gray: np.ndarray) -> tuple[tuple[int, int, int, int], np.ndarray, float, list[str]]:
    """Suppress sky, dense foliage margins, compound gates, and bottom roadway to isolate the primary facade."""
    h, w = gray.shape[:2]
    occlusion_mask, gate_y1, occl_warnings = _foreground_occlusion_mask(img, gray)
    green = _green_foliage_mask(img)
    foliage_ratio = float(np.count_nonzero(green)) / float(max(1, h * w))

    # Top sky detection: bright and low-texture rows above facade roofline
    row_mean = gray.mean(axis=1)
    grad_y = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)).mean(axis=1)
    y0 = 0
    for r in range(0, int(h * 0.42)):
        if row_mean[r] > 176 and grad_y[r] < 9.5:
            y0 = r + 1
        else:
            break

    # Bottom road/pavement low-structure strip + detected compound gate upper bound
    grad_x = np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)).mean(axis=1)
    y1 = min(h, gate_y1)
    for r in range(y1 - 1, int(h * 0.72), -1):
        if grad_x[r] < 8.5 and row_mean[r] > 95:
            y1 = r
        else:
            break

    # Suppress left/right outer columns dominated (>52%) by green foliage
    col_green = (green > 0).mean(axis=0)
    x0 = 0
    while x0 < int(w * 0.3) and col_green[x0] > 0.52:
        x0 += 1
    x1 = w
    while x1 > int(w * 0.7) and col_green[x1 - 1] > 0.52:
        x1 -= 1

    # Fallback safely if isolated ROI becomes too tiny
    if x1 - x0 < int(w * 0.35):
        x0, x1 = 0, w
    if y1 - y0 < int(h * 0.35):
        y0, y1 = 0, h
    return (x0, y0, x1, y1), occlusion_mask, foliage_ratio, occl_warnings


def detect_rectangles(
    img: np.ndarray,
    roi: tuple[int, int, int, int] | None = None,
    green_mask: np.ndarray | None = None,
) -> list[tuple[int, int, int, int]]:
    h, w = img.shape[:2]
    x_min, y_min, x_max, y_max = roi or (0, 0, w, h)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gray = cv2.bilateralFilter(gray, 5, 35, 35)
    gray = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8)).apply(gray)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)

    cands: list[tuple[int, int, int, int]] = []
    area_img = h * w
    for low_t, high_t in ((40, 125), (65, 170)):
        edges = cv2.Canny(blurred, low_t, high_t)
        edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
        contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        for c in contours:
            peri = cv2.arcLength(c, True)
            approx = cv2.approxPolyDP(c, 0.032 * peri, True)
            if len(approx) != 4 or not cv2.isContourConvex(approx):
                continue
            x, y, bw, bh = cv2.boundingRect(approx)
            cx, cy = x + bw * 0.5, y + bh * 0.5
            if not (x_min <= cx <= x_max and y_min <= cy <= y_max):
                continue
            area = bw * bh
            if not (0.0010 * area_img <= area <= 0.16 * area_img):
                continue
            ar = bh / max(1, bw)
            if not (0.18 <= ar <= 6.5):
                continue
            fill = cv2.contourArea(approx) / max(1, area)
            if fill < 0.70:
                continue
            if green_mask is not None:
                patch = green_mask[max(0, y):min(h, y + bh), max(0, x):min(w, x + bw)]
                if patch.size and (np.count_nonzero(patch) / float(patch.size)) > 0.42:
                    continue
            cands.append((x, y, bw, bh))

    # Non-maximum suppression: drop near-duplicates and outer container boxes
    cands.sort(key=lambda r: r[2] * r[3])
    kept: list[tuple[int, int, int, int]] = []
    for r in cands:
        if any(_iou(r, k) > 0.45 or _contains(r, k) for k in kept):
            continue
        kept.append(r)
    return kept


def _bands(rects, tol: float) -> list[list[tuple[int, int, int, int]]]:
    """Group rectangles into horizontal rows by vertical centre."""
    rs = sorted(rects, key=lambda r: r[1] + r[3] / 2)
    bands: list[list] = []
    for r in rs:
        cy = r[1] + r[3] / 2
        if bands and abs(cy - np.mean([b[1] + b[3] / 2 for b in bands[-1]])) < tol:
            bands[-1].append(r)
        else:
            bands.append([r])
    return bands


def _detect_pillars_and_porches(gray: np.ndarray, fx0: int, fx1: int, by1: int, med_h: float, facade: str) -> tuple[list[dict], list[dict]]:
    """Detect tall narrow ground-level vertical pillars and flanking porch canopies."""
    h, _w = gray.shape
    facade_w = max(1, fx1 - fx0)
    top_g = max(0, int(by1 - med_h * 2.6))
    roi = gray[top_g:min(h, by1 + 10), fx0:fx1]
    if roi.size == 0 or roi.shape[0] < 30 or roi.shape[1] < 40:
        return [], []
    edges = cv2.Canny(cv2.GaussianBlur(roi, (3, 3), 0), 45, 135)
    vk = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(7, int(roi.shape[0] * 0.14))))
    vert = cv2.morphologyEx(edges, cv2.MORPH_OPEN, vk)
    contours, _ = cv2.findContours(cv2.dilate(vert, np.ones((3, 3), np.uint8)), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    pillars: list[dict] = []
    roi_h = roi.shape[0]
    for c in contours:
        x, _y, bw, bh = cv2.boundingRect(c)
        if bh < roi_h * 0.45 or bw > facade_w * 0.08 or bw < 4:
            continue
        if bh / max(1, bw) < 2.8:
            continue
        x_frac = round(x / facade_w, 4)
        w_frac = round(max(0.02, min(0.06, bw / facade_w)), 4)
        if any(abs(p["x_frac"] - x_frac) < 0.04 for p in pillars):
            continue
        pillars.append({"facade": facade, "floor": 0, "x_frac": x_frac, "width_frac": w_frac, "style": "square", "confidence": 0.35})
    pillars.sort(key=lambda p: p["x_frac"])
    pillars = pillars[:8]

    porches: list[dict] = []
    if len(pillars) >= 2:
        left_p, right_p = pillars[0], pillars[-1]
        span = (right_p["x_frac"] + right_p["width_frac"]) - left_p["x_frac"]
        if 0.18 <= span <= 0.78:
            porches.append({
                "facade": facade,
                "x_frac": round(max(0.0, left_p["x_frac"] - 0.01), 4),
                "width_frac": round(min(1.0 - left_p["x_frac"], span + 0.02), 4),
                "depth_m": 1.8,
                "pillar_count": min(6, len(pillars)),
                "roof_type": "flat",
                "confidence": 0.35,
            })
    return pillars, porches


def _detect_balconies(gray: np.ndarray, fx0: int, fx1: int, bands: list[list[tuple[int, int, int, int]]], med_h: float, facade: str) -> list[dict]:
    """Detect wide horizontal balcony slab/railing bands on upper floors."""
    if len(bands) < 2:
        return []
    facade_w = max(1, fx1 - fx0)
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 40, 120)
    balconies: list[dict] = []
    for fl, band in enumerate(bands):
        if fl == 0:
            continue
        y_bot = max(r[1] + r[3] for r in band)
        y0 = max(0, int(y_bot - med_h * 0.4))
        y1 = min(gray.shape[0], int(y_bot + med_h * 0.55))
        if y1 <= y0 + 8:
            continue
        roi = edges[y0:y1, fx0:fx1]
        hk = cv2.getStructuringElement(cv2.MORPH_RECT, (max(12, int(facade_w * 0.08)), 2))
        horiz = cv2.morphologyEx(roi, cv2.MORPH_OPEN, hk)
        contours, _ = cv2.findContours(cv2.dilate(horiz, np.ones((3, 3), np.uint8)), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in contours:
            x, _y, bw, bh = cv2.boundingRect(c)
            if bw >= facade_w * 0.16 and bw / max(1, bh) >= 2.2:
                xf = round(x / facade_w, 4)
                wf = round(min(1.0 - xf, bw / facade_w), 4)
                if not any(b["floor"] == fl and abs(b["x_frac"] - xf) < 0.1 for b in balconies):
                    balconies.append({"facade": facade, "floor": fl, "x_frac": xf, "width_frac": wf, "depth_m": 1.2, "confidence": 0.35})
    return balconies[:6]


def _detect_roof_type(gray: np.ndarray, fx0: int, fx1: int, ys0: int) -> dict | None:
    """Infer flat vs pitched roof silhouette above the highest opening band."""
    facade_w = max(1, fx1 - fx0)
    if ys0 < 20 or facade_w < 40:
        return None
    top_band = gray[0:ys0, fx0:fx1]
    edges = cv2.Canny(cv2.GaussianBlur(top_band, (5, 5), 0), 40, 120)
    cols_y = []
    for cx in range(0, facade_w, max(1, facade_w // 48)):
        ys = np.where(edges[:, cx] > 0)[0]
        if len(ys):
            cols_y.append((cx / facade_w, float(ys[0])))
    if len(cols_y) < 10:
        return None
    y_vals = np.array([p[1] for p in cols_y])
    span_px = float(y_vals.max() - y_vals.min())
    if span_px < 0.08 * facade_w:
        return {"value": "flat", "provenance": "inferred", "confidence": 0.4, "note": "Horizontal roofline detected above upper openings"}
    mid_y = float(np.median(y_vals[len(y_vals) // 3: 2 * len(y_vals) // 3]))
    edge_y = float(np.median(np.concatenate([y_vals[:max(2, len(y_vals) // 5)], y_vals[-max(2, len(y_vals) // 5):]])))
    if edge_y - mid_y > 0.07 * facade_w:
        return {"value": "gable", "provenance": "inferred", "confidence": 0.35, "note": "Peaked roofline detected above upper openings"}
    if abs(float(y_vals[:3].mean()) - float(y_vals[-3:].mean())) > 0.08 * facade_w:
        return {"value": "shed", "provenance": "inferred", "confidence": 0.35, "note": "Sloped single-pitch roofline detected"}
    return None


def _rectify_perspective(
    img: np.ndarray,
    *,
    view: str,
    quad: list[list[float]] | None = None,
) -> tuple[np.ndarray, bool, list[str]]:
    """Correct horizon tilt & keystone convergence when quad corners or strong structural vanishing lines exist."""
    h, w = img.shape[:2]
    quality_warnings: list[str] = []
    if quad and len(quad) == 4:
        src = np.array(quad, dtype=np.float32)
        bw = max(np.linalg.norm(src[1] - src[0]), np.linalg.norm(src[2] - src[3]))
        bh = max(np.linalg.norm(src[3] - src[0]), np.linalg.norm(src[2] - src[1]))
        if bw >= 40 and bh >= 40:
            x0 = max(0.0, float(min(src[:, 0])))
            y0 = max(0.0, float(min(src[:, 1])))
            dst = np.array([[x0, y0], [x0 + bw, y0], [x0 + bw, y0 + bh], [x0, y0 + bh]], dtype=np.float32)
            mat = cv2.getPerspectiveTransform(src, dst)
            return cv2.warpPerspective(img, mat, (w, h), borderMode=cv2.BORDER_REPLICATE), True, quality_warnings

    if view == "interior":
        return img, False, quality_warnings

    gray = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 45, 145)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=max(35, int(h * 0.09)),
                            minLineLength=max(36, int(min(h, w) * 0.16)), maxLineGap=12)
    if lines is None:
        return img, False, quality_warnings

    work = img
    corrected = False
    left_slopes: list[float] = []
    right_slopes: list[float] = []
    horiz_angles: list[float] = []

    for ln in lines.reshape(-1, 4):
        x1, y1, x2, y2 = map(int, ln)
        dx, dy = x2 - x1, y2 - y1
        if abs(dx) + abs(dy) < 25:
            continue
        ang_from_horiz = math.degrees(math.atan2(dy, dx))
        if abs(ang_from_horiz) <= 12.0 and abs(dx) >= 40:
            horiz_angles.append(ang_from_horiz)
        elif abs(ang_from_horiz) >= 168.0 and abs(dx) >= 40:
            horiz_angles.append(ang_from_horiz - 180.0 if ang_from_horiz > 0 else ang_from_horiz + 180.0)
        if abs(dy) >= 28:
            if y2 < y1:
                x1, y1, x2, y2 = x2, y2, x1, y1
            ang_from_vert = abs(math.degrees(math.atan2(x2 - x1, y2 - y1)))
            if 2.5 <= ang_from_vert <= 24.0:
                slope = (x2 - x1) / (y2 - y1)
                mx = (x1 + x2) / 2.0
                (left_slopes if mx < w * 0.5 else right_slopes).append(slope)

    # Subtle horizon roll deskew
    if len(horiz_angles) >= 4:
        med_tilt = float(np.median(horiz_angles))
        if 1.2 <= abs(med_tilt) <= 10.0:
            rot = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), med_tilt, 1.0)
            work = cv2.warpAffine(work, rot, (w, h), borderMode=cv2.BORDER_REPLICATE)
            corrected = True

    if left_slopes and right_slopes:
        sl = float(np.median(left_slopes))
        sr = float(np.median(right_slopes))
        diff = abs(sl - sr)
        min_diff = 0.045 if "perspective" in view else 0.07
        if diff >= min_diff:
            quality_warnings.append("Angled shot corrected")
            if diff >= 0.16:
                quality_warnings.append("Strong perspective foreshortening detected; verify proportions against measured plans.")
            dy = h * 0.6
            top_dx_l = max(-w * 0.18, min(w * 0.18, -sl * dy * 0.5))
            top_dx_r = max(-w * 0.18, min(w * 0.18, -sr * dy * 0.5))
            src = np.array([[w * 0.15 - top_dx_l, h * 0.2], [w * 0.85 - top_dx_r, h * 0.2], [w * 0.85, h * 0.8], [w * 0.15, h * 0.8]], dtype=np.float32)
            dst = np.array([[w * 0.15, h * 0.2], [w * 0.85, h * 0.2], [w * 0.85, h * 0.8], [w * 0.15, h * 0.8]], dtype=np.float32)
            mat = cv2.getPerspectiveTransform(src, dst)
            return cv2.warpPerspective(work, mat, (w, h), borderMode=cv2.BORDER_REPLICATE), True, quality_warnings

    if corrected and "Angled shot corrected" not in quality_warnings:
        quality_warnings.append("Angled shot corrected")
    return work, corrected, quality_warnings


def _detect_recesses_and_projections(gray: np.ndarray, fx0: int, fx1: int, ys0: int, by1: int) -> tuple[int, int]:
    """Count pronounced vertical shadow cavities / bays indicative of facade recesses or projections."""
    facade_w = max(1, fx1 - fx0)
    roi = gray[max(0, ys0):max(1, by1), fx0:fx1]
    if roi.size == 0 or roi.shape[1] < 40:
        return 0, 0
    col_mean = roi.mean(axis=0)
    med = float(np.median(col_mean))
    dark_bands = 0
    bright_bands = 0
    in_dark = False
    in_bright = False
    run_len = 0
    min_run = max(8, int(facade_w * 0.04))
    for v in col_mean:
        if v < med - 28:
            run_len = run_len + 1 if in_dark else 1
            in_dark, in_bright = True, False
            if run_len == min_run:
                dark_bands += 1
        elif v > med + 22:
            run_len = run_len + 1 if in_bright else 1
            in_bright, in_dark = True, False
            if run_len == min_run:
                bright_bands += 1
        else:
            in_dark = in_bright = False
            run_len = 0
    return dark_bands, bright_bands


def _snap_indian_opening_metrics(
    otype: str,
    bw: int,
    bh: int,
    facade_w: int,
    px_per_m: float | None,
) -> tuple[float, float | None]:
    """Clamp opening dimensions toward realistic Indian residential architectural priors."""
    est_px_per_m = px_per_m or max(20.0, facade_w / 10.5)
    raw_w_m = bw / est_px_per_m
    raw_h_m = bh / est_px_per_m
    if otype == "door":
        snapped_w_m = max(0.9, min(1.35, raw_w_m))
        snapped_h_m = max(2.0, min(2.25, raw_h_m))
    elif otype == "balcony":
        snapped_w_m = max(1.5, min(6.0, raw_w_m))
        snapped_h_m = max(1.0, min(2.6, raw_h_m))
    else:
        snapped_w_m = max(0.85, min(1.9, raw_w_m))
        snapped_h_m = max(1.05, min(1.55, raw_h_m))
    # Only report explicit height_m when calibrated via known_facade_width
    return round(min(0.85, max(0.04, (snapped_w_m * est_px_per_m) / max(1, facade_w))), 4), (
        round(snapped_h_m, 2) if px_per_m else None
    )


def render_overlay_boxes_png(
    img: np.ndarray,
    *,
    facade_box: tuple[int, int, int, int],
    overlay_boxes: list[dict],
    overlay_out: Path,
    pillars: list[dict] | None = None,
    porches: list[dict] | None = None,
    bottom_y: int | None = None,
    med_h: float = 80.0,
) -> None:
    """Render color-coded photo detection overlay PNG to disk."""
    h, w = img.shape[:2]
    fx0, fy0, fx1, fy1 = facade_box
    facade_w = max(1, fx1 - fx0)
    by = bottom_y if bottom_y is not None else fy1
    vis = img.copy()
    cv2.rectangle(vis, (fx0, fy0), (fx1, fy1), (180, 95, 70), 2)
    for ob in overlay_boxes:
        ox, oy = int(ob["x"] * w), int(ob["y"] * h)
        obw, obh = max(4, int(ob["w"] * w)), max(4, int(ob["h"] * h))
        color = (0, 165, 255) if ob["type"] == "door" else ((80, 185, 80) if ob["type"] == "balcony" else (225, 195, 35))
        cv2.rectangle(vis, (ox, oy), (ox + obw, oy + obh), color, 2)
        cv2.putText(vis, f"F{ob.get('floor', 0)} {ob['type'][0].upper()}", (ox + 2, oy + 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 1)
    for p in pillars or []:
        px = int(fx0 + p["x_frac"] * facade_w)
        pw = max(4, int(p["width_frac"] * facade_w))
        cv2.rectangle(vis, (px, max(0, int(by - med_h * 1.8))), (px + pw, by), (60, 150, 75), 2)
    for pr in porches or []:
        px = int(fx0 + pr["x_frac"] * facade_w)
        pw = int(pr["width_frac"] * facade_w)
        cv2.rectangle(vis, (px, max(0, int(by - med_h * 2.0))), (px + pw, by), (35, 130, 210), 2)
    overlay_out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imencode(".png", vis)[1].tofile(str(overlay_out))


def rerender_overlay_from_file(path: Path, facade_fracs: tuple[float, float, float, float], overlay_boxes: list[dict], overlay_out: Path) -> None:
    """Re-render a photo detection overlay PNG from disk after user box adjustments."""
    img = _load(path)
    h, w = img.shape[:2]
    fx0 = max(0, min(w - 2, int(facade_fracs[0] * w)))
    fy0 = max(0, min(h - 2, int(facade_fracs[1] * h)))
    fx1 = max(fx0 + 2, min(w, int(facade_fracs[2] * w)))
    fy1 = max(fy0 + 2, min(h, int(facade_fracs[3] * h)))
    render_overlay_boxes_png(img, facade_box=(fx0, fy0, fx1, fy1), overlay_boxes=overlay_boxes, overlay_out=overlay_out)


def analyze_photo(
    path: Path,
    *,
    facade: str,
    known_facade_width: float | None,
    overlay_out: Path | None = None,
    perspective_quad: list[list[float]] | None = None,
) -> dict:
    raw_img = _load(path)
    img, perspective_corrected, quality_warnings = _rectify_perspective(raw_img, view=facade, quad=perspective_quad)
    h, w = img.shape[:2]
    norm_facade = "front" if facade in ("front_left_perspective", "front_right_perspective", "other", "interior") else facade

    gray_full = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    sharpness = float(cv2.Laplacian(gray_full, cv2.CV_64F).var())
    if sharpness < 45.0:
        quality_warnings.append("Low photo sharpness detected (blur); verify opening edges manually.")

    roi_box, occlusion_mask, foliage_ratio, occl_warnings = _isolate_facade_roi(img, gray_full)
    for ow in occl_warnings:
        if ow not in quality_warnings:
            quality_warnings.append(ow)
    if foliage_ratio > 0.28:
        quality_warnings.append("Significant vegetation/tree foreground detected; some facade openings may be occluded.")

    rects = detect_rectangles(img, roi=roi_box, green_mask=occlusion_mask)
    if not rects and roi_box != (0, 0, w, h):
        rects = detect_rectangles(img, roi=(0, 0, w, roi_box[3]), green_mask=occlusion_mask)

    warnings = [
        "Photographs cannot give exact measurements without calibration; all values below are inferred.",
        *quality_warnings,
    ]
    if facade == "interior":
        warnings.append("Interior structural photograph: cannot determine exterior width, depth or roofline; upload exterior views or floor plans.")
    elif "perspective" in facade or perspective_corrected:
        warnings.append("Perspective photo detected: vertical edges are foreshortened; verify dimensions against floor plans.")

    findings: dict = {
        "image_size": {"width": w, "height": h},
        "facade": facade,
        "target_facade": norm_facade,
        "rectangles_detected": len(rects),
        "perspective_corrected": perspective_corrected,
        "quality_warnings": quality_warnings,
        "warnings": quality_warnings,
        "confidence_score": 0.0,
        "confidence_summary": {
            "facade": 0.0,
            "floors": 0.0,
            "openings_avg": 0.0,
            "sharpness": round(sharpness, 1),
        },
        "feature_breakdown": {
            "observed": [],
            "inferred": [],
            "unknown": ["building_depth", "rear_hidden_walls", "interior_walls"],
        },
    }

    if not rects:
        warnings.append("No window or door candidates were detected. Try a sharper, frontal, well-lit photo.")
        return {
            "method": "opencv_photo_v5",
            "summary": "No openings detected",
            "findings": {**findings, "openings": [], "detected_openings": [], "overlay_boxes": []},
            "warnings": warnings,
        }

    xs0 = min(r[0] for r in rects)
    xs1 = max(r[0] + r[2] for r in rects)
    ys0 = min(r[1] for r in rects)
    ys1 = max(r[1] + r[3] for r in rects)

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray_full)
    sobel_x = np.abs(cv2.Sobel(clahe, cv2.CV_32F, 1, 0, ksize=3))
    col = sobel_x[ys0:ys1].mean(axis=0)
    thresh = col.mean() + 1.35 * col.std()
    strong = np.where(col > thresh)[0]
    left_edges = strong[(strong >= roi_box[0]) & (strong < xs0)]
    right_edges = strong[(strong > xs1) & (strong <= roi_box[2])]
    fx0 = int(left_edges.max()) if len(left_edges) and xs0 - left_edges.max() < 0.25 * w else max(roi_box[0], int(xs0 - 0.08 * (xs1 - xs0)))
    fx1 = int(right_edges.min()) if len(right_edges) and right_edges.min() - xs1 < 0.25 * w else min(roi_box[2], int(xs1 + 0.08 * (xs1 - xs0)))
    fy0 = max(roi_box[1], int(ys0 - 0.1 * max(1, ys1 - ys0)))
    fy1 = min(roi_box[3], int(ys1 + 0.06 * max(1, ys1 - ys0)))
    facade_w = max(1, fx1 - fx0)
    findings["facade_pixels"] = {"x0": fx0, "x1": fx1}
    findings["detected_facade_box"] = {
        "x0": fx0,
        "y0": fy0,
        "x1": fx1,
        "y1": fy1,
        "x0_frac": round(fx0 / max(1, w), 4),
        "y0_frac": round(fy0 / max(1, h), 4),
        "x1_frac": round(fx1 / max(1, w), 4),
        "y1_frac": round(fy1 / max(1, h), 4),
    }

    med_h = float(np.median([r[3] for r in rects]))
    bands = _bands(rects, tol=med_h * 0.62)
    bands.reverse()  # bottom first -> floor 0
    floor_count = len(bands)
    floor_conf = round(0.32 + 0.08 * min(3.2, len(rects) / max(1, floor_count)), 2)
    findings["floor_count"] = {
        "value": floor_count, "provenance": "inferred", "confidence": floor_conf,
        "note": "Estimated from multi-floor opening & cornice bands in the photograph",
    }

    px_per_m = facade_w / known_facade_width if known_facade_width else None
    openings: list[dict] = []
    overlay_boxes: list[dict] = []
    inferred_balconies: list[dict] = []
    bottom_y = max(r[1] + r[3] for r in rects)
    facade_med_luma = float(np.median(gray_full[fy0:max(fy0 + 1, fy1), fx0:fx1]))
    facade_conf = round(min(0.55, 0.36 + (0.09 if len(left_edges) and len(right_edges) else 0.0) + (0.07 if perspective_corrected else 0.0)), 2)

    box_seq = 0
    for fl, band in enumerate(bands):
        for (x, y, bw, bh) in sorted(band):
            ar = bh / max(1, bw)
            touches_plinth = (y + bh) >= bottom_y - 0.18 * med_h
            is_door = fl == 0 and touches_plinth and ar >= 1.45
            patch = gray_full[max(0, y):min(h, y + bh), max(0, x):min(w, x + bw)]
            patch_luma = float(np.median(patch)) if patch.size else facade_med_luma
            # Wide horizontal shadowed upper balcony cavities (much wider than standard windows) classify as balcony
            is_balcony_recess = fl >= 1 and bw >= facade_w * 0.26 and 0.25 <= ar <= 0.78 and patch_luma < facade_med_luma * 0.56
            box_type = "door" if is_door else ("balcony" if is_balcony_recess else "window")
            wf_snapped, snapped_h_m = _snap_indian_opening_metrics(box_type, bw, bh, facade_w, px_per_m)

            base_conf = 0.50 if perspective_corrected else 0.40
            if sharpness >= 80:
                base_conf += 0.04
            conf = round(min(0.55, base_conf), 2)

            box_seq += 1
            overlay_boxes.append({
                "id": f"pb_{box_seq}",
                "x": round(x / max(1, w), 4),
                "y": round(y / max(1, h), 4),
                "w": round(bw / max(1, w), 4),
                "h": round(bh / max(1, h), 4),
                "type": box_type,
                "floor": fl,
                "provenance": "IMAGE_DERIVED",
                "confidence": conf,
            })

            if box_type == "balcony":
                inferred_balconies.append({
                    "facade": norm_facade,
                    "floor": fl,
                    "x_frac": round(max(0.0, (x - fx0) / facade_w), 4),
                    "width_frac": round(min(1.0, bw / facade_w), 4),
                    "depth_m": 1.2,
                    "kind": "recessed",
                    "confidence": conf,
                })
                continue

            subtype = "main_entrance_door" if is_door else ("double_window" if wf_snapped >= 0.14 else "single_window")
            o = {
                "facade": norm_facade, "floor": fl, "type": box_type, "subtype": subtype,
                "x_frac": round(max(0.0, (x - fx0) / facade_w), 4),
                "width_frac": wf_snapped,
                "sill_m": 0.0 if box_type == "door" else 0.9,
                "confidence": conf,
                "verification_status": "detected",
                "evidence_source": f"photo_{facade}",
                "height_known": bool(px_per_m),
            }
            if snapped_h_m is not None:
                o["height_m"] = snapped_h_m
            openings.append(o)

    findings["openings"] = openings
    findings["detected_openings"] = openings
    findings["overlay_boxes"] = overlay_boxes
    avg_op_conf = round(sum(o["confidence"] for o in openings) / max(1, len(openings)), 2) if openings else 0.4
    overall_conf = round(min(0.88, 0.45 * facade_conf + 0.30 * floor_conf + 0.25 * avg_op_conf), 2)
    findings["confidence_score"] = overall_conf
    findings["confidence_summary"] = {
        "facade": facade_conf,
        "floors": floor_conf,
        "openings_avg": avg_op_conf,
        "overall": overall_conf,
        "sharpness": round(sharpness, 1),
    }

    pillars, porches = _detect_pillars_and_porches(clahe, fx0, fx1, bottom_y, med_h, norm_facade)
    slab_balconies = _detect_balconies(clahe, fx0, fx1, bands, med_h, norm_facade)
    balconies = list(inferred_balconies)
    for sb in slab_balconies:
        if not any(b["floor"] == sb["floor"] and abs(b["x_frac"] - sb["x_frac"]) < 0.12 for b in balconies):
            balconies.append(sb)
    roof = _detect_roof_type(clahe, fx0, fx1, ys0)
    recess_count, projection_count = _detect_recesses_and_projections(clahe, fx0, fx1, ys0, bottom_y)
    if pillars:
        findings["pillars"] = pillars
    if porches:
        findings["porches"] = porches
    if balconies:
        findings["balconies"] = balconies
    if roof:
        findings["roof_type"] = roof
    if recess_count or projection_count:
        findings["facade_relief"] = {"recesses": recess_count, "projections": projection_count}

    findings["feature_breakdown"]["observed"] = [
        f"{len(openings)} opening candidate(s) on {facade}",
        *(["visible pillars"] if pillars else []),
        *(["visible porch"] if porches else []),
        *(["visible balconies"] if balconies else []),
        *([f"{roof['value']} roofline"] if roof else []),
        *(["perspective rectified"] if perspective_corrected else []),
    ]
    findings["feature_breakdown"]["inferred"] = [
        f"{floor_count} floor(s) from opening rows",
        *(["scaled opening heights from known width"] if px_per_m else []),
    ]

    if px_per_m:
        findings["visible_opening_span_m"] = round((ys1 - ys0) / px_per_m, 2)
        warnings.append("Opening heights were scaled from the known facade width and assume a frontal, undistorted photo.")

    if overlay_out is not None:
        render_overlay_boxes_png(
            img,
            facade_box=(fx0, fy0, fx1, fy1),
            overlay_boxes=overlay_boxes,
            overlay_out=overlay_out,
            pillars=pillars,
            porches=porches,
            bottom_y=bottom_y,
            med_h=med_h,
        )

    extras = []
    if pillars:
        extras.append(f"{len(pillars)} pillar(s)")
    if porches:
        extras.append(f"{len(porches)} porch")
    if balconies:
        extras.append(f"{len(balconies)} balcony band(s)")
    if roof:
        extras.append(f"{roof['value']} roof")
    if perspective_corrected:
        extras.append("perspective rectified")
    extra_txt = (" (" + ", ".join(extras) + ")") if extras else ""
    return {
        "method": "opencv_photo_v5",
        "summary": f"{len(openings)} opening candidates in {floor_count} row(s) on the {facade} view{extra_txt}.",
        "findings": findings,
        "warnings": warnings,
    }
