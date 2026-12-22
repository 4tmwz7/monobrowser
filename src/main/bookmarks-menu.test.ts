import assert from "node:assert/strict";
import { test } from "node:test";
import type { BookmarkData } from "./bookmark-store.js";
import { bookmarkMenuLabel, MAX_MENU_BOOKMARKS, renderBookmarksMenuRows } from "./bookmarks-menu.js";

const entry = (id: string, url: string, title: string, folderId: string | null = null) => ({ id, url, title, folderId, createdAt: "" });

test("folders become nested submenus, empty ones are left out, names are escaped", () => {
  const data: BookmarkData = {
    version: 2,
    folders: [{ id: "f", name: "<Praca>", parentId: null }, { id: "g", name: "Sub", parentId: "f" }, { id: "x", name: "Empty", parentId: null }],
    bookmarks: [entry("1", "https://a.test/", "A", "g"), entry("2", "https://b.test/", "\"B\"")],
  };
  const html = renderBookmarksMenuRows(data, { remove: "Usuń" });
  assert.match(html, /&lt;Praca&gt;[\s\S]*Sub[\s\S]*bookmark-open\?id=1[\s\S]*bookmark-open\?id=2/);
  assert.doesNotMatch(html, /Empty|<Praca>/);
  assert.match(html, /&quot;B&quot; — b\.test/);
});

test("entries that are not web pages are never links, and the menu is capped", () => {
  const bookmarks = [entry("j", "javascript:alert(1)", "x"), ...Array.from({ length: MAX_MENU_BOOKMARKS + 20 }, (_, i) => entry(`n${i}`, `https://a.test/${i}`, "t"))];
  const html = renderBookmarksMenuRows({ version: 2, folders: [], bookmarks }, { remove: "x" });
  assert.doesNotMatch(html, /javascript:|id=j"/);
  assert.equal(html.match(/bookmark-open/g)?.length, MAX_MENU_BOOKMARKS);
});

test("long labels are cut and a host already in the title is not repeated", () => {
  assert.equal(bookmarkMenuLabel({ title: "a.test news", url: "https://a.test/" }), "a.test news");
  assert.equal(bookmarkMenuLabel({ title: "x".repeat(200), url: "https://a.test/" }).length, 78);
});
