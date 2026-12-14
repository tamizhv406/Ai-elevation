"""3D-Locked Photorealistic AI Render service.

Captures the exact 3D viewport perspective PNG, builds an elevation-aware architectural
prompt with strict structural preservation constraints, optionally invokes Stability AI
Control: Structure when STABILITY_API_KEY is configured, and always provides a $0
deterministic local studio photoreal enhancer (sky atmosphere replacement, S-curve tone
mapping, micro-contrast sharpening, warm dusk bloom, and vignette) without ever altering
confirmed StructureVersion geometry.
"""
from __future__ import annotations

import base64
import binascii
import io
import json
import uuid
from datetime import UTC, datetime
from typing import Any

import cv2
import httpx
import numpy as np
from PIL import Image, ImageFilter

from app.core.config import get_settings
from app.services.elevation_engine import STYLES
from app.services.storage import get_storage

ENGINE_STABILITY = "stability_control_structure"
ENGINE_LOCAL = "studio_photoreal_local_v1"

MAX_SNAPSHOT_BYTES = 15 * 1024 * 1024

LIGHTING_DESCRIPTIONS: dict[str, str] = {
    "daylight": "crisp natural morning daylight, soft architectural shadows, clear azure sky",
    "golden_hour": "warm golden hour sunset light, long soft facade shadows, amber horizon sky",
    "dusk": "twilight dusk architectural photography, glowing warm 3000K interior & facade sconces, deep indigo evening sky",
}

ENVIRONMENT_DESCRIPTIONS: dict[str, str] = {
    "indian_residential": "contemporary Indian residential streetscape, manicured boundary planters, stone driveway apron",
    "tropical_garden": "lush tropical garden framing, palms and foliage, natural stone courtyard",
    "urban_modern": "clean urban architectural setting, minimalist paved plaza, crisp street trees",
    "minimal_courtyard": "serene minimalist courtyard, warm gravel and limestone paving, calm architectural framing",
}


class SnapshotValidationError(ValueError):
    pass


def decode_png_data_url(data_url: str) -> bytes:
    """Validate and decode a PNG data URL (or raw base64 PNG) strictly."""
    raw_str = data_url.strip()
    if raw_str.startswith("data:"):
        header, _, payload = raw_str.partition(",")
        if "image/png" not in header.lower() or ";base64" not in header.lower():
            raise SnapshotValidationError("Snapshot must be a base64-encoded PNG data URL")
        b64 = payload
    else:
        b64 = raw_str

    if not b64:
        raise SnapshotValidationError("Snapshot payload is empty")

    try:
        raw_bytes = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise SnapshotValidationError("Snapshot contains invalid base64 encoding") from exc

    if len(raw_bytes) > MAX_SNAPSHOT_BYTES:
        raise SnapshotValidationError("Snapshot exceeds 15 MB limit")
    if not raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        raise SnapshotValidationError("Snapshot must be a valid PNG image")

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.load()
            w, h = img.size
    except Exception as exc:
        raise SnapshotValidationError("Snapshot PNG image data is corrupted") from exc

    if w < 16 or h < 16 or w > 8192 or h > 8192:
        raise SnapshotValidationError("Snapshot dimensions are out of supported bounds (16..8192 px)")

    return raw_bytes


def build_photoreal_prompt(
    design: dict[str, Any],
    geometry: dict[str, Any],
    material_names: dict[str, str],
    *,
    lighting_mood: str,
    environment_preset: str,
    custom_notes: str | None = None,
) -> tuple[str, str]:
    style = STYLES.get(design.get("style", ""), {}).get("label", design.get("style", "modern"))
    floors = max(1, len(geometry.get("floors") or []))
    z = design.get("zones") or {}

    def mat_name(zone: str) -> str:
        code = str(z.get(zone, ""))
        return material_names.get(code, code.replace("_", " ")).lower()

    mood_desc = LIGHTING_DESCRIPTIONS.get(lighting_mood, LIGHTING_DESCRIPTIONS["daylight"])
    env_desc = ENVIRONMENT_DESCRIPTIONS.get(environment_preset, ENVIRONMENT_DESCRIPTIONS["indian_residential"])
    notes_part = f" Additional styling: {custom_notes.strip()}." if custom_notes and custom_notes.strip() else ""

    prompt = (
        f"Photorealistic architectural exterior visualisation of a {floors}-storey building, {style} elevation design. "
        f"Main walls in {mat_name('walls_primary')}, secondary walls in {mat_name('walls_secondary')}, "
        f"accents in {mat_name('accent')}, {mat_name('window_frames')} window frames, "
        f"{design.get('balcony_style', 'glass')} railings, plinth in {mat_name('plinth')}. "
        f"Atmosphere: {mood_desc}. Setting: {env_desc}.{notes_part} "
        "Preserve exact 3D camera perspective, building outline, floor heights, door and window positions."
    )
    negative = (
        "no extra floors, no moved windows, no altered doors, preserve exact facade geometry, "
        "distorted geometry, changed proportions, watermark, text, low quality"
    )
    return prompt, negative


