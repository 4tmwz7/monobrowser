// Runs the implementation against docs/sync-test-vectors.json (shared with the Android build).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { BookmarkData } from "./bookmark-store.js";
import { folderPath } from "./bookmark-store.js";
import { applyBookmarks, collectBookmarks } from "./bookmark-sync.js";
import { decodeSync, isMassDeletion, merge, rebase } from "./sync-merge.js";

const vectors = JSON.parse(readFileSync(path.join(__dirname, "../../docs/sync-test-vectors.json"), "utf8"));
const entries = (triples: [string, string | null, number][]) => new Map(triples.map(([key, v, t]) => [key, { v, t }]));
const triples = (map: Map<string, { v: string | null; t: number }>) => [...map].map(([key, { v, t }]) => [key, v, t]);
const tree = (current: any): BookmarkData =>
  ({ version: 2, folders: current.folders, bookmarks: current.bookmarks.map((b: any) => ({ ...b, createdAt: new Date(b.createdAt).toISOString() })) });

test("merge vectors", () => {
  assert.ok(vectors.merge.length >= 20);
  for (const c of vectors.merge) {
    const result = merge(new Map(c.base), new Map(c.local), entries(c.remote), c.now,
      c.conflictKey ? { conflictKey: (_key, value) => `copy-${value}` } : {});
    assert.deepEqual({ ...result, local: [...result.local], remote: triples(result.remote) }, c.expected, c.name);
  }
});

test("mass deletion, rebase and decode vectors", () => {
  for (const c of vectors.massDeletion) assert.equal(isMassDeletion(c.deletions, c.synced), c.expected, JSON.stringify(c));
  for (const c of vectors.rebase) {
    const result = rebase(new Map(c.seen), new Map(c.merged), new Map(c.current));
    assert.deepEqual({ values: [...result.values], skipped: [...result.skipped] }, c.expected, c.name);
  }
  for (const c of vectors.decode) {
    const file = decodeSync(c.text, c.unfinished);
    const got = file && { updatedBy: file.updatedBy, collections: [...file.collections].map(([name, map]) => [name, triples(map)]) };
    assert.deepEqual(got, c.expected, c.name);
  }
});

test("bookmark collection vectors", () => {
  for (const c of vectors.bookmarks.toCollections) assert.deepEqual([...collectBookmarks(tree(c.current))], c.expected, c.name);
  const now = 1000;
  for (const c of vectors.bookmarks.fromCollections) {
    const current = tree(c.current);
    let next = 0;
    const result = applyBookmarks(current, new Map(c.values), now, () => `new${next++}`);
    const known = new Set([...current.folders, ...current.bookmarks].map((item) => item.id));
    const kept = (id: string) => (known.has(id) ? id : null);
    assert.deepEqual({
      folders: result.folders.map((f) => [folderPath(result, f.id), kept(f.id)]),
      bookmarks: result.bookmarks.map((b) => [folderPath(result, b.folderId), b.url, b.title, kept(b.id)]),
    }, c.expected, c.name);
    for (const b of result.bookmarks) if (!known.has(b.id)) assert.equal(b.createdAt, new Date(now).toISOString(), c.name);
  }
});
