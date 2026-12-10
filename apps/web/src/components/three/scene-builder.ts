// Reusable Three.js Scene Factory converting SceneModel / HomeScene into an optimized,
// hierarchically organized THREE.Group with separate Structure & ElevationDesign groups,
// merged static BufferGeometries, InstancedMesh batching for repeated elements, and clean disposal.
import {
  buildScene,
  generateTexture,
  type ElevationDesign,
  type HomeScene,
  type Material,
  type Part,
  type SceneModel,
  type SceneOptions,
  type StructureGeometry,
  type Zone,
} from "@aes/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const texCache = new Map<string, THREE.DataTexture | null>();

function texture(pattern: string, color: string): THREE.DataTexture | null {
  const key = `${pattern}|${color}`;
  if (texCache.has(key)) return texCache.get(key)!;
  const t = generateTexture(pattern, color, 128);
  if (!t) {
    texCache.set(key, null);
    return null;
  }
  const tex = new THREE.DataTexture(t.data, t.size, t.size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

export interface MaterialLookup {
  get(code: string): Material | undefined;
}

export function lookup(materials: Material[]): MaterialLookup {
  const m = new Map(materials.map((x) => [x.code, x]));
  return { get: (c) => m.get(c) };
}

const FALLBACK: Material = {
  id: "", code: "unknown", name: "Unknown", category: "paint", color_hex: "#cccccc", roughness: 0.8, metalness: 0, opacity: 1,
  texture: "none", texture_scale: 1, cost_tier: "standard", description: null, is_active: true,
};

export function makeMaterial(
  mat: Material | undefined,
  overrideColor?: string,
  doubleSide = false,
  role?: string,
  nightMood = false,
): THREE.MeshStandardMaterial {
  const m = mat ?? FALLBACK;
  const color = overrideColor ?? m.color_hex;
  if (role === "window_backing") {
    const backing = new THREE.MeshStandardMaterial({
      name: nightMood ? "window_backing_lit" : "window_backing",
      color: nightMood ? "#f3c778" : "#18202a",
      roughness: 0.92,
      metalness: 0.04,
      ...(nightMood ? { emissive: new THREE.Color("#f5b95b"), emissiveIntensity: 0.48 } : {}),
    });
    backing.userData.repeat = 1;
    backing.userData.materialCode = m.code;
    return backing;
  }
  const tex = m.texture !== "none" ? texture(m.texture, color) : null;
  const isJaali = m.texture === "jaali";
  const isGlass = m.category === "glass";
  if (isGlass) {
    const glassMat = new THREE.MeshPhysicalMaterial({
      name: overrideColor ? `${m.code}_${overrideColor.replace("#", "")}` : m.code,
      color: color || "#8bb6cf",
      roughness: 0.07,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      ior: 1.52,
      reflectivity: 0.92,
      emissive: new THREE.Color(nightMood ? "#2e4866" : "#1f354d"),
      emissiveIntensity: nightMood ? 0.2 : 0.08,
      transparent: true,
      opacity: Math.max(0.32, Math.min(0.62, m.opacity < 1 ? m.opacity : 0.45)),
      side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      depthWrite: false,
    });
    glassMat.userData.repeat = 1;
    glassMat.userData.materialCode = m.code;
    return glassMat;
  }
  const bumpScale =
    m.texture === "stacked_stone" || m.texture === "stone" || m.texture === "brick"
      ? 0.028
      : m.texture === "wood" || m.texture === "wood_slat" || m.texture === "roof_tile"
        ? 0.02
        : 0.012;
  const material = new THREE.MeshStandardMaterial({
    name: overrideColor ? `${m.code}_${overrideColor.replace("#", "")}` : m.code,
    color: tex ? "#ffffff" : color,
    ...(tex ? { map: tex, bumpMap: tex, bumpScale } : {}),
    roughness: m.roughness,
    metalness: m.metalness,
    transparent: m.opacity < 1 || isJaali,
    opacity: m.opacity,
    alphaTest: isJaali ? 0.5 : 0,
    side: doubleSide || isJaali ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: m.opacity >= 1,
  });
  material.userData.repeat = tex ? generateRepeat(m) : 1;
  material.userData.materialCode = m.code;
  return material;
}

function generateRepeat(m: Material): number {
  const base: Record<string, number> = {
    plaster: 1.5, concrete: 2.4, stone: 1.8, stacked_stone: 1.2, marble: 1.6, wood: 1, wood_slat: 0.8,
    brick: 0.9, tile: 0.6, roof_tile: 1.2, standing_seam: 1.5, jaali: 0.6,
  };
  return (base[m.texture] ?? 1) * (m.texture_scale || 1);
}

/** Box geometry whose UVs are scaled to metres so textures keep real-world size on any box. */
function boxGeometry(size: [number, number, number], repeat: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const faceDims: [number, number][] = [
    [size[2], size[1]], [size[2], size[1]],
    [size[0], size[2]], [size[0], size[2]],
    [size[0], size[1]], [size[0], size[1]],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * faceDims[f][0]) / repeat, (uv.getY(i) * faceDims[f][1]) / repeat);
    }
  }
  return g;
}

