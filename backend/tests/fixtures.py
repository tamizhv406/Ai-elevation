"""Synthetic test inputs generated in code (no binary fixtures in the repo)."""
from __future__ import annotations

import json
import os
import struct
from pathlib import Path

import cv2
import numpy as np


def resolve_sample_blueprint(filename: str = "suresh-2-BHK-Smart-Home-blueprint.pdf") -> Path:
    """Resolve optional sample blueprint PDF from SAMPLE_BLUEPRINT_DIR or backend/tests/data/."""
    base = Path(os.environ.get("SAMPLE_BLUEPRINT_DIR") or (Path(__file__).resolve().parent / "data"))
    return base / filename


def floor_plan_png(width_px=800, depth_px=1000, door=(0.4, 0.55), windows=((0.1, 0.22), (0.72, 0.86))) -> bytes:
    """White canvas with a thick rectangular outline (front = bottom edge) and gaps for openings,
    plus thin interior walls and some text (which the analyser should ignore)."""
    img = np.full((depth_px + 200, width_px + 200), 255, np.uint8)
    x0, y0 = 100, 100
    x1, y1 = x0 + width_px, y0 + depth_px
    t = 14
    cv2.rectangle(img, (x0, y0), (x1, y1), 0, t)
    # front wall gaps
    for a, b in (door, *windows):
        cv2.line(img, (int(x0 + a * width_px), y1), (int(x0 + b * width_px), y1), 255, t + 4)
    cv2.line(img, (x0, y0 + depth_px // 2), (x1, y0 + depth_px // 2), 0, 8)
    cv2.line(img, (x0 + width_px // 2, y0), (x0 + width_px // 2, y0 + depth_px // 2), 0, 8)
    cv2.putText(img, "LIVING 4.2 x 5.0", (x0 + 40, y0 + depth_px // 2 + 120), cv2.FONT_HERSHEY_SIMPLEX, 1, 0, 1)
    return cv2.imencode(".png", img)[1].tobytes()


def facade_photo_jpg(floors=2, windows_per_floor=3) -> bytes:
    h, w = 900, 1200
    img = np.full((h, w, 3), (235, 225, 210), np.uint8)
    cv2.rectangle(img, (0, 780), (w, h), (90, 110, 90), -1)  # ground
    bx0, bx1, by0, by1 = 200, 1000, 180, 780
    cv2.rectangle(img, (bx0, by0), (bx1, by1), (200, 200, 205), -1)
    cv2.rectangle(img, (bx0, by0), (bx1, by1), (60, 60, 60), 3)
    floor_h = (by1 - by0) // floors
    for f in range(floors):
        top = by1 - (f + 1) * floor_h
        for k in range(windows_per_floor):
            cx = bx0 + (k + 1) * (bx1 - bx0) // (windows_per_floor + 1)
            if f == 0 and k == windows_per_floor // 2:
                cv2.rectangle(img, (cx - 45, by1 - 220), (cx + 45, by1 - 5), (50, 40, 35), -1)  # door
                continue
            cv2.rectangle(img, (cx - 60, top + 70), (cx + 60, top + 190), (70, 85, 100), -1)
            cv2.rectangle(img, (cx - 60, top + 70), (cx + 60, top + 190), (30, 30, 30), 3)
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])[1].tobytes()


def glb_box(w=9.0, h=7.0, d=12.0, translate=(0, 0, 0), scale=1.0) -> bytes:
    positions = np.array([[x, y, z] for x in (0, w) for y in (0, h) for z in (0, d)], dtype="<f4")
    bin_data = positions.tobytes()
    doc = {
        "asset": {"version": "2.0"},
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "translation": list(translate), "scale": [scale] * 3}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 8, "type": "VEC3",
                       "min": [0, 0, 0], "max": [w, h, d]}],
        "bufferViews": [{"buffer": 0, "byteLength": len(bin_data)}],
        "buffers": [{"byteLength": len(bin_data)}],
    }
    js = json.dumps(doc).encode()
    js += b" " * ((4 - len(js) % 4) % 4)
    bin_data += b"\0" * ((4 - len(bin_data) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(bin_data)
    return (b"glTF" + struct.pack("<II", 2, total) + struct.pack("<II", len(js), 0x4E4F534A) + js
            + struct.pack("<II", len(bin_data), 0x004E4942) + bin_data)


def obj_box(w=9000, h=7000, d=12000) -> bytes:
    lines = [f"v {x} {y} {z}" for x in (0, w) for y in (0, h) for z in (0, d)]
    lines += ["f 1 2 3", "f 2 3 4"]
    return ("\n".join(lines) + "\n").encode()


def stl_box(w=9.0, d=12.0, h=7.0) -> bytes:
    tris = [((0, 0, 0), (w, 0, 0), (w, d, 0)), ((0, 0, h), (w, d, h), (0, d, h))]
    out = b"\0" * 80 + struct.pack("<I", len(tris))
    for t in tris:
        out += struct.pack("<3f", 0, 0, 1) + b"".join(struct.pack("<3f", *v) for v in t) + b"\0\0"
    return out


def png_bytes(w=64, h=48) -> bytes:
    return cv2.imencode(".png", np.full((h, w, 3), 200, np.uint8))[1].tobytes()
