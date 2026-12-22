import assert from "node:assert/strict";
import { test } from "node:test";
import { Lru, parseRect, placeCard } from "./previews-runtime.js";

const content = { width: 1200, height: 800 };

test("the card sits beside the tab and stays in the window", () => {
  const anchor = { x: 1100, y: 0, width: 100, height: 36 };
  assert.deepEqual(placeCard(anchor, "below", 200, content), { x: 916, y: 42, width: 284, height: 200 });
  assert.deepEqual(placeCard({ x: 0, y: 780, width: 240, height: 20 }, "right", 200, content), { x: 246, y: 600, width: 284, height: 200 });
  assert.equal(placeCard({ x: 960, y: 10, width: 240, height: 30 }, "left", 100, content)!.x, 670);
  assert.equal(placeCard(anchor, "right", 200, content), null);
  assert.equal(placeCard(anchor, "below", 900, content), null);
});

test("rect validation and LRU", () => {
  assert.equal(parseRect({ x: 1, y: 2, width: NaN, height: 4 }), null);
  assert.equal(parseRect("x"), null);
  const lru = new Lru<string>(2);
  lru.set(1, "a"); lru.set(2, "b"); lru.get(1); lru.set(3, "c");
  assert.deepEqual([lru.get(1), lru.get(2), lru.get(3)], ["a", undefined, "c"]);
});