function meshGeometry(positions: number[], repeat: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  const uvs: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    uvs.push(positions[i] / repeat, (positions[i + 1] + positions[i + 2]) / repeat);
  }
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

export interface BuiltScene {
  group: THREE.Group;
  structureGroup: THREE.Group;
  decorationGroup: THREE.Group;
  model: SceneModel;
  stats: { meshCount: number; instancedCount: number; drawCallsEstimate: number };
  dispose: () => void;
}

export interface BuiltSubgroup {
  group: THREE.Group;
  model: SceneModel;
  stats: { meshCount: number; instancedCount: number; drawCallsEstimate: number };
  dispose: () => void;
}

function materialKey(p: Part, design: ElevationDesign): { code: string; color?: string } {
  const color = p.color ?? (p.zone ? design.palette?.[p.zone as Zone] : undefined);
  return { code: p.material, color };
}

function isDecorationPart(p: Part): boolean {
  return p.category === "decoration" || p.role.startsWith("element:");
}

function isRoofOrStairPart(role: string): boolean {
  return role === "roof" || role === "roof_slab" || role === "parapet" || role === "gable_wall" || role === "shed_wall" || role.startsWith("stair_");
}

function isFoundationPart(role: string): boolean {
  return role === "foundation" || role === "plinth";
}