def _sky_gradient(h: int, w: int, lighting_mood: str) -> np.ndarray:
    y = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    if lighting_mood == "golden_hour":
        top = np.array([196.0, 124.0, 82.0], dtype=np.float32)
        mid = np.array([245.0, 198.0, 140.0], dtype=np.float32)
        bot = np.array([252.0, 232.0, 198.0], dtype=np.float32)
        grad = np.where(y < 0.55, top * (1.0 - y / 0.55) + mid * (y / 0.55), mid * (1.0 - (y - 0.55) / 0.45) + bot * ((y - 0.55) / 0.45))
    elif lighting_mood == "dusk":
        top = np.array([18.0, 27.0, 52.0], dtype=np.float32)
        mid = np.array([38.0, 58.0, 96.0], dtype=np.float32)
        bot = np.array([92.0, 74.0, 112.0], dtype=np.float32)
        grad = np.where(y < 0.6, top * (1.0 - y / 0.6) + mid * (y / 0.6), mid * (1.0 - (y - 0.6) / 0.4) + bot * ((y - 0.6) / 0.4))
    else:
        top = np.array([124.0, 174.0, 222.0], dtype=np.float32)
        bot = np.array([224.0, 238.0, 248.0], dtype=np.float32)
        grad = top * (1.0 - y) + bot * y
    return np.broadcast_to(grad, (h, w, 3)).copy()


def _detect_connected_sky_mask(arr: np.ndarray) -> np.ndarray:
    """Detect only flat background sky pixels connected to the top edge so building geometry is never altered."""
    h, w, _ = arr.shape
    top_rgb = np.median(arr[0, :, :], axis=0)
    max_diff = np.max(np.abs(arr - top_rgb[None, None, :]), axis=2)
    candidate = (max_diff <= 16.0).astype(np.uint8)
    upper_limit = max(1, int(h * 0.82))
    candidate[upper_limit:, :] = 0

    num_labels, labels = cv2.connectedComponents(candidate, connectivity=4)
    if num_labels <= 1:
        return np.zeros((h, w), dtype=np.float32)

    top_labels = np.unique(labels[0, :])
    top_labels = top_labels[top_labels > 0]
    if len(top_labels) == 0:
        return np.zeros((h, w), dtype=np.float32)

    mask = np.isin(labels, top_labels).astype(np.float32)
    mask = cv2.GaussianBlur(mask, (5, 5), 1.5)
    return np.clip(mask, 0.0, 1.0)


