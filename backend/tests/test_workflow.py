"""End-to-end acceptance workflow across designer and customer roles (API level)."""
from __future__ import annotations

from tests.conftest import register_designer, run_jobs, unique_email
from tests.fixtures import facade_photo_jpg, floor_plan_png, glb_box, png_bytes


def test_full_designer_customer_workflow(client):
    dh, _ = register_designer(client, "Workflow Designer")

    # 1-2. designer creates a customer
    cust_email = unique_email("owner")
    r = client.post("/api/customers", headers=dh, json={"full_name": "Owner One", "email": cust_email, "phone": "+91 90000"})
    assert r.status_code == 201, r.text
    cid = r.json()["id"]

    # 3. designer creates a project
    r = client.post("/api/projects", headers=dh, json={
        "name": "Kumar Residence", "customer_id": cid, "location": "Bengaluru", "building_type": "residential",
        "floors": 2, "plot_width": 12, "plot_depth": 18, "building_width": 9, "description": "G+1 house"})
    assert r.status_code == 201, r.text
    pid = r.json()["id"]

    # 4. uploads: floor plan, front photo, 3D model; plus validation failures
    def up(name, data, kind, view):
        return client.post(f"/api/projects/{pid}/uploads", headers=dh, files={"file": (name, data)}, data={"kind": kind, "view": view})
    assert up("plan.png", floor_plan_png(900, 1200), "floor_plan", "ground_floor").status_code == 201
    assert up("front.jpg", facade_photo_jpg(2, 3), "photo", "front").status_code == 201
    assert up("model.glb", glb_box(9, 7, 12), "model3d", "full_model").status_code == 201
    bad = up("fake.png", b"not an image", "photo", "front")
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "invalid_file"
    assert up("house.dwg", b"AC1015", "model3d", "full_model").json()["error"]["code"] == "unsupported_format"
    assert up("doc.pdf", b"%PDF-1.4", "photo", "front").json()["error"]["code"] == "unsupported_format"

    # 5. analysis runs in the background worker
    assert run_jobs() == 3
    inputs = client.get(f"/api/projects/{pid}/uploads", headers=dh).json()
    assert all(i["status"] == "analyzed" for i in inputs), [(i["original_filename"], i["error"]) for i in inputs]
    st = client.get(f"/api/projects/{pid}/structure", headers=dh).json()
    cur = st["current"]
    assert cur and cur["status"] == "draft"
    g = cur["geometry"]
    assert g["width"] == 9 and g["provenance"]["width"] == "user_confirmed"
    assert g["depth"] == 12.0 and g["provenance"]["depth"] == "model_import"  # model beats inferred plan depth
    assert len(g["floors"]) == 2
    meas = {m["key"]: m for m in cur["measurements"]}
    assert meas["depth"]["provenance"] == "model_import"
    assert "Floor-to-floor height" in cur["missing"]

    # confirming with an unconfirmed floor height is refused
    r = client.post(f"/api/structure-versions/{cur['id']}/confirm", headers=dh)
    assert r.status_code == 400 and r.json()["error"]["code"] == "measurements_required"
    # generation is refused before confirmation
    r = client.post(f"/api/projects/{pid}/elevations/generate", headers=dh, json={"styles": ["modern"], "count": 2})
    assert r.status_code == 409

    # 6. designer corrects measurements and confirms
    sugg = client.post(f"/api/projects/{pid}/structure/suggest-openings", headers=dh).json()["openings"]
    g2 = dict(g)
    g2["floors"] = [{"index": 0, "height": 3.2, "label": "Ground"}, {"index": 1, "height": 3.0, "label": "First"}]
    g2["openings"] = [{**o, "provenance": "user_confirmed"} for o in sugg]
    g2["provenance"] = {**g["provenance"], "floor_height": "user_confirmed"}
    r = client.post(f"/api/projects/{pid}/structure/versions", headers=dh, json={"geometry": g2, "confirm": True, "notes": "Checked on site"})
    assert r.status_code == 201, r.text
    sv = r.json()
    assert sv["status"] == "confirmed" and sv["version_number"] == 2
    # confirmed version is immutable: further edits create v3 (draft), v2 unchanged
    g3 = dict(sv["geometry"], width=9.5)
    r = client.post(f"/api/projects/{pid}/structure/versions", headers=dh, json={"geometry": g3})
    assert r.json()["version_number"] == 3 and r.json()["status"] == "draft"
    assert client.get(f"/api/structure-versions/{sv['id']}", headers=dh).json()["geometry"]["width"] == 9

    # 8. generate multiple elevation concepts (from latest confirmed = v2)
    r = client.post(f"/api/projects/{pid}/elevations/generate", headers=dh,
                    json={"styles": ["modern", "traditional_indian", "luxury"], "count": 4, "preferences": {"budget": "premium"}})
    assert r.status_code == 202, r.text
    job_id = r.json()["id"]
    run_jobs()
    job = client.get(f"/api/generation-jobs/{job_id}", headers=dh).json()
    assert job["status"] == "succeeded", job
    els = client.get(f"/api/projects/{pid}/elevations", headers=dh).json()
    assert len(els) == 4
    assert all(e["structure_version_id"] == sv["id"] for e in els)
    assert {e["style"] for e in els} == {"modern", "traditional_indian", "luxury"}

    # 9. customise: change material, save as version 2; attach snapshot
    e0 = els[0]
    design = e0["current_version"]["design"]
    design["zones"]["walls_primary"] = "paint_sage"
    r = client.post(f"/api/elevations/{e0['id']}/versions", headers=dh, json={"design": design, "change_summary": "Sage walls"})
    assert r.status_code == 201 and r.json()["version_number"] == 2
    v2 = r.json()["id"]
    # no version has a rendered snapshot yet, so the project offers no thumbnail
    assert client.get(f"/api/projects/{pid}", headers=dh).json()["thumbnail_version_id"] is None
    r = client.put(f"/api/elevation-versions/{v2}/snapshot", headers=dh, files={"file": ("s.png", png_bytes())})
    assert r.status_code == 200 and r.json()["has_snapshot"]
    assert client.get(f"/api/projects/{pid}", headers=dh).json()["thumbnail_version_id"] == v2
    # structural violation is rejected
    door = next(o for o in g2["openings"] if o["type"] == "door")
    bad = dict(design, elements=design["elements"] + [{"id": "z", "type": "cladding_panel", "facade": "front", "x": door["x"],
                                                       "width": 1, "y": 0.5, "height": 2, "depth": 0.1, "material": "paint_charcoal"}])
    r = client.post(f"/api/elevations/{e0['id']}/versions", headers=dh, json={"design": bad, "change_summary": "bad"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "structure_violation"

    # AI concept render is honestly unavailable without a provider key
    r = client.post(f"/api/elevation-versions/{v2}/concept-render", headers=dh)
    assert r.status_code == 503 and r.json()["error"]["code"] == "ai_unavailable"

    # customer cannot see anything before sharing/invite
    r = client.post(f"/api/customers/{cid}/invite", headers=dh)
    assert r.status_code == 200
    invite_token = r.json()["dev_token"]
    assert client.post("/api/auth/reset-password", json={"token": invite_token, "password": "Owner12345"}).status_code == 200
    r = client.post("/api/auth/login", json={"email": cust_email, "password": "Owner12345"})
    client.cookies.clear()
    ch = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert r.json()["user"]["role"] == "customer"
    assert client.get(f"/api/projects/{pid}", headers=ch).status_code == 404
    assert client.get("/api/projects", headers=ch).json()["total"] == 0

    # share project + two designs
    assert client.post(f"/api/projects/{pid}/share", headers=dh).status_code == 200
    for e in els[:2]:
        assert client.post(f"/api/elevations/{e['id']}/share", headers=dh).status_code == 200

    # 10. customer views & compares; only shared designs visible; private files hidden
    assert client.get(f"/api/projects/{pid}", headers=ch).status_code == 200
    cels = client.get(f"/api/projects/{pid}/elevations", headers=ch).json()
    assert {e["id"] for e in cels} == {els[0]["id"], els[1]["id"]}
    assert client.get(f"/api/elevations/{els[2]['id']}", headers=ch).status_code == 404
    r = client.get(f"/api/elevations/compare?ids={els[0]['id']},{els[1]['id']}", headers=ch)
    assert r.status_code == 200 and len(r.json()) == 2
    assert client.get(f"/api/elevation-versions/{v2}/snapshot", headers=ch).status_code == 200
    # source files uploaded by the designer are not exposed to customers
    assert client.get(f"/api/projects/{pid}/uploads", headers=ch).status_code == 403
    assert client.get(f"/api/uploads/{inputs[0]['id']}/file", headers=ch).status_code == 403
    cst = client.get(f"/api/projects/{pid}/structure", headers=ch).json()
    assert cst["current"]["id"] == sv["id"] and cst["versions"] == []  # customers only see confirmed structure
    assert client.post(f"/api/elevations/{els[0]['id']}/favorite", headers=ch).json()["is_favorite"] is True
    # customer cannot modify designs or projects
    assert client.post(f"/api/elevations/{els[0]['id']}/versions", headers=ch, json={"design": design, "change_summary": "x"}).status_code == 403
    assert client.patch(f"/api/projects/{pid}", headers=ch, json={"name": "hacked"}).status_code == 403
    assert client.post(f"/api/projects/{pid}/uploads", headers=ch, files={"file": ("a.png", png_bytes())},
                       data={"kind": "photo", "view": "front"}).status_code == 403

    # 11. customer requests modification
    r = client.post(f"/api/projects/{pid}/comments", headers=ch, json={
        "body": "Please use a warmer stone on the ground floor", "elevation_id": els[0]["id"], "kind": "modification_request"})
    assert r.status_code == 201
    comment_id = r.json()["id"]
    assert client.get(f"/api/elevations/{els[0]['id']}", headers=dh).json()["elevation"]["status"] == "changes_requested"
    notes = client.get("/api/notifications", headers=dh).json()["items"]
    assert any(n["type"] == "modification_request" for n in notes)

    # 12. designer updates the design resolving the request
    warmer_stone = "stone_travertine" if design["zones"]["walls_secondary"] == "stone_sandstone_beige" else "stone_sandstone_beige"
    design["zones"]["walls_secondary"] = warmer_stone
    r = client.post(f"/api/elevations/{els[0]['id']}/versions", headers=dh, json={
        "design": design, "change_summary": "Warmer sandstone on ground floor", "resolves_comment_id": comment_id})
    assert r.status_code == 201
    detail = client.get(f"/api/elevations/{els[0]['id']}", headers=ch).json()
    assert detail["elevation"]["status"] == "shared" and detail["elevation"]["current_version"]["version_number"] == 3
    assert detail["changes"][0]["diff"]["zones"]["walls_secondary"]["to"] == warmer_stone
    comments = client.get(f"/api/projects/{pid}/comments", headers=ch).json()
    assert comments[0]["status"] == "resolved"
    assert client.get("/api/notifications/unread-count", headers=ch).json()["count"] >= 1

    # designers cannot approve on behalf of customers
    assert client.post(f"/api/elevations/{els[0]['id']}/decision", headers=dh, json={"decision": "approved"}).status_code == 403

    # 13. customer approves; second approval in same project is blocked
    r = client.post(f"/api/elevations/{els[0]['id']}/decision", headers=ch, json={"decision": "approved", "note": "Love it"})
    assert r.status_code == 200 and r.json()["status"] == "approved"
    r = client.post(f"/api/elevations/{els[1]['id']}/decision", headers=ch, json={"decision": "approved"})
    assert r.status_code == 409
    assert client.post(f"/api/elevations/{els[1]['id']}/decision", headers=ch, json={"decision": "rejected"}).status_code == 200
    assert client.get(f"/api/projects/{pid}", headers=dh).json()["status"] == "approved"
    approvals = client.get(f"/api/projects/{pid}/approvals", headers=dh).json()
    assert {a["decision"] for a in approvals} == {"approved", "rejected"}

    # export PDF (customer download allowed by default)
    r = client.get(f"/api/projects/{pid}/export/pdf", headers=ch)
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    client.patch(f"/api/projects/{pid}", headers=dh, json={"allow_customer_downloads": False})
    assert client.get(f"/api/projects/{pid}/export/pdf", headers=ch).status_code == 403
    assert client.get(f"/api/projects/{pid}/export/pdf", headers=dh).status_code == 200

    # 15. persistence: versions and history are stored
    hist = client.get(f"/api/customers/{cid}/history", headers=dh).json()
    assert hist["projects"][0]["id"] == pid and len(hist["decisions"]) == 2
    dash = client.get("/api/dashboard", headers=dh).json()
    assert dash["stats"]["total_projects"] >= 1 and dash["stats"]["generated_elevations"] >= 4
    act = client.get(f"/api/projects/{pid}/activity", headers=dh).json()
    assert {"project.created", "elevation.approved", "modification.requested"} <= {a["action"] for a in act}


def test_cross_designer_isolation(client):
    ah, _ = register_designer(client, "Designer A")
    bh, _ = register_designer(client, "Designer B")
    pid = client.post("/api/projects", headers=ah, json={"name": "Private", "floors": 1}).json()["id"]
    cid = client.post("/api/customers", headers=ah, json={"full_name": "Cust", "email": unique_email()}).json()["id"]
    up = client.post(f"/api/projects/{pid}/uploads", headers=ah, files={"file": ("p.png", png_bytes())},
                     data={"kind": "photo", "view": "front", "analyze": "false"}).json()
    assert client.get(f"/api/projects/{pid}", headers=bh).status_code == 404
    assert client.get(f"/api/uploads/{up['id']}/file", headers=bh).status_code == 404
    assert client.get(f"/api/uploads/{up['id']}/file", headers=ah).status_code == 200
    assert client.get(f"/api/customers/{cid}", headers=bh).status_code == 404
    assert client.post("/api/projects", headers=bh, json={"name": "Steal", "floors": 1, "customer_id": cid}).status_code == 400
    assert client.delete(f"/api/projects/{pid}", headers=bh).status_code == 404


def test_project_list_search_filter_pagination(client):
    h, _ = register_designer(client)
    for i in range(5):
        client.post("/api/projects", headers=h, json={"name": f"Villa {i}", "floors": 1 + i % 2, "location": "Pune" if i % 2 else "Goa"})
    r = client.get("/api/projects?page_size=2&page=2&sort=name", headers=h).json()
    assert r["total"] == 3 or r["total"] >= 3  # free plan max 3 projects
    assert len(r["items"]) <= 2
    r = client.get("/api/projects?q=goa", headers=h).json()
    assert all("Goa" in p["location"] for p in r["items"])


def test_project_quota_enforced(client):
    h, _ = register_designer(client)
    codes = [client.post("/api/projects", headers=h, json={"name": f"P{i}", "floors": 1}).status_code for i in range(4)]
    assert codes == [201, 201, 201, 402]


def test_cross_customer_isolation(client):
    from tests.conftest import login

    dh, _ = register_designer(client, "Isolation Designer")
    email_a = unique_email("cust_a")
    cid_a = client.post("/api/customers", headers=dh, json={"full_name": "Customer A", "email": email_a}).json()["id"]
    inv_a = client.post(f"/api/customers/{cid_a}/invite", headers=dh).json()["dev_token"]
    client.post("/api/auth/reset-password", json={"token": inv_a, "password": "CustAPass1"})

    pid = client.post("/api/projects", headers=dh, json={
        "name": "A Residence", "customer_id": cid_a, "floors": 1, "building_width": 8, "building_depth": 10,
    }).json()["id"]
    st = client.post(f"/api/projects/{pid}/structure/from-project", headers=dh).json()
    g2 = dict(st["geometry"])
    g2["provenance"] = {**g2["provenance"], "floor_height": "user_confirmed"}
    client.post(f"/api/projects/{pid}/structure/versions", headers=dh, json={"geometry": g2, "confirm": True})
    client.post(f"/api/projects/{pid}/elevations/generate", headers=dh, json={"styles": ["modern"], "count": 1})
    run_jobs()
    el_id = client.get(f"/api/projects/{pid}/elevations", headers=dh).json()[0]["id"]
    client.post(f"/api/projects/{pid}/share", headers=dh)
    client.post(f"/api/elevations/{el_id}/share", headers=dh)

    # Seeded demo customer B signs in and attempts to access Customer A's shared project and elevation
    ch_b = login(client, "customer@demo.example.com")
    assert all(p["id"] != pid for p in client.get("/api/projects", headers=ch_b).json()["items"])
    assert client.get(f"/api/projects/{pid}", headers=ch_b).status_code == 404
    assert client.get(f"/api/projects/{pid}/elevations", headers=ch_b).status_code == 404
    assert client.get(f"/api/elevations/{el_id}", headers=ch_b).status_code == 404
    assert client.post(f"/api/projects/{pid}/comments", headers=ch_b, json={"body": "snooping"}).status_code == 404
    assert client.post(f"/api/elevations/{el_id}/decision", headers=ch_b, json={"decision": "approved"}).status_code == 404
    assert client.post(f"/api/elevations/{el_id}/favorite", headers=ch_b).status_code == 404
    assert client.get(f"/api/projects/{pid}/export/pdf", headers=ch_b).status_code == 404

    # Customer A can access and act on their own shared project
    ch_a = login(client, email_a, "CustAPass1")
    assert client.get(f"/api/projects/{pid}", headers=ch_a).status_code == 200
    assert client.get(f"/api/elevations/{el_id}", headers=ch_a).status_code == 200
    notes_a = client.get("/api/notifications", headers=ch_a).json()["items"]
    assert notes_a
    # Customer B cannot mark Customer A's notification as read
    assert client.post(f"/api/notifications/{notes_a[0]['id']}/read", headers=ch_b).status_code == 404
