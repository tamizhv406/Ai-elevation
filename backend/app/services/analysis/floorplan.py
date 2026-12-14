"""Floor-plan document preprocessing, irregular polygon extraction, OCR dimensions & scale calibration.

Upgrades from basic bounding-rectangle gap detection:
- Multi-page PDF inspection & page rendering (preserves original file, processes a working copy).
- Deskewing, denoising, CLAHE contrast normalization, and thin/thick ink separation.
- Concave polygon footprint + courtyard hole extraction (`RETR_CCOMP`) preserving L-shapes, recesses & projections.
- Exterior & interior wall segment detection (`HoughLinesP`) + wall thickness estimation (`distanceTransform`).
- Door swing arc & window glazing symbol heuristics with `verification_status` and `height_known=False`.
- Vector PDF dimension annotation extraction (plus optional Tesseract OCR when installed).
- True metric calibration via Two-Point selection (Method A), Architectural Drawing Scale (Method B,
  strictly requiring verified PDF physical page size), or Confirmed OCR Dimension (Method C).
"""
from __future__ import annotations

import math
import re
import shutil
from pathlib import Path

import cv2
import numpy as np

MAX_SIDE = 1600
PT_TO_MM = 25.4 / 72.0

UNIT_TO_M = {"m": 1.0, "cm": 0.01, "mm": 0.001}
DIM_RE = re.compile(
    r"(?<!\d)(\d{1,5}(?:[.,]\d{1,3})?)\s*(mm|cm|m|ft)\b"
    r"|(\d{1,3})\s*'\s*[- ]?\s*(\d{1,2}(?:\.\d+)?)?\s*\"?",
    re.IGNORECASE,
)
PAIR_DIM_RE = re.compile(
    r"(?:site\s*bounds|plot|dimensions?|size)?\s*[:\-]?\s*"
    r"(\d{1,4}(?:\.\d{1,2})?)\s*('|ft|m|cm|mm)\s*[x×by]+\s*(\d{1,4}(?:\.\d{1,2})?)\s*('|ft|m|cm|mm)?",
    re.IGNORECASE,
)


def _to_metres_any(val: float, unit: str) -> float:
    u = unit.lower().strip()
    if u in ("'", "ft"):
        return round(val * 0.3048, 4)
    return round(val * UNIT_TO_M.get(u, 1.0), 4)


def to_metres(value: float, unit: str) -> float:
    if value <= 0:
        raise ValueError("Dimension value must be positive")
    u = unit.lower()
    if u not in UNIT_TO_M:
        raise ValueError(f"Unsupported unit '{unit}' (allowed: m, cm, mm)")
    return round(value * UNIT_TO_M[u], 4)


def get_pdf_info(path: Path) -> dict:
    """Return page count and physical dimensions in points and millimetres for a PDF."""
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(str(path))
    try:
        pages = []
        for idx in range(len(pdf)):
            page = pdf[idx]
            w_pt, h_pt = page.get_size()
            pages.append({
                "page": idx + 1,
                "width_pt": round(float(w_pt), 2),
                "height_pt": round(float(h_pt), 2),
                "width_mm": round(float(w_pt) * PT_TO_MM, 2),
                "height_mm": round(float(h_pt) * PT_TO_MM, 2),
            })
        return {"total_pages": len(pdf), "pages": pages}
    finally:
        pdf.close()


def render_pdf_page_png(path: Path, page_number: int = 1, max_side: int = MAX_SIDE) -> tuple[bytes, dict]:
    """Render a selected 1-based PDF page to PNG bytes alongside its physical page info."""
    import io

    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(str(path))
    try:
        total = len(pdf)
        if total == 0:
            raise ValueError("PDF has no pages")
        if page_number < 1 or page_number > total:
            raise ValueError(f"PDF page {page_number} out of range (1..{total})")
        page = pdf[page_number - 1]
        w_pt, h_pt = page.get_size()
        scale = min(4.0, max_side / max(w_pt, h_pt))
        pil = page.render(scale=scale).to_pil()
        buf = io.BytesIO()
        pil.save(buf, format="PNG")
        info = {
            "page_number": page_number,
            "total_pages": total,
            "width_mm": round(float(w_pt) * PT_TO_MM, 2),
            "height_mm": round(float(h_pt) * PT_TO_MM, 2),
            "image_width": pil.width,
            "image_height": pil.height,
        }
        return buf.getvalue(), info
    finally:
        pdf.close()


def _parse_dimension_strings(texts_with_boxes: list[tuple[str, float, float]]) -> list[dict]:
    """Parse dimension annotations into normalized metric candidates."""
    out: list[dict] = []
    for text, cx_norm, cy_norm in texts_with_boxes:
        for m in DIM_RE.finditer(text):
            raw = m.group(0).strip()
            if m.group(1) and m.group(2):
                val = float(m.group(1).replace(",", "."))
                unit = m.group(2).lower()
                val_m = val * UNIT_TO_M[unit]
            elif m.group(3):
                feet = float(m.group(3))
                inches = float(m.group(4) or 0.0)
                val_m = feet * 0.3048 + inches * 0.0254
                unit = "ft"
            else:
                continue
            if 0.2 <= val_m <= 250.0:
                out.append({
                    "text": raw,
                    "value_m": round(val_m, 3),
                    "unit": unit,
                    "center_norm": [round(float(cx_norm), 4), round(float(cy_norm), 4)],
                    "confidence": 0.75,
                })
    return out[:40]


def _parse_dimension_pairs(full_text: str) -> dict | None:
    for m in PAIR_DIM_RE.finditer(full_text or ""):
        v1 = float(m.group(1))
        u1 = m.group(2) or "ft"
        v2 = float(m.group(3))
        u2 = m.group(4) or u1
        wm = _to_metres_any(v1, u1)
        dm = _to_metres_any(v2, u2)
        if 2.0 <= wm <= 200.0 and 2.0 <= dm <= 200.0:
            return {"width_m": round(wm, 3), "depth_m": round(dm, 3), "text": m.group(0).strip()}
    return None


def _parse_blueprint_specs(full_text: str, bounds_pair: dict | None) -> dict | None:
    """Extract structured titleblock specifications from architectural PDF text."""
    if not full_text or not full_text.strip():
        return None
    specs: dict = {}
    if bounds_pair:
        specs["site_bounds_text"] = bounds_pair.get("text")
        specs["site_width_m"] = bounds_pair.get("width_m")
        specs["site_depth_m"] = bounds_pair.get("depth_m")
    m_proj = re.search(r"PROJECT\s*:\s*([^\r\n]+)", full_text, re.IGNORECASE)
    if m_proj:
        specs["project_title"] = m_proj.group(1).strip()
    m_walls = re.search(r"Total\s+Walls\s*:\s*(\d+)", full_text, re.IGNORECASE)
    if m_walls:
        specs["specified_walls"] = int(m_walls.group(1))
    m_rooms = re.search(r"Rooms\s*:\s*(\d+)", full_text, re.IGNORECASE)
    if m_rooms:
        specs["specified_rooms"] = int(m_rooms.group(1))
    m_doors = re.search(r"(\d+)\s+Doors?\b", full_text, re.IGNORECASE)
    if m_doors:
        specs["specified_doors"] = int(m_doors.group(1))
    m_wins = re.search(r"(\d+)\s+Windows?\b", full_text, re.IGNORECASE)
    if m_wins:
        specs["specified_windows"] = int(m_wins.group(1))
    m_scale = re.search(r"Scale\s*:\s*(1\s*:\s*\d+)", full_text, re.IGNORECASE)
    if m_scale:
        specs["drawing_scale"] = m_scale.group(1).replace(" ", "")
    m_sheet = re.search(r"SHEET\s*:\s*([0-9]+\s*/\s*[0-9]+)", full_text, re.IGNORECASE)
    if m_sheet:
        specs["sheet"] = m_sheet.group(1).replace(" ", "")
    return specs or None


def _extract_pdf_dimensions(path: Path, page_number: int) -> tuple[list[dict], str, dict | None, dict | None]:
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(str(path))
    try:
        if page_number < 1 or page_number > len(pdf):
            return [], "out_of_range", None, None
        page = pdf[page_number - 1]
        w_pt, h_pt = page.get_size()
        tp = page.get_textpage()
        try:
            full = tp.get_text_bounded() or ""
            if not full.strip():
                return [], "no_embedded_text", None, None
            bounds_pair = _parse_dimension_pairs(full)
            specs = _parse_blueprint_specs(full, bounds_pair)
            lines = [(ln.strip(), 0.5, 0.5) for ln in full.splitlines() if ln.strip()]
            n_rects = tp.count_rects()
            if n_rects > 0:
                boxed: list[tuple[str, float, float]] = []
                for idx in range(min(n_rects, 300)):
                    left, bottom, right, top = tp.get_rect(idx)
                    txt = (tp.get_text_bounded(left=left, bottom=bottom, right=right, top=top) or "").strip()
                    if txt:
                        cx = ((left + right) / 2.0) / max(1.0, w_pt)
                        cy = 1.0 - (((bottom + top) / 2.0) / max(1.0, h_pt))
                        boxed.append((txt, min(1.0, max(0.0, cx)), min(1.0, max(0.0, cy))))
                if boxed:
                    lines = boxed
            dims = _parse_dimension_strings(lines)
            if not dims:
                dims = _parse_dimension_strings([(full, 0.5, 0.5)])
            return dims, "pdf_vector_text" if dims else "no_dimensions_matched", bounds_pair, specs
        finally:
            tp.close()
    finally:
        pdf.close()


