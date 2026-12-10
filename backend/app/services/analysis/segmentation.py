"""Floor-plan semantic segmentation, vector polygon extraction, thinning, and Wall IoU scoring (R2.1).

Reuses MIT-compatible segmentation and polygon-extraction structure inspired by
Yytsi/floorplan-to-3d (Copyright (c) Yytsi, MIT License) alongside clean-room
Zhang-Suen binary thinning and Wall IoU alignment diagnostics.

When no neural weights or optional torch/onnxruntime dependencies are installed on the
host, this module degrades cleanly to deterministic OpenCV wall masks without
fabricating neural confidence or false precision.
"""
from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any

import cv2
import numpy as np

log = logging.getLogger("app.analysis.segmentation")

CLASSES: tuple[str, ...] = ("floor", "wall", "door", "window")
CLASS_TO_ID: dict[str, int] = {name: i for i, name in enumerate(CLASSES)}
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

CLOSING_KERNEL_PX = 3
APPROX_EPSILON_PX = 1.5
MIN_POLYGON_AREA_PX = 30.0
LOW_IOU_THRESHOLD = 0.50

_DEFAULT_WEIGHT_CANDIDATES = (
    Path(__file__).resolve().parents[3] / "weights" / "floorplan_unet.onnx",
    Path(__file__).resolve().parents[3] / "weights" / "best.safetensors",
    Path(__file__).resolve().parents[3] / "weights" / "best.pt",
)


def _norm_to_px_point(nx_n: float, nz_n: float, x: int, y: int, bw: int, bh: int, front_edge: str) -> tuple[int, int]:
    if front_edge == "bottom":
        ix, iy = nx_n, nz_n
    elif front_edge == "top":
        ix, iy = 1.0 - nx_n, 1.0 - nz_n
    elif front_edge == "left":
        ix, iy = nz_n, 1.0 - nx_n
    else:
        ix, iy = 1.0 - nz_n, nx_n
    return int(round(x + ix * bw)), int(round(y + iy * bh))


