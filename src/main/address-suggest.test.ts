import { test } from "node:test";
import assert from "node:assert/strict";
import { suggest, type SuggestInput } from "./address-suggest.js";
import { DEFAULT_SHORTCUTS } from "./search-shortcuts.js";

const run = (query: string, over: Partial<SuggestInput> = {}) => suggest({
  query, tabs: [], activeTabId: null, activeIsPrivate: false, bookmarks: [], history: [], shortcuts: DEFAULT_SHORTCUTS, language: "en", ...over,
});
const link = (url: string, title = "") => ({ url, title });
const tab = (id: number, url: string, title = "", isPrivate = false) => ({ id, url, title, isPrivate });

test("first row is what Enter does", () => {
  assert.deepEqual(run("  "), []);
  assert.equal(run("kot")[0].kind, "search");
  assert.deepEqual([run("example.com")[0].kind, run("example.com")[0].url], ["url", "https://example.com"]);
  assert.deepEqual(run("w polska").map((r) => r.kind), ["shortcut", "search"]);
  assert.equal(run("monobrowser://settings")[0].kind, "url");
});

test("diacritics, case, URL matches and host prefix first", () => {
  const history = [link("https://a.com/lodz", "Other Łódź page"), link("https://lodz.pl/", "City"), link("https://b.com/", "Łódź guide")];
  assert.deepEqual(run("LODZ", { history }).slice(1).map((r) => r.url), ["https://lodz.pl/", "https://b.com/", "https://a.com/lodz"]);
  assert.equal(run("łódź", { history }).length, 4);
  assert.equal(run("http", { history }).length, 1);
});

test("open pages appear once as tabs, never the active one", () => {
  const rows = run("git", {
    tabs: [tab(1, "https://github.com/", "GitHub"), tab(2, "https://git.example/", "Current")],
    activeTabId: 2,
    bookmarks: [link("https://github.com", "GitHub bookmark")],
    history: [link("https://github.com/", "GitHub"), link("https://gitlab.com/", "GitLab"), link("https://gitlab.com", "dup")],
  });
  assert.deepEqual(rows.map((r) => [r.kind, r.tabId]), [["search", undefined], ["tab", 1], ["history", undefined]]);
});

test("a bookmark title match on an open page offers the tab", () => {
  const rows = run("recipes", { tabs: [tab(1, "https://x.com/r", "Page")], bookmarks: [link("https://x.com/r", "Recipes")] });
  assert.deepEqual(rows.map((r) => r.kind), ["search", "tab"]);
});

test("tabs only of the same privacy kind", () => {
  const tabs = [tab(1, "https://pub.example/", "secret pub"), tab(2, "https://priv.example/", "secret priv", true)];
  assert.deepEqual(run("secret", { tabs }).map((r) => r.tabId), [undefined, 1]);
  assert.deepEqual(run("secret", { tabs, activeIsPrivate: true }).map((r) => r.tabId), [undefined, 2]);
});

test("at most 8 rows, history keeps room, only http(s) links", () => {
  const many = (p: string) => Array.from({ length: 20 }, (_, i) => link(`https://${p}${i}.com/`, "page"));
  const rows = run("page", { bookmarks: many("b"), history: [link("javascript:alert(1)", "page"), ...many("h")] });
  assert.equal(rows.length, 8);
  assert.equal(rows.filter((r) => r.kind === "history").length, 2);
  assert.ok(rows.every((r) => !r.url || r.url.startsWith("https://")));
});
