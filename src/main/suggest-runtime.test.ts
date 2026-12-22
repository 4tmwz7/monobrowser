import { test } from "node:test";
import assert from "node:assert/strict";
import type { FeatureHost } from "./feature-host.js";
import { createShortcutStore, createSuggestRuntime, suggestBounds } from "./suggest-runtime.js";

const fake = () => {
  const handlers = new Map<string, (...args: any[]) => any>();
  const log: unknown[] = [];
  const add = (channel: string, listener: any) => handlers.set(channel, (...args) => listener({ sender: {} }, ...args));
  const host = {
    language: () => "en", handle: add, on: add,
    dataPath: (name: string) => `/nonexistent-monobrowser-test/${name}`,
    writeJson: async () => undefined,
    pushToPage: () => undefined,
    activeTab: () => ({ id: 1, isPrivate: true }),
    allTabs: () => [{ id: 1, url: "https://a.com", title: "kot", isPrivate: true }, { id: 2, url: "https://b.com", title: "kot", isPrivate: true }],
    activateTab: (id: number) => log.push(["tab", id]),
    openUrl: (url: string, options: unknown) => log.push(["open", url, options]),
  } as unknown as FeatureHost;
  return { host, log, call: (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args) };
};

test("bounds stay inside the window and are at least 360 wide", () => {
  assert.deepEqual(suggestBounds({ x: 900, y: 40, width: 200 }, 2, { width: 1000, height: 800 }), { x: 640, y: 40, width: 360, height: 76 });
  assert.equal(suggestBounds({ x: 0, y: 40, width: 200 }, 8, { width: 340, height: 100 }).width, 340);
  assert.equal(suggestBounds({ x: 0, y: 40, width: 200 }, 8, { width: 340, height: 100 }).height, 60);
});

test("query and pick validate arguments", () => {
  const { host, log, call } = fake();
  createSuggestRuntime(host, {
    bookmarks: () => [], history: () => [{ url: "https://kot.pl/", title: "" }], shortcuts: () => [],
    navigate: (input) => log.push(["nav", input]), createView: () => null, showView: () => undefined, hideView: () => undefined,
    contentSize: () => ({ width: 800, height: 600 }),
  });
  assert.deepEqual(call("suggest:query", 5, null).items, []);
  const anchor = { x: 0, y: 0, width: 400 };
  assert.deepEqual(call("suggest:query", "kot", anchor).items.map((r: any) => r.kind), ["search", "tab", "history"]);
  assert.equal(call("suggest:pick", 9), false);
  assert.equal(call("suggest:pick", "1"), false);
  call("suggest:pick", 1);
  call("suggest:query", "kot", anchor);
  call("suggest:pick", 2, true);
  call("suggest:query", "kot", anchor);
  call("suggest:pick", 0);
  assert.deepEqual(log, [["tab", 2], ["open", "https://kot.pl/", { background: true, isPrivate: true }], ["nav", "kot"]]);
});

test("shortcut store IPC", () => {
  const { host, call } = fake();
  const store = createShortcutStore(host);
  assert.equal(call("shortcuts:save", null, { keyword: "a.b", url: "https://x.com/%s" }).error, "keyword");
  assert.equal(call("shortcuts:save", null, { keyword: "x", url: "https://x.com/" }).error, "url");
  assert.equal(call("shortcuts:save", null, { keyword: "yt", url: "https://x.com/%s" }).error, "taken");
  assert.ok(call("shortcuts:save", null, { keyword: "x", url: "https://x.com/%s" }).ok);
  assert.equal(store.list().at(-1)!.keyword, "x");
  assert.equal(call("shortcuts:remove", "x").isDefault, true);
});
