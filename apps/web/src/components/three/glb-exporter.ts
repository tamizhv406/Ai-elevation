// Canonical binary GLB exporter & validator powered by Three.js GLTFExporter + GLTFLoader (R2.2 & R2.6).
// Exports complete multi-layer hierarchy (Structure + ElevationDesign), materials, object names/IDs (extras), transforms, and metric scale.

import {
  neutralDesign,
  structureToHomeScene,
  type ElevationDesign,
  type HomeScene,
  type Material,
  type StructureGeometry,
} from "@aes/shared";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { buildHomeThreeScene, lookup } from "./scene-builder";

export type GlbExportMode = "combined" | "structure";

export interface GlbValidationSummary {
  valid: boolean;
  byteLength: number;
  nodeCount: number;
  meshCount: number;
  materialCount: number;
  schemaVersion: string | null;
  names: string[];
  groups: {
    hasStructure: boolean;
    hasElevationDesign: boolean;
  };
}

export interface GlbExportResult {
  buffer: ArrayBuffer;
  blob: Blob;
  filename: string;
  summary: GlbValidationSummary;
}

function slugPart(raw: string | undefined | null, fallback: string, maxLen = 48): string {
  const slug = (raw || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen);
  return slug || fallback;
}

export function buildGlbFilename(
  projectName?: string,
  versionNumber?: number | null,
  suffix = "structure",
  elevationName?: string,
): string {
  const projSlug = slugPart(projectName, elevationName ? "project" : "elevation-studio-building", 60);
  const elevSlug = elevationName ? `-${slugPart(elevationName, "elevation", 40)}` : "";
  const ver = typeof versionNumber === "number" ? `-v${versionNumber}` : "";
  return `${projSlug}${elevSlug}${ver}-${suffix}.glb`;
}

/** Validate a binary glTF 2.0 (GLB) buffer header, chunk framing, and JSON scene contents. */
export function validateGlbBuffer(buffer: ArrayBuffer): GlbValidationSummary {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 28) {
    throw new Error("Invalid GLB binary: buffer too small");
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) {
    throw new Error("Invalid GLB binary: missing 'glTF' magic header");
  }
  const version = view.getUint32(4, true);
  if (version !== 2) {
    throw new Error(`Unsupported glTF version: ${version}`);
  }
  const totalLen = view.getUint32(8, true);
  if (totalLen !== buffer.byteLength) {
    throw new Error(`Corrupt GLB binary: declared length ${totalLen} != buffer length ${buffer.byteLength}`);
  }
  const jsonLen = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a || 20 + jsonLen > buffer.byteLength) {
    throw new Error("Invalid GLB binary: missing JSON chunk");
  }
  const jsonText = new TextDecoder("utf-8").decode(new Uint8Array(buffer, 20, jsonLen));
  const doc = JSON.parse(jsonText) as {
    asset?: { version?: string; extras?: Record<string, unknown> };
    scenes?: { name?: string; extras?: Record<string, unknown> }[];
    nodes?: { name?: string; extras?: Record<string, unknown> }[];
    meshes?: unknown[];
    materials?: unknown[];
    buffers?: { byteLength?: number }[];
  };
  const nodes = doc.nodes ?? [];
  const meshes = doc.meshes ?? [];
  const materials = doc.materials ?? [];
  if (!nodes.length || !meshes.length) {
    throw new Error("Exported GLB contains no 3D meshes or scene nodes");
  }
  const binHeaderOffset = 20 + jsonLen;
  if (binHeaderOffset + 8 <= buffer.byteLength) {
    const binLen = view.getUint32(binHeaderOffset, true);
    const binType = view.getUint32(binHeaderOffset + 4, true);
    if (binType !== 0x004e4942 || binLen === 0) {
      throw new Error("Invalid GLB binary: corrupt or empty BIN chunk");
    }
  }
  const readSchemaVersion = (extras?: Record<string, unknown>) =>
    typeof extras?.schemaVersion === "string" ? extras.schemaVersion : null;
  const schemaVersion =
    readSchemaVersion(doc.asset?.extras) ??
    doc.scenes?.map((s) => readSchemaVersion(s.extras)).find((v): v is string => v !== null) ??
    readSchemaVersion(nodes.find((n) => n.name === "HomeScene")?.extras) ??
    nodes.map((n) => readSchemaVersion(n.extras)).find((v): v is string => v !== null) ??
    null;
  const names = nodes.map((n) => n.name).filter((n): n is string => Boolean(n));
  return {
    valid: true,
    byteLength: buffer.byteLength,
    nodeCount: nodes.length,
    meshCount: meshes.length,
    materialCount: materials.length,
    schemaVersion,
    names,
    groups: {
      hasStructure: names.includes("Structure"),
      hasElevationDesign: names.includes("ElevationDesign"),
    },
  };
}

