"""Building photograph analysis with OpenCV.

Detects rectangular openings (window/door candidates), groups them into horizontal bands to estimate the
floor count, isolates the primary facade from sky/vegetation, rectifies tilt and perspective convergence,
and expresses opening positions as *fractions* of the detected facade extent.

Photographs have perspective distortion and no scale. Therefore:
- No metric value is produced unless a known front width is supplied, and even then it is `inferred`.
- All results are candidates for designer review and never overwrite blueprint or user-confirmed dimensions.
"""
from __future__ import annotations

import base64
import logging
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import cv2
import httpx
import numpy as np

from app.core.config import get_settings

MAX_SIDE = 1400
DEFAULT_DOOR_HEIGHT_M = 2.1
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ScaleReference:
    """Reference real-world scale supplied by user or assumed from a standard 2.1 m door."""

    kind: Literal["facade_width", "building_height", "door_height", "floor_height"]
    value_m: float
    source: Literal["user", "assumed_standard_door"] = "user"


def compute_px_per_m(
    reference: ScaleReference | None,
    facade_box_px: tuple[int, int, int, int] | None,
    door_box_px: tuple[int, int, int, int] | None,
    floor_band_height_px: float | None,
) -> float | None:
    """Convert pixel measurements to pixels-per-metre from a ScaleReference.

    Expects `facade_box_px=(x0, y0, x1, y1)` and `door_box_px=(x, y, w, h)`.
    Returns None when value_m is invalid or the required reference pixel span is unavailable.
    """
    if reference is None or not (0.0 < float(reference.value_m) < 100.0):
        return None
    val = float(reference.value_m)
    px_span = 0.0
    if reference.kind == "facade_width" and facade_box_px is not None:
        px_span = float(max(0, facade_box_px[2] - facade_box_px[0]))
    elif reference.kind == "building_height" and facade_box_px is not None:
        px_span = float(max(0, facade_box_px[3] - facade_box_px[1]))
    elif reference.kind == "door_height" and door_box_px is not None:
        px_span = float(max(0, door_box_px[3]))
    elif reference.kind == "floor_height" and floor_band_height_px is not None:
        px_span = float(max(0.0, floor_band_height_px))
    if px_span <= 1.0:
        return None
    return px_span / val


def compute_photo_dimensions(
    *,
    facade_box_px: tuple[int, int, int, int],
    floor_count: int,
    door_box_px: tuple[int, int, int, int] | None,
    floor_band_height_px: float | None,
    reference: ScaleReference | None,
    base_confidence: float,
    has_tilt_or_blur: bool,
) -> tuple[ScaleReference | None, float | None, dict]:
    """Compute honest facade dimensions, confidence, and error_hint_percent from a ScaleReference or door fallback.

    Never computes building depth from a front/facade photograph (always returns `depth_m=None`).
    """
    fx0, fy0, fx1, fy1 = facade_box_px
    facade_w_px = max(1, fx1 - fx0)
    facade_h_px = max(1, fy1 - fy0)
    floors = max(1, int(floor_count))
    band_px = float(floor_band_height_px) if floor_band_height_px and floor_band_height_px > 1.0 else (facade_h_px / floors)

    active_ref = reference
    if active_ref is None and door_box_px is not None and door_box_px[3] > 2:
        active_ref = ScaleReference(kind="door_height", value_m=DEFAULT_DOOR_HEIGHT_M, source="assumed_standard_door")

    px_per_m = compute_px_per_m(active_ref, facade_box_px, door_box_px, band_px)
    scale_source = active_ref.source if (active_ref is not None and px_per_m) else "uncalibrated"

    # Compute error hint (%) and calibrated confidence
    if scale_source == "user":
        err_pct = 15 if has_tilt_or_blur else 5
    else:
        err_pct = 20 if has_tilt_or_blur else 10

    conf = float(base_confidence)
    if scale_source == "user":
        conf = max(conf, 0.80)
    if has_tilt_or_blur:
        conf = max(0.05, conf - 0.20)
    if scale_source == "assumed_standard_door":
        conf = min(0.40, conf)
    elif scale_source == "uncalibrated":
        conf = min(0.35, conf)
    conf = round(min(0.95, max(0.05, conf)), 2)

    width_m = round(facade_w_px / px_per_m, 2) if px_per_m else None
    height_m = round(facade_h_px / px_per_m, 2) if px_per_m else None
    floor_height_m = round(band_px / px_per_m, 2) if px_per_m else None

    note = "scale assumed from a standard 2.1 m door" if scale_source == "assumed_standard_door" else (
        f"scaled from user {active_ref.kind.replace('_', ' ')} ({active_ref.value_m} m)" if scale_source == "user" and active_ref else None
    )
    dims = {
        "width_m": width_m,
        "height_m": height_m,
        "floors": floors,
        "floor_height_m": floor_height_m,
        "scale_source": scale_source,
        "scale_kind": active_ref.kind if active_ref and px_per_m else None,
        "scale_value_m": round(float(active_ref.value_m), 3) if active_ref and px_per_m else None,
        "provenance": "inferred" if scale_source == "assumed_standard_door" else ("measured" if scale_source == "user" else None),
        "confidence": conf,
        "error_hint_percent": err_pct,
        "depth_m": None,
        "depth_note": "needs side photo or floor plan",
        "note": note,
    }
    return active_ref, px_per_m, dims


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
        dense_gate_rows = np.where((col_transitions > 0.085) & (edge_row_density > 0.09) & (vert_row_strength > 14.0))[0]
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


