from __future__ import annotations

import copy

import pytest

from app.services import structure as svc
from app.services.catalog import MATERIALS
from app.services.elevation_engine import (
    DESIGN_RECIPE_CATALOG,
    STYLES,
    DesignViolation,
    design_fingerprint,
    generate_batch,
    generate_design,
    generate_recipe,
    opening_rects,
    verify_design,
)

KNOWN = {m[0] for m in MATERIALS}


def geometry(floors=2, width=9.0, depth=12.0, with_openings=True, roof="flat"):
    g = {"units": "m", "width": width, "depth": depth, "plinth_height": 0.45,
         "floors": [{"index": i, "height": 3.1, "label": ""} for i in range(floors)],
         "roof": {"type": roof, "pitch_deg": 25, "overhang": 0.3, "parapet_height": 1.0},
         "openings": [], "balconies": [], "staircase": None,
         "provenance": {"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"}}
    if with_openings:
        g["openings"] = svc.suggest_openings(g)
    return g


@pytest.mark.parametrize("style", list(STYLES))
@pytest.mark.parametrize("floors,roof", [(1, "flat"), (2, "flat"), (3, "gable"), (5, "flat")])
def test_every_style_respects_structure(style, floors, roof):
    g = geometry(floors=floors, roof=roof)
    before = copy.deepcopy(g)
    for seed in range(3):
        d = generate_design(g, style, seed=seed)
        verify_design(d, g, KNOWN)  # raises on violation / unknown material
        assert d["style"] == style
    assert g == before, "the engine must never mutate structure geometry"


def test_no_opaque_element_covers_openings():
    g = geometry(floors=3)
    for d in generate_batch(g, list(STYLES), 16):
        for el in d["elements"]:
            if el["type"] in ("cladding_panel", "pilaster", "band"):
                from app.schemas.geometry import StructureGeometry
                from app.services.elevation_engine import Rect

                r = Rect(el["x"], el["width"], el["y"], el["height"])
                assert not any(r.overlaps(o) for o in opening_rects(StructureGeometry.model_validate(g), el["facade"]))


def test_deterministic_and_distinct():
    g = geometry()
    assert generate_design(g, "modern", seed=1) == generate_design(g, "modern", seed=1)
    batch = generate_batch(g, ["modern"], 3)
    assert len(batch) == 3
    assert len({str(d["zones"]) + str(d["elements"]) for d in batch}) == 3


def test_recipe_catalog_has_512_visually_unique_verified_designs():
    g = geometry(floors=2, width=10.0, depth=12.0)
    assert len(DESIGN_RECIPE_CATALOG) >= 500
    assert len({recipe.id for recipe in DESIGN_RECIPE_CATALOG}) == len(DESIGN_RECIPE_CATALOG)

    designs = [generate_recipe(g, recipe) for recipe in DESIGN_RECIPE_CATALOG]
    assert len({design_fingerprint(design) for design in designs}) == len(DESIGN_RECIPE_CATALOG)
    for design in designs:
        verify_design(design, g, KNOWN)


def test_generation_never_repeats_saved_designs_or_pads_with_similar_options():
    g = geometry()
    first = generate_batch(g, ["modern"], 6)
    first_fingerprints = {design_fingerprint(design) for design in first}
    second = generate_batch(g, ["modern"], 6, excluded_fingerprints=first_fingerprints)
    assert first_fingerprints.isdisjoint({design_fingerprint(design) for design in second})

    oversized = generate_batch(g, ["modern"], 500)
    signatures = [design_fingerprint(design) for design in oversized]
    assert len(signatures) < 500
    assert len(signatures) == len(set(signatures))


def test_recipe_catalog_summary_endpoint_is_authenticated(client):
    from tests.conftest import register_designer

    assert client.get("/api/elevations/recipe-catalog").status_code == 401
    headers, _ = register_designer(client, "Recipe Catalog Designer")
    response = client.get("/api/elevations/recipe-catalog", headers=headers)
    assert response.status_code == 200
    assert response.json()["total"] == len(DESIGN_RECIPE_CATALOG)