def _extract_raster_ocr(gray: np.ndarray) -> tuple[list[dict], str]:
    if shutil.which("tesseract") is None:
        return [], "unavailable_raster"
    try:
        import pytesseract
    except ImportError:
        return [], "unavailable_raster"
    h, w = gray.shape
    data = pytesseract.image_to_data(gray, output_type=pytesseract.Output.DICT)
    boxed: list[tuple[str, float, float]] = []
    for i, txt in enumerate(data.get("text", [])):
        t = (txt or "").strip()
        if not t:
            continue
        cx = (data["left"][i] + data["width"][i] / 2.0) / max(1, w)
        cy = (data["top"][i] + data["height"][i] / 2.0) / max(1, h)
        boxed.append((t, cx, cy))
    return _parse_dimension_strings(boxed), "tesseract_ocr"


def load_plan_image(path: Path, page_number: int = 1) -> tuple[np.ndarray, dict]:
    """Load a working grayscale copy of a floor plan (preserving the original file)."""
    meta: dict = {"page_number": page_number, "total_pages": 1, "width_mm": None, "height_mm": None}
    if path.suffix.lower() == ".pdf":
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(str(path))
        try:
            total = len(pdf)
            if total == 0:
                raise ValueError("PDF has no pages")
            page_idx = max(0, min(total - 1, page_number - 1))
            page = pdf[page_idx]
            w_pt, h_pt = page.get_size()
            scale = min(4.0, MAX_SIDE / max(w_pt, h_pt))
            pil = page.render(scale=scale).to_pil().convert("L")
            img = np.array(pil)
            meta["total_pages"] = total
            meta["page_number"] = page_idx + 1
            meta["width_mm"] = round(float(w_pt) * PT_TO_MM, 2)
            meta["height_mm"] = round(float(h_pt) * PT_TO_MM, 2)
        finally:
            pdf.close()
    else:
        data = np.fromfile(str(path), dtype=np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_GRAYSCALE)
        if img is None:
            raise ValueError("Could not decode image")
    h, w = img.shape[:2]
    if min(h, w) < 120:
        raise ValueError("Image resolution is too small for reliable wall detection (minimum 120 px)")
    s = MAX_SIDE / max(h, w)
    if s < 1:
        img = cv2.resize(img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
    return img, meta


def _deskew_copy(gray: np.ndarray) -> tuple[np.ndarray, float]:
    """Detect and correct minor drawing skew (-15..+15 deg) modulo 90 degrees."""
    edges = cv2.Canny(cv2.GaussianBlur(gray, (3, 3), 0), 50, 150)
    h, w = gray.shape
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=max(40, int(min(h, w) * 0.12)),
                            minLineLength=max(30, int(min(h, w) * 0.1)), maxLineGap=10)
    if lines is None or len(lines) < 4:
        return gray, 0.0
    deviations: list[float] = []
    for ln in lines.reshape(-1, 4):
        x1, y1, x2, y2 = ln
        length = math.hypot(x2 - x1, y2 - y1)
        if length < 30:
            continue
        ang = math.degrees(math.atan2(y2 - y1, x2 - x1))
        # Fold modulo 90 into [-45, 45)
        mod = ((ang + 45.0) % 90.0) - 45.0
        if abs(mod) <= 15.0:
            deviations.append(mod)
    if len(deviations) < 4:
        return gray, 0.0
    med = float(np.median(deviations))
    if abs(med) < 0.35 or abs(med) > 15.0:
        return gray, 0.0
    mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), med, 1.0)
    rot = cv2.warpAffine(gray, mat, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=255)
    return rot, round(med, 2)


def _binarize_plan(gray: np.ndarray) -> np.ndarray:
    """Noise-reduced contrast-enhanced binarization preserving crisp linework."""
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8)).apply(gray)
    blur = cv2.GaussianBlur(clahe, (3, 3), 0)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    # Remove uneven camera shadows only when Otsu captures heavy shading
    if float(otsu.mean() / 255.0) > 0.35:
        adap = cv2.adaptiveThreshold(blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 10)
        return adap
    return otsu


def _runs(mask_1d: np.ndarray) -> list[tuple[int, int]]:
    runs, start = [], None
    for i, v in enumerate(mask_1d):
        if v and start is None:
            start = i
        elif not v and start is not None:
            runs.append((start, i))
            start = None
    if start is not None:
        runs.append((start, len(mask_1d)))
    return runs


def _transform_norm(nx: float, ny: float, front_edge: str) -> tuple[float, float]:
    """Map normalized bbox image coords (nx in 0..1 left-to-right, ny in 0..1 top-to-bottom)
    into canonical building plan coords (px in 0..1 left-to-right, pz in 0..1 rear-to-front where pz=1 is street front).
    """
    if front_edge == "bottom":
        return round(nx, 4), round(ny, 4)
    if front_edge == "top":
        return round(1.0 - nx, 4), round(1.0 - ny, 4)
    if front_edge == "left":
        return round(1.0 - ny, 4), round(nx, 4)
    return round(ny, 4), round(1.0 - nx, 4)


def _load_plan_color(path: Path, page_number: int, target_wh: tuple[int, int], skew_deg: float) -> np.ndarray | None:
    """Load RGB/BGR copy aligned to the working grayscale image for glazing/grid separation."""
    bgr: np.ndarray | None = None
    if path.suffix.lower() == ".pdf":
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(str(path))
        try:
            page_idx = max(0, min(len(pdf) - 1, page_number - 1))
            page = pdf[page_idx]
            w_pt, h_pt = page.get_size()
            scale = min(4.0, MAX_SIDE / max(w_pt, h_pt))
            pil = page.render(scale=scale).to_pil().convert("RGB")
            bgr = cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)
        finally:
            pdf.close()
    else:
        data = np.fromfile(str(path), dtype=np.uint8)
        bgr = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if bgr is None:
        return None
    tw, th = target_wh
    if (bgr.shape[1], bgr.shape[0]) != (tw, th):
        bgr = cv2.resize(bgr, (tw, th), interpolation=cv2.INTER_AREA)
    if skew_deg:
        mat = cv2.getRotationMatrix2D((tw / 2.0, th / 2.0), skew_deg, 1.0)
        bgr = cv2.warpAffine(bgr, mat, (tw, th), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(255, 255, 255))
    return bgr


def _remove_contour_spikes(pts: list[tuple[int, int]], tol_px: float) -> list[tuple[int, int]]:
    """Strip narrow 1D protruding ticks (door swings / dimension leaders) from contour vertices."""
    if len(pts) < 5:
        return pts
    cur = list(pts)
    for _ in range(3):
        changed = False
        nxt: list[tuple[int, int]] = []
        n = len(cur)
        for i in range(n):
            a = cur[(i - 1) % n]
            b = cur[i]
            c = cur[(i + 1) % n]
            d_ac = math.hypot(c[0] - a[0], c[1] - a[1])
            d_ab = math.hypot(b[0] - a[0], b[1] - a[1])
            d_bc = math.hypot(c[0] - b[0], c[1] - b[1])
            if d_ac <= tol_px * 2.2 and (d_ab + d_bc) > max(1.0, d_ac * 2.4):
                changed = True
                continue
            nxt.append(b)
        cur = nxt if len(nxt) >= 4 else cur
        if not changed:
            break
    return cur


def _snap_orthogonal_polygon(pts: list[tuple[int, int]], tol_px: float) -> list[tuple[int, int]]:
    """Snap minor near-orthogonal stair-steps in contour vertices while keeping L/U/recess corners intact."""
    if len(pts) < 4:
        return pts
    snapped = [list(p) for p in pts]
    for i in range(len(snapped)):
        a = snapped[i]
        b = snapped[(i + 1) % len(snapped)]
        if abs(b[0] - a[0]) <= tol_px:
            avg = int(round((a[0] + b[0]) / 2))
            a[0] = b[0] = avg
        elif abs(b[1] - a[1]) <= tol_px:
            avg = int(round((a[1] + b[1]) / 2))
            a[1] = b[1] = avg
    # Deduplicate consecutive identical or collinear points
    dedup: list[tuple[int, int]] = []
    for px, py in snapped:
        if not dedup or (abs(dedup[-1][0] - px) > 2 or abs(dedup[-1][1] - py) > 2):
            dedup.append((px, py))
    if len(dedup) > 2 and abs(dedup[0][0] - dedup[-1][0]) <= 2 and abs(dedup[0][1] - dedup[-1][1]) <= 2:
        dedup.pop()
    return dedup if len(dedup) >= 3 else pts


