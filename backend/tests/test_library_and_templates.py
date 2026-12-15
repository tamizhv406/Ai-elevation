"""Tests for 2,000+ recipe library, style packs, preference ranking, feedback, and My Templates."""
from __future__ import annotations

import os
import random
import subprocess
import sys
from pathlib import Path

from sqlalchemy import func, select

from app.models import DesignFeedback, DesignTemplate, Elevation, ElevationVersion
from app.seed import MATERIALS
from app.services.elevation_engine import (
    DESIGN_RECIPE_CATALOG,
    design_fingerprint,
    design_similarity,
    generate_batch,
    generate_recipe,
    load_style_packs,
    rank_recipes,
    verify_design,
)
from app.services.templates_feedback import aggregate_user_feedback
from tests.conftest import login, register_designer, run_jobs

KNOWN_MATS = {m[0] for m in MATERIALS}


def _geom(width: float, depth: float, floors: int, *, with_wide_openings: bool = False) -> dict:
    openings = [
        {"id": "d1", "facade": "front", "floor": 0, "type": "door", "x": round(width * 0.42, 2), "width": 1.1, "sill": 0.0, "height": 2.1},
        {"id": "w1", "facade": "front", "floor": 0, "type": "window", "x": 0.6, "width": 1.2, "sill": 0.9, "height": 1.3},
    ]
    if floors >= 2:
        openings.append({"id": "w2", "facade": "front", "floor": 1, "type": "window", "x": 0.6, "width": 1.2, "sill": 0.9, "height": 1.3})
    if with_wide_openings:
        # Fill almost entire front facade on ground & upper floors with openings to trigger collisions cleanly
        openings = [
            {"id": "wd1", "facade": "front", "floor": 0, "type": "door", "x": 0.3, "width": 1.2, "sill": 0.0, "height": 2.1},
            {"id": "ww1", "facade": "front", "floor": 0, "type": "window", "x": 1.7, "width": 2.3, "sill": 0.9, "height": 1.4},
            {"id": "ww2", "facade": "front", "floor": 0, "type": "window", "x": 4.2, "width": 2.3, "sill": 0.9, "height": 1.4},
        ]
    return {
        "width": width,
        "depth": depth,
        "plinth_height": 0.45,
        "floors": [{"index": i, "height": 3.0, "label": f"Floor {i}"} for i in range(floors)],
        "roof": {"type": "flat", "pitch_deg": 0, "overhang": 0.3, "parapet_height": 0.9},
        "openings": openings,
        "balconies": [{"id": "b1", "facade": "front", "floor": 1, "x": round(width * 0.3, 2), "width": min(2.4, width * 0.35), "depth": 1.1}] if floors >= 2 else [],
        "porches": [],
        "pillars": [],
        "provenance": {"width": "user_confirmed", "depth": "user_confirmed", "floor_height": "user_confirmed"},
    }


def test_catalog_has_over_2000_unique_verified_recipes_and_style_packs(client):
    assert len(DESIGN_RECIPE_CATALOG) >= 2000
    packs = load_style_packs()
    assert set(packs.keys()) == {
        "tamil_traditional_inspired",
        "modern_indian_minimal",
        "contemporary_box",
        "colonial_arch",
    }

    narrow = _geom(5.8, 9.0, 2)
    wide = _geom(14.5, 13.0, 2)
    three_floors = _geom(10.5, 12.0, 3)

    # Assert unique fingerprints across full catalog on standard plot
    full_fps = {design_fingerprint(generate_recipe(three_floors, r)) for r in DESIGN_RECIPE_CATALOG}
    assert len(full_fps) >= 2000

    # Assert 200 random recipes verify cleanly across all 3 distinct structures & random pairs aren't identical
    rng = random.Random(42)
    sample = rng.sample(list(DESIGN_RECIPE_CATALOG), 200)
    rendered_narrow = []
    for r in sample:
        for plot in (narrow, wide, three_floors):
            d = generate_recipe(plot, r)
            verify_design(d, plot, KNOWN_MATS)
            if plot is narrow:
                rendered_narrow.append(d)

    for i in range(0, 100, 2):
        assert design_fingerprint(rendered_narrow[i]) != design_fingerprint(rendered_narrow[i + 1])
        assert design_similarity(rendered_narrow[i], rendered_narrow[i + 1]) < 0.95

    # Endpoint reports real count >= 2000 and packs
    dh = login(client, "designer@demo.example.com")
    res = client.get("/api/elevations/recipe-catalog", headers=dh)
    assert res.status_code == 200
    data = res.json()
    assert data["total"] >= 2000
    assert len(data["style_packs"]) == 4