def test_generation_jobs_exclude_designs_saved_by_earlier_batches(client):
    from tests.conftest import register_designer, run_jobs

    headers, _ = register_designer(client, "Unique Batch Designer")
    project = client.post(
        "/api/projects",
        headers=headers,
        json={"name": "Unique Batch House", "floors": 1, "building_width": 8, "building_depth": 10},
    ).json()
    draft = client.post(f"/api/projects/{project['id']}/structure/from-project", headers=headers).json()
    geometry = copy.deepcopy(draft["geometry"])
    geometry["provenance"]["floor_height"] = "user_confirmed"
    structure = client.post(
        f"/api/projects/{project['id']}/structure/versions",
        headers=headers,
        json={"geometry": geometry, "confirm": True},
    ).json()

    generated_ids = []
    for _ in range(2):
        queued = client.post(
            f"/api/projects/{project['id']}/elevations/generate",
            headers=headers,
            json={"styles": ["modern"], "count": 1, "structure_version_id": structure["id"]},
        )
        assert queued.status_code == 202
        assert run_jobs() == 1
        job = client.get(f"/api/generation-jobs/{queued.json()['id']}", headers=headers).json()
        assert job["result"]["generated_count"] == 1
        assert job["result"]["shortfall"] == 0
        generated_ids.extend(job["result"]["elevation_ids"])

    designs = [
        client.get(f"/api/elevations/{elevation_id}", headers=headers).json()["elevation"]["current_version"]["design"]
        for elevation_id in generated_ids
    ]
    assert len({design_fingerprint(design) for design in designs}) == 2


def test_preferences_override_materials_and_treatment():
    g = geometry()
    d = generate_design(g, "modern", seed=0, preferences={"materials": {"walls_primary": "paint_sage"},
                                                          "facade_treatment": "minimal", "balcony_treatment": "metal"})
    assert d["zones"]["walls_primary"] == "paint_sage"
    assert d["balcony_style"] == "metal"
    assert all(e["type"] == "canopy" for e in d["elements"])  # only the entrance canopy remains


def test_verify_detects_violations():
    g = geometry()
    d = generate_design(g, "modern", seed=0)
    door = next(o for o in g["openings"] if o["type"] == "door")
    bad = copy.deepcopy(d)
    bad["elements"].append({"id": "x", "type": "cladding_panel", "facade": "front", "x": door["x"], "width": 1.0,
                            "y": 0.5, "height": 2.0, "depth": 0.1, "material": "paint_charcoal"})
    with pytest.raises(DesignViolation):
        verify_design(bad, g)
    bad2 = copy.deepcopy(d)
    bad2["elements"].append({"id": "y", "type": "band", "facade": "front", "x": 5, "width": 20, "y": 3, "height": 0.2,
                             "material": "paint_charcoal"})
    with pytest.raises(DesignViolation):
        verify_design(bad2, g)
    bad3 = copy.deepcopy(d)
    bad3["zones"]["walls_primary"] = "does_not_exist"
    with pytest.raises(DesignViolation):
        verify_design(bad3, g, KNOWN)


def test_elevation_preserves_porches_and_pillars():
    g = geometry(with_openings=False)
    g["porches"] = [{"id": "por1", "facade": "front", "x": 3.5, "width": 2.5, "depth": 1.8, "roof_type": "flat",
                     "pillar_count": 2, "has_steps": True, "provenance": "user_confirmed"}]
    g["pillars"] = [{"id": "pil1", "facade": "front", "floor": 1, "x": 1.0, "width": 0.35, "depth": 0.35, "offset": 0.2,
                     "style": "square", "provenance": "user_confirmed"}]
    d = generate_design(g, "modern", seed=0)
    verify_design(d, g, KNOWN)
    bad = copy.deepcopy(d)
    bad["elements"].append({"id": "bad_por", "type": "cladding_panel", "facade": "front", "x": 4.0, "width": 1.0,
                            "y": 0.5, "height": 2.5, "depth": 0.1, "material": "paint_charcoal"})
    with pytest.raises(DesignViolation, match="porch or pillar"):
        verify_design(bad, g, KNOWN)
    bad2 = copy.deepcopy(d)
    bad2["elements"].append({"id": "bad_pil", "type": "pilaster", "facade": "front", "x": 0.9, "width": 0.5,
                             "y": 3.6, "height": 2.5, "depth": 0.1, "material": "paint_charcoal"})
    with pytest.raises(DesignViolation, match="porch or pillar"):
        verify_design(bad2, g, KNOWN)


