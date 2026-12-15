// Native sync of apps/web/src/components/three/scene-builder.ts (pure three.js, no DOM).
// Converts SceneModel / HomeScene into separated Structure (Foundation, Floor_0..N, Roof) and ElevationDesign groups.
import {
  createThreeSceneBuilder,
  lookup,
  type BuiltSceneResult,
  type MaterialLookup,
  type ThreeLike,
} from "@aes/shared";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export { lookup, type MaterialLookup };

export type BuiltScene = BuiltSceneResult<THREE.Group>;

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