def letterbox_rgb(rgb: np.ndarray, size: int = 512) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    """Resize RGB image preserving aspect ratio inside a white square canvas (size x size).

    Returns (canvas, (left, top, inner_w, inner_h)).
    """
    h, w = rgb.shape[:2]
    scale = min(size / max(1, w), size / max(1, h))
    inner_w = max(1, int(round(w * scale)))
    inner_h = max(1, int(round(h * scale)))
    resized = cv2.resize(rgb, (inner_w, inner_h), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    canvas = np.full((size, size, 3), 255, dtype=np.uint8)
    left = (size - inner_w) // 2
    top = (size - inner_h) // 2
    canvas[top : top + inner_h, left : left + inner_w] = resized
    return canvas, (left, top, inner_w, inner_h)


def unletterbox_mask(mask: np.ndarray, content_rect: tuple[int, int, int, int], target_wh: tuple[int, int]) -> np.ndarray:
    """Crop padded letterbox region and resize label mask cleanly back to (target_w, target_h)."""
    left, top, inner_w, inner_h = content_rect
    crop = mask[top : top + inner_h, left : left + inner_w]
    tw, th = target_wh
    return cv2.resize(crop.astype(np.uint8), (tw, th), interpolation=cv2.INTER_NEAREST)


def mask_to_polygons(
    mask: np.ndarray,
    classes: tuple[str, ...] = ("wall", "door", "window"),
    close_px: int = CLOSING_KERNEL_PX,
    approx_eps_px: float = APPROX_EPSILON_PX,
    min_area_px: float = MIN_POLYGON_AREA_PX,
) -> dict[str, list[dict[str, Any]]]:
    """Convert a dense integer label mask (0=floor,1=wall,2=door,3=window) into outer+holes polygons."""
    out: dict[str, list[dict[str, Any]]] = {}
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (close_px, close_px))
    for cls_name in classes:
        cls_id = CLASS_TO_ID[cls_name]
        binary = (mask == cls_id).astype(np.uint8)
        if int(binary.sum()) == 0:
            out[cls_name] = []
            continue
        closed = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel)
        contours, hierarchy = cv2.findContours(closed, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
        if hierarchy is None or not contours:
            out[cls_name] = []
            continue
        hier = hierarchy[0]
        holes_by_parent: dict[int, list[int]] = {}
        for i, (_, _, _, parent) in enumerate(hier):
            if parent != -1:
                holes_by_parent.setdefault(int(parent), []).append(i)

        polys: list[dict[str, Any]] = []
        for i, (_, _, _, parent) in enumerate(hier):
            if parent != -1:
                continue
            if cv2.contourArea(contours[i]) < min_area_px:
                continue
            outer = cv2.approxPolyDP(contours[i], approx_eps_px, True).reshape(-1, 2).astype(float).tolist()
            if len(outer) < 3:
                continue
            holes: list[list[list[float]]] = []
            for j in holes_by_parent.get(i, []):
                if cv2.contourArea(contours[j]) < min_area_px:
                    continue
                ring = cv2.approxPolyDP(contours[j], approx_eps_px, True).reshape(-1, 2).astype(float).tolist()
                if len(ring) >= 3:
                    holes.append(ring)
            polys.append({"outer": outer, "holes": holes})
        out[cls_name] = polys
    return out


def zhang_suen_thin(binary_mask: np.ndarray, max_iters: int = 80) -> np.ndarray:
    """Clean-room vectorized Zhang-Suen morphological thinning returning 1-px centerlines (0/255 uint8)."""
    img = (binary_mask > 0).astype(np.uint8)
    if img.shape[0] < 3 or img.shape[1] < 3 or int(img.sum()) == 0:
        return (img * 255).astype(np.uint8)

    # Pad cleanly by 1px so vectorized shifts never wrap borders
    pad = np.pad(img, 1, mode="constant", constant_values=0)
    for _ in range(max_iters):
        changed = False
        for step in (0, 1):
            p2 = pad[:-2, 1:-1]
            p3 = pad[:-2, 2:]
            p4 = pad[1:-1, 2:]
            p5 = pad[2:, 2:]
            p6 = pad[2:, 1:-1]
            p7 = pad[2:, :-2]
            p8 = pad[1:-1, :-2]
            p9 = pad[:-2, :-2]
            center = pad[1:-1, 1:-1]

            neighbors = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
            transitions = (
                ((p2 == 0) & (p3 == 1)).astype(np.uint8)
                + ((p3 == 0) & (p4 == 1)).astype(np.uint8)
                + ((p4 == 0) & (p5 == 1)).astype(np.uint8)
                + ((p5 == 0) & (p6 == 1)).astype(np.uint8)
                + ((p6 == 0) & (p7 == 1)).astype(np.uint8)
                + ((p7 == 0) & (p8 == 1)).astype(np.uint8)
                + ((p8 == 0) & (p9 == 1)).astype(np.uint8)
                + ((p9 == 0) & (p2 == 1)).astype(np.uint8)
            )
            if step == 0:
                cond_prod = ((p2 * p4 * p6) == 0) & ((p4 * p6 * p8) == 0)
            else:
                cond_prod = ((p2 * p4 * p8) == 0) & ((p2 * p6 * p8) == 0)

            to_remove = (center == 1) & (neighbors >= 2) & (neighbors <= 6) & (transitions == 1) & cond_prod
            if np.any(to_remove):
                center[to_remove] = 0
                changed = True
        if not changed:
            break
    return (pad[1:-1, 1:-1] * 255).astype(np.uint8)


def _resolve_weights_path(weights_path: str | Path | None = None) -> Path | None:
    if weights_path:
        p = Path(weights_path)
        return p if p.is_file() else None
    env_p = os.environ.get("FLOORPLAN_SEG_WEIGHTS")
    if env_p:
        p = Path(env_p)
        if p.is_file():
            return p
    for cand in _DEFAULT_WEIGHT_CANDIDATES:
        if cand.is_file():
            return cand
    return None


def _run_onnx_unet(rgb: np.ndarray, weight_path: Path) -> np.ndarray | None:
    try:
        import onnxruntime as ort  # type: ignore[import-not-found]
    except ImportError:
        return None
    lbox, rect = letterbox_rgb(rgb, size=512)
    x = lbox.astype(np.float32) / 255.0
    x = (x - IMAGENET_MEAN) / IMAGENET_STD
    inp = np.transpose(x, (2, 0, 1))[None, ...]
    sess = ort.InferenceSession(str(weight_path), providers=["CPUExecutionProvider"])
    in_name = sess.get_inputs()[0].name
    logits = sess.run(None, {in_name: inp})[0][0]
    pred_512 = np.argmax(logits, axis=0).astype(np.uint8)
    return unletterbox_mask(pred_512, rect, (rgb.shape[1], rgb.shape[0]))


def _run_torch_unet(rgb: np.ndarray, weight_path: Path) -> np.ndarray | None:
    try:
        import segmentation_models_pytorch as smp  # type: ignore[import-not-found]
        import torch  # type: ignore[import-not-found]
    except ImportError:
        return None
    lbox, rect = letterbox_rgb(rgb, size=512)
    x = (lbox.astype(np.float32) / 255.0 - IMAGENET_MEAN) / IMAGENET_STD
    tensor = torch.from_numpy(np.transpose(x, (2, 0, 1))[None, ...]).float()
    model = smp.Unet(encoder_name="resnet34", encoder_weights=None, in_channels=3, classes=len(CLASSES))
    if weight_path.suffix == ".safetensors":
        from safetensors.torch import load_file  # type: ignore[import-not-found]

        state = load_file(str(weight_path))
    else:
        ckpt = torch.load(str(weight_path), map_location="cpu", weights_only=True)
        state = ckpt.get("model", ckpt) if isinstance(ckpt, dict) else ckpt
    model.load_state_dict(state, strict=False)
    model.eval()
    with torch.no_grad():
        logits = model(tensor)[0].cpu().numpy()
    pred_512 = np.argmax(logits, axis=0).astype(np.uint8)
    return unletterbox_mask(pred_512, rect, (rgb.shape[1], rgb.shape[0]))


def segment_floor_plan_mask(
    gray: np.ndarray,
    bgr: np.ndarray | None,
    opencv_walls_mask: np.ndarray,
    weights_path: str | Path | None = None,
) -> dict[str, Any]:
    """Run optional ResNet34-UNet segmentation or fall back cleanly to deterministic OpenCV wall masks."""
    h, w = gray.shape[:2]
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB) if bgr is not None else cv2.cvtColor(gray, cv2.COLOR_GRAY2RGB)
    resolved = _resolve_weights_path(weights_path)
    label_mask: np.ndarray | None = None
    source = "opencv_fallback"

    if resolved is not None:
        if resolved.suffix == ".onnx":
            label_mask = _run_onnx_unet(rgb, resolved)
            if label_mask is not None:
                source = "neural_unet_onnx"
        elif resolved.suffix in (".safetensors", ".pt", ".pth"):
            label_mask = _run_torch_unet(rgb, resolved)
            if label_mask is not None:
                source = "neural_unet_torch"

    if label_mask is None:
        label_mask = np.zeros((h, w), dtype=np.uint8)
        label_mask[opencv_walls_mask > 0] = CLASS_TO_ID["wall"]

    wall_bin = np.where(label_mask == CLASS_TO_ID["wall"], 255, 0).astype(np.uint8)
    polygons = mask_to_polygons(label_mask, classes=("wall", "door", "window"))
    thin = zhang_suen_thin(wall_bin)
    return {
        "segmentation_source": source,
        "weights_used": resolved.name if resolved is not None and source != "opencv_fallback" else None,
        "label_mask": label_mask,
        "wall_mask": wall_bin,
        "skeleton_mask": thin,
        "polygon_counts": {k: len(v) for k, v in polygons.items()},
        "polygons": polygons,
    }