def test_all_styles_preserve_complex_structure():
    g = geometry(with_openings=True)
    g["porches"] = [{"id": "por1", "facade": "front", "x": 2.5, "width": 3.2, "depth": 1.8, "roof_type": "flat",
                     "pillar_count": 2, "has_steps": True, "provenance": "user_confirmed"}]
    g["pillars"] = [{"id": "pil1", "facade": "front", "floor": 0, "x": 0.4, "width": 0.35, "depth": 0.35, "offset": 0.25,
                     "style": "round", "provenance": "user_confirmed"}]
    g["staircase"] = {"position": "rear_left", "width": 1.2, "depth": 3.0, "external": False, "has_headroom": True,
                      "provenance": "user_confirmed"}
    for style in STYLES:
        for seed in range(3):
            d = generate_design(g, style, seed=seed)
            verify_design(d, g, KNOWN)


def test_structure_geometry_validation():
    from pydantic import ValidationError

    from app.schemas.geometry import StructureGeometry

    g = geometry()
    g["openings"].append({"id": "bad", "facade": "front", "floor": 0, "type": "window", "x": 8.5, "width": 2,
                          "sill": 0.9, "height": 1.2, "provenance": "inferred"})
    with pytest.raises(ValidationError):
        StructureGeometry.model_validate(g)


def test_provenance_priority_and_designer_edit():
    base = geometry(with_openings=False)
    base["provenance"] = {"width": "inferred", "depth": "inferred", "floor_height": "inferred"}
    assert set(svc.missing_requirements(base)) == {"Building front width", "Building depth", "Floor-to-floor height"}
    edited = copy.deepcopy(base)
    edited["width"] = 10.0  # changed -> confirmed
    edited["provenance"] = {"depth": "user_confirmed", "floor_height": "measured"}  # cannot claim 'measured'
    out = svc.apply_designer_edit(base, edited)
    assert out["provenance"]["width"] == "user_confirmed"
    assert out["provenance"]["depth"] == "user_confirmed"
    assert out["provenance"]["floor_height"] == "inferred"


def test_image_provider_prompt_and_mocked_responses(monkeypatch):
    import httpx

    from app.core.config import get_settings
    from app.services import image_provider as ip
    from tests.fixtures import png_bytes

    g = geometry()
    d = generate_design(g, "traditional_indian", seed=0)
    prompt, negative = ip.build_prompt(d, g, {"paint_ochre": "Warm Ochre"})
    assert "2-storey building" in prompt and "Traditional Indian" in prompt
    assert "moved doors" in negative

    # Unconfigured key -> ProviderUnavailable
    monkeypatch.setattr(get_settings(), "stability_api_key", None)
    assert ip.provider_status()["available"] is False
    with pytest.raises(ip.ProviderUnavailable):
        ip.render_concept(png_bytes(), prompt, negative)

    # Configured key + mocked HTTP responses (not live Stability AI)
    monkeypatch.setattr(get_settings(), "stability_api_key", "test-key-not-live")
    assert ip.provider_status() == {"available": True, "provider": "stability-structure-control"}

    class FakeResp:
        def __init__(self, code, content, ctype="image/png"):
            self.status_code = code
            self.content = content
            self.text = content.decode("utf-8", "ignore")
            self.headers = {"content-type": ctype}

    monkeypatch.setattr(httpx, "post", lambda *a, **kw: FakeResp(200, png_bytes()))
    assert ip.render_concept(png_bytes(), prompt, negative).startswith(b"\x89PNG")

    monkeypatch.setattr(httpx, "post", lambda *a, **kw: FakeResp(429, b'{"message":"rate limited"}', "application/json"))
    with pytest.raises(ip.ProviderError, match="HTTP 429"):
        ip.render_concept(png_bytes(), prompt, negative)

    monkeypatch.setattr(httpx, "post", lambda *a, **kw: FakeResp(200, b"not-a-png"))
    with pytest.raises(ip.ProviderError, match="unexpected response format"):
        ip.render_concept(png_bytes(), prompt, negative)

    def raise_net(*_a, **_kw):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(httpx, "post", raise_net)
    with pytest.raises(ip.ProviderError, match="ConnectError"):
        ip.render_concept(png_bytes(), prompt, negative)


