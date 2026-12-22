import assert from "node:assert/strict";
import { test } from "node:test";
import * as store from "./bookmark-store.js";
import { applyBookmarks, collectBookmarks, fromCollections, toCollections } from "./bookmark-sync.js";
import { exportBookmarksHtml, exportBookmarksJson, parseBookmarksImport } from "./bookmarks-io.js";

const folderData = () => {
  const news = store.addFolder(store.emptyBookmarks(), "News", null, "news");
  const tech = store.addFolder(news.data, "Tech", "news", "tech");
  return tech.data;
};

test("the same URL is added once per folder; unknown folders are the top level", () => {
  const first = store.addBookmark(store.emptyBookmarks(), "https://a.com/", "A");
  assert.equal(store.addBookmark(first, "https://a.com/", "again"), first);
  const two = store.addBookmark(store.addFolder(first, "F", null, "f").data, "https://a.com/", "A", "f");
  assert.equal(two.bookmarks.length, 2);
  assert.equal(store.findByUrl(two, "https://a.com")?.folderId, null);
  assert.equal(store.addBookmark(first, "https://b.com/", "B", "nope").bookmarks[1].folderId, null);
  assert.equal(store.removeByUrl(two, "https://a.com/").bookmarks.length, 0);
});

test("paths, moves without cycles, deleting a folder with its contents", () => {
  const data = folderData();
  assert.deepEqual(store.folderPath(data, "tech"), ["News", "Tech"]);
  assert.equal(store.moveFolder(data, "news", "tech"), data);
  assert.equal(store.moveFolder(data, "news", "news"), data);
  assert.equal(store.folderById(store.moveFolder(data, "tech", null), "tech")?.parentId, null);
  const full = store.addBookmark(store.addBookmark(data, "https://a.com/", "A", "tech"), "https://b.com/", "B");
  const after = store.deleteFolder(full, "news");
  assert.equal(after.folders.length, 0);
  assert.deepEqual(after.bookmarks.map((b) => b.url), ["https://b.com/"]);
});

test("sibling names stay unique; blank renames are ignored; names lose control characters", () => {
  const data = folderData();
  assert.equal(store.addFolder(data, " News ", null).id, "news");
  assert.equal(store.renameFolder(data, "news", "  "), data);
  assert.equal(store.renameFolder(data, "news", " Fresh ").folders[0].name, "Fresh");
  const other = store.addFolder(data, "Tech", null, "top-tech").data;
  assert.equal(store.moveFolder(other, "top-tech", "news"), other);
  assert.equal(store.renameFolder(store.addFolder(data, "Work", null, "w").data, "w", "News").folders[2].name, "Work");
  assert.equal(store.cleanName("a\u001fb\u001ec"), "a b c");
});

test("edit keeps the address when blank", () => {
  const data = store.addBookmark(store.emptyBookmarks(), "https://a.com/", "A", null, "", "1");
  assert.deepEqual(store.editBookmark(data, "1", "New", " ").bookmarks[0], { id: "1", url: "https://a.com/", title: "New", createdAt: "", folderId: null });
});

test("import builds folders, skips duplicates and bad schemes", () => {
  const entries = [
    { url: "https://a.com/", title: "A", createdAt: "2024-01-02T03:04:05.000Z", folder: ["News", "Tech"] },
    { url: "https://a.com/", title: "A", folder: ["News", "Tech"] },
    { url: "javascript:alert(1)", title: "bad" },
    { url: "https://top.com", title: "" },
  ];
  const result = store.importInto(store.emptyBookmarks(), entries, "2000-01-01T00:00:00.000Z");
  assert.deepEqual([result.added, result.skipped, result.data.folders.length], [2, 2, 2]);
  assert.deepEqual(store.folderPath(result.data, result.data.bookmarks[0].folderId), ["News", "Tech"]);
  assert.equal(result.data.bookmarks[1].title, "https://top.com/");
  assert.equal(store.importInto(result.data, entries).added, 0);
});

test("limits: 500 folders, 5000 bookmarks", () => {
  const many = Array.from({ length: 5100 }, (_, i) => ({ url: `https://s${i}.example/`, title: "s", folder: [`f${i % 600}`] }));
  const result = store.importInto(store.emptyBookmarks(), many);
  assert.equal(result.data.bookmarks.length, store.MAX_BOOKMARKS);
  assert.equal(result.data.folders.length, store.MAX_FOLDERS);
  assert.equal(store.addBookmark(result.data, "https://x.example/", "X"), result.data);
  assert.equal(store.addFolder(result.data, "new").id, null);
});

