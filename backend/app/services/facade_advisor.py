"""Smart Indian-Climate & Architectural Facade Advisor ($0 offline deterministic).

Evaluates solar exposure and rain protection for Indian climate zones and facade
orientations, facade element balance / clutter, exterior dusk readiness, and catalog
material cost tiers — returning KPI scores and actionable Copilot quick-fix prompts.
"""
from __future__ import annotations

from typing import Any

from app.schemas.geometry import ElevationDesign, StructureGeometry
from app.services.catalog import MATERIALS
from app.services.elevation_engine import analyze_facade_constraints

_CATALOG_TIERS: dict[str, tuple[str, str]] = {
    row[0]: (str(row[9]), str(row[3])) for row in MATERIALS
}

SHADING_TYPES = {
    "sloped_chajja",
    "canopy",
    "vertical_fins",
    "horizontal_louvers",
    "jaali_screen",
    "cnc_screen",
    "pergola",
}

SOLAR_GLASS_CODES = {"glass_tinted_grey", "glass_reflective_blue", "glass_frosted"}

TIER_POINTS = {"budget": 1.0, "standard": 2.0, "premium": 2.6, "luxury": 3.5}

HIGH_HEAT_FACINGS = {"West", "South-West", "South", "North-West"}
MODERATE_HEAT_FACINGS = {"East", "South-East"}

CLIMATE_LABELS = {
    "hot_humid": "Hot & Humid",
    "hot_dry": "Hot & Dry",
    "composite": "Composite",
    "moderate": "Moderate",
}


def _clamp_score(v: float) -> int:
    return max(0, min(100, int(round(v))))