def test_concept_render_job_failure_retry_and_storage(client, monkeypatch):
    import httpx

    from app.core.config import get_settings
    from tests.conftest import register_designer, run_jobs
    from tests.fixtures import png_bytes

    dh, _ = register_designer(client, "AI Job Designer")
    pid = client.post("/api/projects", headers=dh, json={"name": "Render Test", "floors": 2, "building_width": 9, "building_depth": 12}).json()["id"]
    st = client.post(f"/api/projects/{pid}/structure/from-project", headers=dh).json()
    g2 = dict(st["geometry"])
    g2["provenance"] = {**g2["provenance"], "floor_height": "user_confirmed"}
    client.post(f"/api/projects/{pid}/structure/versions", headers=dh, json={"geometry": g2, "confirm": True})

    gen = client.post(f"/api/projects/{pid}/elevations/generate", headers=dh, json={"styles": ["modern"], "count": 1}).json()
    assert gen["status"] == "queued"
    run_jobs()
    el = client.get(f"/api/projects/{pid}/elevations", headers=dh).json()[0]
    vid = el["current_version"]["id"]
    client.put(f"/api/elevation-versions/{vid}/snapshot", headers=dh, files={"file": ("s.png", png_bytes())})

    monkeypatch.setattr(get_settings(), "stability_api_key", "test-key-not-live")

    class FakeResp:
        def __init__(self, code, content):
            self.status_code = code
            self.content = content
            self.text = content.decode("utf-8", "ignore")
            self.headers = {"content-type": "application/json" if code != 200 else "image/png"}

    # First attempt fails -> job is failed and designer can retry it
    monkeypatch.setattr(httpx, "post", lambda *a, **kw: FakeResp(502, b'{"error":"upstream"}'))
    job = client.post(f"/api/elevation-versions/{vid}/concept-render", headers=dh).json()
    run_jobs()
    failed = client.get(f"/api/generation-jobs/{job['id']}", headers=dh).json()
    assert failed["status"] == "failed" and "HTTP 502" in failed["error"]

    # Retry succeeds and stores concept image privately
    monkeypatch.setattr(httpx, "post", lambda *a, **kw: FakeResp(200, png_bytes()))
    retried = client.post(f"/api/generation-jobs/{job['id']}/retry", headers=dh).json()
    assert retried["status"] == "queued"
    run_jobs()
    ok = client.get(f"/api/generation-jobs/{job['id']}", headers=dh).json()
    assert ok["status"] == "succeeded"
    assert client.get(f"/api/elevation-versions/{vid}/concept", headers=dh).content.startswith(b"\x89PNG")


def test_phase4_ten_styles_and_six_distinct_single_style_concepts():
    """All 10 Phase 4 styles work cleanly, and generating 6 Modern variations gives 6 unique architectural compositions."""
    expected_styles = {
        "modern", "contemporary", "minimalist", "luxury", "traditional_indian",
        "neo_classical", "industrial", "tropical", "scandinavian", "premium_duplex",
    }
    assert expected_styles <= set(STYLES)
    g = geometry(floors=2, width=6.096, depth=9.144)
    for st_key in expected_styles:
        d = generate_design(g, st_key, seed=0)
        verify_design(d, g, KNOWN)

    modern_six = generate_batch(g, ["modern"], 6)
    assert len(modern_six) == 6
    signatures = {
        (
            d["concept_title"],
            tuple(sorted(d["zones"].items())),
            tuple((e["type"], e["x"], e["material"]) for e in d["elements"]),
        )
        for d in modern_six
    }
    assert len(signatures) == 6


