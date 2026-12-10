"""3D model parsing: GLB, glTF (JSON), OBJ and STL.

Extracts the world-space bounding box to obtain building width / depth / height.
- glTF/GLB: uses accessor min/max of POSITION attributes (required by the glTF spec) transformed by the
  node hierarchy of the default scene. glTF units are metres and +Y is up (per spec).
- OBJ: parses vertex lines; assumed +Y up.
- STL: binary or ASCII; assumed +Z up (common for CAD exports).
OBJ/STL are unitless: when extents look like millimetres or centimetres the values are converted and the
result is marked `inferred` so the designer confirms the unit.

Other CAD formats (DWG, IFC, SKP, RVT, 3DS, FBX) are NOT supported: they require a conversion pipeline
(e.g. Blender / IfcOpenShell) that is not part of this build.
"""
from __future__ import annotations

import json
import math
import re
import struct
from pathlib import Path

import numpy as np

SUPPORTED_3D = ("glb", "gltf", "obj", "stl")


class ModelError(ValueError):
    pass


# ------------------------------------------------------------------ glTF
def _quat_to_mat(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0],
        [0, 0, 0, 1],
    ])


def _node_matrix(node: dict) -> np.ndarray:
    if "matrix" in node:
        return np.array(node["matrix"], dtype=float).reshape(4, 4).T  # column-major
    t = np.eye(4)
    t[:3, 3] = node.get("translation", [0, 0, 0])
    r = _quat_to_mat(node.get("rotation", [0, 0, 0, 1]))
    s = np.diag(list(node.get("scale", [1, 1, 1])) + [1])
    return t @ r @ s


def _gltf_bbox(doc: dict) -> tuple[np.ndarray, np.ndarray, dict]:
    accessors = doc.get("accessors", [])
    meshes = doc.get("meshes", [])
    nodes = doc.get("nodes", [])
    scenes = doc.get("scenes", [])
    if not meshes:
        raise ModelError("The glTF file contains no meshes")
    lo = np.full(3, np.inf)
    hi = np.full(3, -np.inf)
    stats = {"meshes": len(meshes), "nodes": len(nodes), "primitives": 0}

    def mesh_corners(mi: int):
        for prim in meshes[mi].get("primitives", []):
            ai = prim.get("attributes", {}).get("POSITION")
            if ai is None or ai >= len(accessors):
                continue
            acc = accessors[ai]
            if "min" not in acc or "max" not in acc:
                raise ModelError("POSITION accessor lacks min/max bounds (invalid glTF)")
            stats["primitives"] += 1
            mn, mx = acc["min"], acc["max"]
            for cx in (mn[0], mx[0]):
                for cy in (mn[1], mx[1]):
                    for cz in (mn[2], mx[2]):
                        yield np.array([cx, cy, cz, 1.0])

    def visit(ni: int, parent: np.ndarray, depth: int = 0):
        nonlocal lo, hi
        if depth > 64 or ni >= len(nodes):
            return
        node = nodes[ni]
        m = parent @ _node_matrix(node)
        if "mesh" in node:
            for c in mesh_corners(node["mesh"]):
                p = (m @ c)[:3]
                lo = np.minimum(lo, p)
                hi = np.maximum(hi, p)
        for ch in node.get("children", []):
            visit(ch, m, depth + 1)

    if scenes and nodes:
        scene = scenes[doc.get("scene", 0) if doc.get("scene", 0) < len(scenes) else 0]
        for ni in scene.get("nodes", []):
            visit(ni, np.eye(4))
    if not np.isfinite(lo).all():
        # No scene graph: use raw mesh bounds.
        for mi in range(len(meshes)):
            for c in mesh_corners(mi):
                lo = np.minimum(lo, c[:3])
                hi = np.maximum(hi, c[:3])
    if not np.isfinite(lo).all():
        raise ModelError("No geometry with positions found in the glTF file")
    return lo, hi, stats


def parse_glb(data: bytes) -> tuple[np.ndarray, np.ndarray, dict]:
    if len(data) < 20 or data[:4] != b"glTF":
        raise ModelError("Not a GLB file (bad magic)")
    version, length = struct.unpack_from("<II", data, 4)
    if version != 2:
        raise ModelError(f"Unsupported GLB version {version}; only glTF 2.0 is supported")
    if length > len(data):
        raise ModelError("GLB file is truncated")
    chunk_len, chunk_type = struct.unpack_from("<II", data, 12)
    if chunk_type != 0x4E4F534A:  # 'JSON'
        raise ModelError("GLB first chunk is not JSON")
    doc = json.loads(data[20:20 + chunk_len].decode("utf-8"))
    return _gltf_bbox(doc)


