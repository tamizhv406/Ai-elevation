"""PDF design presentation (ReportLab)."""
from __future__ import annotations

import io
from datetime import datetime

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.services.elevation_engine import STYLES

CHARCOAL = colors.HexColor("#222D3D")
BRONZE = colors.HexColor("#A67C52")
BEIGE = colors.HexColor("#D8C7AE")
LIGHT = colors.HexColor("#F2F3F5")

PROV_LABEL = {"user_confirmed": "Designer-confirmed", "measured": "Measured", "model_import": "From 3D model",
              "inferred": "Inferred (unverified)"}

DISCLAIMER = ("CONCEPT DESIGN — NOT FOR CONSTRUCTION. This presentation shows exterior elevation concepts generated for "
              "visualisation and discussion. Dimensions marked 'Inferred' have not been verified. It is not an "
              "architect-approved construction document; obtain stamped drawings before any construction work.")


def _styles():
    ss = getSampleStyleSheet()
    return {
        "title": ParagraphStyle("t", parent=ss["Title"], textColor=CHARCOAL, fontSize=22, alignment=TA_LEFT, spaceAfter=4),
        "h2": ParagraphStyle("h2", parent=ss["Heading2"], textColor=CHARCOAL, fontSize=13, spaceBefore=10, spaceAfter=6),
        "body": ParagraphStyle("b", parent=ss["BodyText"], fontSize=9.5, leading=13, textColor=colors.HexColor("#333")),
        "small": ParagraphStyle("s", parent=ss["BodyText"], fontSize=8, leading=10, textColor=colors.HexColor("#666")),
        "warn": ParagraphStyle("w", parent=ss["BodyText"], fontSize=8.5, leading=11, textColor=colors.HexColor("#7A4E12"),
                               backColor=colors.HexColor("#FBF3E6"), borderPadding=6),
    }


def _table(rows, widths, header=True):
    t = Table(rows, colWidths=widths, repeatRows=1 if header else 0)
    st = [("FONT", (0, 0), (-1, -1), "Helvetica", 8.5), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
          ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, LIGHT]), ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#DDD")),
          ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]
    if header:
        st += [("BACKGROUND", (0, 0), (-1, 0), CHARCOAL), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
               ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 8.5)]
    t.setStyle(TableStyle(st))
    return t


def _img(data: bytes | None, max_w: float, max_h: float):
    if not data:
        return None
    try:
        im = Image(io.BytesIO(data))
        ratio = min(max_w / im.imageWidth, max_h / im.imageHeight)
        im.drawWidth, im.drawHeight = im.imageWidth * ratio, im.imageHeight * ratio
        return im
    except Exception:  # noqa: BLE001
        return None


