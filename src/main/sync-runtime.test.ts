import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createBookmarksRuntime } from "./bookmarks-runtime.js";
import type { FeatureHost } from "./feature-host.js";
import { createSyncRuntime } from "./sync-runtime.js";

const fakeHost = (folder: string) => {
  const handlers = new Map<string, (event: unknown, ...args: any[]) => unknown>();
  const host = {
    language: () => "en" as const,
    dataPath: (name: string) => path.join(folder, name),
    writeJson: (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value)),
    handle: (channel: string, listener: any) => void handlers.set(channel, listener),
    on: () => undefined,
    pushToPage: () => undefined,
    openUrl: () => undefined,
    toast: () => undefined,
    window: () => null,
  } as unknown as FeatureHost;
  return { host, invoke: (channel: string, ...args: unknown[]) => Promise.resolve(handlers.get(channel)!({}, ...args)) };
};

const temporary = async (t: TestContext): Promise<string> => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "mb-sync-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
};

const device = async (root: string, name: string, file: string) => {
  const folder = path.join(root, name);
  await fs.mkdir(folder, { recursive: true });
  const fake = fakeHost(folder);
  const bookmarks = createBookmarksRuntime(fake.host);
  await bookmarks.load();
  const sync = createSyncRuntime(fake.host, [bookmarks.syncSource], { deviceName: name });
  await sync.adopt(file);
  return { ...fake, folder, bookmarks, sync };
};

test("two devices converge through the file; unknown collections survive", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "monobrowser-sync.json");
  const pinned = { "https://p.example/": { v: "Pinned", t: 5 } };
  await fs.writeFile(file, JSON.stringify({ format: "monobrowser-sync", version: 1, updatedAt: 1, updatedBy: "Phone", collections: { pinned } }));
  const a = await device(root, "a", file);
  const b = await device(root, "b", file);
  await a.bookmarks.toggle("https://a.example/", "A");
  assert.equal((await a.sync.syncNow()).error, null);
  const second = await b.sync.syncNow();
  assert.deepEqual([second.error, second.lastWriter], [null, "a"]);
  assert.deepEqual(b.bookmarks.list().map((x) => x.url), ["https://a.example/"]);
  await b.bookmarks.toggle("https://a.example/", "A");
  await b.sync.syncNow();
  await a.sync.syncNow();
  assert.equal(a.bookmarks.list().length, 0);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).collections.pinned, pinned);
  await assert.rejects(fs.stat(path.join(a.folder, "sync-out.json")));
});

test("a missing or foreign file is an error and is left alone", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "sync.json");
  const a = await device(root, "a", file);
  await a.bookmarks.toggle("https://a.example/", "A");
  assert.equal((await a.sync.syncNow()).error, "missing");
  await assert.rejects(fs.stat(file));
  await fs.writeFile(file, '{"format":"other"}');
  assert.equal((await a.sync.syncNow()).error, "not-a-sync-file");
  assert.equal(await fs.readFile(file, "utf8"), '{"format":"other"}');
});

test("an interrupted write is read from the kept copy", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "sync.json");
  const a = await device(root, "a", file);
  await fs.writeFile(file, "");
  await fs.writeFile(path.join(a.folder, "sync-out.json"), JSON.stringify({ format: "monobrowser-sync", collections: { pinned: { u: { v: "t", t: 1 } } } }));
  assert.equal((await a.sync.syncNow()).error, null);
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).collections.pinned.u.v, "t");
});

test("mass deletion asks first, then restores or deletes", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "sync.json");
  await fs.writeFile(file, "");
  const a = await device(root, "a", file);
  for (let i = 0; i < 12; i++) await a.bookmarks.toggle(`https://s${i}.example/`, "s");
  await a.sync.syncNow();
  await a.bookmarks.clear();
  const held = await a.sync.syncNow();
  assert.deepEqual([held.error, held.heldDeletions], ["mass-deletion", 12]);
  await a.invoke("sync:resolve-deletions", "restore");
  assert.equal(a.bookmarks.list().length, 12);
  await a.bookmarks.clear();
  await a.sync.syncNow();
  await a.invoke("sync:resolve-deletions", "delete");
  assert.equal(a.sync.state().error, null);
  assert.ok(Object.values(JSON.parse(await fs.readFile(file, "utf8")).collections.bookmarks).every((e: any) => e.v === null));
});

test("a damaged bookmarks file is kept aside and brought back by sync", async (t) => {
  const root = await temporary(t);
  const file = path.join(root, "sync.json");
  await fs.writeFile(file, "");
  const a = await device(root, "a", file);
  await a.bookmarks.toggle("https://a.example/", "A");
  await a.sync.syncNow();
  await fs.writeFile(path.join(a.folder, "bookmarks.json"), "{oops");
  await a.bookmarks.load();
  assert.equal(a.bookmarks.list().length, 0);
  await a.sync.syncNow();
  assert.deepEqual(a.bookmarks.list().map((x) => x.url), ["https://a.example/"]);
  assert.ok((await fs.readdir(a.folder)).some((name) => name.startsWith("bookmarks.json.damaged-")));
});

test("the old array file is backed up once and rewritten as version 2; IPC rejects bad input", async (t) => {
  const root = await temporary(t);
  const old = JSON.stringify([{ id: "1", url: "https://a.com/", title: "A", createdAt: "2024-01-01T00:00:00.000Z" }]);
  await fs.writeFile(path.join(root, "bookmarks.json"), old);
  const fake = fakeHost(root);
  const bookmarks = createBookmarksRuntime(fake.host);
  await bookmarks.load();
  assert.equal(await fs.readFile(path.join(root, "bookmarks.v1-backup.json"), "utf8"), old);
  const folderId = await fake.invoke("bookmarks:add-folder", "Work", null);
  assert.equal(await fake.invoke("bookmarks:move", "bookmark", "1", folderId), true);
  assert.equal(await fake.invoke("bookmarks:move", "bookmark", "1", "nope"), false);
  assert.equal(await fake.invoke("bookmarks:edit", "1", "A", "javascript:alert(1)", null), false);
  assert.equal(await fake.invoke("bookmarks:add-folder", 5, null), null);
  assert.equal(JSON.parse(await fs.readFile(path.join(root, "bookmarks.json"), "utf8")).version, 2);
  assert.deepEqual(await bookmarks.importText('[{"url":"https://b.com/"},{"url":"ftp://x"}]'), { added: 1, total: 2 });
});