/** Build a clean export clone expanding InstancedMeshes for universal viewer compatibility without altering live scene. */
export function cloneForExport(
  source: THREE.Object3D,
  options?: { homeScene?: HomeScene; includeHidden?: boolean },
): { root: THREE.Group; cleanup: () => void } {
  const canSerializeTextures = typeof document !== "undefined";
  const includeHidden = Boolean(options?.includeHidden);
  const homeScene = options?.homeScene;
  const clonedMaterials: THREE.Material[] = [];

  const sanitizeMaterial = (mat: THREE.Material): THREE.Material => {
    if (canSerializeTextures) return mat;
    const m = mat.clone() as THREE.MeshStandardMaterial;
    if ("map" in m && m.map) {
      m.map = null;
      m.needsUpdate = true;
    }
    if ("bumpMap" in m && m.bumpMap) {
      m.bumpMap = null;
      m.needsUpdate = true;
    }
    clonedMaterials.push(m);
    return m;
  };

  const mapObject = (obj: THREE.Object3D): THREE.Object3D | null => {
    if (obj.userData?.helper) return null;
    if (!includeHidden && !obj.visible && obj.userData?.category === "decoration") return null;
    if ((obj as THREE.InstancedMesh).isInstancedMesh) {
      const inst = obj as THREE.InstancedMesh;
      const grp = new THREE.Group();
      grp.name = inst.name || "InstancedGroup";
      grp.userData = { ...inst.userData };
      grp.position.copy(inst.position);
      grp.rotation.copy(inst.rotation);
      grp.scale.copy(inst.scale);
      const mat = sanitizeMaterial(Array.isArray(inst.material) ? inst.material[0] : inst.material);
      const matrix = new THREE.Matrix4();
      for (let i = 0; i < inst.count; i++) {
        inst.getMatrixAt(i, matrix);
        const child = new THREE.Mesh(inst.geometry, mat);
        child.name = `${grp.name}_${i}`;
        child.userData = { ...inst.userData, instanceIndex: i };
        child.applyMatrix4(matrix);
        grp.add(child);
      }
      return grp;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const srcMesh = obj as THREE.Mesh;
      const mat = Array.isArray(srcMesh.material)
        ? srcMesh.material.map(sanitizeMaterial)
        : sanitizeMaterial(srcMesh.material);
      const mesh = new THREE.Mesh(srcMesh.geometry, mat);
      mesh.name = srcMesh.name;
      mesh.position.copy(srcMesh.position);
      mesh.rotation.copy(srcMesh.rotation);
      mesh.scale.copy(srcMesh.scale);
      mesh.userData = { ...srcMesh.userData };
      return mesh;
    }
    const group = new THREE.Group();
    group.name = obj.name;
    group.position.copy(obj.position);
    group.rotation.copy(obj.rotation);
    group.scale.copy(obj.scale);
    group.userData = { ...obj.userData };
    for (const ch of obj.children) {
      const mapped = mapObject(ch);
      if (mapped) group.add(mapped);
    }
    return group;
  };

  const mappedRoot = mapObject(source);
  const root = mappedRoot instanceof THREE.Group ? mappedRoot : new THREE.Group();
  if (!(mappedRoot instanceof THREE.Group) && mappedRoot) root.add(mappedRoot);
  if (!root.name) root.name = "HomeScene";
  if (homeScene) {
    root.userData = {
      ...root.userData,
      schemaVersion: homeScene.schema_version,
      units: homeScene.units,
      projectId: homeScene.project.project_id ?? null,
      structureVersionId: homeScene.project.structure_version_id ?? null,
      versionNumber: homeScene.project.version_number ?? null,
    };
  }
  root.updateMatrixWorld(true);
  return {
    root,
    cleanup: () => clonedMaterials.forEach((m) => m.dispose()),
  };
}

