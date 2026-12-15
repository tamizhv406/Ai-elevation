// Shared pure-Three.js scene builder factory (zero runtime dependency on `three` in @aes/shared).
// Consumed by both apps/web (WebGL / R3F) and apps/mobile (expo-gl) by injecting their `three` module and `mergeGeometries`.

import type { HomeScene } from "./home-scene";
import { buildInteriorParts } from "./interior";
import {
  buildScene,
  neutralDesign,
  type Part,
  type SceneModel,
  type SceneOptions,
  type SiteBounds,
} from "./model";
import { generateTexture } from "./textures";
import type { ElevationDesign, InteriorDesign, Material, StructureGeometry, Zone } from "./types";

export const MAX_TEX_CACHE = 64;

export interface MaterialLookup {
  get(code: string): Material | undefined;
}

export function lookup(materials: Material[]): MaterialLookup {
  const m = new Map(materials.map((x) => [x.code, x]));
  return { get: (c) => m.get(c) };
}

export const FALLBACK_MATERIAL: Material = {
  id: "",
  code: "unknown",
  name: "Unknown",
  category: "paint",
  color_hex: "#cccccc",
  roughness: 0.8,
  metalness: 0,
  opacity: 1,
  texture: "none",
  texture_scale: 1,
  cost_tier: "standard",
  description: null,
  is_active: true,
};

export function generateRepeat(m: Material): number {
  const base: Record<string, number> = {
    plaster: 1.5,
    concrete: 2.4,
    stone: 1.8,
    stacked_stone: 1.2,
    marble: 1.6,
    wood: 1,
    wood_slat: 0.8,
    brick: 0.9,
    tile: 0.6,
    roof_tile: 1.2,
    standing_seam: 1.5,
    jaali: 0.6,
  };
  return (base[m.texture] ?? 1) * (m.texture_scale || 1);
}

export interface Disposable {
  dispose(): void;
}

export interface BufferAttrLike {
  getX(index: number): number;
  getY(index: number): number;
  getZ(index: number): number;
  setXY(index: number, x: number, y: number): this;
}

export interface BufferGeometryLike extends Disposable {
  attributes: Record<string, BufferAttrLike | unknown>;
  setAttribute(name: string, attribute: unknown): this;
  computeVertexNormals(): void;
  translate(x: number, y: number, z: number): this;
}

export interface MaterialLike extends Disposable {
  name: string;
  wireframe: boolean;
  opacity: number;
  userData: Record<string, unknown>;
}

export interface DataTextureLike extends Disposable {
  wrapS: unknown;
  wrapT: unknown;
  colorSpace: unknown;
  magFilter: unknown;
  minFilter: unknown;
  generateMipmaps: boolean;
  anisotropy: number;
  needsUpdate: boolean;
}

export interface Object3DLike {
  name: string;
  position: { set(x: number, y: number, z: number): unknown };
  rotation: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown };
  castShadow: boolean;
  receiveShadow: boolean;
  userData: Record<string, unknown>;
  matrix: unknown;
  updateMatrix(): void;
}

export interface GroupLike extends Object3DLike {
  add(...objects: Object3DLike[]): unknown;
}

export interface InstancedMeshLike extends Object3DLike {
  setMatrixAt(index: number, matrix: unknown): void;
  instanceMatrix: { needsUpdate: boolean };
}

export interface ThreeLike<
  TGroup extends GroupLike = GroupLike,
  TMat extends MaterialLike = MaterialLike,
  TGeo extends BufferGeometryLike = BufferGeometryLike,
  TTex extends DataTextureLike = DataTextureLike,
