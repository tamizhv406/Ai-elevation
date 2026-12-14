import { describe, expect, it } from "vitest";
import {
  buildScene,
  createThreeSceneBuilder,
  lookup,
  neutralDesign,
  resolveSiteBounds,
  type ThreeLike,
} from "../src";
import { house } from "./fixtures";

describe("Site plot bounds, setbacks, and shared Three.js scene builder", () => {
  it("resolves site dimensions and computes front/rear/side setbacks from geometry or blueprint_specs", () => {
    const plain = house();
    expect(resolveSiteBounds(plain)).toBeNull();
    expect(buildScene(plain, neutralDesign()).site).toBeNull();

    const withSite = house({ site_width: 13, site_depth: 18 });
    const bounds = resolveSiteBounds(withSite);
    expect(bounds).toEqual({
      siteWidth: 13,
      siteDepth: 18,
      leftSetback: 2,
      rightSetback: 2,
      frontSetback: 3,
      rearSetback: 3,
    });
    expect(buildScene(withSite, neutralDesign()).site).toEqual(bounds);

    const fromSpecs = house({
      blueprint_specs: { site_width_m: 11, site_depth_m: 15 },
    });
    const specBounds = resolveSiteBounds(fromSpecs);
    expect(specBounds).toEqual({
      siteWidth: 11,
      siteDepth: 15,
      leftSetback: 1,
      rightSetback: 1,
      frontSetback: 1.5,
      rearSetback: 1.5,
    });
  });

  it("builds Structure, ElevationDesign, and SitePlot helper group via injected Three adapter", () => {
    let disposedCount = 0;
    class MockDisposable {
      dispose() {
        disposedCount += 1;
      }
    }
    class MockAttr {
      arr: number[];
      constructor(arr: number[]) {
        this.arr = arr;
      }
      getX(i: number) {
        return this.arr[i * 3] ?? 0;
      }
      getY(i: number) {
        return this.arr[i * 3 + 1] ?? 0;
      }
      getZ(i: number) {
        return this.arr[i * 3 + 2] ?? 0;
      }
      setXY(i: number, x: number, y: number) {
        this.arr[i * 2] = x;
        this.arr[i * 2 + 1] = y;
        return this;
      }
    }
    class MockGeo extends MockDisposable {
      attributes: Record<string, MockAttr> = {
        uv: new MockAttr(new Array(48).fill(0)),
        normal: new MockAttr(new Array(48).fill(0)),
      };
      setAttribute(name: string, attr: unknown) {
        this.attributes[name] = attr as MockAttr;
        return this;
      }
      computeVertexNormals() {}
      translate() {
        return this;
      }
    }
    class MockMat extends MockDisposable {
      name = "mat";
      wireframe = false;
      opacity = 1;
      userData: Record<string, unknown> = {};
      constructor(params: Record<string, unknown>) {
        super();
        if (typeof params.name === "string") this.name = params.name;
        if (typeof params.opacity === "number") this.opacity = params.opacity;
      }
    }
    class MockObj {
      name = "";
      position = { set: () => {} };
      rotation = { x: 0, y: 0, z: 0, set: () => {} };
      castShadow = false;
      receiveShadow = false;
      userData: Record<string, unknown> = {};
      matrix = {};
      children: MockObj[] = [];
      updateMatrix() {}
      add(...objs: MockObj[]) {
        this.children.push(...objs);
      }
    }
    class MockInst extends MockObj {
      instanceMatrix = { needsUpdate: false };
      setMatrixAt() {}
    }

    const mockThree = {
      RepeatWrapping: 1000,
      RGBAFormat: 1023,
      SRGBColorSpace: "srgb",
      LinearFilter: 1006,
      LinearMipmapLinearFilter: 1008,
      DoubleSide: 2,
      FrontSide: 0,
      DataTexture: class extends MockDisposable {
        wrapS = 0;
        wrapT = 0;
        colorSpace = "";
        magFilter = 0;
        minFilter = 0;
        generateMipmaps = false;
        anisotropy = 1;
        needsUpdate = false;
      },
      Color: class {},
      MeshStandardMaterial: MockMat,
      MeshPhysicalMaterial: MockMat,
      LineBasicMaterial: MockDisposable,
      BoxGeometry: MockGeo,
      PlaneGeometry: MockGeo,
      BufferGeometry: MockGeo,
      Float32BufferAttribute: MockAttr,
      Group: MockObj,
      Mesh: MockObj,
      LineSegments: MockObj,
      Object3D: MockObj,
      InstancedMesh: MockInst,
    } as unknown as ThreeLike<MockObj, MockMat, MockGeo, MockDisposable & { wrapS: unknown; wrapT: unknown; colorSpace: unknown; magFilter: unknown; minFilter: unknown; generateMipmaps: boolean; anisotropy: number; needsUpdate: boolean }>;

    const builder = createThreeSceneBuilder(mockThree, (geos) => geos[0] ?? null);
    const geom = house({ site_width: 13, site_depth: 18 });
    const built = builder.buildThreeScene(geom, neutralDesign(), lookup([]));

    expect(built.group.name).toBe("HomeScene");
    expect(built.structureGroup.name).toBe("Structure");
    expect(built.decorationGroup.name).toBe("ElevationDesign");
    expect(built.siteGroup?.name).toBe("SitePlot");
    expect(built.siteGroup?.userData.helper).toBe(true);
    const siteChildNames = built.siteGroup?.children.map((c) => c.name) ?? [];
    expect(siteChildNames).toContain("SiteBoundaryLines");
    expect(siteChildNames).toContain("SiteSetbackLines");
    expect(built.stats.meshCount).toBeGreaterThan(0);

    built.dispose();
    expect(disposedCount).toBeGreaterThan(0);
  });
});
