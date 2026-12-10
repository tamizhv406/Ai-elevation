from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.routes.structures import latest_confirmed
from app.core.deps import get_current_user, load_project
from app.core.errors import bad_request, forbidden
from app.db.session import get_db
from app.models import ROLE_CUSTOMER, Approval, BuildingStructure, Elevation, ElevationVersion, Material, StructureVersion, User
from app.services.activity import log_activity
from app.services.export_pdf import build_presentation
from app.services.storage import get_storage

router = APIRouter(tags=["exports"])


@router.get("/projects/{project_id}/export/pdf")
def export_pdf(project_id: str, elevation_ids: str | None = Query(None, description="Comma-separated; default = approved or all visible"),
               user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    project = load_project(db, project_id, user)
    if user.role_name == ROLE_CUSTOMER and not project.allow_customer_downloads:
        raise forbidden("Downloads are not enabled for this project")
    q = select(Elevation).where(Elevation.project_id == project.id, Elevation.deleted_at.is_(None))
    if user.role_name == ROLE_CUSTOMER:
        q = q.where(Elevation.shared_at.is_not(None))
    els = db.scalars(q.order_by(Elevation.created_at)).all()
    if elevation_ids:
        wanted = set(elevation_ids.split(","))
        els = [e for e in els if e.id in wanted]
    else:
        approved = [e for e in els if e.status == "approved"]
        els = approved or els
    if not els:
        raise bad_request("There are no designs to export yet", code="nothing_to_export")
    st = db.scalar(select(BuildingStructure).where(BuildingStructure.project_id == project.id))
    sv = latest_confirmed(db, st) or (db.get(StructureVersion, els[0].structure_version_id))
    materials = {m.code: {"name": m.name, "category": m.category, "color_hex": m.color_hex} for m in db.scalars(select(Material)).all()}
    storage = get_storage()

    def read(key):
        return storage.read_bytes(key) if key and storage.exists(key) else None

    payload = []
    for e in els:
        v = e.current_version
        versions = db.scalars(select(ElevationVersion).where(ElevationVersion.elevation_id == e.id)
                              .order_by(ElevationVersion.version_number)).all()
        approvals = db.scalars(select(Approval).where(Approval.elevation_id == e.id).order_by(Approval.created_at)).all()
        payload.append({
            "name": e.name, "style": e.style, "status": e.status, "version_number": v.version_number, "design": v.design,
            "snapshot": read(v.snapshot_key), "concept": read(v.concept_image_key),
            "versions": [{"version_number": x.version_number, "created_at": x.created_at.strftime("%d %b %Y %H:%M"),
                          "change_summary": x.change_summary} for x in versions],
            "approvals": [{"decision": a.decision, "by": a.decider.full_name, "created_at": a.created_at.strftime("%d %b %Y"),
                           "note": a.note} for a in approvals],
        })
    plot = f"{project.plot_width} x {project.plot_depth} m" if project.plot_width and project.plot_depth else None
    pdf = build_presentation(
        project={"name": project.name, "customer": project.customer.full_name if project.customer else None,
                 "location": project.location, "building_type": project.building_type, "floors": project.floors, "plot": plot,
                 "status": project.status, "description": project.description},
        structure={"version_number": sv.version_number, "status": sv.status, "geometry": sv.geometry} if sv else {},
        measurements=[{"key": m.key, "value": m.value, "unit": m.unit, "provenance": m.provenance} for m in (sv.measurements if sv else [])],
        elevations=payload, materials=materials, generated_by=user.full_name)
    log_activity(db, user.id, "project.exported", "project", project.id, project_id=project.id, details={"elevations": len(els)})
    db.commit()
    fname = re.sub(r"[^A-Za-z0-9_-]+", "_", project.name)[:60] or "project"
    return Response(pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{fname}_elevations.pdf"'})
