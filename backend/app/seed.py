"""Idempotent seed data: roles, plans, material library, and (optionally) development demo accounts.

Usage:
    python -m app.seed            # reference data only (safe in production)
    python -m app.seed --demo     # + demo admin / designer / customer accounts (development only)
    ADMIN_PASSWORD=... python -m app.seed --create-admin you@company.com "Full Name"
                                  # create (or promote) an administrator; the password comes from the environment
"""
from __future__ import annotations

import argparse
import os
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.base import utcnow
from app.models import (
    ROLES,
    BuildingStructure,
    Customer,
    Elevation,
    ElevationVersion,
    Material,
    Plan,
    Project,
    Role,
    StructureVersion,
    User,
)
from app.services import structure as structure_svc
from app.services.catalog import MATERIALS, PLANS
from app.services.elevation_engine import STYLES, generate_design, verify_design
from app.services.usage import ensure_subscription

ROLE_DESC = {"designer": "Architect / building designer", "customer": "House owner / client", "admin": "Platform administrator"}

DEMO_PASSWORD = "Elevation123"


def seed_reference(db: Session) -> None:
    for i, name in enumerate(ROLES, start=1):
        if not db.scalar(select(Role).where(Role.name == name)):
            db.add(Role(id=i, name=name, description=ROLE_DESC[name]))
    db.flush()
    for code, name, gens, projects, price in PLANS:
        p = db.scalar(select(Plan).where(Plan.code == code))
        if not p:
            db.add(Plan(code=code, name=name, monthly_generation_limit=gens, max_projects=projects, price_cents=price))
    for row in MATERIALS:
        code, name, cat, hexv, rough, metal, opacity, tex, tscale, tier, desc = row
        m = db.scalar(select(Material).where(Material.code == code))
        vals = dict(name=name, category=cat, color_hex=hexv, roughness=rough, metalness=metal, opacity=opacity,
                    texture=tex, texture_scale=tscale, cost_tier=tier, description=desc)
        if m:
            for k, v in vals.items():
                setattr(m, k, v)
        else:
            db.add(Material(code=code, **vals))
    db.commit()


def _user(db: Session, email: str, name: str, role: str, password: str) -> User:
    u = db.scalar(select(User).where(func.lower(User.email) == email.lower()))
    if u:
        return u
    role_id = db.scalar(select(Role.id).where(Role.name == role))
    u = User(email=email, full_name=name, role_id=role_id, password_hash=hash_password(password), email_verified_at=utcnow())
    db.add(u)
    db.flush()
    return u


def _showcase_id(slug: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"aes-demo-{slug}"))


def _confirmed_showcase_geometry(
    *,
    width: float,
    depth: float,
    site_width: float,
    site_depth: float,
    roof_type: str = "flat",
    pitch_deg: float = 0.0,
    overhang: float = 0.45,
) -> dict:
    return {
        "width": width,
        "depth": depth,
        "site_width": site_width,
        "site_depth": site_depth,
        "width_known": True,
        "depth_known": True,
        "site_width_known": True,
        "site_depth_known": True,
        "has_3d_model": True,
        "preliminary": False,
        "plinth_height": 0.6,
        "wall_thickness": 0.23,
        "floors": [
            {"index": 0, "height": 3.1, "label": "Ground floor", "verification_status": "confirmed", "plan_verified": True},
            {"index": 1, "height": 3.0, "label": "First floor", "verification_status": "confirmed", "plan_verified": True},
        ],
        "openings": [
            {
                "id": "op_gf_door", "facade": "front", "floor": 0, "type": "door", "subtype": "main_entrance_door",
                "x": round(width * 0.14, 2), "width": 1.2, "sill": 0.0, "height": 2.2,
                "height_known": True, "verification_status": "confirmed", "provenance": "user_confirmed",
            },
            {
                "id": "op_gf_win_main", "facade": "front", "floor": 0, "type": "window", "subtype": "double_window",
                "x": round(width * 0.42, 2), "width": 1.8, "sill": 0.9, "height": 1.35,
                "height_known": True, "verification_status": "confirmed", "provenance": "user_confirmed",
            },
            {
                "id": "op_gf_win_right", "facade": "right", "floor": 0, "type": "window", "subtype": "double_window",
                "x": round(depth * 0.35, 2), "width": 1.6, "sill": 0.9, "height": 1.3,
                "height_known": True, "verification_status": "confirmed", "provenance": "user_confirmed",
            },
            {
                "id": "op_ff_win_left", "facade": "front", "floor": 1, "type": "window", "subtype": "sliding_window",
                "x": round(width * 0.12, 2), "width": 1.8, "sill": 0.9, "height": 1.35,
                "height_known": True, "verification_status": "confirmed", "provenance": "user_confirmed",
            },
            {
                "id": "op_ff_bal_door", "facade": "front", "floor": 1, "type": "door", "subtype": "balcony_opening",
                "x": round(width * 0.54, 2), "width": 1.6, "sill": 0.0, "height": 2.1,
                "height_known": True, "verification_status": "confirmed", "provenance": "user_confirmed",
            },
            {
                "id": "op_rear_win", "facade": "rear", "floor": 0, "type": "window", "subtype": "single_window",
                "x": round(width * 0.4, 2), "width": 1.4, "sill": 0.9, "height": 1.3,
                "height_known": True, "verification_status": "confirmed", "provenance": "user_confirmed",
            },
        ],
        "balconies": [
            {
                "id": "bal_ff_front", "facade": "front", "floor": 1,
                "x": round(width * 0.48, 2), "width": 3.2, "depth": 1.2,
                "kind": "projected", "has_supports": False,
                "verification_status": "confirmed", "provenance": "user_confirmed",
            },
        ],
        "pillars": [],
        "porches": [],
        "roof": {
            "type": roof_type,
            "pitch_deg": pitch_deg,
            "overhang": overhang,
            "parapet_height": 0.9 if roof_type == "flat" else 0.3,
        },
        "provenance": {
            "width": "user_confirmed",
            "depth": "user_confirmed",
            "site_width": "user_confirmed",
            "site_depth": "user_confirmed",
            "plinth_height": "user_confirmed",
            "wall_thickness": "user_confirmed",
            "floor_height": "user_confirmed",
            "floor_0_height": "user_confirmed",
            "floor_1_height": "user_confirmed",
            "floor_count": "user_confirmed",
            "footprint": "user_confirmed",
        },
    }