def build_presentation(*, project: dict, structure: dict, measurements: list[dict], elevations: list[dict],
                       materials: dict[str, dict], generated_by: str) -> bytes:
    """elevations: [{name, style, status, version_number, design, versions:[...], approvals:[...],
    snapshot: bytes|None, concept: bytes|None}]"""
    buf = io.BytesIO()
    s = _styles()

    def on_page(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(BRONZE)
        canvas.rect(0, A4[1] - 6 * mm, A4[0], 6 * mm, stroke=0, fill=1)
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(colors.HexColor("#777"))
        canvas.drawString(15 * mm, 10 * mm, "AI Elevation Studio · Concept design — not for construction")
        canvas.drawRightString(A4[0] - 15 * mm, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=16 * mm, bottomMargin=18 * mm,
                            title=f"{project['name']} — Elevation presentation", author="AI Elevation Studio")
    story = [Paragraph(project["name"], s["title"]),
             Paragraph(f"Elevation design presentation · generated {datetime.now().strftime('%d %b %Y %H:%M')} by {generated_by}", s["small"]),
             Spacer(1, 6), Paragraph(DISCLAIMER, s["warn"]), Spacer(1, 8), Paragraph("Project summary", s["h2"])]
    rows = [["Field", "Value"]] + [[k, str(v) if v not in (None, "") else "—"] for k, v in (
        ("Customer", project.get("customer")), ("Location", project.get("location")), ("Building type", project.get("building_type")),
        ("Floors", project.get("floors")), ("Plot (W x D)", project.get("plot")), ("Status", project.get("status")),
        ("Description", project.get("description")))]
    story.append(_table(rows, [45 * mm, 135 * mm]))

    story.append(Paragraph(f"Building structure (version {structure.get('version_number', '—')}, {structure.get('status', '—')})", s["h2"]))
    mrows = [["Measurement", "Value", "Source"]]
    for m in measurements:
        val = "—" if m["value"] is None else (f"{int(m['value'])}" if m["unit"] == "count" else f"{m['value']:.2f} {m['unit']}")
        mrows.append([m["key"].replace("_", " ").capitalize(), val, PROV_LABEL.get(m["provenance"], m["provenance"])])
    story.append(_table(mrows, [70 * mm, 50 * mm, 60 * mm]))
    g = structure.get("geometry") or {}
    story.append(Spacer(1, 4))
    dims_str = f"{g.get('width', 0):.2f} x {g.get('depth', 0):.2f} m" if g.get("width") and g.get("depth") else "—"
    story.append(Paragraph(
        f"Footprint: {dims_str} ({'Confirmed' if g.get('width_known') and g.get('depth_known') else 'Preliminary'}) · "
        f"Roof: {g.get('roof', {}).get('type', '—')} · Openings: {len(g.get('openings', []))} · "
        f"Balconies: {len(g.get('balconies', []))}",
        s["body"],
    ))

    if len(elevations) >= 2:
        story.append(Paragraph("Design comparison matrix", s["h2"]))
        crows = [["Design", "Style", "Budget", "Balcony", "Elements", "Status"]]
        for ce in elevations:
            cd = ce["design"]
            crows.append([
                ce["name"][:32],
                STYLES.get(ce["style"], {}).get("label", ce["style"]),
                str(cd.get("budget", "—")).capitalize(),
                str(cd.get("balcony_style", "—")).capitalize(),
                str(len(cd.get("elements", []))),
                ce["status"].replace("_", " ").capitalize(),
            ])
        story.append(_table(crows, [50 * mm, 34 * mm, 22 * mm, 22 * mm, 20 * mm, 32 * mm]))

    for e in elevations:
        story.append(PageBreak())
        d = e["design"]
        story.append(Paragraph(e["name"], s["title"]))
        story.append(Paragraph(f"Style: {STYLES.get(e['style'], {}).get('label', e['style'])} · Version {e['version_number']} · "
                               f"Status: {e['status'].replace('_', ' ')} · Budget: {d.get('budget')}", s["small"]))
        story.append(Spacer(1, 6))
        im = _img(e.get("snapshot"), 180 * mm, 95 * mm)
        if im:
            story += [im, Paragraph("3D render of the parametric model (exact building geometry).", s["small"])]
        cim = _img(e.get("concept"), 180 * mm, 95 * mm)
        if cim:
            story += [Spacer(1, 4), cim, Paragraph("AI concept preview — illustrative image only; may not match exact dimensions.", s["small"])]
        if d.get("rationale"):
            story += [Paragraph("Design intent", s["h2"]), Paragraph(d["rationale"], s["body"])]
        story.append(Paragraph("Material schedule", s["h2"]))
        mrows = [["Zone", "Material", "Category", "Colour"]]
        for zone, code in d.get("zones", {}).items():
            m = materials.get(code, {})
            hex_col = (d.get("palette") or {}).get(zone) or m.get("color_hex", "—")
            mrows.append([zone.replace("_", " ").capitalize(), m.get("name", code), m.get("category", "—"), hex_col])
        for fac, fz in (d.get("facade_zones") or {}).items():
            for zone, code in (fz or {}).items():
                m = materials.get(code, {})
                mrows.append([f"{fac.capitalize()} {zone.replace('_', ' ')}", m.get("name", code), m.get("category", "—"), m.get("color_hex", "—")])
        t = _table(mrows, [45 * mm, 70 * mm, 35 * mm, 30 * mm])
        story.append(t)
        if d.get("elements"):
            story.append(Paragraph("Facade elements", s["h2"]))
            erows = [["Element", "Facade", "Position (x, y)", "Size (w x h)", "Material"]]
            for el in d["elements"]:
                erows.append([el["type"].replace("_", " "), el["facade"], f"{el['x']:.2f}, {el['y']:.2f} m",
                              f"{el['width']:.2f} x {el['height']:.2f} m", materials.get(el["material"], {}).get("name", el["material"])])
            story.append(_table(erows, [38 * mm, 20 * mm, 38 * mm, 38 * mm, 46 * mm]))
        if e.get("versions"):
            story.append(Paragraph("Version history", s["h2"]))
            vrows = [["Version", "Date", "Change"]] + [[f"v{v['version_number']}", v["created_at"], v.get("change_summary") or "—"]
                                                       for v in e["versions"]]
            story.append(_table(vrows, [20 * mm, 45 * mm, 115 * mm]))
        if e.get("approvals"):
            story.append(Paragraph("Customer decisions", s["h2"]))
            arows = [["Decision", "By", "Date", "Note"]] + [[a["decision"], a["by"], a["created_at"], a.get("note") or "—"]
                                                            for a in e["approvals"]]
            story.append(_table(arows, [25 * mm, 45 * mm, 40 * mm, 70 * mm]))
    doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
    return buf.getvalue()
