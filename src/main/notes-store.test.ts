import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { conflictId, createNotesStore, isValidNoteId } from "./notes-store.js";
import { MAX_CHARS } from "./notes-text.js";

const temp = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mb-notes-"));
  return { root, dir: path.join(root, "notes"), store: createNotesStore(path.join(root, "notes")) };
};

test("write, read, list newest first, remove", () => {
  const { dir, store } = temp();
  assert.deepEqual(store.list(), []);
  const id = store.write(null, "# Hello\nbody ąę")!;
  assert.match(id, /^n-[0-9a-z]+-[0-9a-z]+$/);
  assert.equal(store.read(id), "# Hello\nbody ąę");
  store.write("old", "old");
  fs.utimesSync(path.join(dir, "old.md"), 1000, 1000);
  assert.deepEqual(store.list().map((n) => n.id), [id, "old"]);
  assert.equal(store.list()[0].title, "Hello");
  assert.ok(!fs.existsSync(path.join(dir, "old.md.tmp")));
  assert.ok(store.remove(id));
  assert.equal(store.read(id), null);
});

test("ids cannot escape, blank drafts leave nothing, long notes are never cut", () => {
  const { root, dir, store } = temp();
  for (const bad of ["../evil", "a/b", ""]) assert.equal(store.write(bad, "x"), null);
  assert.equal(store.read("../evil"), null);
  assert.ok(!fs.existsSync(path.join(root, "evil.md")));
  store.write(null, "  \n");
  store.write("draft", "");
  assert.ok(!fs.existsSync(dir));
  store.write("kept", "x");
  store.write("kept", "");
  assert.ok(store.discardIfBlank("kept"));
  assert.equal(store.write("big", "x".repeat(MAX_CHARS + 1)), null);
  const long = "x".repeat(MAX_CHARS + 10);
  store.applySynced(new Map(), new Map([["n-long", long]]));
  assert.equal(store.snapshot().get("n-long"), long);
  assert.equal(store.write("n-long", long.slice(1)), "n-long");
});

test("an edit over a version changed elsewhere keeps both", () => {
  const { store } = temp();
  store.write("a", "one");
  store.write("a", "two from sync");
  store.write("a", "one, typed here", "one");
  assert.equal(store.read("a"), "one, typed here");
  assert.equal(store.read(conflictId("two from sync")), "two from sync");
  assert.ok(isValidNoteId(conflictId("x")));
});

test("appendPage and appendQuote go to the latest note or a new one", () => {
  const { store } = temp();
  const id = store.appendPage("https://s.example/", "Site");
  assert.equal(store.appendPage("https://o.example/", "Other"), id);
  assert.equal(store.read(id), "- [Site](https://s.example/)\n- [Other](https://o.example/)\n");
  assert.equal(store.appendQuote("q", "https://s.example/", "Site"), id);
  assert.ok(store.read(id)!.endsWith("\n> q\n> — [Site](https://s.example/)\n"));
});

test("sync applies only what changed and keeps newer edits", () => {
  const { store } = temp();
  for (const id of ["a", "b", "c", "d"]) store.write(id, id);
  store.write("blank", "x");
  store.write("blank", " ");
  const seen = store.snapshot();
  assert.ok(!seen.has("blank"));
  store.write("a", "a edited here");
  store.write("fresh", "made meanwhile");
  store.remove("d");
  const skipped = store.applySynced(seen, new Map([["a", "a from pc"], ["b", "b from pc"], ["d", "d from pc"], ["n-pc", "new"], ["../x", "no"]]));
  assert.deepEqual([...skipped].sort(), ["a", "d"]);
  assert.deepEqual(Object.fromEntries(store.snapshot()), { a: "a edited here", b: "b from pc", "n-pc": "new", fresh: "made meanwhile" });
});

test("snapshot throws when a note cannot be read", () => {
  const { dir, store } = temp();
  fs.writeFileSync(path.join(path.dirname(dir), "notes"), "not a folder");
  assert.throws(() => store.snapshot());
  assert.deepEqual(store.list(), []);
});

test("the old notes.md becomes the first note, once", () => {
  for (const [text, count] of [["# From desktop\nline", 1], ["", 0]] as const) {
    const { root, store } = temp();
    const legacy = path.join(root, "notes.md");
    const backup = path.join(root, "notes.v1-backup.md");
    fs.writeFileSync(legacy, text);
    store.migrate(legacy, backup);
    assert.equal(store.list().length, count);
    assert.equal(fs.readFileSync(backup, "utf8"), text);
    assert.ok(!fs.existsSync(legacy));
    fs.writeFileSync(legacy, "written by an old build");
    store.migrate(legacy, backup);
    assert.equal(store.list().length, count);
  }
});