def _filter_grid_supported_micro_boxes(
    boxes: list[tuple[int, int, int, int]],
    min_regular_area: float,
) -> list[tuple[int, int, int, int]]:
    """Keep micro-scale boxes (< min_regular_area) only when aligned on regular 2D horizontal+vertical facade grids."""
    if not boxes:
        return []
    kept: list[tuple[int, int, int, int]] = []
    for i, (x, y, bw, bh) in enumerate(boxes):
        if bw * bh >= min_regular_area:
            kept.append((x, y, bw, bh))
            continue
        cy = y + bh * 0.5
        cx = x + bw * 0.5
        same_row = 0
        same_col = 0
        for j, (ox, oy, obw, obh) in enumerate(boxes):
            if i == j:
                continue
            if max(bh, obh) > min(bh, obh) * 1.6 or max(bw, obw) > min(bw, obw) * 1.6:
                continue
            if abs((oy + obh * 0.5) - cy) <= max(5.0, bh * 0.30):
                same_row += 1
            if abs((ox + obw * 0.5) - cx) <= max(5.0, bw * 0.30):
                same_col += 1
        if same_row >= 2 and same_col >= 1:
            kept.append((x, y, bw, bh))
    return kept


def detect_rectangles(
    img: np.ndarray,
    roi: tuple[int, int, int, int] | None = None,
    green_mask: np.ndarray | None = None,
) -> list[tuple[int, int, int, int]]:
    """Detect facade opening candidates using multi-scale CLAHE, bidirectional contrast, and tight edge passes."""
    h, w = img.shape[:2]
    x_min, y_min, x_max, y_max = roi or (0, 0, w, h)
    raw_gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gray_bilat = cv2.bilateralFilter(raw_gray, 5, 35, 35)
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8)).apply(gray_bilat)
    blurred_std = cv2.GaussianBlur(clahe, (5, 5), 0)
    blurred_fine = cv2.GaussianBlur(clahe, (3, 3), 0)

    cands: list[tuple[int, int, int, int]] = []
    area_img = h * w
    min_regular_area = 0.00060 * area_img
    min_micro_area = max(110.0, 0.00030 * area_img)

    def _collect_contour(c) -> None:
        peri = cv2.arcLength(c, True)
        if peri < 20:
            return
        approx = cv2.approxPolyDP(c, 0.032 * peri, True)
        if len(approx) != 4 or not cv2.isContourConvex(approx):
            return
        x, y, bw, bh = cv2.boundingRect(approx)
        if bw < 9 or bh < 11:
            return
        cx, cy = x + bw * 0.5, y + bh * 0.5
        if not (x_min <= cx <= x_max and y_min <= cy <= y_max):
            return
        area = bw * bh
        if not (min_micro_area <= area <= 0.16 * area_img):
            return
        ar = bh / max(1, bw)
        if not (0.22 <= ar <= 5.5):
            return
        if cv2.contourArea(approx) / max(1, area) < 0.72:
            return
        if green_mask is not None:
            patch = green_mask[max(0, y):min(h, y + bh), max(0, x):min(w, x + bw)]
            if patch.size and (np.count_nonzero(patch) / float(patch.size)) > 0.42:
                return
        cands.append((x, y, bw, bh))

    # Pass 1: standard & tight-frame Canny passes (zero-dilate pass keeps tight multi-storey columns separate)
    for src_img, low_t, high_t, do_dilate in (
        (blurred_std, 40, 125, True),
        (blurred_std, 65, 170, True),
        (blurred_fine, 38, 115, False),
    ):
        edges = cv2.Canny(src_img, low_t, high_t)
        if do_dilate:
            edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
        contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        for c in contours:
            _collect_contour(c)

    # Pass 2 (v7): bidirectional local contrast (catches both dark recessed AND bright sky-glare windows)
    sigma_bg = max(11.0, min(h, w) * 0.032)
    local_bg = cv2.GaussianBlur(clahe, (0, 0), sigmaX=sigma_bg, sigmaY=sigma_bg)
    dark_diff = cv2.subtract(local_bg, clahe)
    bright_diff = cv2.subtract(clahe, local_bg)
    grad_mag = cv2.magnitude(
        cv2.Sobel(clahe, cv2.CV_32F, 1, 0, ksize=3),
        cv2.Sobel(clahe, cv2.CV_32F, 0, 1, ksize=3),
    )

    for diff_map in (dark_diff, bright_diff):
        thresh_val = max(24.0, float(diff_map.mean() + 1.35 * diff_map.std()))
        _, mask = cv2.threshold(diff_map, thresh_val, 255, cv2.THRESH_BINARY)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in contours:
            x, y, bw, bh = cv2.boundingRect(c)
            if bw < 11 or bh < 13:
                continue
            area = bw * bh
            if not (min_micro_area <= area <= 0.14 * area_img):
                continue
            ar = bh / max(1, bw)
            if not (0.32 <= ar <= 4.0):
                continue
            if cv2.contourArea(c) / max(1, area) < 0.72:
                continue
            cx, cy = x + bw * 0.5, y + bh * 0.5
            if not (x_min <= cx <= x_max and y_min <= cy <= y_max):
                continue
            if green_mask is not None:
                gpatch = green_mask[max(0, y):min(h, y + bh), max(0, x):min(w, x + bw)]
                if gpatch.size and (np.count_nonzero(gpatch) / float(gpatch.size)) > 0.42:
                    continue
            # Require crisp 4-sided frame gradient + interior intensity contrast so stone texture blobs are rejected
            y0p, y1p = max(0, y - 1), min(h, y + bh + 1)
            x0p, x1p = max(0, x - 1), min(w, x + bw + 1)
            border_mean = float(
                np.mean(
                    [
                        float(grad_mag[y0p:min(h, y + 3), x0p:x1p].mean()),
                        float(grad_mag[max(0, y + bh - 3):y1p, x0p:x1p].mean()),
                        float(grad_mag[y0p:y1p, x0p:min(w, x + 3)].mean()),
                        float(grad_mag[y0p:y1p, max(0, x + bw - 3):x1p].mean()),
                    ]
                )
            )
            if border_mean < 24.0:
                continue
            if float(diff_map[y:y + bh, x:x + bw].mean()) < 16.0:
                continue
            cands.append((x, y, bw, bh))

    # Non-maximum suppression: keep sharpest compact boxes first, then validate dense micro-grid boxes
    cands.sort(key=lambda r: r[2] * r[3])
    kept: list[tuple[int, int, int, int]] = []
    for r in cands:
        if any(_iou(r, k) > 0.45 or _contains(r, k) for k in kept):
            continue
        kept.append(r)
    return _filter_grid_supported_micro_boxes(kept, min_regular_area=min_regular_area)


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


