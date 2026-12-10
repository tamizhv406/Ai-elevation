from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import get_current_user, require_admin
from app.core.errors import conflict, not_found
from app.db.session import get_db
from app.models import Material, User
from app.schemas.api import MaterialIn, MaterialOut
from app.services.catalog import MATERIAL_CATEGORIES

router = APIRouter(prefix="/materials", tags=["materials"])


@router.get("", response_model=list[MaterialOut])
def list_materials(category: str | None = None, include_inactive: bool = False, _: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    q = select(Material)
    if not include_inactive:
        q = q.where(Material.is_active.is_(True))
    if category:
        q = q.where(Material.category == category)
    return [MaterialOut.model_validate(m) for m in db.scalars(q.order_by(Material.category, Material.name)).all()]


@router.get("/categories")
def categories(_: User = Depends(get_current_user)):
    return MATERIAL_CATEGORIES


@router.post("", response_model=MaterialOut, status_code=201)
def create_material(body: MaterialIn, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    if db.scalar(select(Material).where(Material.code == body.code)):
        raise conflict("A material with this code already exists")
    m = Material(**body.model_dump())
    db.add(m)
    db.commit()
    return MaterialOut.model_validate(m)


@router.put("/{material_id}", response_model=MaterialOut)
def update_material(material_id: str, body: MaterialIn, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    m = db.get(Material, material_id)
    if not m:
        raise not_found("Material")
    if body.code != m.code:
        raise conflict("Material codes cannot be changed (designs reference them)")
    for k, v in body.model_dump().items():
        setattr(m, k, v)
    db.commit()
    return MaterialOut.model_validate(m)
