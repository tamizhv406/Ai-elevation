import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ModelLoadError, parseImportedModelBuffer } from "../src/lib/model-loader.ts";

function toArrayBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

describe("mobile parseImportedModelBuffer", () => {
  it("parses an OBJ mesh, scales mm to metres, grounds at y=0, and enables shadows", async () => {
    const obj = [
      "v 0 0 0",
      "v 8000 0 0",
      "v 8000 6000 0",
      "v 0 6000 10000",
      "f 1 2 3",
      "f 1 3 4",
    ].join("\n");

    const loaded = await parseImportedModelBuffer("obj", toArrayBuffer(new TextEncoder().encode(obj)));
    assert.equal(loaded.meshCount, 1);
    assert.equal(loaded.unitScale, 0.001);
    assert.match(loaded.unitNote ?? "", /millimetres/i);
    assert.ok(Math.abs(loaded.size.x - 8) < 0.01);
    assert.ok(Math.abs(loaded.size.y - 6) < 0.01);
    assert.ok(Math.abs(loaded.size.z - 10) < 0.01);

    let shadowMeshes = 0;
    loaded.group.traverse((obj3d) => {
      if (obj3d.isMesh && obj3d.castShadow && obj3d.receiveShadow) shadowMeshes += 1;
    });
    assert.equal(shadowMeshes, 1);
    loaded.dispose();
  });

  it("parses an ASCII STL and rotates +Z up to +Y up", async () => {
    const stl = [
      "solid building",
      "facet normal 0 0 1",
      "  outer loop",
      "    vertex 0 0 0",
      "    vertex 9 0 0",
      "    vertex 9 12 4",
      "  endloop",
      "endfacet",
      "endsolid building",
    ].join("\n");

    const loaded = await parseImportedModelBuffer("stl", toArrayBuffer(new TextEncoder().encode(stl)));
    assert.equal(loaded.meshCount, 1);
    assert.ok(Math.abs(loaded.size.x - 9) < 0.01);
    assert.ok(Math.abs(loaded.size.z - 12) < 0.01);
    assert.ok(Math.abs(loaded.size.y - 4) < 0.01);
    loaded.dispose();
  });

  it("rejects .gltf with external resources and unsupported/empty files", async () => {
    const gltf = JSON.stringify({
      asset: { version: "2.0" },
      buffers: [{ uri: "external.bin", byteLength: 32 }],
      meshes: [],
    });

    await assert.rejects(
      () => parseImportedModelBuffer("gltf", toArrayBuffer(new TextEncoder().encode(gltf))),
      /external resources.*external\.bin/i,
    );
    await assert.rejects(() => parseImportedModelBuffer("obj", new ArrayBuffer(0)), ModelLoadError);
    await assert.rejects(() => parseImportedModelBuffer("dwg", toArrayBuffer(new Uint8Array([1, 2, 3]))), /Unsupported/);
  });
});