def _cluster_1d(vals: list[float], tol: float) -> list[float]:
    """Cluster sorted 1D coordinates within tolerance into median guide lines."""
    if not vals:
        return []
    ordered = sorted(vals)
    groups: list[list[float]] = [[ordered[0]]]
    for v in ordered[1:]:
        if v - groups[-1][-1] <= tol:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [float(np.median(g)) for g in groups]


def _align_openings_to_line_grid(
    gray: np.ndarray,
    rects: list[tuple[int, int, int, int]],
    roi_box: tuple[int, int, int, int],
) -> tuple[list[tuple[int, int, int, int]], dict]:
    """RTFP-inspired architectural line integration: snap noisy openings onto Hough sill/lintel & jamb grids."""
    if not rects:
        return [], {"horiz_lines": 0, "vert_lines": 0, "snapped_count": 0}
    h, w = gray.shape[:2]
    rx0, ry0, rx1, ry1 = roi_box
    roi = gray[max(0, ry0):min(h, ry1), max(0, rx0):min(w, rx1)]
    if roi.size == 0 or roi.shape[0] < 24 or roi.shape[1] < 24:
        return list(rects), {"horiz_lines": 0, "vert_lines": 0, "snapped_count": 0}

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(roi)
    edges = cv2.Canny(cv2.GaussianBlur(clahe, (3, 3), 0), 45, 140)
    min_len = max(24, int(min(roi.shape[0], roi.shape[1]) * 0.12))
    raw_lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=max(28, min_len // 2), minLineLength=min_len, maxLineGap=10)

    ys_h: list[float] = []
    xs_v: list[float] = []
    if raw_lines is not None:
        for ln in raw_lines.reshape(-1, 4):
            lx1, ly1, lx2, ly2 = map(int, ln)
            dx, dy = abs(lx2 - lx1), abs(ly2 - ly1)
            if dx >= 24 and dy <= max(3, int(dx * 0.05)):
                ys_h.append(float(ry0 + (ly1 + ly2) * 0.5))
            elif dy >= 24 and dx <= max(3, int(dy * 0.05)):
                xs_v.append(float(rx0 + (lx1 + lx2) * 0.5))

    med_h = float(np.median([r[3] for r in rects]))
    med_w = float(np.median([r[2] for r in rects]))
    h_guides = _cluster_1d(ys_h, tol=max(6.0, med_h * 0.18))
    v_guides = _cluster_1d(xs_v, tol=max(6.0, med_w * 0.18))

    snap_y_tol = max(6.0, h * 0.024)
    snap_x_tol = max(5.0, w * 0.020)
    snapped_count = 0

    # Pass 1: snap individual box edges to nearest dominant architectural Hough guide line
    grid_rects: list[tuple[int, int, int, int]] = []
    for x, y, bw, bh in rects:
        nx0, ny0, nx1, ny1 = x, y, x + bw, y + bh
        changed = False
        if h_guides:
            top_g = min(h_guides, key=lambda g: abs(g - y))
            bot_g = min(h_guides, key=lambda g: abs(g - (y + bh)))
            if abs(top_g - y) <= snap_y_tol and ny1 - int(round(top_g)) >= 12:
                ny0 = int(round(top_g))
                changed = True
            if abs(bot_g - (y + bh)) <= snap_y_tol and int(round(bot_g)) - ny0 >= 12:
                ny1 = int(round(bot_g))
                changed = True
        if v_guides:
            left_g = min(v_guides, key=lambda g: abs(g - x))
            right_g = min(v_guides, key=lambda g: abs(g - (x + bw)))
            if abs(left_g - x) <= snap_x_tol and nx1 - int(round(left_g)) >= 10:
                nx0 = int(round(left_g))
                changed = True
            if abs(right_g - (x + bw)) <= snap_x_tol and int(round(right_g)) - nx0 >= 10:
                nx1 = int(round(right_g))
                changed = True
        if changed:
            snapped_count += 1
        grid_rects.append((max(0, nx0), max(0, ny0), max(8, nx1 - nx0), max(8, ny1 - ny0)))

    # Pass 2: align horizontal floor sill & lintel bands across co-banded openings of similar height
    aligned_out: list[tuple[int, int, int, int]] = []
    bands = _bands(grid_rects, tol=med_h * 0.62)
    band_snap_tol = max(6.0, med_h * 0.16)
    for band in bands:
        band_med_h = float(np.median([b[3] for b in band]))
        win_like = [b for b in band if abs(b[3] - band_med_h) <= band_med_h * 0.35]
        band_top = int(round(float(np.median([b[1] for b in win_like])))) if len(win_like) >= 2 else None
        band_bot = int(round(float(np.median([b[1] + b[3] for b in win_like])))) if len(win_like) >= 2 else None
        for x, y, bw, bh in band:
            ny0, ny1 = y, y + bh
            if band_top is not None and abs(y - band_top) <= band_snap_tol:
                ny0 = band_top
            if band_bot is not None and abs((y + bh) - band_bot) <= band_snap_tol:
                ny1 = band_bot
            if ny1 - ny0 >= 12:
                aligned_out.append((x, ny0, bw, ny1 - ny0))
            else:
                aligned_out.append((x, y, bw, bh))

    return aligned_out, {"horiz_lines": len(h_guides), "vert_lines": len(v_guides), "snapped_count": snapped_count}


def _infer_occluded_bay_openings(
    bands: list[list[tuple[int, int, int, int]]],
    occlusion_mask: np.ndarray,
    img_shape: tuple[int, int],
    fx0: int,
    fx1: int,
) -> list[dict]:
    """OccFacade-inspired clean-room bay completion: infer missing openings where foliage/gates occlude symmetric bays."""
    if not bands or fx1 - fx0 < 40:
        return []
    h, w = img_shape
    facade_mid = (fx0 + fx1) * 0.5
    inferred: list[dict] = []
    all_existing = [r for b in bands for r in b]

    # Build reference column centers from every visible opening across floors
    all_bays: list[tuple[int, int, int]] = []
    for b in bands:
        for rx, _ry, rw, rh in b:
            all_bays.append((rx, rw, rh))

    for fl, band in enumerate(bands):
        band_y = int(round(float(np.median([r[1] for r in band]))))
        band_w = int(round(float(np.median([r[2] for r in band]))))
        band_h = int(round(float(np.median([r[3] for r in band]))))
        candidates: list[tuple[int, int, int, int]] = []

        # 1. Mirror visible bays symmetrically across facade centerline inside occlusion regions
        for rx, ry, rw, rh in band:
            cx = rx + rw * 0.5
            mirrored_cx = facade_mid + (facade_mid - cx)
            mx0 = int(round(mirrored_cx - rw * 0.5))
            if mx0 >= fx0 - int(rw * 0.25) and mx0 + rw <= fx1 + int(rw * 0.25):
                candidates.append((max(0, mx0), ry, rw, rh))

        # 2. Periodic horizontal bay spacing if >=2 bays exist on the same band
        if len(band) >= 2:
            sb = sorted(band, key=lambda r: r[0])
            cxs = [r[0] + r[2] * 0.5 for r in sb]
            steps = [cxs[i + 1] - cxs[i] for i in range(len(cxs) - 1) if cxs[i + 1] - cxs[i] >= band_w * 1.1]
            if steps:
                step = float(np.median(steps))
                for r in sb:
                    for sign in (-1.0, 1.0):
                        px0 = int(round(r[0] + sign * step))
                        if px0 >= fx0 and px0 + band_w <= fx1:
                            candidates.append((px0, band_y, band_w, band_h))

        # 3. Cross-floor vertical column alignment from other floor bands
        for ox, ow, oh in all_bays:
            if ox >= fx0 and ox + ow <= fx1:
                ch = band_h if band_h <= oh * 1.4 else int(round(min(oh, band_h)))
                candidates.append((ox, band_y, ow, ch))

        for cand in candidates:
            cx, cy, cw, ch = cand
            if cw < 12 or ch < 12 or cx + cw > w or cy + ch > h:
                continue
            if any(_iou(cand, ex) > 0.12 for ex in all_existing):
                continue
            if any(_iou(cand, item["rect"]) > 0.20 for item in inferred):
                continue
            patch = occlusion_mask[max(0, cy):min(h, cy + ch), max(0, cx):min(w, cx + cw)]
            if patch.size == 0:
                continue
            occ_frac = float(np.count_nonzero(patch)) / float(patch.size)
            if occ_frac >= 0.20:
                inferred.append({"rect": cand, "floor": fl, "occluded_inferred": True, "confidence": 0.28})
                all_existing.append(cand)
                if len(inferred) >= 4:
                    return inferred
    return inferred


_LOCAL_SEG_PIPELINE_CACHE: dict[str, tuple[object, object] | None] = {}


def _contours_from_seg_mask(
    mask_arr: np.ndarray,
    *,
    btype: str,
    score: float,
    rx0: int,
    ry0: int,
    crop_area: float,
) -> list[dict]:
    contours, _ = cv2.findContours((mask_arr > 127).astype(np.uint8) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes: list[dict] = []
    for c in contours:
        bx, by, bw, bh = cv2.boundingRect(c)
        if bw * bh < 0.0005 * crop_area or bw < 8 or bh < 10:
            continue
        boxes.append({
            "rect": (rx0 + bx, ry0 + by, bw, bh),
            "type": btype,
            "confidence": round(min(0.55, max(0.35, score * 0.65)), 2),
        })
    return boxes


def _run_local_segformer_pass2(
    img: np.ndarray,
    roi_box: tuple[int, int, int, int],
    *,
    model_id: str,
) -> tuple[list[dict], bool]:
    """Optional local SegFormer-B0 inference when `FACADE_SEG_BACKEND=local` and ML packages are installed."""
    try:
        import torch
        from PIL import Image
        from transformers import AutoImageProcessor, SegformerForSemanticSegmentation
    except Exception as exc:
        logger.debug("Local SegFormer Pass 2 unavailable (optional ML packages missing): %s", exc)
        return [], False

    rx0, ry0, rx1, ry1 = roi_box
    crop = img[max(0, ry0):max(1, ry1), max(0, rx0):max(1, rx1)]
    if crop.size == 0 or crop.shape[0] < 24 or crop.shape[1] < 24:
        return [], False

    try:
        cached = _LOCAL_SEG_PIPELINE_CACHE.get(model_id)
        if cached is None:
            if model_id in _LOCAL_SEG_PIPELINE_CACHE:
                return [], False
            processor = AutoImageProcessor.from_pretrained(model_id)
            model = SegformerForSemanticSegmentation.from_pretrained(model_id)
            model.eval()
            _LOCAL_SEG_PIPELINE_CACHE[model_id] = (processor, model)
        else:
            processor, model = cached

        rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
        pil_img = Image.fromarray(rgb)
        inputs = processor(images=pil_img, return_tensors="pt")
        with torch.no_grad():
            logits = model(**inputs).logits
        ch, cw = crop.shape[:2]
        upsampled = torch.nn.functional.interpolate(logits, size=(ch, cw), mode="bilinear", align_corners=False)
        pred_ids = upsampled.argmax(dim=1)[0].cpu().numpy()
        id2label = getattr(model.config, "id2label", {}) or {}
        crop_area = float(max(1, ch * cw))
        out_boxes: list[dict] = []
        for cls_id, lbl in id2label.items():
            raw_lbl = str(lbl).lower()
            if "window" in raw_lbl:
                btype = "window"
            elif "door" in raw_lbl or "shop" in raw_lbl:
                btype = "door"
            elif "balcon" in raw_lbl:
                btype = "balcony"
            else:
                continue
            cls_mask = (pred_ids == int(cls_id)).astype(np.uint8) * 255
            out_boxes.extend(
                _contours_from_seg_mask(cls_mask, btype=btype, score=0.72, rx0=rx0, ry0=ry0, crop_area=crop_area)
            )
        return out_boxes, True
    except Exception as exc:
        _LOCAL_SEG_PIPELINE_CACHE.setdefault(model_id, None)
        logger.debug("Local SegFormer Pass 2 fallback triggered: %s", exc)
        return [], False


def _run_hf_segformer_pass2(
    img: np.ndarray,
    roi_box: tuple[int, int, int, int],
) -> tuple[list[dict], bool]:
    """Optional Pass 2 SegFormer-B0 segmentation (`local`, `hf_api`, or `off`) on rectified facade crop."""
    cfg = get_settings()
    seg_backend = (getattr(cfg, "facade_seg_backend", "off") or "off").strip().lower()
    token = (cfg.hf_token or "").strip()
    model = (cfg.hf_facade_model or "").strip()
    if seg_backend == "local" and model:
        local_boxes, local_ok = _run_local_segformer_pass2(img, roi_box, model_id=model)
        if local_ok:
            return local_boxes, True
        if not token:
            return [], False
    elif seg_backend == "off" and not token:
        return [], False

    if not token or not model:
        return [], False
    rx0, ry0, rx1, ry1 = roi_box
    crop = img[max(0, ry0):max(1, ry1), max(0, rx0):max(1, rx1)]
    if crop.size == 0 or crop.shape[0] < 24 or crop.shape[1] < 24:
        return [], False
    ok, buf = cv2.imencode(".jpg", crop, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    if not ok:
        return [], False

    url = f"https://router.huggingface.co/hf-inference/models/{model}"
    try:
        resp = httpx.post(
            url,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "image/jpeg"},
            content=buf.tobytes(),
            timeout=6.0,
        )
        if resp.status_code != 200:
            logger.debug("HF SegFormer Pass 2 skipped with HTTP %s", resp.status_code)
            return [], False
        segments = resp.json()
        if not isinstance(segments, list):
            return [], False
    except Exception as exc:
        logger.debug("HF SegFormer Pass 2 fallback triggered: %s", exc)
        return [], False

    ch, cw = crop.shape[:2]
    crop_area = float(max(1, ch * cw))
    out_boxes: list[dict] = []
    for seg in segments:
        if not isinstance(seg, dict):
            continue
        raw_lbl = str(seg.get("label") or "").lower()
        if "window" in raw_lbl:
            btype = "window"
        elif "door" in raw_lbl or "shop" in raw_lbl:
            btype = "door"
        elif "balcon" in raw_lbl:
            btype = "balcony"
        else:
            continue
        b64_mask = seg.get("mask")
        if not isinstance(b64_mask, str) or not b64_mask:
            continue
        try:
            raw_bytes = base64.b64decode(b64_mask.split(",")[-1])
            mask_arr = cv2.imdecode(np.frombuffer(raw_bytes, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
        except Exception:
            continue
        if mask_arr is None or mask_arr.size == 0:
            continue
        if mask_arr.shape[:2] != (ch, cw):
            mask_arr = cv2.resize(mask_arr, (cw, ch), interpolation=cv2.INTER_NEAREST)
        contours, _ = cv2.findContours((mask_arr > 127).astype(np.uint8) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        score = float(seg.get("score") or 0.52)
        for c in contours:
            bx, by, bw, bh = cv2.boundingRect(c)
            if bw * bh < 0.0012 * crop_area or bw < 10 or bh < 10:
                continue
            out_boxes.append({
                "rect": (rx0 + bx, ry0 + by, bw, bh),
                "type": btype,
                "confidence": round(min(0.55, max(0.35, score * 0.65)), 2),
            })
    return out_boxes, True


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
        if ob.get("occluded_inferred"):
            color = (30, 175, 245)
        else:
            color = (0, 165, 255) if ob["type"] == "door" else ((80, 185, 80) if ob["type"] == "balcony" else (225, 195, 35))
        cv2.rectangle(vis, (ox, oy), (ox + obw, oy + obh), color, 2)
        tag = f"F{ob.get('floor', 0)} {ob['type'][0].upper()}{'*' if ob.get('occluded_inferred') else ''}"
        cv2.putText(vis, tag, (ox + 2, oy + 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 1)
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


def _is_ground_door_rect(
    rect: tuple[int, int, int, int],
    *,
    fl: int,
    bottom_y: int,
    roi_y0: int,
    roi_h: int,
    med_h: float,
    ground_win_med_h: float | None,
    ground_win_med_bot: float | None,
    total_floors: int,
) -> bool:
    """Classify ground-band exterior doors (`h/w >= 1.45`) while rejecting wide street awnings (`h/w < 1.1`) and raised sill windows."""
    if fl != 0:
        return False
    _x, y, bw, bh = rect
    ar = bh / max(1, bw)
    # Explicit geometric guard: doors are vertical portals (`h/w >= 1.45`), never wide horizontal awnings (`< 1.1`)
    if ar < 1.45:
        return False
    if (y + bh) < bottom_y - 0.16 * med_h:
        return False
    if total_floors >= 3 and (y + bh) < roi_y0 + roi_h * 0.72:
        return False
    if ground_win_med_h is not None and ground_win_med_bot is not None:
        if bh < ground_win_med_h * 1.10 and (y + bh) <= ground_win_med_bot + 0.10 * med_h:
            return False
    return True


def analyze_photo(
    path: Path,
    *,
    facade: str,
    known_facade_width: float | None = None,
    scale_reference: ScaleReference | dict | None = None,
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

    seg_boxes, hf_used = _run_hf_segformer_pass2(img, roi_box)
    seg_type_hints: list[tuple[tuple[int, int, int, int], str, float]] = []
    for sb in seg_boxes:
        srect = sb["rect"]
        seg_type_hints.append((srect, sb["type"], float(sb["confidence"])))
        if not any(_iou(srect, r) > 0.35 or _contains(r, srect) or _contains(srect, r) for r in rects):
            rects.append(srect)

    rects, line_grid_stats = _align_openings_to_line_grid(gray_full, rects, roi_box)
    engine_name = "segformer_b0_line_grid_v6" if hf_used else "opencv_photo_v6"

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
        "analysis_engine": engine_name,
        "detector_version": "opencv_photo_v7",
        "line_grid": line_grid_stats,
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
            "method": engine_name,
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

    # OccFacade-inspired occlusion recovery across masked foliage/gate bays
    occluded_items = _infer_occluded_bay_openings(bands, occlusion_mask, (h, w), fx0, fx1)
    if occluded_items:
        occ_msg = "Inferred behind occlusion — verify in Tap-to-Fix"
        if occ_msg not in quality_warnings:
            quality_warnings.append(occ_msg)
        if occ_msg not in warnings:
            warnings.append(occ_msg)

    floor_conf = round(0.32 + 0.08 * min(3.2, len(rects) / max(1, floor_count)), 2)
    findings["floor_count"] = {
        "value": floor_count, "provenance": "inferred", "confidence": floor_conf,
        "note": "Estimated from multi-floor opening & cornice bands in the photograph",
    }

    bottom_y = max(r[1] + r[3] for r in rects)
    roi_h = max(1, roi_box[3] - roi_box[1])
    ground_wins = [r for r in (bands[0] if bands else []) if (r[3] / max(1, r[2])) < 1.45]
    ground_win_med_h: float | None = float(np.median([r[3] for r in ground_wins])) if ground_wins else None
    ground_win_med_bot: float | None = float(np.median([r[1] + r[3] for r in ground_wins])) if ground_wins else None

    px_per_m = None
    first_door_rect: tuple[int, int, int, int] | None = None
    if bands:
        for rect in sorted(bands[0]):
            if _is_ground_door_rect(
                rect,
                fl=0,
                bottom_y=bottom_y,
                roi_y0=roi_box[1],
                roi_h=roi_h,
                med_h=med_h,
                ground_win_med_h=ground_win_med_h,
                ground_win_med_bot=ground_win_med_bot,
                total_floors=floor_count,
            ):
                first_door_rect = rect
                break

    if isinstance(scale_reference, dict):
        coerced_ref: ScaleReference | None = ScaleReference(
            kind=scale_reference["kind"],
            value_m=float(scale_reference["value_m"]),
            source=scale_reference.get("source", "user"),
        )
    elif isinstance(scale_reference, ScaleReference):
        coerced_ref = scale_reference
    elif known_facade_width and 0.0 < float(known_facade_width) < 100.0:
        coerced_ref = ScaleReference(kind="facade_width", value_m=float(known_facade_width), source="user")
    else:
        coerced_ref = None

    if len(bands) >= 2:
        band_cys = [float(np.mean([r[1] + r[3] * 0.5 for r in b])) for b in bands]
        spacings = [abs(band_cys[idx + 1] - band_cys[idx]) for idx in range(len(band_cys) - 1)]
        floor_band_px: float | None = float(np.median(spacings)) if spacings else None
    else:
        floor_band_px = float(max(1, fy1 - fy0))

    has_tilt_or_blur = bool(
        perspective_corrected
        or ("perspective" in facade)
        or (sharpness < 45.0)
        or any("angled" in qw.lower() or "sharpness" in qw.lower() or "perspective" in qw.lower() for qw in quality_warnings)
    )
    if has_tilt_or_blur:
        retake_msg = "Tilt or blur detected — retake the photo straight-on from across the street for accurate proportions."
        if retake_msg not in quality_warnings:
            quality_warnings.append(retake_msg)
        if retake_msg not in warnings:
            warnings.append(retake_msg)

    active_ref, px_per_m, dim_payload = compute_photo_dimensions(
        facade_box_px=(fx0, fy0, fx1, fy1),
        floor_count=floor_count,
        door_box_px=first_door_rect,
        floor_band_height_px=floor_band_px,
        reference=coerced_ref,
        base_confidence=0.45,
        has_tilt_or_blur=has_tilt_or_blur,
    )
    has_user_scale = bool(active_ref is not None and active_ref.source == "user" and px_per_m is not None)
    if active_ref is not None and active_ref.source == "assumed_standard_door" and px_per_m is not None:
        assumed_msg = "Scale assumed from a standard 2.1 m door; enter a known width or height for exact measurements."
        if assumed_msg not in warnings:
            warnings.append(assumed_msg)

    openings: list[dict] = []
    overlay_boxes: list[dict] = []
    inferred_balconies: list[dict] = []
    bottom_y = max(r[1] + r[3] for r in rects)
    facade_med_luma = float(np.median(gray_full[fy0:max(fy0 + 1, fy1), fx0:fx1]))
    facade_conf = round(min(0.55, 0.36 + (0.09 if len(left_edges) and len(right_edges) else 0.0) + (0.07 if perspective_corrected else 0.0)), 2)

    box_seq = 0
    band_entries: list[tuple[int, tuple[int, int, int, int], bool, float | None]] = []
    for fl, band in enumerate(bands):
        for rect in sorted(band):
            band_entries.append((fl, rect, False, None))
    for item in occluded_items:
        band_entries.append((int(item["floor"]), item["rect"], True, float(item["confidence"])))

    for fl, (x, y, bw, bh), is_occ, occ_conf in band_entries:
        ar = bh / max(1, bw)
        is_door = _is_ground_door_rect(
            (x, y, bw, bh),
            fl=fl,
            bottom_y=bottom_y,
            roi_y0=roi_box[1],
            roi_h=roi_h,
            med_h=med_h,
            ground_win_med_h=ground_win_med_h,
            ground_win_med_bot=ground_win_med_bot,
            total_floors=floor_count,
        )
        patch = gray_full[max(0, y):min(h, y + bh), max(0, x):min(w, x + bw)]
        patch_luma = float(np.median(patch)) if patch.size else facade_med_luma
        # Wide horizontal shadowed upper balcony cavities (much wider than standard windows) classify as balcony
        is_balcony_recess = fl >= 1 and bw >= facade_w * 0.26 and 0.25 <= ar <= 0.78 and patch_luma < facade_med_luma * 0.56
        box_type = "door" if is_door else ("balcony" if is_balcony_recess else "window")
        seg_match = max(
            ((_iou((x, y, bw, bh), sr), stype, sconf) for sr, stype, sconf in seg_type_hints),
            key=lambda t: t[0],
            default=(0.0, box_type, 0.0),
        )
        if not is_occ and seg_match[0] >= 0.35:
            box_type = seg_match[1]
            is_door = box_type == "door"
        wf_snapped, snapped_h_m = _snap_indian_opening_metrics(box_type, bw, bh, facade_w, px_per_m if has_user_scale else None)

        if is_occ and occ_conf is not None:
            conf = occ_conf
        else:
            base_conf = 0.50 if perspective_corrected else 0.40
            if hf_used and seg_match[0] >= 0.35:
                base_conf = max(base_conf, seg_match[2])
            if sharpness >= 80:
                base_conf += 0.04
            conf = round(min(0.55, base_conf), 2)

        box_seq += 1
        ob_item: dict = {
            "id": f"pb_{box_seq}",
            "x": round(x / max(1, w), 4),
            "y": round(y / max(1, h), 4),
            "w": round(bw / max(1, w), 4),
            "h": round(bh / max(1, h), 4),
            "type": box_type,
            "floor": fl,
            "provenance": "IMAGE_DERIVED",
            "confidence": conf,
        }
        if is_occ:
            ob_item["occluded_inferred"] = True
        overlay_boxes.append(ob_item)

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
            "height_known": has_user_scale,
        }
        if is_occ:
            o["occluded_inferred"] = True
        if snapped_h_m is not None:
            o["height_m"] = snapped_h_m
        openings.append(o)

    findings["openings"] = openings
    findings["detected_openings"] = openings
    findings["overlay_boxes"] = overlay_boxes
    findings["dimensions"] = dim_payload
    avg_op_conf = round(sum(o["confidence"] for o in openings) / max(1, len(openings)), 2) if openings else 0.4
    raw_overall_conf = min(0.88, 0.45 * facade_conf + 0.30 * floor_conf + 0.25 * avg_op_conf)
    if has_tilt_or_blur:
        raw_overall_conf = max(0.05, raw_overall_conf - 0.20)
    overall_conf = round(raw_overall_conf, 2)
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
        "method": engine_name,
        "summary": f"{len(openings)} opening candidates in {floor_count} row(s) on the {facade} view{extra_txt}.",
        "dimensions": dim_payload,
        "findings": findings,
        "warnings": warnings,
    }