test("search needs every word", () => {
  const data = store.addBookmark(store.addBookmark(store.emptyBookmarks(), "https://kotlinlang.org/", "Kotlin docs"), "https://a.com/", "A");
  assert.deepEqual(store.searchBookmarks(data, "DOCS kotlin").map((b) => b.title), ["Kotlin docs"]);
  assert.equal(store.searchBookmarks(data, " ").length, 2);
});

test("export then import keeps the structure, HTML and JSON", () => {
  const data = store.addBookmark(store.addBookmark(folderData(), "https://a.com/", "A", "tech", "2024-01-02T03:04:05.000Z"), "https://top.com/", "Top");
  const portable = store.toPortable(data);
  assert.equal(portable[0].url, "https://top.com/");
  for (const text of [exportBookmarksHtml(portable), exportBookmarksJson(portable)]) {
    const back = store.importInto(store.emptyBookmarks(), parseBookmarksImport(text)).data;
    assert.deepEqual(back.bookmarks.map((b) => [b.url, store.folderPath(back, b.folderId)]),
      [["https://top.com/", []], ["https://a.com/", ["News", "Tech"]]]);
  }
  assert.match(exportBookmarksHtml(portable), /<DT><H3>News<\/H3>\n    <DL><p>\n        <DT><H3>Tech<\/H3>/);
});

test("the old array file, broken links and foreign values", () => {
  const legacy = [
    { id: "1-a", url: "https://a.com/", title: "A", createdAt: "2024-01-01T00:00:00.000Z" },
    { id: "2", url: "javascript:1", title: "no", createdAt: "" },
  ];
  assert.deepEqual(store.normalizeBookmarkData(legacy), { version: 2, folders: [], bookmarks: [{ ...legacy[0], folderId: null }] });
  const fixed = store.normalizeBookmarkData({
    version: 2,
    folders: [{ id: "5", name: "A", parentId: "6" }, { id: "6", name: "B", parentId: "5" }, { id: "7", name: "C", parentId: "99" }],
    bookmarks: [{ id: "8", url: "https://x.com", folderId: "123" }, { id: "8", url: "https://dup.com" }, { id: "9", url: "" }, { id: "10", url: "file:///x" }],
  })!;
  assert.equal(fixed.folders[2].parentId, null);
  assert.ok(fixed.folders.slice(0, 2).some((f) => f.parentId === null));
  // A phone's non-web bookmark survives: dropping it would delete it there on the next sync.
  assert.deepEqual(fixed.bookmarks.map((b) => b.id), ["8", "10"]);
  assert.equal(store.normalizeBookmarkData({ version: 3 }), null);
  assert.equal(store.normalizeBookmarkData("x"), null);
});

const sample = () => {
  let data = store.addBookmark(store.emptyBookmarks(), "https://top.com/", "Top", null, "", "1");
  data = store.addFolder(data, "Work", null, "2").data;
  data = store.addFolder(data, "Dev", "2", "3").data;
  data = store.addBookmark(data, "https://kotlinlang.org/", "Kotlin", "3", "", "4");
  return store.addBookmark(data, "https://jira.example/", "Jira", "2", "", "5");
};

test("sync: round trip keeps ids and tree; another device's tree gets local ids", () => {
  const data = sample();
  const { folders, bookmarks } = toCollections(data);
  assert.deepEqual([folders.size, bookmarks.size], [2, 3]);
  assert.deepEqual(fromCollections(data, folders, bookmarks, 1), data);
  const fresh = applyBookmarks(store.emptyBookmarks(), collectBookmarks(data), 7);
  assert.deepEqual(fresh.bookmarks.map((b) => store.folderPath(fresh, b.folderId)), [[], ["Work", "Dev"], ["Work"]]);
  assert.equal(new Set([...fresh.folders, ...fresh.bookmarks].map((x) => x.id)).size, 5);
});

test("sync: removed bookmark and renamed title", () => {
  const data = sample();
  const { folders, bookmarks } = toCollections(data);
  const [, kotlin, jira] = [...bookmarks.keys()];
  bookmarks.delete(jira);
  bookmarks.set(kotlin, "Kotlin docs");
  assert.deepEqual(fromCollections(data, folders, bookmarks, 1).bookmarks.map((b) => b.title), ["Top", "Kotlin docs"]);
});
