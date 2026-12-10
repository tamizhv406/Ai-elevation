"""Optional photoreal concept rendering through an external image-generation API.

Geometry-aware approach: the client renders the *actual* parametric 3D model (front view) to a PNG; that
snapshot is sent to a structure-conditioned image-to-image endpoint (Stability AI "Control: Structure"),
which keeps the input's edges/massing while restyling surfaces. The output is labelled as a
*concept preview* — it is an image, not an editable or construction-ready model.

If STABILITY_API_KEY is not set the feature reports itself as unavailable; no placeholder image is faked.
"""
from __future__ import annotations

import httpx

from app.core.config import get_settings
from app.services.elevation_engine import STYLES


class ProviderUnavailable(RuntimeError):
    pass


class ProviderError(RuntimeError):
    pass


def provider_status() -> dict:
    s = get_settings()
    if s.stability_api_key:
        return {"available": True, "provider": "stability-structure-control"}
    return {"available": False, "provider": None,
            "reason": "AI concept rendering is not configured (set STABILITY_API_KEY on the server)."}


def build_prompt(design: dict, geometry: dict, material_names: dict[str, str]) -> tuple[str, str]:
    style = STYLES.get(design.get("style", ""), {}).get("label", design.get("style", "modern"))
    floors = len(geometry.get("floors", []))
    z = design.get("zones", {})

    def n(zone):
        return material_names.get(z.get(zone, ""), z.get(zone, "")).lower()

    prompt = (
        f"Photorealistic architectural exterior visualisation of a {floors}-storey building, {style} elevation design. "
        f"Main walls in {n('walls_primary')}, ground-floor walls in {n('walls_secondary')}, accents in {n('accent')}, "
        f"{n('window_frames')} window frames, {design.get('balcony_style', 'glass')} balcony railings, plinth in {n('plinth')}. "
        "Keep the exact building outline, floor levels, window and door positions from the input image. "
        "Soft daylight, clear sky, eye-level camera, high detail, professional architectural photography."
    )
    negative = ("extra floors, additional windows, moved doors, changed proportions, distorted geometry, text, watermark, "
                "people, cars blocking the facade, low quality")
    return prompt, negative


def render_concept(snapshot_png: bytes, prompt: str, negative: str, timeout: float = 120.0) -> bytes:
    s = get_settings()
    if not s.stability_api_key:
        raise ProviderUnavailable(provider_status()["reason"])
    try:
        r = httpx.post(
            s.stability_api_url,
            headers={"Authorization": f"Bearer {s.stability_api_key}", "Accept": "image/*"},
            files={"image": ("snapshot.png", snapshot_png, "image/png")},
            data={"prompt": prompt, "negative_prompt": negative, "control_strength": "0.85", "output_format": "png"},
            timeout=timeout,
        )
    except httpx.HTTPError as e:
        raise ProviderError(f"Could not reach the image provider: {e.__class__.__name__}") from e
    if r.status_code != 200:
        msg = r.text[:300] if r.headers.get("content-type", "").startswith(("application/json", "text/")) else ""
        raise ProviderError(f"Image provider returned HTTP {r.status_code}. {msg}".strip())
    if not r.content.startswith(b"\x89PNG"):
        raise ProviderError("Image provider returned an unexpected response format")
    return r.content
