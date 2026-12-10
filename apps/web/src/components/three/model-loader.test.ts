import { describe, expect, it } from "vitest";
import { ModelLoadError, parseImportedModel } from "./model-loader";

const toArrayBuffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

describe("parseImportedModel", () => {
  it("parses an OBJ box, grounds it at y=0, and scales millimetre exports", async () => {
    const obj = [
      "v 0 0 0",
      "v 9000 0 0",
      "v 9000 7000 0",
      "v 0 7000 12000",
      "f 1 2 3",
      "f 1 3 4",
    ].join("\n");
    const m = await parseImportedModel("obj", toArrayBuffer(new TextEncoder().encode(obj)));
    expect(m.meshCount).toBe(1);
    expect(m.unitScale).toBe(0.001);
    expect(m.unitNote).toMatch(/millimetres/i);
    expect(m.size.x).toBeCloseTo(9, 3);
    expect(m.size.y).toBeCloseTo(7, 3);
    expect(m.size.z).toBeCloseTo(12, 3);
    m.dispose();
  });

  it("parses an ASCII STL and converts +Z up to +Y up", async () => {
    const stl = [
      "solid box",
      "facet normal 0 0 1",
      "  outer loop",
      "    vertex 0 0 0",
      "    vertex 8 0 0",
      "    vertex 8 10 5",
      "  endloop",
      "endfacet",
      "endsolid box",
    ].join("\n");
    const m = await parseImportedModel("stl", toArrayBuffer(new TextEncoder().encode(stl)));
    expect(m.meshCount).toBe(1);
    expect(m.size.x).toBeCloseTo(8, 3);
    expect(m.size.z).toBeCloseTo(10, 3);
    expect(m.size.y).toBeCloseTo(5, 3);
    m.dispose();
  });

  it("rejects .gltf files referencing external buffer files with a clear message", async () => {
    const gltf = JSON.stringify({
      asset: { version: "2.0" },
      buffers: [{ uri: "house.bin", byteLength: 100 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    });
    await expect(parseImportedModel("gltf", toArrayBuffer(new TextEncoder().encode(gltf)))).rejects.toThrow(
      /external resources.*house\.bin/i,
    );
  });

  it("rejects empty, unsupported, and geometry-less files cleanly", async () => {
    await expect(parseImportedModel("obj", new ArrayBuffer(0))).rejects.toThrow(ModelLoadError);
    await expect(parseImportedModel("dwg", toArrayBuffer(new Uint8Array([1, 2, 3])))).rejects.toThrow(/Unsupported/);
    await expect(parseImportedModel("obj", toArrayBuffer(new TextEncoder().encode("# no vertices\n")))).rejects.toThrow(
      /no mesh geometry/i,
    );
  });
});