function buildSceneParts(
  model: SceneModel,
  design: ElevationDesign,
  materials: MaterialLookup,
  opts: { wireframe?: boolean; night?: boolean; filter: "all" | "structural" | "decoration"; geometry: StructureGeometry },
): BuiltScene {
  const { geometry } = opts;
  const group = new THREE.Group();
  group.name = "HomeScene";
  group.userData = { schemaVersion: "1.0", units: "m", width: geometry.width, depth: geometry.depth };

  const structureGroup = new THREE.Group();
  structureGroup.name = "Structure";
  structureGroup.userData = { category: "structural" };

  const foundationGroup = new THREE.Group();
  foundationGroup.name = "Foundation";
  foundationGroup.userData = { category: "structural", role: "foundation" };
  structureGroup.add(foundationGroup);

  const roofGroup = new THREE.Group();
  roofGroup.name = "Roof";
  roofGroup.userData = { category: "structural", role: "roof" };
  structureGroup.add(roofGroup);

  const decorationGroup = new THREE.Group();
  decorationGroup.name = "ElevationDesign";
  decorationGroup.userData = { category: "decoration" };

  const floorGroups = new Map<number, THREE.Group>();
  const getFloorGroup = (idx: number): THREE.Group => {
    let fg = floorGroups.get(idx);
    if (!fg) {
      fg = new THREE.Group();
      fg.name = `Floor_${idx}`;
      fg.userData = { category: "structural", floorIndex: idx };
      floorGroups.set(idx, fg);
      structureGroup.add(fg);
    }
    return fg;
  };

  const resolveParentGroup = (p: Part): THREE.Group => {
    if (isDecorationPart(p)) return decorationGroup;
    if (isFoundationPart(p.role)) return foundationGroup;
    if (p.floorIndex !== undefined) return getFloorGroup(p.floorIndex);
    if (isRoofOrStairPart(p.role)) return roofGroup;
    return structureGroup;
  };

  if (opts.filter !== "decoration") group.add(structureGroup);
  if (opts.filter !== "structural") group.add(decorationGroup);

  const owned: { dispose(): void }[] = [];
  const matCache = new Map<string, THREE.MeshStandardMaterial>();
  const wire = !!opts.wireframe;
  const nightMood = !!opts.night;

  const getMat = (code: string, color?: string, doubleSide = false, role?: string) => {
    const k = `${code}|${color ?? ""}|${doubleSide}|${wire}|${role === "window_backing" ? "wb" : ""}|${nightMood ? "n" : "d"}`;
    let m = matCache.get(k);
    if (!m) {
      m = makeMaterial(materials.get(code), color, doubleSide, role, nightMood);
      m.wireframe = wire;
      matCache.set(k, m);
      owned.push(m);
    }
    return m;
  };

  const buckets = new Map<string, { parent: THREE.Group; mat: THREE.MeshStandardMaterial; role: string; facade?: string; zone?: string; geos: THREE.BufferGeometry[] }>();
  const instanceCandidates = new Map<string, { parent: THREE.Group; mat: THREE.MeshStandardMaterial; size: [number, number, number]; rep: number; role: string; items: Part[] }>();
  let meshCount = 0;
  let instancedCount = 0;

  for (const p of model.parts) {
    const isDeco = isDecorationPart(p);
    if (opts.filter === "structural" && isDeco) continue;
    if (opts.filter === "decoration" && !isDeco) continue;

    const { code, color } = materialKey(p, design);
    const isMesh = p.kind === "mesh";
    const mat = getMat(code, color, isMesh, p.role);
    const rep = mat.userData.repeat as number;
    const parent = resolveParentGroup(p);

    if (p.kind === "box") {
      if (p.elementId || p.rotationY) {
        const geo = boxGeometry(p.size, rep);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = `${p.role}_${p.elementId ?? meshCount}`;
        mesh.position.set(...p.center);
        if (p.rotationY) mesh.rotation.y = p.rotationY;
        mesh.castShadow = mesh.receiveShadow = mat.opacity >= 1;
        mesh.userData = {
          ...(p.elementId ? { elementId: p.elementId, homeSceneId: p.elementId } : {}),
          role: p.role,
          category: p.category ?? (isDeco ? "decoration" : "structural"),
          ...(p.floorIndex !== undefined ? { floorIndex: p.floorIndex } : {}),
          ...(p.facade ? { facade: p.facade } : {}),
          ...(p.zone ? { zone: p.zone } : {}),
        };
        parent.add(mesh);
        owned.push(geo);
        meshCount += 1;
        continue;
      }
      if (p.role === "baluster" || p.role === "stair_step" || p.role === "porch_step") {
        const ik = `${parent.name}|${p.role}|${code}|${color ?? ""}|${p.size.map((n) => n.toFixed(3)).join("x")}`;
        let entry = instanceCandidates.get(ik);
        if (!entry) {
          entry = { parent, mat, size: p.size, rep, role: p.role, items: [] };
          instanceCandidates.set(ik, entry);
        }
        entry.items.push(p);
        continue;
      }
      const geo = boxGeometry(p.size, rep);
      geo.translate(...p.center);
      const k = `${parent.name}|${p.role}|${p.facade ?? ""}|${p.zone ?? ""}|${code}|${color ?? ""}|${isMesh}`;
      if (!buckets.has(k)) buckets.set(k, { parent, mat, role: p.role, facade: p.facade, zone: p.zone, geos: [] });
      buckets.get(k)!.geos.push(geo);
    } else {
      const geo = meshGeometry(p.positions, rep);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = p.elementId ? `${p.role}_${p.elementId}` : `${p.role}_mesh_${meshCount}`;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData = {
        ...(p.elementId ? { elementId: p.elementId, homeSceneId: p.elementId } : {}),
        role: p.role,
        category: p.category ?? (isDeco ? "decoration" : "structural"),
        ...(p.floorIndex !== undefined ? { floorIndex: p.floorIndex } : {}),
        ...(p.zone ? { zone: p.zone } : {}),
      };
      parent.add(mesh);
      owned.push(geo);
      meshCount += 1;
    }
  }

  const dummy = new THREE.Object3D();
  for (const { parent, mat, size, rep, role, items } of instanceCandidates.values()) {
    if (items.length >= 4) {
      const geo = boxGeometry(size, rep);
      const inst = new THREE.InstancedMesh(geo, mat, items.length);
      inst.name = `${parent.name}_${role}_instanced`;
      inst.castShadow = inst.receiveShadow = mat.opacity >= 1;
      inst.userData = { role, category: "structural", instanceCount: items.length };
      items.forEach((it, i) => {
        if (it.kind !== "box") return;
        dummy.position.set(...it.center);
        dummy.rotation.set(0, it.rotationY ?? 0, 0);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      parent.add(inst);
      owned.push(geo);
      instancedCount += items.length;
      meshCount += 1;
    } else {
      for (const it of items) {
        if (it.kind !== "box") continue;
        const geo = boxGeometry(size, rep);
        geo.translate(...it.center);
        const bk = `${parent.name}|${role}|${it.facade ?? ""}|${it.zone ?? ""}|${mat.name}`;
        if (!buckets.has(bk)) buckets.set(bk, { parent, mat, role, facade: it.facade, zone: it.zone, geos: [] });
        buckets.get(bk)!.geos.push(geo);
      }
    }
  }

  for (const { parent, mat, role, facade, zone, geos } of buckets.values()) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = `${parent.name}_${role}_${meshCount}`;
    mesh.castShadow = mat.opacity >= 1;
    mesh.receiveShadow = true;
    mesh.userData = {
      role,
      category: parent === decorationGroup ? "decoration" : "structural",
      ...(facade ? { facade } : {}),
      ...(zone ? { zone } : {}),
    };
    parent.add(mesh);
    owned.push(merged);
    meshCount += 1;
  }

  return {
    group,
    structureGroup,
    decorationGroup,
    model,
    stats: { meshCount, instancedCount, drawCallsEstimate: meshCount },
    dispose: () => owned.forEach((o) => o.dispose()),
  };
}

export function buildThreeScene(
  geometry: StructureGeometry,
  design: ElevationDesign,
  materials: MaterialLookup,
  opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
): BuiltScene {
  const model = buildScene(geometry, design, opts);
  return buildSceneParts(model, design, materials, { wireframe: opts?.wireframe, night: opts?.night, filter: "all", geometry });
}

/** Build ONLY the sealed Structure Three.js subgroup (Foundation, Floor_0..N, Roof slab). */
export function buildStructureSubgroup(
  geometry: StructureGeometry,
  design: ElevationDesign,
  materials: MaterialLookup,
  opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
): BuiltSubgroup {
  const model = buildScene(geometry, design, opts);
  const built = buildSceneParts(model, design, materials, { wireframe: opts?.wireframe, night: opts?.night, filter: "structural", geometry });
  return { group: built.structureGroup, model: built.model, stats: built.stats, dispose: built.dispose };
}

/** Build ONLY the ElevationDesign Three.js subgroup (facade elements, roof/parapet overrides, lighting). */
export function buildDecorationSubgroup(
  geometry: StructureGeometry,
  design: ElevationDesign,
  materials: MaterialLookup,
  opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
): BuiltSubgroup {
  const model = buildScene(geometry, design, opts);
  const built = buildSceneParts(model, design, materials, { wireframe: opts?.wireframe, night: opts?.night, filter: "decoration", geometry });
  return { group: built.decorationGroup, model: built.model, stats: built.stats, dispose: built.dispose };
}

/** Build a Three.js scene directly from a canonical HomeScene JSON descriptor alongside optional design overlays. */
export function buildHomeThreeScene(
  homeScene: HomeScene,
  geometry: StructureGeometry,
  design: ElevationDesign,
  materials: MaterialLookup,
  opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
): BuiltScene {
  const built = buildThreeScene(geometry, design, materials, opts);
  built.group.userData = {
    ...built.group.userData,
    schemaVersion: homeScene.schema_version,
    projectId: homeScene.project.project_id ?? null,
    structureVersionId: homeScene.project.structure_version_id ?? null,
    versionNumber: homeScene.project.version_number ?? null,
    units: homeScene.units,
    structuralIdsCount: homeScene.groups.structural_ids.length,
    openingIdsCount: homeScene.groups.opening_ids.length,
  };
  return built;
}