> {
  RepeatWrapping: unknown;
  RGBAFormat: unknown;
  SRGBColorSpace: unknown;
  LinearFilter: unknown;
  LinearMipmapLinearFilter: unknown;
  DoubleSide: unknown;
  FrontSide: unknown;
  DataTexture: new (data: Uint8Array<ArrayBuffer>, width: number, height: number, format: never) => TTex;
  Color: new (color: string) => unknown;
  MeshStandardMaterial: new (params: Record<string, unknown>) => TMat;
  MeshPhysicalMaterial: new (params: Record<string, unknown>) => TMat;
  LineBasicMaterial: new (params: Record<string, unknown>) => Disposable;
  BoxGeometry: new (w: number, h: number, d: number) => TGeo;
  PlaneGeometry: new (w: number, h: number) => TGeo;
  BufferGeometry: new () => TGeo;
  Float32BufferAttribute: new (array: number[], itemSize: number) => unknown;
  Group: new () => TGroup;
  Mesh: new (geo: TGeo, mat: unknown) => Object3DLike;
  LineSegments: new (geo: TGeo, mat: unknown) => Object3DLike;
  Object3D: new () => Object3DLike;
  InstancedMesh: new (geo: TGeo, mat: TMat, count: number) => InstancedMeshLike;
}

export type MergeGeometriesFn<TGeo extends BufferGeometryLike> = (
  geometries: TGeo[],
  useGroups?: boolean,
) => TGeo | null;

export interface BuiltSceneResult<TGroup> {
  group: TGroup;
  structureGroup: TGroup;
  decorationGroup: TGroup;
  siteGroup?: TGroup | null;
  model: SceneModel;
  stats: { meshCount: number; instancedCount: number; drawCallsEstimate: number };
  dispose: () => void;
}

export interface BuiltSubgroupResult<TGroup> {
  group: TGroup;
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
  return (
    role === "roof" ||
    role === "roof_slab" ||
    role === "parapet" ||
    role === "gable_wall" ||
    role === "shed_wall" ||
    role.startsWith("stair_")
  );
}

function isFoundationPart(role: string): boolean {
  return role === "foundation" || role === "plinth";
}

function buildSitePlotGroup<
  TGroup extends GroupLike,
  TMat extends MaterialLike,
  TGeo extends BufferGeometryLike,
  TTex extends DataTextureLike,
