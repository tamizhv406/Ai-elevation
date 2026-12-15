import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampToFacade,
  duplicateElement,
  findFreeSlot,
  isOverlapping,
  nudgeElement,
  resizeElement,
  snapToGrid,
} from "../src/lib/facade-edit.ts";
import { createHistory, pushHistory, redoHistory, undoHistory } from "../src/lib/history.ts";

const SAMPLE_FACADE = {
  facade: "front",
  width: 8.0,
  height: 6.4,
  plinthHeight: 0.45,
  floors: [
    { index: 0, height: 3.0 },
    { index: 1, height: 2.95 },
  ],
  openings: [
    { x: 3.0, y: 1.35, width: 1.5, height: 1.2, type: "window", floor: 0, facade: "front" },
    { x: 5.5, y: 0.45, width: 1.0, height: 2.1, type: "door", floor: 0, facade: "front" },
  ],
};

describe("mobile facade-edit pure helpers", () => {
  it("snaps cleanly on 5 cm (0.05 m) and 10 cm (0.10 m) grid steps", () => {
    assert.equal(snapToGrid(1.23, 0.05), 1.25);
    assert.equal(snapToGrid(1.21, 0.05), 1.2);
    assert.equal(snapToGrid(1.26, 0.1), 1.3);
    assert.equal(snapToGrid(1.24, 0.1), 1.2);
  });

  it("nudges inside facade bounds and rejects moves overlapping windows or facade edges", () => {
    const fin = {
      id: "el_1",
      type: "vertical_fins",
      facade: "front",
      x: 1.0,
      y: 0.8,
      width: 1.0,
      height: 2.0,
      depth: 0.2,
      material: "wood_teak",
      floor: 0,
    };

    const okMove = nudgeElement(fin, 0.25, 0.1, SAMPLE_FACADE, []);
    assert.equal(okMove.ok, true);
    assert.equal(okMove.element.x, 1.25);
    assert.equal(okMove.element.y, 0.9);

    // Pushing left past 0 fails cleanly with reason
    const edgeBlocked = nudgeElement(fin, -1.5, 0, SAMPLE_FACADE, []);
    assert.equal(edgeBlocked.ok, false);
    assert.equal(edgeBlocked.element.x, 1.0);
    assert.match(edgeBlocked.reason ?? "", /outside/i);

    // Nudging into window at x=3.0..4.5 fails with reason
    const nearWindow = { ...fin, x: 2.1, y: 1.2 };
    const winBlocked = nudgeElement(nearWindow, 0.2, 0, SAMPLE_FACADE, []);
    assert.equal(winBlocked.ok, false);
    assert.equal(winBlocked.element.x, 2.1);
    assert.match(winBlocked.reason ?? "", /window/i);
  });

  it("enforces minSize on resize, clamps to facade, and finds free slots clear of openings", () => {
    const fin = {
      id: "el_2",
      type: "vertical_fins",
      facade: "front",
      x: 0.5,
      y: 0.5,
      width: 0.35,
      height: 0.5,
      depth: 0.2,
      material: "wood_teak",
      floor: 0,
    };
    const tooSmall = resizeElement(fin, -0.2, 0, SAMPLE_FACADE, []);
    assert.equal(tooSmall.ok, false);
    assert.match(tooSmall.reason ?? "", /Minimum size/i);

    const outOfBounds = clampToFacade({ ...fin, x: 9.5 }, SAMPLE_FACADE);
    assert.ok(outOfBounds.element.x + outOfBounds.element.width <= SAMPLE_FACADE.width + 1e-4);

    const dup = duplicateElement(fin, 0.25);
    assert.equal(dup.ok, true);
    assert.equal(dup.element.x, 0.75);
    assert.notEqual(dup.element.id, fin.id);

    const slot = findFreeSlot("vertical_fins", SAMPLE_FACADE, [fin]);
    for (const op of SAMPLE_FACADE.openings) {
      assert.equal(isOverlapping(slot, op), false);
    }
  });
});

describe("mobile undo/redo history manager (max 50 steps)", () => {
  it("tracks exact undo/redo order and trims past at 50 steps", () => {
    let h = createHistory(0, 50);
    for (let i = 1; i <= 55; i++) {
      h = pushHistory(h, i);
    }
    assert.equal(h.present, 55);
    assert.equal(h.past.length, 50);
    assert.equal(h.past[0], 5);

    h = undoHistory(h);
    assert.equal(h.present, 54);
    assert.deepEqual(h.future, [55]);

    h = redoHistory(h);
    assert.equal(h.present, 55);
    assert.deepEqual(h.future, []);
  });
});