def _detect_arc_in_roi(thin: np.ndarray) -> bool:
    """Heuristic check for curved door-swing arc pixels inside a gap neighborhood."""
    if thin.size == 0 or not np.any(thin):
        return False
    connected = cv2.dilate(thin, np.ones((3, 3), np.uint8), iterations=1)
    contours, _ = cv2.findContours(connected, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    for c in contours:
        if len(c) < 5:
            continue
        x, y, bw, bh = cv2.boundingRect(c)
        if min(bw, bh) < 6:
            continue
        ar = bw / max(1, bh)
        if 0.55 <= ar <= 1.8:
            # An arc leaves significant contour length without filling its bounding rectangle
            peri = cv2.arcLength(c, False)
            area = cv2.contourArea(c)
            if peri > max(bw, bh) * 1.1 and area / max(1, bw * bh) < 0.55:
                return True
    return False


def _norm_to_px_fn(x: int, y: int, bw: int, bh: int, front_edge: str):
    def _to_px(nx_n: float, nz_n: float) -> tuple[int, int]:
        if front_edge == "bottom":
            ix, iy = nx_n, nz_n
        elif front_edge == "top":
            ix, iy = 1.0 - nx_n, 1.0 - nz_n
        elif front_edge == "left":
            ix, iy = nz_n, 1.0 - nx_n
        else:
            ix, iy = 1.0 - nz_n, nx_n
        return int(round(x + ix * bw)), int(round(y + iy * bh))
    return _to_px


def _scan_opening_band(
    solid_mask: np.ndarray,
    thin_ink: np.ndarray,
    gray: np.ndarray,
    p1: tuple[int, int],
    p2: tuple[int, int],
    band_half: int,
    min_gap_px: int,
    max_gap_px: int,
) -> list[tuple[int, int, bool, bool]]:
    """Sample along segment p1->p2; return (s_px, e_px, has_arc, has_glazing) in segment length px."""
    h, w = solid_mask.shape
    dx, dy = p2[0] - p1[0], p2[1] - p1[1]
    seg_len = int(round(math.hypot(dx, dy)))
    if seg_len < max(24, min_gap_px * 2):
        return []
    ux, uy = dx / seg_len, dy / seg_len
    nx, ny = -uy, ux
    sample_ts = np.arange(-band_half, band_half + 1, dtype=np.float32)
    profile = np.zeros(seg_len, dtype=bool)
    thin_hits = np.zeros(seg_len, dtype=bool)
    for k_i in range(seg_len):
        cx = p1[0] + ux * k_i
        cy = p1[1] + uy * k_i
        xs = np.clip(np.round(cx + nx * sample_ts).astype(int), 0, w - 1)
        ys = np.clip(np.round(cy + ny * sample_ts).astype(int), 0, h - 1)
        col = solid_mask[ys, xs] > 0
        # Wall present if enough core thickness pixels are solid
        profile[k_i] = int(col.sum()) >= max(2, int(len(sample_ts) * 0.28))
        thin_hits[k_i] = np.any(thin_ink[ys, xs] > 0)
    raw_gaps = [
        (s, e)
        for s, e in _runs(~profile)
        if min_gap_px <= (e - s) <= max_gap_px and s >= 2 and e <= seg_len - 2
    ]
    out: list[tuple[int, int, bool, bool]] = []
    for s, e in raw_gaps:
        mid = (s + e) / 2.0
        mx = int(round(p1[0] + ux * mid))
        my = int(round(p1[1] + uy * mid))
        pad = max(16, int((e - s) * 1.15))
        rx0, rx1 = max(0, mx - pad), min(w, mx + pad)
        ry0, ry1 = max(0, my - pad), min(h, my + pad)
        has_arc = _detect_arc_in_roi(thin_ink[ry0:ry1, rx0:rx1])
        # Glazing signature: thin continuous rails running parallel across the wall opening
        glaze_frac = float(thin_hits[s:e].mean()) if e > s else 0.0
        rail_rows = 0
        if e - s >= 6:
            k_arr = np.arange(s + 1, max(s + 2, e - 1), dtype=np.float32)
            for off_n in sample_ts:
                xs_r = np.clip(np.round(p1[0] + ux * k_arr + nx * off_n).astype(int), 0, w - 1)
                ys_r = np.clip(np.round(p1[1] + uy * k_arr + ny * off_n).astype(int), 0, h - 1)
                if float((thin_ink[ys_r, xs_r] > 0).mean()) >= 0.45:
                    rail_rows += 1
        has_glazing = (rail_rows >= 2 and glaze_frac >= 0.5) or (glaze_frac >= 0.58 and not has_arc)
        out.append((s, e, has_arc, has_glazing))
    return out


def _detect_door_leaf_and_swing(
    gray: np.ndarray,
    thin_ink: np.ndarray,
    p1: tuple[int, int],
    p2: tuple[int, int],
    s: int,
    e: int,
    cx_box: float,
    cy_box: float,
) -> tuple[bool, bool, str | None]:
    """Detect door leaf perpendicular stroke & swing arc direction around gap s..e on segment p1->p2."""
    h, w = gray.shape
    dx, dy = p2[0] - p1[0], p2[1] - p1[1]
    seg_len = max(1.0, math.hypot(dx, dy))
    ux, uy = dx / seg_len, dy / seg_len
    # Outward/inward normals; determine which normal points inside building bbox
    nx, ny = -uy, ux
    gap_w = e - s
    mid = (s + e) / 2.0
    mx, my = int(round(p1[0] + ux * mid)), int(round(p1[1] + uy * mid))
    if (cx_box - mx) * nx + (cy_box - my) * ny < 0:
        nx, ny = -nx, -ny

    pad = max(18, int(gap_w * 1.15))
    rx0, rx1 = max(0, mx - pad), min(w, mx + pad)
    ry0, ry1 = max(0, my - pad), min(h, my + pad)
    has_arc = _detect_arc_in_roi(thin_ink[ry0:ry1, rx0:rx1])

    # Check both jambs (s and e) and both normal sides (+n inward, -n outward) for a crisp dark perpendicular door leaf line
    leaf_found = False
    swing_dir: str | None = None
    dark = (gray < 130).astype(np.uint8)
    leaf_min = max(8, int(gap_w * 0.42))
    leaf_max = max(leaf_min + 4, int(gap_w * 1.35))
    for end_name, t_pos in (("left", s), ("right", e)):
        ex = p1[0] + ux * t_pos
        ey = p1[1] + uy * t_pos
        for side_name, sgn in (("inward", 1.0), ("outward", -1.0)):
            # Sweep +/-10 px along jamb to catch exact door-leaf alignment past chamfered jambs
            for off_u in range(-10, 11, 2):
                bx = ex + ux * off_u
                by = ey + uy * off_u
                steps = np.arange(2, leaf_max, 1, dtype=np.float32)
                xs = np.clip(np.round(bx + nx * sgn * steps).astype(int), 0, w - 1)
                ys = np.clip(np.round(by + ny * sgn * steps).astype(int), 0, h - 1)
                run_hits = int((dark[ys, xs] > 0).sum())
                if run_hits >= leaf_min:
                    leaf_found = True
                    swing_dir = f"{side_name}_{end_name}"
                    break
            if leaf_found:
                break
        if leaf_found:
            break
    return leaf_found, has_arc, swing_dir


def _detect_staircase_symbols(
    thin_ink: np.ndarray,
    ink: np.ndarray,
    walls_mask: np.ndarray,
    filled: np.ndarray,
    x: int,
    y: int,
    bw: int,
    bh: int,
    front_edge: str,
) -> dict | None:
    """Detect straight, L-shaped or U-shaped staircase tread arrays via periodic parallel lines."""
    front_px = bw if front_edge in ("bottom", "top") else bh
    depth_px = bh if front_edge in ("bottom", "top") else bw

    # 1. Parallel tread line cluster search inside footprint
    roi = cv2.bitwise_and(ink, filled)[y:y + bh, x:x + bw]
    edges = cv2.Canny(roi, 50, 150)
    lines = cv2.HoughLinesP(
        edges, 1, np.pi / 180,
        threshold=max(12, int(min(bw, bh) * 0.03)),
        minLineLength=max(10, int(min(bw, bh) * 0.04)),
        maxLineGap=3,
    )
    clusters: list[tuple[str, int, int, int, int]] = []  # (orient, rx0, ry0, rx1, ry1)
    if lines is not None:
        h_segs: list[tuple[int, int, int, int]] = []
        v_segs: list[tuple[int, int, int, int]] = []
        for x1, y1, x2, y2 in lines.reshape(-1, 4):
            length = math.hypot(x2 - x1, y2 - y1)
            if not (0.035 * min(bw, bh) <= length <= 0.28 * max(bw, bh)):
                continue
            if abs(y2 - y1) <= 3:
                h_segs.append((min(x1, x2), (y1 + y2) // 2, max(x1, x2), (y1 + y2) // 2))
            elif abs(x2 - x1) <= 3:
                v_segs.append(((x1 + x2) // 2, min(y1, y2), (x1 + x2) // 2, max(y1, y2)))

        for orient, segs in (("H", h_segs), ("V", v_segs)):
            if len(segs) < 5:
                continue
            # Bucket by midpoint along span, then check even perpendicular spacing
            coords = sorted(segs, key=lambda s: s[1] if orient == "H" else s[0])
            used = [False] * len(coords)
            for i in range(len(coords)):
                if used[i]:
                    continue
                base = coords[i]
                span_a = (base[0], base[2]) if orient == "H" else (base[1], base[3])
                grp = [base]
                used[i] = True
                for j in range(i + 1, len(coords)):
                    if used[j]:
                        continue
                    cur = coords[j]
                    span_b = (cur[0], cur[2]) if orient == "H" else (cur[1], cur[3])
                    ov = min(span_a[1], span_b[1]) - max(span_a[0], span_b[0])
                    if ov >= 0.65 * min(span_a[1] - span_a[0], span_b[1] - span_b[0]):
                        pos_prev = grp[-1][1] if orient == "H" else grp[-1][0]
                        pos_cur = cur[1] if orient == "H" else cur[0]
                        if 4 <= pos_cur - pos_prev <= 30:
                            grp.append(cur)
                            used[j] = True
                        elif pos_cur - pos_prev > 30:
                            break
                if len(grp) >= 5:
                    gaps = [
                        (grp[k + 1][1] - grp[k][1]) if orient == "H" else (grp[k + 1][0] - grp[k][0])
                        for k in range(len(grp) - 1)
                    ]
                    mean_g = float(np.mean(gaps))
                    # Require realistic tread spacing (>= 6 px) and avoid tiny 1D furniture/hatch strips
                    if mean_g >= 6.0 and float(np.std(gaps)) / mean_g < 0.42:
                        xs = [g[0] for g in grp] + [g[2] for g in grp]
                        ys = [g[1] for g in grp] + [g[3] for g in grp]
                        gw = max(xs) - min(xs)
                        gh = max(ys) - min(ys)
                        if gw >= max(18, int(bw * 0.08)) and gh >= max(18, int(bh * 0.08)):
                            clusters.append((orient, min(xs), min(ys), max(xs), max(ys)))

    if clusters:
        c0 = clusters[0]
        shape = "straight"
        bx0, by0, bx1, by1 = c0[1], c0[2], c0[3], c0[4]
        for other in clusters[1:]:
            dist_c = math.hypot((bx0 + bx1) / 2 - (other[1] + other[3]) / 2, (by0 + by1) / 2 - (other[2] + other[4]) / 2)
            if dist_c <= 0.25 * max(bw, bh):
                shape = "l_shaped" if other[0] != c0[0] else "u_shaped"
                bx0 = min(bx0, other[1])
                by0 = min(by0, other[2])
                bx1 = max(bx1, other[3])
                by1 = max(by1, other[4])
                break
        rw, rh = max(18, bx1 - bx0), max(18, by1 - by0)
        wf_val = round(float(rw) / max(1, front_px), 3)
        df_val = round(float(rh) / max(1, depth_px), 3)
        if wf_val < 0.075 or df_val < 0.075:
            return None
        cx_frac = float(bx0 + rw / 2) / max(1, bw)
        cy_frac = float(by0 + rh / 2) / max(1, bh)
        horiz = "left" if cx_frac < 0.35 else ("right" if cx_frac > 0.65 else "center")
        vert = "front" if (front_edge == "bottom" and cy_frac > 0.55) or (front_edge == "top" and cy_frac < 0.45) else "rear"
        return {
            "position": "center" if horiz == "center" else f"{vert}_{horiz}",
            "shape": shape,
            "x_frac": round(float(bx0) / max(1, bw), 3),
            "z_frac": round(float(by0) / max(1, bh), 3),
            "width_frac": wf_val,
            "depth_frac": df_val,
            "provenance": "inferred",
            "confidence": 0.6,
            "verification_status": "detected",
        }
    return None


def _extract_ccomp_hole_rings(
    walls_mask: np.ndarray,
    *,
    bbox: tuple[int, int, int, int],
    front_edge: str,
    filled_canvas: np.ndarray | None = None,
    min_speckle_px: float = 30.0,
) -> tuple[list[list[list[float]]], list[list[tuple[int, int]]]]:
    """Clean-room CCOMP two-level hole extractor (morph close -> RETR_CCOMP -> speckle filter -> Douglas-Peucker)."""
    h, w = walls_mask.shape[:2]
    x, y, bw, bh = bbox
    ck_in = max(9, int(min(h, w) * 0.04)) | 1
    closed_in = cv2.morphologyEx(walls_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (ck_in, ck_in)))
    contours_in, hier_in = cv2.findContours(closed_in, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    courtyards_norm: list[list[list[float]]] = []
    courtyard_px_list: list[list[tuple[int, int]]] = []
    margin = max(20, int(min(bw, bh) * 0.05))
    min_area = max(min_speckle_px, 0.012 * bw * bh)
    if hier_in is not None:
        for i, c in enumerate(contours_in):
            if hier_in[0][i][3] != -1 and cv2.contourArea(c) >= min_area:
                hx, hy, hbw, hbh = cv2.boundingRect(c)
                if hx <= x + margin or hy <= y + margin or hx + hbw >= x + bw - margin or hy + hbh >= y + bh - margin:
                    continue
                if filled_canvas is not None:
                    cv2.drawContours(filled_canvas, [c], -1, 0, thickness=cv2.FILLED)
                hp = cv2.approxPolyDP(c, 0.015 * cv2.arcLength(c, True), True).reshape(-1, 2)
                pts_px = [(int(px), int(py)) for px, py in hp]
                if len(pts_px) >= 3:
                    courtyard_px_list.append(pts_px)
                    courtyards_norm.append([list(_transform_norm((px - x) / bw, (py - y) / bh, front_edge)) for px, py in pts_px])
    return courtyards_norm, courtyard_px_list


def analyze_floor_plan(
    path: Path,
    *,
    known_front_width: float | None,
    floor_index: int = 0,
    front_edge: str = "bottom",
    page_number: int = 1,
    overlay_out: Path | None = None,
) -> dict:
    raw_gray, doc_meta = load_plan_image(path, page_number=page_number)
    gray, skew_deg = _deskew_copy(raw_gray)
    h, w = gray.shape
    bgr = _load_plan_color(path, doc_meta["page_number"], (w, h), skew_deg)
    ink = _binarize_plan(gray)
    ink_ratio = float(ink.mean() / 255)
    if ink_ratio < 0.003:
        raise ValueError("The drawing appears blank; no lines detected")
    if ink_ratio > 0.6:
        raise ValueError("The image looks like a photograph or a filled drawing, not a line floor plan")

    # Separate dark/saturated structural wall fills from faint background sheet gridlines and light glazing bands
    if bgr is not None:
        hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
        sat = hsv[:, :, 1]
        is_grid = (gray >= 175) & (sat < 30)
        non_grid_ink = np.where((ink > 0) & (~is_grid), 255, 0).astype(np.uint8)
        solid_candidates = (ink > 0) & (~is_grid) & ((gray < 148) | (sat >= 35))
        wall_ink = np.where(solid_candidates, 255, 0).astype(np.uint8)
        if wall_ink.mean() / 255 < 0.002:
            wall_ink = non_grid_ink
    else:
        wall_ink = ink
        non_grid_ink = ink

    # Strip ONLY long outer sheet borders/titleblock frame lines (>=88% span near canvas borders)
    hk_sheet = cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, int(w * 0.88)), 1))
    vk_sheet = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(40, int(h * 0.88))))
    sheet_raw = cv2.bitwise_or(cv2.morphologyEx(wall_ink, cv2.MORPH_OPEN, hk_sheet), cv2.morphologyEx(wall_ink, cv2.MORPH_OPEN, vk_sheet))
    # Never subtract lines inside the central building region if it looks like a compact raster drawing without titleblock
    border_band = np.zeros_like(sheet_raw)
    mx_b, my_b = max(6, int(w * 0.08)), max(6, int(h * 0.08))
    border_band[:my_b, :] = 255
    border_band[h - my_b:, :] = 255
    border_band[:, :mx_b] = 255
    border_band[:, w - mx_b:] = 255
    sheet_lines = cv2.bitwise_and(sheet_raw, border_band)
    wall_ink_clean = cv2.subtract(wall_ink, sheet_lines)
    if wall_ink_clean.mean() / 255 < 0.002:
        wall_ink_clean = wall_ink

    k = max(3, int(round(min(h, w) / 250)))
    walls_mask = cv2.morphologyEx(wall_ink_clean, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    if walls_mask.mean() / 255 < 0.002:
        walls_mask = wall_ink_clean
    wk = max(3, k)
    wall_solid_mask = cv2.morphologyEx(wall_ink_clean, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (wk, wk)))
    if wall_solid_mask.mean() / 255 < 0.002:
        wall_solid_mask = walls_mask
    thin_ink = cv2.subtract(ink, walls_mask)

    dist = cv2.distanceTransform(walls_mask, cv2.DIST_L2, 5)
    nz = dist[dist > 0]
    wall_thickness_px = round(float(np.median(nz) * 2.0), 1) if nz.size > 0 else float(k)

    # Close door/window gaps (~14% minor axis) while preventing bridge to external page borders
    ck = max(15, int(min(h, w) * 0.14)) | 1
    closed = cv2.morphologyEx(walls_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (ck, ck)))
    contours_ext, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours_ext:
        raise ValueError("No building outline found")

    plan_cands = []
    for c in contours_ext:
        cx, cy, cbw, cbh = cv2.boundingRect(c)
        if cbw > 0.90 * w and cbh > 0.85 * h:
            continue
        plan_cands.append(c)
    outline = max(plan_cands or contours_ext, key=cv2.contourArea)
    outer_indices = list(range(len(contours_ext)))
    x, y, bw, bh = cv2.boundingRect(outline)
    if bw * bh < 0.02 * w * h:
        raise ValueError("Detected outline is too small; is this a floor plan?")

    filled_outer = np.zeros_like(closed)
    cv2.drawContours(filled_outer, [outline], -1, 255, thickness=cv2.FILLED)
    filled = filled_outer.copy()

    courtyards_norm, courtyard_px_list = _extract_ccomp_hole_rings(
        walls_mask,
        bbox=(x, y, bw, bh),
        front_edge=front_edge,
        filled_canvas=filled,
    )

    rectangularity = float(cv2.contourArea(outline) / max(1, bw * bh))
    peri = cv2.arcLength(outline, True)
    raw_approx = cv2.approxPolyDP(outline, 0.008 * peri, True).reshape(-1, 2)
    proc_approx = cv2.approxPolyDP(outline, 0.013 * peri, True).reshape(-1, 2)
    raw_poly_px = [(int(px), int(py)) for px, py in raw_approx]
    cleaned_px = _remove_contour_spikes([(int(px), int(py)) for px, py in proc_approx], tol_px=max(6.0, wall_thickness_px * 1.5))
    proc_poly_px = _snap_orthogonal_polygon(cleaned_px, tol_px=max(4.0, min(bw, bh) * 0.015))
    is_rect = rectangularity >= 0.88 and len(proc_poly_px) <= 4

    raw_poly_norm = [list(_transform_norm((px - x) / bw, (py - y) / bh, front_edge)) for px, py in raw_poly_px]
    proc_poly_norm = [list(_transform_norm((px - x) / bw, (py - y) / bh, front_edge)) for px, py in proc_poly_px]
    if is_rect and not courtyards_norm:
        proc_poly_norm = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]

    if front_edge in ("bottom", "top"):
        front_px, depth_px = bw, bh
    else:
        front_px, depth_px = bh, bw
    aspect = depth_px / front_px

    # Extract, deduplicate & chain interior partition wall segments (excluding exterior inner faces, preserving doorway gaps)
    eroded = cv2.erode(filled_outer, cv2.getStructuringElement(cv2.MORPH_RECT, (max(11, int(wall_thickness_px * 2.5)),) * 2))
    interior_mask = cv2.bitwise_and(walls_mask, eroded)
    detected_walls: list[dict] = []
    for idx_v in range(len(proc_poly_norm)):
        a = proc_poly_norm[idx_v]
        b = proc_poly_norm[(idx_v + 1) % len(proc_poly_norm)]
        detected_walls.append({
            "id": f"ew_{floor_index}_{idx_v + 1}", "floor": floor_index, "kind": "exterior",
            "x1_norm": a[0], "z1_norm": a[1], "x2_norm": b[0], "z2_norm": b[1],
            "thickness_px": wall_thickness_px, "verification_status": "detected", "confidence": 0.75,
        })
    to_px = _norm_to_px_fn(x, y, bw, bh, front_edge)
    ext_px_edges = [
        (to_px(ew["x1_norm"], ew["z1_norm"]), to_px(ew["x2_norm"], ew["z2_norm"]))
        for ew in detected_walls
    ]
    edge_excl_px = max(18.0, wall_thickness_px * 2.8)
    interior_edges = cv2.Canny(interior_mask, 50, 150)
    hough_lines = cv2.HoughLinesP(
        interior_edges, 1, np.pi / 180,
        threshold=max(16, int(min(bw, bh) * 0.04)),
        minLineLength=max(14, int(min(bw, bh) * 0.055)),
        maxLineGap=max(8, int(wall_thickness_px * 2.0)),
    )
    raw_int: list[tuple[int, int, int, int]] = []
    axis_tol = max(14, int(round(wall_thickness_px * 2.1)))
    if hough_lines is not None:
        for ln in hough_lines.reshape(-1, 4):
            lx1, ly1, lx2, ly2 = map(int, ln)
            if abs(ly2 - ly1) <= 5:
                ly1 = ly2 = (ly1 + ly2) // 2
            elif abs(lx2 - lx1) <= 5:
                lx1 = lx2 = (lx1 + lx2) // 2
            seg_len_l = math.hypot(lx2 - lx1, ly2 - ly1)
            if seg_len_l < max(16, int(min(bw, bh) * 0.055)):
                continue
            # Exclude inner faces of exterior walls so double-border exterior lines don't become fake interior walls
            mx_l, my_l = (lx1 + lx2) / 2.0, (ly1 + ly2) / 2.0
            ux_l, uy_l = (lx2 - lx1) / seg_len_l, (ly2 - ly1) / seg_len_l
            near_exterior = False
            for (ea, eb) in ext_px_edges:
                ex_len = math.hypot(eb[0] - ea[0], eb[1] - ea[1])
                if ex_len < 5.0:
                    continue
                eux, euy = (eb[0] - ea[0]) / ex_len, (eb[1] - ea[1]) / ex_len
                if abs(ux_l * eux + uy_l * euy) > 0.92:
                    t_proj = ((mx_l - ea[0]) * eux + (my_l - ea[1]) * euy)
                    px_c = ea[0] + max(0.0, min(ex_len, t_proj)) * eux
                    py_c = ea[1] + max(0.0, min(ex_len, t_proj)) * euy
                    if math.hypot(mx_l - px_c, my_l - py_c) <= edge_excl_px:
                        near_exterior = True
                        break
            if near_exterior:
                continue
            raw_int.append((lx1, ly1, lx2, ly2))

    # Iterative H/V parallel-edge merge so opposite ink edges of a single partition wall unify cleanly
    merged_int = list(raw_int)
    changed_merge = True
    while changed_merge:
        changed_merge = False
        next_int: list[tuple[int, int, int, int]] = []
        used_m = [False] * len(merged_int)
        for idx_a, (lx1, ly1, lx2, ly2) in enumerate(merged_int):
            if used_m[idx_a]:
                continue
            used_m[idx_a] = True
            cur = [lx1, ly1, lx2, ly2]
            is_ha = abs(ly1 - ly2) <= 5
            is_va = abs(lx1 - lx2) <= 5
            for idx_b in range(idx_a + 1, len(merged_int)):
                if used_m[idx_b]:
                    continue
                rx1, ry1, rx2, ry2 = merged_int[idx_b]
                if is_ha and abs(ry1 - ry2) <= 5 and abs(((cur[1] + cur[3]) / 2.0) - ((ry1 + ry2) / 2.0)) <= axis_tol:
                    a0, a1 = min(cur[0], cur[2]), max(cur[0], cur[2])
                    b0, b1 = min(rx1, rx2), max(rx1, rx2)
                    if min(a1, b1) >= max(a0, b0) - axis_tol:
                        cy_m = int(round((((cur[1] + cur[3]) / 2.0) + ((ry1 + ry2) / 2.0)) / 2.0))
                        cur = [min(a0, b0), cy_m, max(a1, b1), cy_m]
                        used_m[idx_b] = True
                        changed_merge = True
                elif is_va and abs(rx1 - rx2) <= 5 and abs(((cur[0] + cur[2]) / 2.0) - ((rx1 + rx2) / 2.0)) <= axis_tol:
                    a0, a1 = min(cur[1], cur[3]), max(cur[1], cur[3])
                    b0, b1 = min(ry1, ry2), max(ry1, ry2)
                    if min(a1, b1) >= max(a0, b0) - axis_tol:
                        cx_m = int(round((((cur[0] + cur[2]) / 2.0) + ((rx1 + rx2) / 2.0)) / 2.0))
                        cur = [cx_m, min(a0, b0), cx_m, max(a1, b1)]
                        used_m[idx_b] = True
                        changed_merge = True
            next_int.append((cur[0], cur[1], cur[2], cur[3]))
        merged_int = next_int
    raw_int = merged_int

    # Build chained H/V interior axes spanning collinear segments separated by doorways so doorway openings are detectable
    band_half = max(3, int(round(max(wall_thickness_px, 6.0) * 0.85)))
    min_gap = max(10, int(round(max(wall_thickness_px * 1.5, min(bw, bh) * 0.032))))
    max_door_bridge = max(45, int(min(bw, bh) * 0.19))
    cx_box = x + bw / 2.0
    cy_box = y + bh / 2.0

    chained_int: list[tuple[int, int, int, int]] = []
    used_raw = [False] * len(raw_int)
    axis_tol = max(6, int(round(wall_thickness_px * 1.1)))
    for i, (x1, y1, x2, y2) in enumerate(raw_int):
        if used_raw[i]:
            continue
        is_h = abs(y2 - y1) <= 5
        is_v = abs(x2 - x1) <= 5
        if not (is_h or is_v):
            chained_int.append((x1, y1, x2, y2))
            used_raw[i] = True
            continue
        grp = [(x1, y1, x2, y2)]
        used_raw[i] = True
        changed = True
        while changed:
            changed = False
            g_x0 = min(min(s[0], s[2]) for s in grp)
            g_x1 = max(max(s[0], s[2]) for s in grp)
            g_y0 = min(min(s[1], s[3]) for s in grp)
            g_y1 = max(max(s[1], s[3]) for s in grp)
            axis_v = int(round(np.mean([(s[1] + s[3]) / 2 if is_h else (s[0] + s[2]) / 2 for s in grp])))
            for j, (ox1, oy1, ox2, oy2) in enumerate(raw_int):
                if used_raw[j]:
                    continue
                if is_h and abs(oy2 - oy1) <= 5 and abs(((oy1 + oy2) / 2) - axis_v) <= axis_tol:
                    sx0, sx1 = min(ox1, ox2), max(ox1, ox2)
                    if (g_x0 - max_door_bridge <= sx1 and sx0 <= g_x1 + max_door_bridge):
                        grp.append((sx0, axis_v, sx1, axis_v))
                        used_raw[j] = True
                        changed = True
                elif is_v and abs(ox2 - ox1) <= 5 and abs(((ox1 + ox2) / 2) - axis_v) <= axis_tol:
                    sy0, sy1 = min(oy1, oy2), max(oy1, oy2)
                    if (g_y0 - max_door_bridge <= sy1 and sy0 <= g_y1 + max_door_bridge):
                        grp.append((axis_v, sy0, axis_v, sy1))
                        used_raw[j] = True
                        changed = True
        if is_h:
            axis_y = int(round(np.mean([(s[1] + s[3]) / 2 for s in grp])))
            chained_int.append((min(min(s[0], s[2]) for s in grp), axis_y, max(max(s[0], s[2]) for s in grp), axis_y))
        else:
            axis_x = int(round(np.mean([(s[0] + s[2]) / 2 for s in grp])))
            chained_int.append((axis_x, min(min(s[1], s[3]) for s in grp), axis_x, max(max(s[1], s[3]) for s in grp)))

    for idx_i, (ix1, iy1, ix2, iy2) in enumerate(chained_int[:28]):
        p1 = _transform_norm((ix1 - x) / bw, (iy1 - y) / bh, front_edge)
        p2 = _transform_norm((ix2 - x) / bw, (iy2 - y) / bh, front_edge)
        if math.hypot(p2[0] - p1[0], p2[1] - p1[1]) < 0.06:
            continue
        detected_walls.append({
            "id": f"iw_{floor_index}_{idx_i + 1}",
            "floor": floor_index, "kind": "interior",
            "x1_norm": p1[0], "z1_norm": p1[1], "x2_norm": p2[0], "z2_norm": p2[1],
            "thickness_px": round(max(2.0, wall_thickness_px * 0.7), 1),
            "verification_status": "detected", "confidence": 0.65,
        })

    # Scan ALL exterior walls + chained interior walls (plus collinear T-junction gaps with door leaves!)
    openings: list[dict] = []

    def _classify_facade(nx1: float, nz1: float, nx2: float, nz2: float) -> str:
        dxn, dzn = nx2 - nx1, nz2 - nz1
        if abs(dxn) >= abs(dzn):
            midz = (nz1 + nz2) / 2.0
            return "front" if midz >= 0.5 else "rear"
        midx = (nx1 + nx2) / 2.0
        return "left" if midx < 0.5 else "right"

    for ew in [d for d in detected_walls if d["kind"] == "exterior"]:
        ep1 = to_px(ew["x1_norm"], ew["z1_norm"])
        ep2 = to_px(ew["x2_norm"], ew["z2_norm"])
        seg_px = math.hypot(ep2[0] - ep1[0], ep2[1] - ep1[1])
        if seg_px < min_gap * 2:
            continue
        facade = _classify_facade(ew["x1_norm"], ew["z1_norm"], ew["x2_norm"], ew["z2_norm"])
        nx1, nz1, nx2, nz2 = ew["x1_norm"], ew["z1_norm"], ew["x2_norm"], ew["z2_norm"]
        ux_s, uy_s = (ep2[0] - ep1[0]) / seg_px, (ep2[1] - ep1[1]) / seg_px
        nx_in, ny_in = -uy_s, ux_s
        mid_x, mid_y = (ep1[0] + ep2[0]) / 2.0, (ep1[1] + ep2[1]) / 2.0
        if (cx_box - mid_x) * nx_in + (cy_box - mid_y) * ny_in < 0:
            nx_in, ny_in = -nx_in, -ny_in
        shift = min(float(band_half), max(2.0, wall_thickness_px * 0.5))
        sp1 = (int(round(ep1[0] + nx_in * shift)), int(round(ep1[1] + ny_in * shift)))
        sp2 = (int(round(ep2[0] + nx_in * shift)), int(round(ep2[1] + ny_in * shift)))
        gaps = _scan_opening_band(wall_solid_mask, thin_ink, gray, sp1, sp2, band_half, min_gap, int(seg_px * 0.36))
        for s, e, has_arc, has_glazing in gaps[:8]:
            frac_s = s / seg_px
            frac_e = e / seg_px
            nxa = nx1 + (nx2 - nx1) * frac_s
            nxb = nx1 + (nx2 - nx1) * frac_e
            nza = nz1 + (nz2 - nz1) * frac_s
            nzb = nz1 + (nz2 - nz1) * frac_e
            if facade == "front":
                x_s, x_e = nxa, nxb
            elif facade == "rear":
                x_s, x_e = 1.0 - nxa, 1.0 - nxb
            elif facade == "left":
                x_s, x_e = nza, nzb
            else:
                x_s, x_e = 1.0 - nza, 1.0 - nzb
            x_frac = round(max(0.0, min(x_s, x_e)), 4)
            wf = round(abs(x_e - x_s), 4)
            if wf < 0.025:
                continue
            leaf_found, arc_found, swing_dir = _detect_door_leaf_and_swing(gray, thin_ink, ep1, ep2, s, e, cx_box, cy_box)
            # Crisp double-rail glazing on exterior facade overrides adjacent interior furniture strokes unless it's clearly the primary front entrance without glazing
            is_door = (not has_glazing) and (
                leaf_found
                or has_arc
                or arc_found
                or (facade == "front" and floor_index == 0 and wf >= 0.08 and not any(o["type"] == "door" and o["facade"] == "front" for o in openings))
            )
            otype = "door" if is_door else "window"
            if otype == "door":
                subtype = "main_entrance_door" if (facade == "front" and floor_index == 0) else ("sliding_door" if wf >= 0.17 else "internal_door")
            elif wf < 0.055:
                subtype = "ventilation_opening"
            elif wf < 0.125:
                subtype = "single_window"
            elif wf < 0.21:
                subtype = "double_window"
            else:
                subtype = "large_facade_opening"
            openings.append({
                "facade": facade,
                "floor": floor_index,
                "wall_id": ew["id"],
                "type": otype,
                "subtype": subtype,
                "x_frac": x_frac,
                "width_frac": wf,
                "edge_x_frac": round(frac_s, 4),
                "edge_width_frac": round(frac_e - frac_s, 4),
                "height_known": False,
                "swing_direction": swing_dir if otype == "door" else None,
                "verification_status": "detected" if (leaf_found or has_glazing or has_arc) else "needs_review",
                "evidence_source": "plan_door_leaf_arc" if leaf_found else ("plan_window_glazing" if has_glazing else ("plan_door_arc" if (has_arc and is_door) else "wall_gap_inferred")),
                "confidence": 0.8 if leaf_found else (0.72 if has_glazing else 0.45),
            })

    # Scan chained interior walls + near-endpoint doorway gaps for internal doors
    max_int_gap = max(30, int(min(bw, bh) * 0.22))
    for iw in [d for d in detected_walls if d["kind"] == "interior"]:
        ip1 = to_px(iw["x1_norm"], iw["z1_norm"])
        ip2 = to_px(iw["x2_norm"], iw["z2_norm"])
        # Extend search ray slightly past wall ends (up to 65px) only to test end-of-wall T-junction doorways
        dx_i, dy_i = ip2[0] - ip1[0], ip2[1] - ip1[1]
        base_len = math.hypot(dx_i, dy_i)
        if base_len < min_gap:
            continue
        ux_i, uy_i = dx_i / base_len, dy_i / base_len
        ext = min(65, int(min(bw, bh) * 0.11))
        rp1 = (max(x, min(x + bw - 1, int(round(ip1[0] - ux_i * ext)))), max(y, min(y + bh - 1, int(round(ip1[1] - uy_i * ext)))))
        rp2 = (max(x, min(x + bw - 1, int(round(ip2[0] + ux_i * ext)))), max(y, min(y + bh - 1, int(round(ip2[1] + uy_i * ext)))))
        rlen = math.hypot(rp2[0] - rp1[0], rp2[1] - rp1[1])
        if rlen < min_gap * 2:
            continue
        igaps = _scan_opening_band(wall_solid_mask, thin_ink, gray, rp1, rp2, band_half, min_gap, int(rlen * 0.45))
        for s, e, has_arc, _ in igaps[:4]:
            if (e - s) > max_int_gap:
                continue
            leaf_found, arc_found, swing_dir = _detect_door_leaf_and_swing(gray, thin_ink, rp1, rp2, s, e, cx_box, cy_box)
            # Inside rooms, require doorway swing/leaf evidence OR enclosed within original chained wall
            within_wall = (s >= math.hypot(ip1[0] - rp1[0], ip1[1] - rp1[1]) - 4 and e <= rlen - math.hypot(ip2[0] - rp2[0], ip2[1] - rp2[1]) + 4)
            if not (leaf_found or has_arc or arc_found or (within_wall and (e - s) <= max(36, int(wall_thickness_px * 9.0)))):
                continue
            # Expand wall endpoints if door sat right at a T-junction gap
            sx_w, sy_w = rp1[0] + ux_i * s, rp1[1] + uy_i * s
            new_p1 = rp1 if s < math.hypot(ip1[0] - rp1[0], ip1[1] - rp1[1]) else ip1
            new_p2 = rp2 if e > rlen - math.hypot(ip2[0] - rp2[0], ip2[1] - rp2[1]) else ip2
            new_len = max(1.0, math.hypot(new_p2[0] - new_p1[0], new_p2[1] - new_p1[1]))
            iw["x1_norm"], iw["z1_norm"] = _transform_norm((new_p1[0] - x) / bw, (new_p1[1] - y) / bh, front_edge)
            iw["x2_norm"], iw["z2_norm"] = _transform_norm((new_p2[0] - x) / bw, (new_p2[1] - y) / bh, front_edge)
            ip1, ip2 = new_p1, new_p2
            base_off = math.hypot(sx_w - new_p1[0], sy_w - new_p1[1])
            wf_local = round((e - s) / new_len, 4)
            x_loc = round(max(0.0, min(1.0 - wf_local, base_off / new_len)), 4)
            openings.append({
                "facade": "front",
                "floor": floor_index,
                "wall_id": iw["id"],
                "type": "door",
                "subtype": "internal_door",
                "x_frac": x_loc,
                "width_frac": wf_local,
                "edge_x_frac": x_loc,
                "edge_width_frac": wf_local,
                "height_known": False,
                "swing_direction": swing_dir,
                "verification_status": "detected" if (leaf_found or has_arc or arc_found) else "needs_review",
                "evidence_source": "plan_door_leaf_arc" if leaf_found else ("plan_door_arc" if (has_arc or arc_found) else "wall_gap_inferred"),
                "confidence": 0.78 if leaf_found else (0.65 if (has_arc or arc_found) else 0.4),
            })

    # Room count: lightly bridge junctions + seal every detected opening along its wall so enclosed rooms count accurately
    ck_j = max(7, int(round(wall_thickness_px * 1.8))) | 1
    rooms_closed = cv2.morphologyEx(walls_mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (ck_j, ck_j)))
    wmap_room = {dw["id"]: dw for dw in detected_walls}
    seal_thick = max(5, int(round(wall_thickness_px * 1.1)))
    for op_item in openings:
        wm = wmap_room.get(op_item["wall_id"])
        if not wm:
            continue
        wp1 = to_px(wm["x1_norm"], wm["z1_norm"])
        wp2 = to_px(wm["x2_norm"], wm["z2_norm"])
        ex_f = float(op_item.get("edge_x_frac", op_item["x_frac"]))
        ew_f = float(op_item.get("edge_width_frac", op_item["width_frac"]))
        sp_a = (int(round(wp1[0] + (wp2[0] - wp1[0]) * ex_f)), int(round(wp1[1] + (wp2[1] - wp1[1]) * ex_f)))
        sp_b = (int(round(wp1[0] + (wp2[0] - wp1[0]) * (ex_f + ew_f))), int(round(wp1[1] + (wp2[1] - wp1[1]) * (ex_f + ew_f))))
        cv2.line(rooms_closed, sp_a, sp_b, 255, thickness=seal_thick)
    cv2.polylines(rooms_closed, [np.array(proc_poly_px, dtype=np.int32).reshape((-1, 1, 2))], True, 255, thickness=seal_thick)
    inside = cv2.bitwise_and(cv2.bitwise_not(rooms_closed), filled)
    n, _, stats, _ = cv2.connectedComponentsWithStats(inside, connectivity=4)
    rooms = 0
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] > 0.008 * bw * bh:
            rooms += 1
    staircase_cand = _detect_staircase_symbols(thin_ink, non_grid_ink, walls_mask, filled, x, y, bw, bh, front_edge)
    if staircase_cand is None:
        for i in range(1, n):
            area = stats[i, cv2.CC_STAT_AREA]
            rx, ry, rw, rh = stats[i, cv2.CC_STAT_LEFT], stats[i, cv2.CC_STAT_TOP], stats[i, cv2.CC_STAT_WIDTH], stats[i, cv2.CC_STAT_HEIGHT]
            if 0.02 * bw * bh <= area <= 0.14 * bw * bh and 12 < rw <= 0.35 * bw and 12 < rh <= 0.40 * bh:
                room_ink = non_grid_ink[ry:ry + rh, rx:rx + rw] > 0
                row_runs = len(_runs(room_ink.mean(axis=1) > 0.35))
                col_runs = len(_runs(room_ink.mean(axis=0) > 0.35))
                if max(row_runs, col_runs) >= 8:
                    cx_frac = (rx - x + rw / 2) / max(1, bw)
                    cy_frac = (ry - y + rh / 2) / max(1, bh)
                    horiz = "left" if cx_frac < 0.35 else ("right" if cx_frac > 0.65 else "center")
                    vert = "front" if (front_edge == "bottom" and cy_frac > 0.55) or (front_edge == "top" and cy_frac < 0.45) else "rear"
                    staircase_cand = {
                        "position": "center" if horiz == "center" else f"{vert}_{horiz}",
                        "shape": "straight",
                        "x_frac": round((rx - x) / max(1, bw), 3),
                        "z_frac": round((ry - y) / max(1, bh), 3),
                        "width_frac": round(rw / max(1, front_px), 3),
                        "depth_frac": round(rh / max(1, depth_px), 3),
                        "provenance": "inferred",
                        "confidence": 0.4,
                        "verification_status": "detected",
                    }
                    break

    detected_bounds: dict | None = None
    blueprint_specs: dict | None = None
    if path.suffix.lower() == ".pdf":
        detected_dims, ocr_status, detected_bounds, blueprint_specs = _extract_pdf_dimensions(path, doc_meta["page_number"])
        if blueprint_specs and blueprint_specs.get("drawing_scale") and doc_meta.get("width_mm"):
            try:
                denom = float(blueprint_specs["drawing_scale"].split(":")[1])
                mpp_paper = (float(doc_meta["width_mm"]) / max(1, w) / 1000.0) * denom
                blueprint_specs["paper_scaled_width_m"] = round(front_px * mpp_paper, 3)
                blueprint_specs["paper_scaled_depth_m"] = round(depth_px * mpp_paper, 3)
            except (ValueError, IndexError):
                pass
    else:
        detected_dims, ocr_status = _extract_raster_ocr(gray)

    from app.services.analysis.segmentation import compute_wall_iou, segment_floor_plan_mask

    seg_res = segment_floor_plan_mask(gray, bgr, wall_solid_mask)
    align_metrics = compute_wall_iou(seg_res["wall_mask"], detected_walls, (x, y, bw, bh), front_edge, wall_thickness_px)

    warnings: list[str] = []
    if skew_deg:
        warnings.append(f"Drawing skew corrected automatically by {skew_deg:+.2f} degrees on a working copy.")
    if not is_rect:
        warnings.append("Irregular or non-rectangular building footprint detected and preserved as a polygon; verify boundary vertices.")
    if courtyards_norm:
        warnings.append(f"{len(courtyards_norm)} internal courtyard/cutout region(s) detected inside the building footprint.")
    if openings:
        warnings.append("Opening heights cannot be read from a 2D floor plan (marked Unknown); verify opening types and heights.")
    if align_metrics["needs_review"]:
        warnings.append(
            f"Wall vectorization alignment is moderate (IoU {align_metrics['wall_iou']:.2f}); verify wall boundaries manually on the plan."
        )

    findings: dict = {
        "plan_pixels": {"x": x, "y": y, "width": bw, "height": bh, "image_width": w, "image_height": h},
        "page_number": doc_meta["page_number"],
        "total_pages": doc_meta["total_pages"],
        "page_size_mm": {"width_mm": doc_meta["width_mm"], "height_mm": doc_meta["height_mm"]} if doc_meta["width_mm"] else None,
        "deskew_angle_deg": skew_deg,
        "segmentation_source": seg_res["segmentation_source"],
        "wall_iou": align_metrics["wall_iou"],
        "wall_precision": align_metrics["wall_precision"],
        "wall_recall": align_metrics["wall_recall"],
        "segmentation_needs_review": align_metrics["needs_review"],
        "segmentation_polygon_counts": seg_res["polygon_counts"],
        "wall_thickness_px": wall_thickness_px,
        "aspect_ratio_depth_over_width": round(aspect, 4),
        "outline_rectangularity": round(rectangularity, 3),
        "front_edge": front_edge,
        "footprint": {
            "raw_polygon_norm": raw_poly_norm,
            "polygon_norm": proc_poly_norm,
            "courtyards_norm": courtyards_norm,
            "rectangularity": round(rectangularity, 3),
            "is_rectangular": is_rect,
            "multi_region_count": len(outer_indices),
        },
        "walls": detected_walls,
        "openings": openings,
        "detected_dimensions": detected_dims,
        "ocr_status": ocr_status,
        "room_regions_estimate": rooms,
    }
    if staircase_cand:
        findings["staircase"] = staircase_cand
    if detected_bounds:
        findings["detected_bounds"] = detected_bounds
    if blueprint_specs:
        findings["blueprint_specs"] = blueprint_specs

    confidence = round(0.4 + 0.4 * min(1.0, max(0.0, (rectangularity - 0.5) / 0.5)), 2)
    if known_front_width:
        depth_m = round(known_front_width * aspect, 2)
        mpp = known_front_width / max(1, front_px)
        findings["scale_status"] = "relative_to_width"
        findings["meters_per_pixel"] = round(mpp, 6)
        findings["depth"] = {
            "value": depth_m, "provenance": "inferred", "confidence": confidence,
            "note": f"Scaled from front width ({known_front_width} m) using plan aspect {aspect:.2f}. Calibrate with two points for high accuracy.",
        }
    else:
        findings["scale_status"] = "uncalibrated"
        warnings.append("No front width known: the plan's proportions were measured in pixels and cannot be converted to metres yet. Calibrate Floor Plan or enter front width.")

    if overlay_out is not None:
        vis = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
        pts_arr = np.array(proc_poly_px, dtype=np.int32).reshape((-1, 1, 2))
        cv2.polylines(vis, [pts_arr], True, (82, 124, 166), 3)
        for cp in courtyard_px_list:
            cv2.polylines(vis, [np.array(cp, dtype=np.int32).reshape((-1, 1, 2))], True, (180, 110, 40), 2)
        for wseg in detected_walls:
            if wseg["kind"] != "interior":
                continue
            cv2.line(vis, to_px(wseg["x1_norm"], wseg["z1_norm"]), to_px(wseg["x2_norm"], wseg["z2_norm"]), (50, 150, 80), 2)
        for o in openings:
            color = (40, 40, 220) if o["type"] == "door" else (210, 130, 30)
            fac = o.get("facade", "front")
            xs, xf = o["x_frac"], o["width_frac"]
            if fac == "front":
                p_a, p_b = to_px(xs, 1.0), to_px(xs + xf, 1.0)
            elif fac == "rear":
                p_a, p_b = to_px(1.0 - xs, 0.0), to_px(1.0 - (xs + xf), 0.0)
            elif fac == "left":
                p_a, p_b = to_px(0.0, xs), to_px(0.0, xs + xf)
            else:
                p_a, p_b = to_px(1.0, 1.0 - xs), to_px(1.0, 1.0 - (xs + xf))
            cv2.line(vis, p_a, p_b, color, 5)
        overlay_out.parent.mkdir(parents=True, exist_ok=True)
        cv2.imencode(".png", vis)[1].tofile(str(overlay_out))

    shape_txt = "rectangular" if is_rect else f"polygonal ({len(proc_poly_norm)} vertices)"
    int_walls = len([w_i for w_i in detected_walls if w_i["kind"] == "interior"])
    return {
        "method": "opencv_floorplan_v3",
        "summary": (
            f"{shape_txt.capitalize()} outline {bw}x{bh}px (ratio {aspect:.2f}), "
            f"{int_walls} interior wall(s), {len(openings)} candidate opening(s), ~{rooms} rooms"
            + (", staircase detected." if staircase_cand else ".")
        ),
        "findings": findings,
        "warnings": warnings,
    }