def test_phase4_six_concepts_duplicate_regenerate_schedule_and_pdf(client):
    """End-to-end Phase 4: generate 6 variations, edit per-facade materials/elements, duplicate, regenerate, compare, export."""
    from tests.conftest import register_designer, run_jobs

    dh, _ = register_designer(client, "Phase4 Architect")
    pid = client.post("/api/projects", headers=dh, json={"name": "Phase4 Studio", "floors": 2, "building_width": 6.1, "building_depth": 9.14}).json()["id"]
    st = client.post(f"/api/projects/{pid}/structure/from-project", headers=dh).json()
    g2 = dict(st["geometry"])
    g2["provenance"] = {**g2["provenance"], "floor_height": "user_confirmed"}
    sv = client.post(f"/api/projects/{pid}/structure/versions", headers=dh, json={"geometry": g2, "confirm": True}).json()

    gen = client.post(f"/api/projects/{pid}/elevations/generate", headers=dh, json={"styles": ["modern"], "count": 6})
    assert gen.status_code == 202
    run_jobs()

    els = client.get(f"/api/projects/{pid}/elevations", headers=dh).json()
    assert len(els) == 6
    assert len({e["name"] for e in els}) == 6
    assert all(e["structure_version_id"] == sv["id"] for e in els)

    target = els[0]
    eid = target["id"]
    # Edit per-facade zone + Phase 4 element (planter_box + exterior_light + rotation_deg + color)
    design = dict(target["current_version"]["design"])
    design["facade_zones"] = {"front": {"walls_primary": "panel_fluted_charcoal"}}
    design["palette"] = {**design.get("palette", {}), "accent": "#9A6A3E"}
    design["elements"] = list(design["elements"]) + [
        {"id": "p4_pl", "type": "planter_box", "facade": "front", "x": 0.2, "width": 1.1, "y": 0.45, "height": 0.42, "depth": 0.35, "material": "wood_teak", "color": "#8B5A2B", "rotation_deg": 0},
        {"id": "p4_lt", "type": "exterior_light", "facade": "front", "x": 0.5, "width": 0.16, "y": 2.1, "height": 0.32, "depth": 0.1, "material": "metal_black_ms", "rotation_deg": 15},
    ]
    v2 = client.post(f"/api/elevations/{eid}/versions", headers=dh, json={"design": design, "change_summary": "Add Phase 4 planter & light"})
    assert v2.status_code == 201
    assert v2.json()["version_number"] == 2

    # Regenerate produces v3 while keeping v1 and v2 accessible
    before_regenerate = client.get(f"/api/elevations/{eid}", headers=dh).json()
    previous_fingerprints = {design_fingerprint(version["design"]) for version in before_regenerate["versions"]}
    regen = client.post(f"/api/elevations/{eid}/regenerate", headers=dh)
    assert regen.status_code == 201
    assert regen.json()["version_number"] == 3
    assert design_fingerprint(regen.json()["design"]) not in previous_fingerprints
    detail = client.get(f"/api/elevations/{eid}", headers=dh).json()
    assert len(detail["versions"]) == 3

    # Duplicate creates a 7th standalone design on the same structure version
    dup = client.post(f"/api/elevations/{eid}/duplicate", headers=dh)
    assert dup.status_code == 201
    assert "(Copy)" in dup.json()["name"]
    assert dup.json()["structure_version_id"] == sv["id"]

    # Compare + Schedule + PDF export
    cmp_res = client.get(f"/api/elevations/compare?ids={els[0]['id']},{els[1]['id']}", headers=dh)
    assert cmp_res.status_code == 200 and len(cmp_res.json()) == 2
    sch = client.get(f"/api/elevations/{eid}/schedule", headers=dh)
    assert sch.status_code == 200 and "disclaimer" in sch.json()
    pdf = client.get(f"/api/projects/{pid}/export/pdf?elevation_ids={els[0]['id']},{els[1]['id']}", headers=dh)
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")


def test_phase41_six_design_languages_and_diversity_validation():
    from app.services.elevation_engine import design_similarity

    g = geometry(floors=1, width=6.096, depth=9.144)
    batch = generate_batch(g, ["modern"], 6, seed_base=0)
    assert len(batch) == 6
    languages = [d["design_language"] for d in batch]
    assert set(languages) == {
        "Premium Minimalist",
        "Contemporary Luxury",
        "Modern Tropical",
        "Indian Contemporary",
        "Geometric Architectural",
        "Premium Modern Signature",
    }
    # Pairwise diversity threshold check across all 15 concept pairs
    for i in range(len(batch)):
        verify_design(batch[i], g, KNOWN)
        for j in range(i + 1, len(batch)):
            assert design_similarity(batch[i], batch[j]) < 0.72, (
                f"Designs {languages[i]} and {languages[j]} too similar"
            )
    # Deep projection / pergola / stepped parapet concepts surface structural review notes
    review_flags = [len(d.get("structural_review_notes") or []) for d in batch]
    assert any(c > 0 for c in review_flags)