>(
  three: ThreeLike<TGroup, TMat, TGeo, TTex>,
  site: SiteBounds,
  buildingW: number,
  buildingD: number,
  nightMood: boolean,
  owned: Disposable[],
): TGroup {
  const siteGroup = new three.Group();
  siteGroup.name = "SitePlot";
  siteGroup.userData = { helper: true, category: "site", site };

  const sw = site.siteWidth / 2;
  const sd = site.siteDepth / 2;
  const bw = buildingW / 2;
  const bd = buildingD / 2;

  // Translucent site plot pad
  const padGeo = new three.PlaneGeometry(site.siteWidth, site.siteDepth);
  const padMat = new three.MeshStandardMaterial({
    name: "site_plot_pad",
    color: nightMood ? "#202a38" : "#dfd9cc",
    roughness: 0.95,
    metalness: 0,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const padMesh = new three.Mesh(padGeo, padMat);
  padMesh.name = "SitePlotPad";
  padMesh.rotation.set(-Math.PI / 2, 0, 0);
  padMesh.position.set(0, -0.0025, 0);
  padMesh.receiveShadow = true;
  padMesh.userData = { helper: true, category: "site", role: "site_pad" };
  siteGroup.add(padMesh);
  owned.push(padGeo, padMat);

  // Outer plot boundary line loop as segments
  const yB = 0.02;
  const boundaryPos = [
    -sw, yB, sd, sw, yB, sd,
    sw, yB, sd, sw, yB, -sd,
    sw, yB, -sd, -sw, yB, -sd,
    -sw, yB, -sd, -sw, yB, sd,
  ];
  const boundaryGeo = new three.BufferGeometry();
  boundaryGeo.setAttribute("position", new three.Float32BufferAttribute(boundaryPos, 3));
  const boundaryMat = new three.LineBasicMaterial({
    color: nightMood ? "#d9a86c" : "#8b5a2b",
  });
  const boundaryLines = new three.LineSegments(boundaryGeo, boundaryMat);
  boundaryLines.name = "SiteBoundaryLines";
  boundaryLines.userData = { helper: true, category: "site", role: "site_boundary" };
  siteGroup.add(boundaryLines);
  owned.push(boundaryGeo, boundaryMat);

  // Front, rear, left & right setback lines from building footprint to plot edge
  const sbPos: number[] = [];
  const yS = 0.025;
  if (site.frontSetback > 0.02) {
    sbPos.push(0, yS, bd, 0, yS, sd);
  }
  if (site.rearSetback > 0.02) {
    sbPos.push(0, yS, -bd, 0, yS, -sd);
  }
  if (site.leftSetback > 0.02) {
    sbPos.push(-bw, yS, 0, -sw, yS, 0);
  }
  if (site.rightSetback > 0.02) {
    sbPos.push(bw, yS, 0, sw, yS, 0);
  }
  if (sbPos.length > 0) {
    const sbGeo = new three.BufferGeometry();
    sbGeo.setAttribute("position", new three.Float32BufferAttribute(sbPos, 3));
    const sbMat = new three.LineBasicMaterial({
      color: nightMood ? "#60a5fa" : "#2563eb",
    });
    const sbLines = new three.LineSegments(sbGeo, sbMat);
    sbLines.name = "SiteSetbackLines";
    sbLines.userData = { helper: true, category: "site", role: "site_setbacks" };
    siteGroup.add(sbLines);
    owned.push(sbGeo, sbMat);
  }

  return siteGroup;
}

export function createThreeSceneBuilder<
  TGroup extends GroupLike,
  TMat extends MaterialLike,
  TGeo extends BufferGeometryLike,
  TTex extends DataTextureLike,
>(three: ThreeLike<TGroup, TMat, TGeo, TTex>, mergeGeometries: MergeGeometriesFn<TGeo>) {
  const texCache = new Map<string, TTex | null>();

  function clearTextureCache(): void {
    for (const tex of texCache.values()) {
      tex?.dispose();
    }
    texCache.clear();
  }

  function getTextureCacheSize(): number {
    return texCache.size;
  }

  function setTexCache(key: string, val: TTex | null): void {
    if (texCache.has(key)) {
      const prev = texCache.get(key);
      if (prev && prev !== val) prev.dispose();
      texCache.delete(key);
    }
    texCache.set(key, val);
    while (texCache.size > MAX_TEX_CACHE) {
      const oldestKey = texCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = texCache.get(oldestKey);
      texCache.delete(oldestKey);
      oldest?.dispose();
    }
  }

  function texture(pattern: string, color: string): TTex | null {
    const key = `${pattern}|${color}`;
    if (texCache.has(key)) {
      const cached = texCache.get(key)!;
      texCache.delete(key);
      texCache.set(key, cached);
      return cached;
    }
    const t = generateTexture(pattern, color, 128);
    if (!t) {
      setTexCache(key, null);
      return null;
    }
    const bytes = new Uint8Array(t.data.buffer as ArrayBuffer, t.data.byteOffset, t.data.byteLength);
    const tex = new three.DataTexture(bytes, t.size, t.size, three.RGBAFormat as never);
    tex.wrapS = tex.wrapT = three.RepeatWrapping;
    tex.colorSpace = three.SRGBColorSpace;
    tex.magFilter = three.LinearFilter;
    tex.minFilter = three.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    setTexCache(key, tex);
    return tex;
  }

  function makeMaterial(
    mat: Material | undefined,
    overrideColor?: string,
    doubleSide = false,
    role?: string,
    nightMood = false,
  ): TMat {
    const m = mat ?? FALLBACK_MATERIAL;
    const color = overrideColor ?? m.color_hex;
    if (role === "window_backing") {
      const backing = new three.MeshStandardMaterial({
        name: nightMood ? "window_backing_lit" : "window_backing",
        color: nightMood ? "#f3c778" : "#18202a",
        roughness: 0.92,
        metalness: 0.04,
        ...(nightMood ? { emissive: new three.Color("#f5b95b"), emissiveIntensity: 0.48 } : {}),
      });
      backing.userData.repeat = 1;
      backing.userData.materialCode = m.code;
      return backing;
    }
    const tex = m.texture !== "none" ? texture(m.texture, color) : null;
    const isJaali = m.texture === "jaali";
    const isGlass = m.category === "glass";
    if (isGlass) {
      const glassMat = new three.MeshPhysicalMaterial({
        name: overrideColor ? `${m.code}_${overrideColor.replace("#", "")}` : m.code,
        color: color || "#8bb6cf",
        roughness: 0.07,
        metalness: 0.08,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        ior: 1.52,
        reflectivity: 0.92,
        emissive: new three.Color(nightMood ? "#2e4866" : "#1f354d"),
        emissiveIntensity: nightMood ? 0.2 : 0.08,
        transparent: true,
        opacity: Math.max(0.32, Math.min(0.62, m.opacity < 1 ? m.opacity : 0.45)),
        side: doubleSide ? three.DoubleSide : three.FrontSide,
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
    const material = new three.MeshStandardMaterial({
      name: overrideColor ? `${m.code}_${overrideColor.replace("#", "")}` : m.code,
      color: tex ? "#ffffff" : color,
      ...(tex ? { map: tex, bumpMap: tex, bumpScale } : {}),
      roughness: m.roughness,
      metalness: m.metalness,
      transparent: m.opacity < 1 || isJaali,
      opacity: m.opacity,
      alphaTest: isJaali ? 0.5 : 0,
      side: doubleSide || isJaali ? three.DoubleSide : three.FrontSide,
      depthWrite: m.opacity >= 1,
    });
    material.userData.repeat = tex ? generateRepeat(m) : 1;
    material.userData.materialCode = m.code;
    return material;
  }

  function boxGeometry(size: [number, number, number], repeat: number): TGeo {
    const g = new three.BoxGeometry(size[0], size[1], size[2]);
    const uv = g.attributes.uv as BufferAttrLike;
    const faceDims: [number, number][] = [
      [size[2], size[1]],
      [size[2], size[1]],
      [size[0], size[2]],
      [size[0], size[2]],
      [size[0], size[1]],
      [size[0], size[1]],
    ];
    for (let f = 0; f < 6; f++) {
      for (let v = 0; v < 4; v++) {
        const i = f * 4 + v;
        uv.setXY(i, (uv.getX(i) * faceDims[f][0]) / repeat, (uv.getY(i) * faceDims[f][1]) / repeat);
      }
    }
    return g;
  }

  function meshGeometry(positions: number[], repeat: number): TGeo {
    const g = new three.BufferGeometry();
    g.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    const normals = g.attributes.normal as BufferAttrLike;
    const r = repeat > 0 ? repeat : 1;
    const uvs: number[] = [];
    for (let i = 0, v = 0; i < positions.length; i += 3, v += 1) {
      const x = positions[i];
      const y = positions[i + 1];
      const z = positions[i + 2];
      const ax = Math.abs(normals.getX(v));
      const ay = Math.abs(normals.getY(v));
      const az = Math.abs(normals.getZ(v));
      if (ay >= ax && ay >= az) {
        uvs.push(x / r, z / r);
      } else if (ax >= ay && ax >= az) {
        uvs.push(z / r, y / r);
      } else {
        uvs.push(x / r, y / r);
      }
    }
    g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
    return g;
  }

  function buildSceneParts(
    model: SceneModel,
    design: ElevationDesign,
    materials: MaterialLookup,
    opts: { wireframe?: boolean; night?: boolean; filter: "all" | "structural" | "decoration"; geometry: StructureGeometry },
  ): BuiltSceneResult<TGroup> {
    const { geometry } = opts;
    const group = new three.Group();
    group.name = "HomeScene";
    group.userData = { schemaVersion: "1.0", units: "m", width: geometry.width, depth: geometry.depth };

    const structureGroup = new three.Group();
    structureGroup.name = "Structure";
    structureGroup.userData = { category: "structural" };

    const foundationGroup = new three.Group();
    foundationGroup.name = "Foundation";
    foundationGroup.userData = { category: "structural", role: "foundation" };
    structureGroup.add(foundationGroup);

    const roofGroup = new three.Group();
    roofGroup.name = "Roof";
    roofGroup.userData = { category: "structural", role: "roof" };
    structureGroup.add(roofGroup);

    const decorationGroup = new three.Group();
    decorationGroup.name = "ElevationDesign";
    decorationGroup.userData = { category: "decoration" };

    const floorGroups = new Map<number, TGroup>();
    const getFloorGroup = (idx: number): TGroup => {
      let fg = floorGroups.get(idx);
      if (!fg) {
        fg = new three.Group();
        fg.name = `Floor_${idx}`;
        fg.userData = { category: "structural", floorIndex: idx };
        floorGroups.set(idx, fg);
        structureGroup.add(fg);
      }
      return fg;
    };

    const resolveParentGroup = (p: Part): TGroup => {
      if (isDecorationPart(p)) return decorationGroup;
      if (isFoundationPart(p.role)) return foundationGroup;
      if (p.floorIndex !== undefined) return getFloorGroup(p.floorIndex);
      if (isRoofOrStairPart(p.role)) return roofGroup;
      return structureGroup;
    };

    if (opts.filter !== "decoration") group.add(structureGroup);
    if (opts.filter !== "structural") group.add(decorationGroup);

    const owned: Disposable[] = [];
    const matCache = new Map<string, TMat>();
    const wire = !!opts.wireframe;
    const nightMood = !!opts.night;

    let siteGroup: TGroup | null = null;
    if (model.site && opts.filter !== "decoration") {
      siteGroup = buildSitePlotGroup(three, model.site, geometry.width, geometry.depth, nightMood, owned);
      group.add(siteGroup);
    }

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

    const buckets = new Map<
      string,
      { parent: TGroup; mat: TMat; role: string; facade?: string; zone?: string; geos: TGeo[] }
    >();
    const instanceCandidates = new Map<
      string,
      { parent: TGroup; mat: TMat; size: [number, number, number]; rep: number; role: string; items: Part[] }
    >();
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
          const mesh = new three.Mesh(geo, mat);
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
        const mesh = new three.Mesh(geo, mat);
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

    const dummy = new three.Object3D();
    for (const { parent, mat, size, rep, role, items } of instanceCandidates.values()) {
      if (items.length >= 4) {
        const geo = boxGeometry(size, rep);
        const inst = new three.InstancedMesh(geo, mat, items.length);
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
      const mesh = new three.Mesh(merged, mat);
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
      siteGroup,
      model,
      stats: { meshCount, instancedCount, drawCallsEstimate: meshCount },
      dispose: () => owned.forEach((o) => o.dispose()),
    };
  }

  function buildThreeScene(
    geometry: StructureGeometry,
    design: ElevationDesign = neutralDesign(),
    materials: MaterialLookup,
    opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
  ): BuiltSceneResult<TGroup> {
    const model = buildScene(geometry, design, opts);
    return buildSceneParts(model, design, materials, {
      wireframe: opts?.wireframe,
      night: opts?.night,
      filter: "all",
      geometry,
    });
  }

  function buildStructureSubgroup(
    geometry: StructureGeometry,
    design: ElevationDesign,
    materials: MaterialLookup,
    opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
  ): BuiltSubgroupResult<TGroup> {
    const model = buildScene(geometry, design, opts);
    const built = buildSceneParts(model, design, materials, {
      wireframe: opts?.wireframe,
      night: opts?.night,
      filter: "structural",
      geometry,
    });
    return { group: built.structureGroup, model: built.model, stats: built.stats, dispose: built.dispose };
  }

  function buildDecorationSubgroup(
    geometry: StructureGeometry,
    design: ElevationDesign,
    materials: MaterialLookup,
    opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
  ): BuiltSubgroupResult<TGroup> {
    const model = buildScene(geometry, design, opts);
    const built = buildSceneParts(model, design, materials, {
      wireframe: opts?.wireframe,
      night: opts?.night,
      filter: "decoration",
      geometry,
    });
    return { group: built.decorationGroup, model: built.model, stats: built.stats, dispose: built.dispose };
  }

  function buildHomeThreeScene(
    homeScene: HomeScene,
    geometry: StructureGeometry,
    design: ElevationDesign,
    materials: MaterialLookup,
    opts?: SceneOptions & { wireframe?: boolean; night?: boolean },
  ): BuiltSceneResult<TGroup> {
    const effectiveDesign = homeScene.elevation_design ?? design;
    const built = buildThreeScene(geometry, effectiveDesign, materials, opts);
    built.group.userData = {
      ...built.group.userData,
      schemaVersion: homeScene.schema_version,
      projectId: homeScene.project.project_id ?? null,
      structureVersionId: homeScene.project.structure_version_id ?? null,
      versionNumber: homeScene.project.version_number ?? null,
      units: homeScene.units,
      structuralIdsCount: homeScene.groups.structural_ids.length,
      openingIdsCount: homeScene.groups.opening_ids.length,
      decorationIdsCount: homeScene.groups.decoration_ids.length,
    };
    return built;
  }

  function buildInteriorSubgroup(
    geometry: StructureGeometry,
    interior: InteriorDesign | null | undefined,
    materials: MaterialLookup,
    opts?: { wireframe?: boolean; night?: boolean; visibleFloorMax?: number | null },
  ): BuiltSubgroupResult<TGroup> {
    const interiorGroup = new three.Group();
    interiorGroup.name = "Interior";
    interiorGroup.userData = { category: "interior" };

    const owned: Disposable[] = [];
    const matCache = new Map<string, TMat>();
    const wire = !!opts?.wireframe;
    const nightMood = !!opts?.night;
    const maxFl = opts?.visibleFloorMax ?? null;
    const parts = buildInteriorParts(geometry, interior);
    const getMat = (code: string, color?: string) => {
      const k = `${code}|${color ?? ""}|${wire}|${nightMood ? "n" : "d"}`;
      let m = matCache.get(k);
      if (!m) {
        m = makeMaterial(materials.get(code), color, false, undefined, nightMood);
        m.wireframe = wire;
        matCache.set(k, m);
        owned.push(m);
      }
      return m;
    };

    let meshCount = 0;
    for (const p of parts) {
      if (p.kind !== "box") continue;
      if (maxFl !== null && p.floorIndex !== undefined && p.floorIndex > maxFl) continue;
      const mat = getMat(p.material, p.color);
      const rep = (mat.userData.repeat as number) ?? 1;
      const geo = boxGeometry(p.size, rep);
      const mesh = new three.Mesh(geo, mat);
      mesh.name = `${p.role}_${p.elementId ?? meshCount}`;
      mesh.position.set(...p.center);
      if (p.rotationY) mesh.rotation.y = p.rotationY;
      mesh.castShadow = mesh.receiveShadow = mat.opacity >= 1;
      mesh.userData = {
        ...(p.elementId ? { elementId: p.elementId, homeSceneId: p.elementId } : {}),
        role: p.role,
        category: "interior",
        ...(p.floorIndex !== undefined ? { floorIndex: p.floorIndex } : {}),
      };
      interiorGroup.add(mesh);
      owned.push(geo);
      meshCount += 1;
    }

    const emptyModel = buildScene(geometry, neutralDesign());
    return {
      group: interiorGroup,
      model: emptyModel,
      stats: { meshCount, instancedCount: 0, drawCallsEstimate: meshCount },
      dispose: () => owned.forEach((o) => o.dispose()),
    };
  }

  return {
    MAX_TEX_CACHE,
    clearTextureCache,
    getTextureCacheSize,
    makeMaterial,
    meshGeometry,
    buildThreeScene,
    buildStructureSubgroup,
    buildDecorationSubgroup,
    buildInteriorSubgroup,
    buildHomeThreeScene,
  };
}