export async function exportThreeSceneToGlb(
  source: THREE.Object3D,
  options?: { homeScene?: HomeScene; filename?: string; includeDecoration?: boolean; includeHidden?: boolean },
): Promise<GlbExportResult> {
  const { root, cleanup } = cloneForExport(source, {
    homeScene: options?.homeScene,
    includeHidden: options?.includeHidden,
  });
  if (options?.includeDecoration === false) {
    const decor = root.getObjectByName("ElevationDesign");
    if (decor) root.remove(decor);
  }
  let hasMesh = false;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) hasMesh = true;
  });
  if (!hasMesh) {
    cleanup();
    throw new Error("Exported GLB contains no 3D meshes or scene nodes");
  }
  try {
    const exporter = new GLTFExporter();
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        root,
        (result) => {
          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            reject(new Error("GLTFExporter did not produce a binary ArrayBuffer"));
          }
        },
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
        { binary: true, onlyVisible: false },
      );
    });
    const summary = validateGlbBuffer(buffer);
    const filename =
      options?.filename ??
      buildGlbFilename(options?.homeScene?.project.project_name, options?.homeScene?.project.version_number);
    const blob = new Blob([buffer], { type: "model/gltf-binary" });
    return { buffer, blob, filename, summary };
  } finally {
    cleanup();
  }
}

/** Export either a Combined (Structure + ElevationDesign) or sealed Structure-only binary GLB directly from canonical scene data. */
export async function exportElevationToGlb(opts: {
  homeScene?: HomeScene;
  geometry: StructureGeometry;
  design: ElevationDesign;
  materials: Material[];
  mode: GlbExportMode;
  includeHidden?: boolean;
  projectName?: string;
  elevationName?: string;
  versionNumber?: number | null;
}): Promise<GlbExportResult> {
  const includeDecoration = opts.mode === "combined";
  const includeHidden = Boolean(opts.includeHidden);
  const designForBuild = includeDecoration ? opts.design : neutralDesign();
  const homeScene =
    opts.homeScene ??
    structureToHomeScene(
      opts.geometry,
      {
        projectName: opts.projectName,
        versionNumber: opts.versionNumber ?? undefined,
      },
      includeDecoration ? designForBuild : null,
    );

  const built = buildHomeThreeScene(homeScene, opts.geometry, designForBuild, lookup(opts.materials), {
    includeHidden,
  });

  try {
    const filename = buildGlbFilename(
      opts.projectName ?? homeScene.project.project_name,
      opts.versionNumber ?? homeScene.project.version_number,
      opts.mode,
      opts.elevationName,
    );
    return await exportThreeSceneToGlb(built.group, {
      homeScene,
      filename,
      includeDecoration,
      includeHidden,
    });
  } finally {
    built.dispose();
  }
}

export async function parseGlbWithLoader(
  buffer: ArrayBuffer,
): Promise<{ gltf: GLTF; bounds: THREE.Box3; size: THREE.Vector3; meshNames: string[]; nodeNames: string[] }> {
  validateGlbBuffer(buffer);
  const loader = new GLTFLoader();
  const gltf = await new Promise<GLTF>((resolve, reject) => {
    loader.parse(buffer, "", resolve, (err) => reject(err instanceof Error ? err : new Error(String(err))));
  });
  gltf.scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(gltf.scene);
  const size = bounds.getSize(new THREE.Vector3());
  const meshNames: string[] = [];
  const nodeNames: string[] = [];
  gltf.scene.traverse((o) => {
    if (o.name) nodeNames.push(o.name);
    if ((o as THREE.Mesh).isMesh && o.name) meshNames.push(o.name);
  });
  return { gltf, bounds, size, meshNames, nodeNames };
}
