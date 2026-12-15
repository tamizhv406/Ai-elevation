// Reusable Three.js Scene Factory converting SceneModel / HomeScene into an optimized,
// hierarchically organized THREE.Group with separate Structure & ElevationDesign groups,
// merged static BufferGeometries, InstancedMesh batching for repeated elements, and clean disposal.
import {
  createThreeSceneBuilder,
  lookup,
  type BuiltSceneResult,
  type BuiltSubgroupResult,
  type MaterialLookup,
  type ThreeLike,
} from "@aes/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export { lookup, type MaterialLookup };

export type BuiltScene = BuiltSceneResult<THREE.Group>;
export type BuiltSubgroup = BuiltSubgroupResult<THREE.Group>;

const builder = createThreeSceneBuilder<
  THREE.Group,
  THREE.MeshStandardMaterial,
  THREE.BufferGeometry,
  THREE.DataTexture
>(
  THREE as unknown as ThreeLike<THREE.Group, THREE.MeshStandardMaterial, THREE.BufferGeometry, THREE.DataTexture>,
  mergeGeometries,
);

export const {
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
} = builder;