def parse_gltf(data: bytes) -> tuple[np.ndarray, np.ndarray, dict, list[str]]:
    try:
        doc = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ModelError(f"Invalid glTF JSON: {e}") from e
    if not isinstance(doc, dict) or "asset" not in doc:
        raise ModelError("Not a glTF document (missing 'asset')")
    if not str(doc["asset"].get("version", "")).startswith("2"):
        raise ModelError("Only glTF 2.0 is supported")
    warnings = []
    external = [b.get("uri") for b in doc.get("buffers", []) if b.get("uri") and not b["uri"].startswith("data:")]
    if external:
        warnings.append("This .gltf references external buffer files (" + ", ".join(external[:3]) +
                        "). Dimensions were read, but the 3D preview needs a .glb or a .gltf with embedded buffers.")
    lo, hi, stats = _gltf_bbox(doc)
    return lo, hi, stats, warnings


# ------------------------------------------------------------------ OBJ / STL
_OBJ_V = re.compile(rb"^v\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)", re.M)


def parse_obj(data: bytes) -> np.ndarray:
    pts = _OBJ_V.findall(data)
    if len(pts) < 3:
        raise ModelError("OBJ file contains no vertices")
    try:
        return np.array(pts, dtype=float)
    except ValueError as e:
        raise ModelError("OBJ vertex data is malformed") from e


def parse_stl(data: bytes) -> np.ndarray:
    if len(data) >= 84:
        n = struct.unpack_from("<I", data, 80)[0]
        if 84 + n * 50 == len(data) and n > 0:
            arr = np.frombuffer(data, dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), count=n, offset=84)
            return arr["v"].reshape(-1, 3).astype(float)
    head = data[:512].lstrip().lower()
    if head.startswith(b"solid"):
        pts = re.findall(rb"vertex\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)\s+(-?[\d.eE+-]+)", data)
        if pts:
            return np.array(pts, dtype=float)
    raise ModelError("Not a valid STL file (neither binary nor ASCII layout matched)")


# ------------------------------------------------------------------ public
def validate_model_bytes(fmt: str, data: bytes) -> None:
    """Raise ModelError if the file is not a parseable model of the given format."""
    analyze_model_bytes(fmt, data)


def analyze_model_bytes(fmt: str, data: bytes) -> dict:
    fmt = fmt.lower()
    warnings: list[str] = []
    stats: dict = {}
    if fmt == "glb":
        lo, hi, stats = parse_glb(data)
        up = "y"
    elif fmt == "gltf":
        lo, hi, stats, warnings = parse_gltf(data)
        up = "y"
    elif fmt == "obj":
        pts = parse_obj(data)
        lo, hi = pts.min(axis=0), pts.max(axis=0)
        stats = {"vertices": int(len(pts))}
        up = "y"
    elif fmt == "stl":
        pts = parse_stl(data)
        lo, hi = pts.min(axis=0), pts.max(axis=0)
        stats = {"triangles": int(len(pts) // 3)}
        up = "z"
    else:
        raise ModelError(f"Unsupported 3D format: .{fmt}")

    ext = hi - lo
    if up == "y":
        width, height, depth = ext[0], ext[1], ext[2]
    else:
        width, depth, height = ext[0], ext[1], ext[2]
    if min(width, depth, height) <= 0 or not all(math.isfinite(v) for v in (width, depth, height)):
        raise ModelError("Model has a degenerate (flat or empty) bounding box")

    unit_note = "glTF units are metres by specification" if fmt in ("glb", "gltf") else "Assumed metres"
    provenance = "model_import"
    scale = 1.0
    if fmt in ("obj", "stl"):
        biggest = max(width, depth, height)
        if biggest > 400:
            scale, unit_note = 0.001, "Extents look like millimetres; converted to metres. Please confirm."
        elif biggest > 80:
            scale, unit_note = 0.01, "Extents look like centimetres; converted to metres. Please confirm."
        if scale != 1.0:
            provenance = "inferred"
            warnings.append(unit_note)
    width, depth, height = (round(float(v) * scale, 3) for v in (width, depth, height))
    if width < depth * 0.25 or depth < width * 0.25:
        warnings.append("Width and depth are very different; check that the model's front faces the -Z/+Z axis.")
    floors_est = max(1, int(round((height - 0.45) / 3.1)))

    conf = 0.9 if provenance == "model_import" else 0.5
    return {
        "method": f"model_parser_{fmt}_v1",
        "summary": f"Bounding box {width} x {depth} x {height} m (W x D x H).",
        "findings": {
            "width": {"value": width, "provenance": provenance, "confidence": conf, "note": unit_note},
            "depth": {"value": depth, "provenance": provenance, "confidence": conf, "note": unit_note},
            "height": {"value": height, "provenance": provenance, "confidence": conf,
                       "note": "Overall height including roof elements, if any"},
            "floor_count": {"value": floors_est, "provenance": "inferred", "confidence": 0.35,
                            "note": "Estimated from model height assuming ~3.1 m per floor"},
            "up_axis": up,
            "stats": stats,
        },
        "warnings": warnings,
    }


def analyze_model(path: Path, fmt: str) -> dict:
    return analyze_model_bytes(fmt, Path(path).read_bytes())
