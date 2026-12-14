import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

export type SupportedModelFormat = "glb" | "gltf" | "obj" | "stl";

export interface LoadedModel {
  group: THREE.Group;
  size: THREE.Vector3;
  center: THREE.Vector3;
  meshCount: number;
  unitScale: number;
  unitNote: string | null;
  dispose: () => void;
}

export class ModelLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelLoadError";
  }
}

function decodeText(buffer: ArrayBuffer): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder().decode(buffer);
  }
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 4096) {
    text += String.fromCharCode(...bytes.subarray(i, i + 4096));
  }
  return text;
}

function defaultModelMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: "#d8c7ae",
    roughness: 0.78,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      for (const val of Object.values(m)) {
        if (val && typeof val === "object" && "isTexture" in val) {
          (val as THREE.Texture).dispose();
        }
      }
      m.dispose();
    }
  });
}

function countMeshes(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) count += 1;
  });
  return count;
}

function checkExternalGltfRefs(text: string): void {
  let doc: { asset?: { version?: string }; buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ModelLoadError("Invalid glTF JSON file.");
  }
  if (!doc || typeof doc !== "object" || !doc.asset) {
    throw new ModelLoadError("Not a valid glTF document (missing asset metadata).");
  }
  const external = [
    ...(doc.buffers ?? []).map((b) => b.uri),
    ...(doc.images ?? []).map((i) => i.uri),
  ].filter((uri): uri is string => !!uri && !uri.startsWith("data:"));
  if (external.length > 0) {
    throw new ModelLoadError(
      `This .gltf file references external resources (${external.slice(0, 3).join(", ")}). Export a self-contained .glb or a .gltf with embedded buffers to preview it.`,
    );
  }
}

function normalizeAndMeasure(root: THREE.Group, format: SupportedModelFormat): LoadedModel {
  const meshCount = countMeshes(root);
  if (meshCount === 0) {
    disposeObjectTree(root);
    throw new ModelLoadError("The 3D file contains no mesh geometry to display.");
  }

  let ownedFallbackMat: THREE.MeshStandardMaterial | null = null;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (!mesh.material || (Array.isArray(mesh.material) && mesh.material.length === 0)) {
      ownedFallbackMat ??= defaultModelMaterial();
      mesh.material = ownedFallbackMat;
    }
  });

  root.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(root);
  const rawSize = rawBox.getSize(new THREE.Vector3());
  if (rawBox.isEmpty() || !Number.isFinite(rawSize.length()) || rawSize.length() <= 0) {
    disposeObjectTree(root);
    throw new ModelLoadError("The 3D model has an empty or invalid bounding box.");
  }

  let unitScale = 1;
  let unitNote: string | null = null;
  if (format === "obj" || format === "stl") {
    const biggest = Math.max(rawSize.x, rawSize.y, rawSize.z);
    if (biggest > 400) {
      unitScale = 0.001;
      unitNote = "Scaled from millimetres to metres for preview.";
    } else if (biggest > 80) {
      unitScale = 0.01;
      unitNote = "Scaled from centimetres to metres for preview.";
    }
  }
  if (unitScale !== 1) {
    root.scale.multiplyScalar(unitScale);
    root.updateMatrixWorld(true);
  }

  const scaledBox = new THREE.Box3().setFromObject(root);
  const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
  root.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);
  root.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(root);
  const size = finalBox.getSize(new THREE.Vector3());
  const center = finalBox.getCenter(new THREE.Vector3());

  return {
    group: root,
    size,
    center,
    meshCount,
    unitScale,
    unitNote,
    dispose: () => disposeObjectTree(root),
  };
}

/** Parse an uploaded GLB, glTF, OBJ, or STL buffer into a grounded, Y-up Three.js group. */
export async function parseImportedModelBuffer(format: string, buffer: ArrayBuffer): Promise<LoadedModel> {
  const fmt = format.toLowerCase() as SupportedModelFormat;
  if (!["glb", "gltf", "obj", "stl"].includes(fmt)) {
    throw new ModelLoadError(`Unsupported 3D preview format: .${format}`);
  }
  if (buffer.byteLength === 0) {
    throw new ModelLoadError("The 3D model file is empty.");
  }

  if (fmt === "glb" || fmt === "gltf") {
    const loader = new GLTFLoader();
    let input: ArrayBuffer | string = buffer;
    if (fmt === "gltf") {
      const text = decodeText(buffer);
      checkExternalGltfRefs(text);
      input = text;
    }
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        input,
        "",
        (res) => resolve(res),
        (err) => reject(new ModelLoadError(err instanceof Error ? err.message : "Could not parse glTF/GLB model.")),
      );
    });
    const wrapper = new THREE.Group();
    wrapper.add(gltf.scene);
    return normalizeAndMeasure(wrapper, fmt);
  }

  if (fmt === "obj") {
    const text = decodeText(buffer);
    const loader = new OBJLoader();
    let parsed: THREE.Group;
    try {
      parsed = loader.parse(text);
    } catch (err) {
      throw new ModelLoadError(err instanceof Error ? err.message : "Could not parse OBJ model.");
    }
    return normalizeAndMeasure(parsed, "obj");
  }

  const loader = new STLLoader();
  let geo: THREE.BufferGeometry;
  try {
    geo = loader.parse(buffer);
  } catch (err) {
    throw new ModelLoadError(err instanceof Error ? err.message : "Could not parse STL model.");
  }
  if (!geo.attributes.position || geo.attributes.position.count === 0) {
    geo.dispose();
    throw new ModelLoadError("The STL file contains no vertices.");
  }
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, defaultModelMaterial());
  mesh.rotation.x = -Math.PI / 2;
  const group = new THREE.Group();
  group.add(mesh);
  return normalizeAndMeasure(group, "stl");
}
