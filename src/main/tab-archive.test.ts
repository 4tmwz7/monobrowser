import assert from "node:assert/strict";
import { test } from "node:test";
import { addToArchive, DAY_MS, decodeArchive, MAX_ARCHIVED, mergeArchive, selectForArchive, type ArchiveCandidate } from "./tab-archive.js";

const now = 100 * DAY_MS;
const tab = (id: number, daysAgo = 40, o: Partial<ArchiveCandidate> = {}): ArchiveCandidate =>
  ({ id, url: `https://s${id}.com/`, isPrivate: false, isPinned: false, keepAwake: false, isAudible: false, lastActiveAt: now - daysAgo * DAY_MS, ...o });

test("only old enough tabs, never by default", () => {
  const tabs = [tab(1, 6), tab(2, 7), tab(3, 8)];
  assert.deepEqual(selectForArchive(tabs, now, 0, new Set()), []);
  assert.deepEqual(selectForArchive(tabs, now, 7, new Set()), [2, 3]);
  assert.deepEqual(selectForArchive(tabs, now, 30, new Set()), []);
});

test("active, pinned, awake, audible, private, internal and undated tabs stay", () => {
  const tabs = [tab(1), tab(2, 40, { isPinned: true }), tab(3, 40, { isPrivate: true }), tab(4, 40, { isAudible: true }), tab(5),
    tab(6, 40, { keepAwake: true }), tab(7, 40, { url: "monobrowser://settings" }), tab(8, 40, { lastActiveAt: 0 }), tab(9, -3)];
  assert.deepEqual(selectForArchive(tabs, now, 7, new Set([1])), [5]);
});

test("newest entry per address, capped, merge, codec", () => {
  const old = { url: "https://a.com/", title: "old", archivedAt: 1 };
  const fresh = { url: "https://a.com/", title: "new", archivedAt: 2 };
  assert.deepEqual(addToArchive([old], [fresh]), [fresh]);
  const many = Array.from({ length: MAX_ARCHIVED + 5 }, (_, i) => ({ url: `https://s${i}.com/`, title: "", archivedAt: i }));
  assert.equal(addToArchive(many, [fresh]).length, MAX_ARCHIVED);
  const b = { url: "https://b.com/", title: "b", archivedAt: 2 };
  assert.deepEqual(mergeArchive([old], [b], false), [b, old]);
  assert.deepEqual(mergeArchive([old], [b], true), [b]);
  assert.deepEqual(mergeArchive([old], [], true), [old]);
  assert.deepEqual(decodeArchive(JSON.stringify({ days: 3, entries: [old, { url: "javascript:x" }] })), { days: 0, entries: [old] });
  assert.equal(decodeArchive("nope"), null);
});
