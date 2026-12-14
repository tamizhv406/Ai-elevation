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

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.base import utcnow
from app.models import ROLES, Customer, Material, Plan, Role, User
from app.services.catalog import MATERIALS, PLANS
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


def seed_demo(db: Session) -> dict:
    admin = _user(db, "admin@demo.example.com", "Platform Admin", "admin", DEMO_PASSWORD)
    designer = _user(db, "designer@demo.example.com", "Asha Menon", "designer", DEMO_PASSWORD)
    designer.company = designer.company or "Menon Architects"
    ensure_subscription(db, designer, "pro")
    customer_user = _user(db, "customer@demo.example.com", "Ravi Kumar", "customer", DEMO_PASSWORD)
    c = db.scalar(select(Customer).where(Customer.designer_id == designer.id, Customer.email == customer_user.email))
    if not c:
        db.add(Customer(designer_id=designer.id, user_id=customer_user.id, full_name="Ravi Kumar", email=customer_user.email,
                        phone="+91 98450 00000", address="Whitefield, Bengaluru"))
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