def compute_wall_iou(
    wall_mask: np.ndarray,
    detected_walls: list[dict[str, Any]],
    plan_rect: tuple[int, int, int, int],
    front_edge: str,
    wall_thickness_px: float,
) -> dict[str, Any]:
    """Rasterize extracted vector wall segments and score boundary-tolerant IoU against the wall mask."""
    x, y, bw, bh = plan_rect
    h, w = wall_mask.shape[:2]
    pad = max(6, int(round(max(2.0, wall_thickness_px))))
    x0, y0 = max(0, x - pad), max(0, y - pad)
    x1, y1 = min(w, x + bw + pad), min(h, y + bh + pad)
    if x1 <= x0 or y1 <= y0 or not detected_walls:
        return {"wall_iou": 0.0, "wall_precision": 0.0, "wall_recall": 0.0, "needs_review": True}

    rendered = np.zeros((h, w), dtype=np.uint8)
    stroke = max(3, int(round(max(3.0, wall_thickness_px))))
    for seg in detected_walls:
        p1 = _norm_to_px_point(float(seg["x1_norm"]), float(seg["z1_norm"]), x, y, bw, bh, front_edge)
        p2 = _norm_to_px_point(float(seg["x2_norm"]), float(seg["z2_norm"]), x, y, bw, bh, front_edge)
        cv2.line(rendered, p1, p2, 255, stroke)

    gt_raw = (wall_mask[y0:y1, x0:x1] > 0).astype(np.uint8)
    num, lbl, stats, _ = cv2.connectedComponentsWithStats(gt_raw, connectivity=8)
    gt = np.zeros_like(gt_raw)
    for idx in range(1, num):
        if stats[idx, cv2.CC_STAT_AREA] >= MIN_POLYGON_AREA_PX:
            gt[lbl == idx] = 1
    if int(gt.sum()) == 0:
        gt = gt_raw
    pred = (rendered[y0:y1, x0:x1] > 0).astype(np.uint8)

    # Symmetric half-wall-thickness tolerance handles centerline vs filled double-line CAD strokes
    tk = max(5, int(round(max(2.0, wall_thickness_px))) | 1)
    tol_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (tk, tk))
    gt_dil = cv2.dilate(gt, tol_k)
    pred_dil = cv2.dilate(pred, tol_k)

    pred_sum = int(np.sum(pred > 0))
    gt_sum = int(np.sum(gt > 0))
    prec = float(np.sum((pred > 0) & (gt_dil > 0))) / max(1, pred_sum)
    rec = float(np.sum((gt > 0) & (pred_dil > 0))) / max(1, gt_sum)
    iou = (prec * rec) / max(1e-6, prec + rec - prec * rec) if (prec + rec) > 0 else 0.0
    iou_r = round(float(iou), 3)
    return {
        "wall_iou": iou_r,
        "wall_precision": round(float(prec), 3),
        "wall_recall": round(float(rec), 3),
        "needs_review": iou_r < LOW_IOU_THRESHOLD,
    }