def _seed_showcase_project(
    db: Session,
    *,
    slug: str,
    designer: User,
    customer: Customer | None,
    name: str,
    location: str,
    building_type: str,
    width: float,
    depth: float,
    site_width: float,
    site_depth: float,
    description: str,
    roof_type: str,
    pitch_deg: float,
    concepts: list[tuple[str, int, str]],
) -> None:
    known_materials = {m[0] for m in MATERIALS}
    project = db.scalar(
        select(Project).where(
            Project.designer_id == designer.id,
            Project.name == name,
            Project.deleted_at.is_(None),
        )
    )
    if not project:
        project = db.get(Project, _showcase_id(f"proj-{slug}"))
    if not project:
        project = Project(
            id=_showcase_id(f"proj-{slug}"),
            designer_id=designer.id,
            customer_id=customer.id if customer else None,
            name=name,
            location=location,
            building_type=building_type,
            floors=2,
            plot_width=site_width,
            plot_depth=site_depth,
            building_width=width,
            building_depth=depth,
            description=description,
            status="designing",
        )
        db.add(project)
        db.flush()

    st = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project.id))
    if not st:
        st = structure_svc.get_or_create_structure(db, project)

    sv = db.scalar(
        select(StructureVersion)
        .where(StructureVersion.structure_id == st.id, StructureVersion.status == "confirmed")
        .order_by(StructureVersion.version_number.desc())
        .limit(1)
    )
    if not sv:
        geom = _confirmed_showcase_geometry(
            width=width,
            depth=depth,
            site_width=site_width,
            site_depth=site_depth,
            roof_type=roof_type,
            pitch_deg=pitch_deg,
        )
        sv = structure_svc.create_version(
            db,
            st,
            geom,
            designer,
            source="project_fields",
            notes=f"Confirmed showcase structure for {name}",
        )
        structure_svc.confirm_version(db, sv, designer)

    existing_count = db.scalar(
        select(func.count()).select_from(Elevation).where(Elevation.project_id == project.id, Elevation.deleted_at.is_(None))
    ) or 0
    if existing_count > 0:
        return

    for idx, (style, archetype_seed, custom_title) in enumerate(concepts, start=1):
        design = generate_design(
            sv.geometry,
            style,
            seed=archetype_seed,
            preferences={"lighting": {"facade_uplights": True}},
        )
        # Ensure wall sconce / exterior light accent appears cleanly when free strip allows
        if idx == 1 and not any(el.get("type") in ("exterior_light", "wall_sconce") for el in design["elements"]):
            design["elements"].append({
                "id": f"seed_sconce_{idx}",
                "type": "wall_sconce",
                "facade": "front",
                "floor": 0,
                "x": 0.35,
                "y": 2.25,
                "width": 0.22,
                "height": 0.38,
                "depth": 0.12,
                "material": design["zones"]["window_frames"],
                "visible": True,
            })
        verify_design(design, sv.geometry, known_materials)
        el_id = _showcase_id(f"el-{slug}-{idx}")
        if db.get(Elevation, el_id):
            continue
        label = STYLES[style]["label"]
        title = custom_title or design.get("concept_title") or f"Concept {idx}"
        elevation = Elevation(
            id=el_id,
            project_id=project.id,
            structure_version_id=sv.id,
            name=f"{label} — {title}"[:180],
            style=style,
            created_by=designer.id,
        )
        db.add(elevation)
        db.flush()
        ver = ElevationVersion(
            id=_showcase_id(f"ev-{slug}-{idx}-v1"),
            elevation_id=elevation.id,
            version_number=1,
            design=design,
            change_summary="Showcase concept",
            created_by=designer.id,
        )
        db.add(ver)
        db.flush()
        elevation.current_version_id = ver.id


