import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addHighlight, cleanHighlightUrl, decodeHighlights, emptyHighlights, findPage, highlightKey, isHighlightId, loadFileOrQuarantine,
  MAX_CONTEXT, MAX_NOTE, MAX_PAGES, MAX_PER_PAGE, MAX_QUOTE, mergeHighlights, newHighlightId, removeHighlight, sanitizeHighlights,
  setHighlightNote, setNoteId, type Highlight, type HighlightData, type PageHighlights,
} from "./highlight-model.js";

const url = "https://example.com/a";
const key = highlightKey(url)!;
const h = (id: string, quote = `quote ${id}`, prefix = "", suffix = ""): Highlight => ({ id, quote, prefix, suffix, note: "", createdAt: 1 });
const add = (d: HighlightData, x: Highlight) => addHighlight(d, key, url, "Title", x, 10);
const page = (k: string, u: string, highlights: Highlight[], extra: Partial<PageHighlights> = {}): PageHighlights =>
  ({ key: k, url: u, title: "O", noteId: "", highlights, updatedAt: 5, ...extra });

test("key ignores scheme, fragment, trackers, userinfo, default port, host case and trailing slash", () => {
  assert.equal(highlightKey("https://Example.com/a/b?x=1"), "example.com/a/b?x=1");
  for (const same of ["http://example.com/a/b/?x=1#s", "https://example.com/a/b?utm_source=n&x=1&fbclid=abc#top", "https://user:pw@example.com:443/a/b?x=1"]) {
    assert.equal(highlightKey(same), "example.com/a/b?x=1");
  }
  assert.equal(highlightKey("https://example.com"), "example.com/");
  assert.equal(highlightKey("https://example.com/?"), "example.com/");
  assert.equal(highlightKey("https://www.example.com:8080/A"), "www.example.com:8080/A");
  assert.equal(cleanHighlightUrl(" https://example.com/a?x=1&utm_medium=m#frag "), "https://example.com/a?x=1");
  for (const bad of ["about:blank", "monobrowser://notes", "file:///a", "data:text/html,x", "https://", `https://${"a".repeat(3000)}.com/`]) {
    assert.equal(highlightKey(bad), null);
  }
});

test("add, duplicates, per-page and page limits", () => {
  const one = add(emptyHighlights(), h("h1", "same", "p", "s"));
  assert.equal(one.result, "added");
  assert.equal(add(one.data, h("h2", "same", "p", "s")).result, "duplicate");
  assert.equal(add(one.data, h("h1", "other")).result, "duplicate");
  assert.equal(add(one.data, h("h2", "same", "x", "y")).result, "added");
  let data = emptyHighlights();
  for (let i = 0; i < MAX_PER_PAGE; i++) data = add(data, h(`h${i}`)).data;
  assert.equal(add(data, h("extra")).result, "full");
  data = emptyHighlights();
  for (let i = 0; i < MAX_PAGES; i++) data = addHighlight(data, `e.com/${i}`, `https://e.com/${i}`, "", h(`h${i}`), i + 1).data;
  data = addHighlight(data, "e.com/new", "https://e.com/new", "", h("hn"), 5000).data;
  assert.equal(data.pages.length, MAX_PAGES);
  assert.equal(findPage(data, "e.com/0"), undefined);
  assert.ok(findPage(data, "e.com/new"));
});

test("remove, notes and note id", () => {
  let data = add(add(emptyHighlights(), h("h1")).data, h("h2")).data;
  data = setNoteId(data, key, "n-1");
  data = setHighlightNote(data, key, "h1", `  ${"x".repeat(MAX_NOTE + 50)}`, 20);
  assert.equal(findPage(data, key)!.highlights[0].note.length, MAX_NOTE);
  assert.equal(findPage(data, key)!.noteId, "n-1");
  data = removeHighlight(data, key, "h1");
  assert.deepEqual(findPage(data, key)!.highlights.map((x) => x.id), ["h2"]);
  assert.equal(removeHighlight(data, key, "h2").pages.length, 0);
});

test("merge adds what we do not have; replace takes theirs sanitized", () => {
  const ours = setNoteId(add(emptyHighlights(), h("a", "alpha")).data, key, "n-ours");
  const theirs = { version: 1, pages: [
    page(key, url, [h("a", "alpha"), h("b", "beta"), h("c", "alpha")], { noteId: "n-theirs", updatedAt: 99 }),
    page("other.com/", "https://other.com/", [h("z", "zeta")]),
  ] };
  const merged = mergeHighlights(ours, theirs, false);
  const mine = findPage(merged, key)!;
  assert.deepEqual(mine.highlights.map((x) => x.id).sort(), ["a", "b"]);
  assert.equal(mine.noteId, "n-ours");
  assert.equal(mine.title, "Title");
  assert.equal(mine.updatedAt, 99);
  const replaced = mergeHighlights(ours, { version: 1, pages: [
    page("wrong-key", "https://example.com/zzz", [h("a")]),
    page("other.com/", "https://other.com/", [h("z"), h("bad id!"), h("e", "  ")]),
  ] }, true);
  assert.deepEqual(replaced.pages.map((p) => p.key), ["other.com/"]);
  assert.deepEqual(replaced.pages[0].highlights.map((x) => x.id), ["z"]);
});

test("sanitize enforces shape and limits", () => {
  const raw = page(key, `${url}#frag`, [
    { id: "ok", quote: " spaced   quote ", prefix: "p".repeat(500), suffix: "s".repeat(500), note: "  n  ", createdAt: 0 },
    h("ok", "duplicate id"), h("long", "w ".repeat(MAX_QUOTE)), h(""),
  ], { title: "  A \n title ", noteId: "../evil" });
  const clean = sanitizeHighlights({ pages: [raw, raw] });
  assert.equal(clean.pages.length, 1);
  const p = clean.pages[0];
  assert.deepEqual([p.url, p.title, p.noteId], [url, "A title", ""]);
  assert.deepEqual(p.highlights.map((x) => [x.id, x.quote, x.prefix.length, x.note]), [["ok", "spaced quote", MAX_CONTEXT, "n"]]);
});

test("codec and ids", () => {
  const data = { version: 1, pages: [page(key, url, [{ id: "h1", quote: "q \"x\" żółw", prefix: "p", suffix: "s", note: "a\nb", createdAt: 7 }], { noteId: "n-1" })] };
  assert.deepEqual(decodeHighlights(JSON.stringify(data)), data);
  assert.equal(decodeHighlights("not json"), null);
  assert.equal(decodeHighlights("[]"), null);
  assert.deepEqual(decodeHighlights("{\"version\":9,\"future\":1}"), emptyHighlights());
  assert.ok(isHighlightId(newHighlightId()));
  assert.ok(!isHighlightId("a\"b") && !isHighlightId("") && !isHighlightId("x".repeat(41)));
});

test("a damaged file is renamed aside, not overwritten", async () => {
  const dir = await fs.mkdtemp(path.join(os.homedir(), ".local/temporary/hl-"));
  const file = path.join(dir, "highlights.json");
  assert.equal(await loadFileOrQuarantine(file, decodeHighlights), null);
  await fs.writeFile(file, "{broken");
  assert.equal(await loadFileOrQuarantine(file, decodeHighlights), null);
  const names = await fs.readdir(dir);
  assert.equal(names.length, 1);
  assert.match(names[0], /^highlights\.json\.damaged-\d+$/);
  await fs.rm(dir, { recursive: true });
});