def calculate_scale_calibration(
    findings: dict,
    *,
    method: str,
    point1: dict | None = None,
    point2: dict | None = None,
    real_distance_m: float | None = None,
    input_unit: str = "m",
    drawing_scale_ratio: str | None = None,
) -> dict:
    """Calculate exact metres-per-pixel and scaled metric footprint/walls from calibration inputs."""
    plan_px = findings.get("plan_pixels") or {}
    bw = float(plan_px.get("width") or 0)
    bh = float(plan_px.get("height") or 0)
    img_w = float(plan_px.get("image_width") or 0)
    front_edge = findings.get("front_edge", "bottom")
    front_px = bw if front_edge in ("bottom", "top") else bh
    depth_px = bh if front_edge in ("bottom", "top") else bw
    if front_px <= 0 or depth_px <= 0:
        raise ValueError("Floor plan pixel bounding box is missing; run analysis first")

    pixel_distance: float | None = None
    if method in ("two_point", "ocr_dimension"):
        if not point1 or not point2 or real_distance_m is None or real_distance_m <= 0:
            raise ValueError("Select two points on the floor plan and enter a positive real-world distance")
        # Accept normalized (0..1) image coords if <= 1.0 or raw image pixels
        p1x, p1y = float(point1["x"]), float(point1["y"])
        p2x, p2y = float(point2["x"]), float(point2["y"])
        if 0.0 <= p1x <= 1.0 and 0.0 <= p1y <= 1.0 and 0.0 <= p2x <= 1.0 and 0.0 <= p2y <= 1.0 and img_w > 10:
            img_h = float(plan_px.get("image_height") or img_w)
            pixel_distance = math.hypot((p2x - p1x) * img_w, (p2y - p1y) * img_h)
        else:
            pixel_distance = math.hypot(p2x - p1x, p2y - p1y)
        if pixel_distance < 5.0:
            raise ValueError("Selected points are too close together (minimum 5 px)")
        mpp = float(real_distance_m) / pixel_distance
    elif method == "drawing_scale":
        if not drawing_scale_ratio or ":" not in drawing_scale_ratio:
            raise ValueError("Specify a valid drawing scale such as 1:50, 1:100 or 1:200")
        parts = drawing_scale_ratio.strip().split(":", 1)
        denom = float(parts[1])
        if denom <= 0:
            raise ValueError("Drawing scale denominator must be positive")
        page_mm = findings.get("page_size_mm") or {}
        width_mm = page_mm.get("width_mm")
        if not width_mm or img_w <= 0:
            raise ValueError(
                "Drawing scale cannot be applied because this image has no verified physical PDF page size. "
                "Use Two-Point Calibration on the floor plan instead."
            )
        mm_per_px = float(width_mm) / img_w
        mpp = (mm_per_px / 1000.0) * denom
    else:
        raise ValueError(f"Unsupported calibration method '{method}'")

    scaled_width_m = round(front_px * mpp, 3)
    scaled_depth_m = round(depth_px * mpp, 3)
    wt_px = float(findings.get("wall_thickness_px") or 0)
    wall_thickness_m = round(max(0.1, min(0.8, wt_px * mpp)), 3) if wt_px > 0 else 0.23
    poly_norm = (findings.get("footprint") or {}).get("polygon_norm") or []
    polygon_m = [[round(nx * scaled_width_m, 3), round(nz * scaled_depth_m, 3)] for nx, nz in poly_norm]
    courtyards_m = [
        [[round(nx * scaled_width_m, 3), round(nz * scaled_depth_m, 3)] for nx, nz in hole]
        for hole in ((findings.get("footprint") or {}).get("courtyards_norm") or [])
    ]
    return {
        "method": method,
        "point1": point1,
        "point2": point2,
        "pixel_distance": round(pixel_distance, 2) if pixel_distance is not None else None,
        "real_distance_m": round(float(real_distance_m), 4) if real_distance_m is not None else None,
        "input_unit": input_unit,
        "drawing_scale_ratio": drawing_scale_ratio,
        "page_width_mm": (findings.get("page_size_mm") or {}).get("width_mm"),
        "page_height_mm": (findings.get("page_size_mm") or {}).get("height_mm"),
        "meters_per_pixel": round(mpp, 6),
        "scaled_width_m": scaled_width_m,
        "scaled_depth_m": scaled_depth_m,
        "wall_thickness_m": wall_thickness_m,
        "polygon_m": polygon_m,
        "courtyards_m": courtyards_m,
    }