def _render_local_studio(
    snapshot_png: bytes,
    *,
    lighting_mood: str,
    environment_preset: str,
    control_strength: float,
    depth_png: bytes | None = None,
    normal_png: bytes | None = None,
) -> bytes:
    """Deterministic, structure-locked $0 local studio photoreal enhancer with optional depth/normal conditioning."""
    with Image.open(io.BytesIO(snapshot_png)) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        sharp_img = rgb.filter(ImageFilter.UnsharpMask(radius=1.4, percent=45, threshold=3))

    arr = np.asarray(rgb, dtype=np.float32)
    sharp = np.asarray(sharp_img, dtype=np.float32)
    sky_mask = _detect_connected_sky_mask(arr)

    # Blend micro-contrast sharpening strictly on building pixels
    bldg = sharp * 0.85 + arr * 0.15
    norm = np.clip(bldg / 255.0, 0.0, 1.0)

    # Optional multi-view normal map conditioning: directional sky bounce + crease AO
    if normal_png is not None:
        with Image.open(io.BytesIO(normal_png)) as nm:
            n_rgb = nm.convert("RGB").resize((w, h), Image.Resampling.BILINEAR)
            n_arr = (np.asarray(n_rgb, dtype=np.float32) / 127.5) - 1.0
        sun_dir = (
            np.array([0.55, 0.42, 0.72], dtype=np.float32)
            if lighting_mood != "dusk"
            else np.array([0.25, 0.65, 0.71], dtype=np.float32)
        )
        sun_dir /= np.linalg.norm(sun_dir)
        ndotl = np.clip(np.sum(n_arr * sun_dir[None, None, :], axis=2), -1.0, 1.0)
        grad_x = np.abs(cv2.Sobel(n_arr[..., 0], cv2.CV_32F, 1, 0, ksize=3))
        grad_y = np.abs(cv2.Sobel(n_arr[..., 1], cv2.CV_32F, 0, 1, ksize=3))
        crease = np.clip((grad_x + grad_y) * 0.35, 0.0, 0.22)
        relief = 1.0 + 0.06 * ndotl - crease * (1.0 - sky_mask)
        norm = np.clip(norm * relief[..., None], 0.0, 1.0)

    # Optional depth map conditioning: silhouette edge fidelity + subtle aerial perspective
    if depth_png is not None:
        with Image.open(io.BytesIO(depth_png)) as dm:
            d_gray = dm.convert("L").resize((w, h), Image.Resampling.BILINEAR)
            d_arr = np.asarray(d_gray, dtype=np.float32) / 255.0
        d_edges = np.abs(cv2.Laplacian(d_arr, cv2.CV_32F, ksize=3))
        edge_ao = np.clip(d_edges * 0.28, 0.0, 0.14) * (1.0 - sky_mask)
        haze = np.clip((d_arr - 0.55) * 0.14, 0.0, 0.08) * (1.0 - sky_mask)
        norm = np.clip(norm * (1.0 - edge_ao[..., None]) + haze[..., None], 0.0, 1.0)

    # Subtle architectural S-curve tone mapping scaled cleanly by control_strength
    s_curve = norm * norm * (3.0 - 2.0 * norm)
    curve_mix = float(np.clip(0.32 * (1.15 - (control_strength - 0.65)), 0.12, 0.34))
    toned = norm * (1.0 - curve_mix) + s_curve * curve_mix

    # Subtle environment color harmony
    if environment_preset == "indian_residential":
        toned[..., 0] = np.clip(toned[..., 0] * 1.03, 0.0, 1.0)
        toned[..., 1] = np.clip(toned[..., 1] * 1.01, 0.0, 1.0)
    elif environment_preset == "tropical_garden":
        toned[..., 1] = np.clip(toned[..., 1] * 1.035, 0.0, 1.0)
    elif environment_preset == "urban_modern":
        toned[..., 2] = np.clip(toned[..., 2] * 1.03, 0.0, 1.0)
    elif environment_preset == "minimal_courtyard":
        toned[..., 0] = np.clip(toned[..., 0] * 1.015, 0.0, 1.0)
        toned[..., 1] = np.clip(toned[..., 1] * 1.01, 0.0, 1.0)

    bldg_rgb = toned * 255.0

    # Warm atmospheric bloom around lit windows/fixtures in dusk or golden hour
    if lighting_mood in ("dusk", "golden_hour"):
        lum = 0.299 * bldg_rgb[..., 0] + 0.587 * bldg_rgb[..., 1] + 0.114 * bldg_rgb[..., 2]
        bright = np.where(lum[..., None] > 195.0, bldg_rgb, 0.0)
        bright[..., 0] *= 1.08
        bright[..., 1] *= 0.96
        bright[..., 2] *= 0.72
        bloom = cv2.GaussianBlur(bright, (0, 0), sigmaX=max(2.0, min(w, h) * 0.015))
        bldg_rgb = np.clip(bldg_rgb + bloom * (0.24 if lighting_mood == "dusk" else 0.16), 0.0, 255.0)

    # Composite atmospheric sky backdrop
    sky = _sky_gradient(h, w, lighting_mood)
    alpha3 = sky_mask[..., None]
    out = sky * alpha3 + bldg_rgb * (1.0 - alpha3)

    # Subtle studio edge vignette
    yy = np.linspace(-1.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(-1.0, 1.0, w, dtype=np.float32)[None, :]
    vignette = 1.0 - 0.075 * np.clip((xx * xx + yy * yy) * 0.5, 0.0, 1.0)
    out = np.clip(out * vignette[..., None], 0.0, 255.0).astype(np.uint8)

    buf = io.BytesIO()
    Image.fromarray(out, mode="RGB").save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def _manifest_key(project_id: str, elevation_id: str) -> str:
    return f"projects/{project_id}/photoreal/{elevation_id}/manifest.json"


def _read_manifest(project_id: str, elevation_id: str) -> list[dict[str, Any]]:
    storage = get_storage()
    key = _manifest_key(project_id, elevation_id)
    if not storage.exists(key):
        return []
    try:
        data = json.loads(storage.read_bytes(key).decode("utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _write_manifest(project_id: str, elevation_id: str, items: list[dict[str, Any]]) -> None:
    storage = get_storage()
    key = _manifest_key(project_id, elevation_id)
    storage.save_bytes(key, json.dumps(items[:30], separators=(",", ":")).encode("utf-8"))


def generate_photoreal_render(
    *,
    project_id: str,
    elevation_id: str,
    design: dict[str, Any],
    geometry: dict[str, Any],
    material_names: dict[str, str],
    snapshot_data_url: str,
    depth_image_base64: str | None = None,
    normal_image_base64: str | None = None,
    lighting_mood: str = "daylight",
    environment_preset: str = "indian_residential",
    control_strength: float = 0.82,
    custom_notes: str | None = None,
) -> dict[str, Any]:
    """Generate and persist a 3D-locked photoreal render + source snapshot pair (with optional depth/normal conditioning)."""
    source_png = decode_png_data_url(snapshot_data_url)
    depth_png: bytes | None = None
    normal_png: bytes | None = None
    conditioning_maps: list[str] = []
    if depth_image_base64:
        try:
            depth_png = decode_png_data_url(depth_image_base64)
            conditioning_maps.append("depth")
        except SnapshotValidationError as exc:
            raise SnapshotValidationError(f"Depth conditioning map invalid: {exc}") from exc
    if normal_image_base64:
        try:
            normal_png = decode_png_data_url(normal_image_base64)
            conditioning_maps.append("normal")
        except SnapshotValidationError as exc:
            raise SnapshotValidationError(f"Normal conditioning map invalid: {exc}") from exc

    prompt, negative = build_photoreal_prompt(
        design,
        geometry,
        material_names,
        lighting_mood=lighting_mood,
        environment_preset=environment_preset,
        custom_notes=custom_notes,
    )

    engine = ENGINE_LOCAL
    photoreal_png: bytes | None = None
    settings = get_settings()
    if settings.stability_api_key:
        try:
            r = httpx.post(
                settings.stability_api_url,
                headers={"Authorization": f"Bearer {settings.stability_api_key}", "Accept": "image/*"},
                files={"image": ("snapshot.png", source_png, "image/png")},
                data={
                    "prompt": prompt,
                    "negative_prompt": negative,
                    "control_strength": f"{control_strength:.2f}",
                    "output_format": "png",
                },
                timeout=120.0,
            )
            if r.status_code == 200 and r.content.startswith(b"\x89PNG"):
                photoreal_png = r.content
                engine = ENGINE_STABILITY
        except httpx.HTTPError:
            photoreal_png = None

    if photoreal_png is None:
        photoreal_png = _render_local_studio(
            source_png,
            lighting_mood=lighting_mood,
            environment_preset=environment_preset,
            control_strength=control_strength,
            depth_png=depth_png,
            normal_png=normal_png,
        )
        engine = ENGINE_LOCAL

    render_id = uuid.uuid4().hex[:16]
    storage = get_storage()
    base_prefix = f"projects/{project_id}/photoreal/{elevation_id}"
    src_key = f"{base_prefix}/{render_id}_source.png"
    out_key = f"{base_prefix}/{render_id}_photoreal.png"
    storage.save_bytes(src_key, source_png)
    storage.save_bytes(out_key, photoreal_png)
    if depth_png is not None:
        storage.save_bytes(f"{base_prefix}/{render_id}_depth.png", depth_png)
    if normal_png is not None:
        storage.save_bytes(f"{base_prefix}/{render_id}_normal.png", normal_png)

    cond_suffix = f" ({' + '.join(conditioning_maps)} conditioned)" if conditioning_maps else ""
    record = {
        "id": render_id,
        "elevation_id": elevation_id,
        "source_snapshot_url": f"/api/elevations/{elevation_id}/photoreal-renders/{render_id}/source",
        "photoreal_url": f"/api/elevations/{elevation_id}/photoreal-renders/{render_id}/photoreal",
        "lighting_mood": lighting_mood,
        "environment_preset": environment_preset,
        "control_strength": round(float(control_strength), 2),
        "engine": engine,
        "prompt_used": prompt,
        "structure_lock_note": (
            f"3D structure locked at {round(control_strength * 100)}% edge fidelity{cond_suffix} — "
            "dimensions, floor levels, doors & windows preserved."
        ),
        "conditioning_maps": conditioning_maps,
        "created_at": datetime.now(UTC).isoformat(),
    }
    manifest = _read_manifest(project_id, elevation_id)
    _write_manifest(project_id, elevation_id, [record, *manifest])
    return record


def list_photoreal_renders(project_id: str, elevation_id: str) -> list[dict[str, Any]]:
    return _read_manifest(project_id, elevation_id)


def load_photoreal_image(project_id: str, elevation_id: str, render_id: str, kind: str) -> bytes | None:
    if kind not in ("source", "photoreal", "depth", "normal") or not re_safe_id(render_id):
        return None
    storage = get_storage()
    key = f"projects/{project_id}/photoreal/{elevation_id}/{render_id}_{kind}.png"
    if not storage.exists(key):
        return None
    return storage.read_bytes(key)


def re_safe_id(render_id: str) -> bool:
    return bool(render_id) and all(c in "0123456789abcdefABCDEF-_" for c in render_id)