def test_preferences_validation_ranking_and_dislike_adaptation(client, db):
    dh, me_reg = register_designer(client, "Rank Designer")
    proj = client.post("/api/projects", json={"name": "Rank Villa", "floors": 2}, headers=dh).json()
    geom = _geom(10.5, 12.0, 2)
    sv = client.post(
        f"/api/projects/{proj['id']}/structure/versions",
        json={"geometry": geom, "confirm": True},
        headers=dh,
    ).json()
    assert sv["status"] == "confirmed"

    # Invalid filter literal returns 422
    bad = client.post(
        f"/api/projects/{proj['id']}/elevations/generate",
        json={"styles": ["modern"], "count": 4, "preferences": {"colour_mood": "neon_pink"}},
        headers=dh,
    )
    assert bad.status_code == 422

    # Rank order reacts cleanly to preferences
    modern_pool = [r for r in DESIGN_RECIPE_CATALOG if r.style == "modern"]
    ranked_dark = rank_recipes(modern_pool, {"colour_mood": "dark", "budget_tier": "luxury", "balcony": "yes"})
    ranked_earthy = rank_recipes(modern_pool, {"colour_mood": "earthy", "budget_tier": "budget", "balcony": "no"})
    assert ranked_dark[0].id != ranked_earthy[0].id
    assert ranked_dark[0].colour_mood == "dark"
    assert ranked_earthy[0].balcony == "solid"

    # Generate initial batch and submit feedback on an elevation with glass balcony
    gen = client.post(
        f"/api/projects/{proj['id']}/elevations/generate",
        json={"styles": ["modern"], "count": 6, "preferences": {"balcony": "yes", "facing": "West"}},
        headers=dh,
    )
    assert gen.status_code == 202
    run_jobs()

    els = client.get(f"/api/projects/{proj['id']}/elevations", headers=dh).json()
    assert len(els) >= 1
    glass_elev = next((e for e in els if e["current_version"]["design"]["balcony_style"] == "glass"), els[0])

    # Vote like, then change to dislike -> updates row in-place rather than duplicating
    r1 = client.post(f"/api/elevations/{glass_elev['id']}/feedback", json={"value": "like"}, headers=dh)
    assert r1.status_code == 200
    assert r1.json()["value"] == "like"

    r2 = client.post(f"/api/elevations/{glass_elev['id']}/feedback", json={"value": "dislike"}, headers=dh)
    assert r2.status_code == 200
    assert r2.json()["value"] == "dislike"

    me = client.get("/api/auth/me", headers=dh).json()
    row_count = db.scalar(
        select(func.count()).select_from(DesignFeedback).where(
            DesignFeedback.user_id == me["id"],
            DesignFeedback.elevation_id == glass_elev["id"],
        )
    )
    assert row_count == 1

    # Feedback aggregation lowers glass balcony rank on next batch
    fb = aggregate_user_feedback(db, me["id"])
    assert fb["dislikes"].get("balcony", {}).get("glass", 0) >= 1
    glass_recs = [r for r in modern_pool if r.balcony == "glass"]
    jaali_recs = [r for r in modern_pool if r.balcony == "jaali"]
    ranked_after = rank_recipes(glass_recs[:5] + jaali_recs[:5], {}, fb)
    assert ranked_after[0].balcony != "glass"

    next_batch = generate_batch(geom, ["modern"], 6, preferences={}, feedback=fb)
    assert len(next_batch) == 6
    assert next_batch[0]["balcony_style"] != "glass"


def test_alembic_upgrade_head_on_fresh_sqlite_db(tmp_path: Path):
    db_file = tmp_path / "fresh_alembic.db"
    # Run Alembic upgrade head in a clean subprocess so global logging config in pytest stays untouched
    backend_dir = Path(__file__).resolve().parent.parent
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{db_file.as_posix()}"
    proc = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(backend_dir),
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr + proc.stdout

    import sqlite3

    with sqlite3.connect(db_file) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    assert "design_feedback" in tables
    assert "design_templates" in tables