def _seed_showcase_projects(db: Session, designer: User, customer: Customer) -> None:
    _seed_showcase_project(
        db,
        slug="chennai-villa",
        designer=designer,
        customer=customer,
        name="Suresh 2-BHK Modern Villa — Chennai",
        location="Chennai, Tamil Nadu",
        building_type="villa",
        width=10.5,
        depth=12.0,
        site_width=13.5,
        site_depth=16.0,
        description="2-BHK modern residential villa with double-height entry bay, upper balcony, terracotta jaali screen, timber pergola and warm architectural lighting.",
        roof_type="flat",
        pitch_deg=0.0,
        concepts=[
            ("modern", 5, "Ribbed Signature Pier & Double Canopy"),
            ("traditional_indian", 3, "Terracotta Jaali Tower & Crested Parapet"),
            ("tropical", 2, "Cantilevered Timber Pergola & Vertical Fins"),
            ("minimalist", 0, "Cantilevered Minimalist Blade & Recessed Bay"),
            ("luxury", 1, "Monumental Stone Portal & Corner Wrap"),
            ("contemporary", 4, "Stepped Asymmetric Skyline & Slotted Box"),
        ],
    )
    _seed_showcase_project(
        db,
        slug="kochi-duplex",
        designer=designer,
        customer=None,
        name="Kochi Tropical Duplex — G+1",
        location="Kochi, Kerala",
        building_type="residential",
        width=12.0,
        depth=14.0,
        site_width=15.0,
        site_depth=18.0,
        description="Kerala G+1 tropical duplex featuring monsoon chajja shading, teak louvers, terracotta jaali ventilation and deep sit-out balcony.",
        roof_type="hip",
        pitch_deg=22.0,
        concepts=[
            ("tropical", 2, "Kerala Timber Pergola & Monsoon Shading"),
            ("traditional_indian", 3, "Perforated Jaali Screen & Sandstone Trim"),
            ("minimalist", 0, "Clean Coastal Stucco & Recessed Bay"),
        ],
    )


def seed_demo(db: Session) -> dict:
    admin = _user(db, "admin@demo.example.com", "Platform Admin", "admin", DEMO_PASSWORD)
    designer = _user(db, "designer@demo.example.com", "Asha Menon", "designer", DEMO_PASSWORD)
    designer.company = designer.company or "Menon Architects"
    ensure_subscription(db, designer, "pro")
    customer_user = _user(db, "customer@demo.example.com", "Ravi Kumar", "customer", DEMO_PASSWORD)
    c = db.scalar(select(Customer).where(Customer.designer_id == designer.id, Customer.email == customer_user.email))
    if not c:
        c = Customer(
            designer_id=designer.id, user_id=customer_user.id, full_name="Ravi Kumar", email=customer_user.email,
            phone="+91 98450 00000", address="Whitefield, Bengaluru",
        )
        db.add(c)
        db.flush()
    _seed_showcase_projects(db, designer, c)
    db.commit()
    return {"admin": admin.email, "designer": designer.email, "customer": customer_user.email, "password": DEMO_PASSWORD}


def create_admin(db: Session, email: str, full_name: str, password: str) -> User:
    from app.core.security import password_problems

    problems = password_problems(password)
    if problems:
        raise SystemExit("ADMIN_PASSWORD rejected: " + "; ".join(problems))
    admin_role = db.scalar(select(Role).where(Role.name == "admin"))
    user = db.scalar(select(User).where(User.email == email.lower()))
    if user:
        user.role_id = admin_role.id
        user.password_hash = hash_password(password)
        user.token_version += 1
    else:
        user = User(email=email.lower(), full_name=full_name, role_id=admin_role.id, password_hash=hash_password(password))
        db.add(user)
    user.is_active = True
    user.email_verified_at = user.email_verified_at or utcnow()
    db.commit()
    return user


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo", action="store_true")
    parser.add_argument("--create-admin", nargs="+", metavar=("EMAIL", "FULL_NAME"))
    args = parser.parse_args()
    from app.db.session import SessionLocal

    with SessionLocal() as db:
        seed_reference(db)
        print("Reference data seeded (roles, plans, materials).")
        if args.demo:
            allow_demo = os.environ.get("ALLOW_DEMO_SEED") or (
                os.environ.get("AUTO_SEED_DEMO", "").strip().lower() in {"1", "true", "yes", "on"}
            )
            if get_settings().env == "production" and not allow_demo:
                raise SystemExit("Refusing to create demo accounts in production")
            info = seed_demo(db)
            print("Demo accounts:", info)
        if args.create_admin:
            password = os.environ.get("ADMIN_PASSWORD")
            if not password:
                raise SystemExit("Set ADMIN_PASSWORD in the environment (it is never accepted on the command line)")
            email = args.create_admin[0]
            name = " ".join(args.create_admin[1:]) or "Administrator"
            u = create_admin(db, email, name, password)
            print(f"Administrator ready: {u.email}")


if __name__ == "__main__":
    main()