def run_facade_advisor(
    geometry: dict[str, Any],
    current_design: dict[str, Any],
    *,
    facing_direction: str = "East",
    climate_zone: str = "hot_humid",
    material_tiers: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Audit an ElevationDesign for Indian solar orientation, visual balance & material tier."""
    g = StructureGeometry.model_validate(geometry)
    design = ElevationDesign.model_validate(current_design).model_dump()

    constraints = analyze_facade_constraints(g)
    top_h = max(3.0, float(constraints.get("built_top_h") or 3.2))
    front_len = max(2.0, g.facade_length("front"))
    front_area = front_len * top_h

    front_windows = [o for o in g.openings if o.facade == "front" and o.type == "window"]
    win_area = sum(float(o.width) * float(o.height) for o in front_windows)
    wwr = win_area / max(1.0, front_area)

    elements = [e for e in (design.get("elements") or []) if e.get("visible", True) is not False]
    front_els = [e for e in elements if e.get("facade") == "front"]
    shading_els = [e for e in front_els if e.get("type") in SHADING_TYPES]
    has_chajja = any(e.get("type") in ("sloped_chajja", "canopy") for e in front_els)
    has_louvers_or_fins = any(e.get("type") in ("vertical_fins", "horizontal_louvers", "jaali_screen", "cnc_screen") for e in front_els)
    has_pergola = any(e.get("type") == "pergola" for e in front_els)

    roof_ov = design.get("roof_override") or {}
    overhang_m = float(roof_ov.get("overhang_m") if roof_ov.get("overhang_m") is not None else (g.roof.overhang or 0.0))
    has_deep_overhang = overhang_m >= 0.45

    zones = design.get("zones") or {}
    glass_code = zones.get("glass", "glass_clear")
    has_solar_glass = glass_code in SOLAR_GLASS_CODES

    recommendations: list[dict[str, Any]] = []

    # 1. Sun Shading & Monsoon Exposure Audit
    is_high_sun = facing_direction in HIGH_HEAT_FACINGS
    is_harsh_climate = climate_zone in ("hot_dry", "hot_humid", "composite")

    base_sun = 76.0 if not is_high_sun else (42.0 if is_harsh_climate else 54.0)
    if is_high_sun and wwr >= 0.16:
        base_sun -= 8.0
    if climate_zone == "hot_dry" and facing_direction in ("West", "South-West"):
        base_sun -= 6.0

    shading_bonus = 0.0
    if shading_els:
        shading_bonus += min(28.0, 14.0 + 7.0 * (len(shading_els) - 1))
    if has_chajja:
        shading_bonus += 8.0
    if has_louvers_or_fins:
        shading_bonus += 10.0
    if has_pergola:
        shading_bonus += 6.0
    if has_deep_overhang:
        shading_bonus += 10.0
    if has_solar_glass:
        shading_bonus += 8.0

    sun_shading_score = _clamp_score(base_sun + shading_bonus)

    climate_label = CLIMATE_LABELS.get(climate_zone, climate_zone.replace("_", " ").title())
    if is_high_sun and len(shading_els) == 0 and not has_deep_overhang:
        recommendations.append({
            "id": "solar_shading_warning",
            "severity": "warning",
            "title": f"High solar gain on {facing_direction} facade",
            "reason": (
                f"{facing_direction}-facing glazing receives intense afternoon heat in {climate_label} climates "
                f"without projecting chajjas, louvers, or a ≥0.45 m overhang."
            ),
            "quick_fix_prompt": (
                f"Add sloped chajja hoods, teak vertical fins and tinted glass on front facade for {facing_direction} sun"
            ),
        })
    elif is_high_sun and (not has_louvers_or_fins or not has_solar_glass):
        missing = "vertical fins / jaali" if not has_louvers_or_fins else "solar-control tinted glass"
        recommendations.append({
            "id": "solar_upgrade_tip",
            "severity": "tip",
            "title": f"Boost {facing_direction} solar control with {missing}",
            "reason": (
                f"Adding {missing} on a {facing_direction} elevation further cuts direct glare while keeping daylighting balanced."
            ),
            "quick_fix_prompt": (
                "Add teak vertical fins and tinted glass on front facade"
                if not has_louvers_or_fins
                else "Update facade glazing to solar tinted glass"
            ),
        })

    if climate_zone == "hot_humid" and not has_chajja and not has_deep_overhang:
        recommendations.append({
            "id": "monsoon_drip_warning",
            "severity": "warning",
            "title": "Add monsoon rain-drip chajjas & roof overhang",
            "reason": (
                "Hot & Humid coastal and Kerala zones benefit from sloped chajja hoods or a pitched overhang (≥0.45 m) "
                "to prevent driving rain seepage at window sills."
            ),
            "quick_fix_prompt": "Add sloped chajja hoods and pitched gable roof overhang on front facade",
        })

    # 2. Visual Balance, Contrast & Dusk Lighting Audit
    balance = 72.0
    front_coverage = sum(float(e.get("width", 0.0)) * float(e.get("height", 0.0)) for e in front_els) / max(1.0, front_area)

    if len(front_els) == 0:
        balance -= 18.0
        recommendations.append({
            "id": "visual_bare_tip",
            "severity": "tip",
            "title": "Front elevation lacks depth & focal hierarchy",
            "reason": "No architectural elements are currently placed on the front facade; adding a framed entry or accent pier creates strong street presence.",
            "quick_fix_prompt": "Add entry canopy, box frame and feature cladding panel on front facade",
        })
    elif len(front_els) > 7 or front_coverage > 0.72:
        balance -= 16.0
        recommendations.append({
            "id": "visual_clutter_warning",
            "severity": "warning",
            "title": "Front facade is visually crowded",
            "reason": f"{len(front_els)} elements cover {int(round(front_coverage * 100))}% of the front elevation, risking heavy visual clutter.",
            "quick_fix_prompt": "Clear front and apply minimalist white stucco with subtle teak wood accent",
        })
    else:
        balance += 14.0 if 2 <= len(front_els) <= 5 else 8.0

    # Parapet & base contrast check
    parapet_style = (design.get("parapet_config") or {}).get("style") or "solid"
    if zones.get("walls_primary") != zones.get("parapet") or parapet_style != "solid":
        balance += 6.0
    else:
        recommendations.append({
            "id": "parapet_articulation_tip",
            "severity": "info",
            "title": "Articulate parapet skyline",
            "reason": "Switching from a flush solid parapet to a glass railing or louvered parapet creates a lighter upper silhouette.",
            "quick_fix_prompt": "Switch terrace parapet to architectural glass railing",
        })

    # Lighting readiness
    has_lights = any(e.get("type") in ("wall_sconce", "exterior_light") for e in front_els)
    lighting = design.get("lighting") or {}
    if has_lights or lighting.get("facade_uplights") or lighting.get("cove_lighting"):
        balance += 6.0
    else:
        balance -= 4.0
        recommendations.append({
            "id": "dusk_lighting_tip",
            "severity": "tip",
            "title": "Add evening architectural sconce lighting",
            "reason": "Warm 2700K wall sconces or uplights highlight material textures at dusk without crowding daytime geometry.",
            "quick_fix_prompt": "Add warm dusk wall sconce lights and facade uplights on front",
        })

    visual_balance_score = _clamp_score(balance)

    # 3. Finish Tier Evaluation from catalog.py cost_tier + design.budget
    tier_lookup = dict(_CATALOG_TIERS)
    scores: list[float] = []
    for zk in ("walls_primary", "walls_secondary", "accent", "window_frames", "plinth", "roof"):
        code = zones.get(zk, "")
        ct = (material_tiers or {}).get(code) or (tier_lookup.get(code, ("standard", ""))[0])
        scores.append(TIER_POINTS.get(ct, 2.0))
    avg_mat = sum(scores) / max(1, len(scores))
    budget_val = str(design.get("budget") or "standard")
    if budget_val == "luxury" or avg_mat >= 2.75:
        finish_tier = "Luxury"
    elif budget_val == "budget" and avg_mat <= 1.85:
        finish_tier = "Economy"
    elif avg_mat < 1.55:
        finish_tier = "Economy"
    else:
        finish_tier = "Standard"

    # Sort recommendations cleanly: warning -> tip -> info
    severity_rank = {"warning": 0, "tip": 1, "info": 2}
    recommendations.sort(key=lambda r: severity_rank.get(r["severity"], 9))

    if not recommendations:
        recommendations.append({
            "id": "well_balanced_info",
            "severity": "info",
            "title": f"Well-suited for {facing_direction} ({climate_label})",
            "reason": "Solar shading, facade proportion, and exterior material finishes are harmoniously balanced.",
            "quick_fix_prompt": None,
        })

    warn_count = sum(1 for r in recommendations if r["severity"] == "warning")
    if warn_count > 0:
        summary = (
            f"{facing_direction} facade in {climate_label} climate has {warn_count} priority advisory note"
            f"{'s' if warn_count != 1 else ''} (Sun Shading {sun_shading_score}/100)."
        )
    else:
        summary = (
            f"{facing_direction} facade is well-adapted for {climate_label} conditions "
            f"(Sun Shading {sun_shading_score}/100, Visual Balance {visual_balance_score}/100)."
        )

    return {
        "sun_shading_score": sun_shading_score,
        "visual_balance_score": visual_balance_score,
        "finish_tier": finish_tier,
        "summary": summary,
        "recommendations": recommendations,
    }