def test_save_list_owner_isolation_and_apply_template_across_sizes(client, db):
    dh1 = login(client, "designer@demo.example.com")
    dh2, _ = register_designer(client, "Designer Beta")

    # Designer Alpha creates a wide 12m villa with an opaque feature bay and cladding panels
    p1 = client.post("/api/projects", json={"name": "Wide Source Villa", "floors": 2}, headers=dh1).json()
    geom_wide = _geom(12.0, 12.0, 2)
    sv1 = client.post(
        f"/api/projects/{p1['id']}/structure/versions",
        json={"geometry": geom_wide, "confirm": True},
        headers=dh1,
    ).json()

    me1 = client.get("/api/auth/me", headers=dh1).json()
    base_design = generate_batch(geom_wide, ["modern"], 1)[0]
    # Add an explicit wide cladding panel occupying x=8.0..10.5 (frac ~0.66..0.87) + parapet cornice
    base_design["elements"].append({
        "id": "tpl_src_panel",
        "type": "cladding_panel",
        "facade": "front",
        "x": 8.2,
        "width": 2.4,
        "y": 0.45,
        "height": 5.8,
        "depth": 0.22,
        "material": "cladding_wpc_teak_fluted",
        "variant": "layered",
    })
    e_src = Elevation(project_id=p1["id"], structure_version_id=sv1["id"], name="Alpha Masterpiece", style="modern", created_by=me1["id"])
    db.add(e_src)
    db.flush()
    v_src = ElevationVersion(elevation_id=e_src.id, version_number=1, design=base_design, change_summary="Source", created_by=me1["id"])
    db.add(v_src)
    db.flush()
    e_src.current_version_id = v_src.id
    db.commit()

    save_res = client.post(
        f"/api/elevations/{e_src.id}/save-as-template",
        json={"name": "Teak Villa Signature"},
        headers=dh1,
    )
    assert save_res.status_code == 201, save_res.text
    tpl = save_res.json()
    assert tpl["name"] == "Teak Villa Signature"
    assert any(0 < el["x_frac"] < 1 and 0 < el["w_frac"] < 1 for el in tpl["custom_elements"])

    # Owner isolation: Alpha sees template, Beta sees empty list and gets 404 applying it
    assert [t["id"] for t in client.get("/api/templates", headers=dh1).json()] == [tpl["id"]]
    assert client.get("/api/templates", headers=dh2).json() == []

    p2_beta = client.post("/api/projects", json={"name": "Beta Project", "floors": 1}, headers=dh2).json()
    geom_narrow_busy = _geom(6.8, 9.0, 1, with_wide_openings=True)
    client.post(f"/api/projects/{p2_beta['id']}/structure/versions", json={"geometry": geom_narrow_busy, "confirm": True}, headers=dh2)
    assert client.post(f"/api/projects/{p2_beta['id']}/apply-template/{tpl['id']}", headers=dh2).status_code == 404

    # Alpha applies template onto a narrow heavily-windowed 6.8m 1-floor project -> converts fractions cleanly, reports any dropped elements, creates NEW elevation
    p2_alpha = client.post("/api/projects", json={"name": "Narrow Busy Cottage", "floors": 1}, headers=dh1).json()
    client.post(
        f"/api/projects/{p2_alpha['id']}/structure/versions",
        json={"geometry": geom_narrow_busy, "confirm": True},
        headers=dh1,
    )

    apply_res = client.post(f"/api/projects/{p2_alpha['id']}/apply-template/{tpl['id']}", headers=dh1)
    assert apply_res.status_code == 201, apply_res.text
    out = apply_res.json()
    assert out["elevation"]["project_id"] == p2_alpha["id"]
    assert out["version"]["version_number"] == 1
    assert isinstance(out["dropped"], list)
    # Tight facade openings on narrow plot cause unresolvable opaque overlap to be dropped cleanly rather than crashing
    assert len(out["dropped"]) >= 1
    assert all("reason" in d and "element" in d for d in out["dropped"])

    # Verify DB persisted template row cleanly
    assert db.get(DesignTemplate, tpl["id"]) is not None
