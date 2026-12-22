import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { FeatureHost, HostTab } from "./feature-host.js";
import { createReaderRuntime } from "./reader-runtime.js";

const setup = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mb-reader-"));
  const handlers = new Map<string, (...args: any[]) => any>();
  const toasts: string[] = [];
  const host = {
    language: () => "en", dataPath: (name: string) => path.join(root, name), writeJson: async () => undefined,
    handle: (channel: string, listener: any) => handlers.set(channel, listener), pushToPage: () => undefined,
    openInternalPage: async () => undefined, toast: (m: string) => toasts.push(m), openUrl: () => undefined,
  } as unknown as FeatureHost;
  const runtime = createReaderRuntime(host);
  runtime.load();
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
  return { root, runtime, call, toasts };
};

const url = "https://example.com/a";
const tab = (isPrivate: boolean, raw: string): HostTab => ({
  url, title: "Tab title", isPrivate,
  contents: { isDestroyed: () => false, getURL: () => url, executeJavaScriptInIsolatedWorld: async () => raw },
} as unknown as HostTab);
const article = JSON.stringify({ title: "A", url, blocks: [1, 2, 3, 4, 5].map((i) => ({ t: "p", x: `${"word ".repeat(30)}${i}` })) });

test("a private article stays in memory and cannot be saved", async () => {
  const { root, runtime, call } = setup();
  await runtime.openFromTab(tab(true, article));
  assert.equal(call("reader:get").article.isPrivate, true);
  assert.equal(call("reader:save", url), false);
  await runtime.saveFromTab(tab(true, article));
  assert.deepEqual(fs.readdirSync(root), []);
  runtime.clearPrivate();
  assert.equal(call("reader:get").article, null);
});

test("saving a page without an article stores a link and never replaces saved text", async () => {
  const { runtime, call, toasts } = setup();
  await runtime.openFromTab(tab(false, "{}"));
  assert.equal(toasts.at(-1), "This page does not look like an article.");
  await runtime.saveFromTab(tab(false, "{}"));
  assert.deepEqual(call("reading:list").map((e: any) => [e.title, e.minutes]), [["Tab title", 0]]);
  await runtime.saveFromTab(tab(false, article));
  await runtime.saveFromTab(tab(false, "{}"));
  assert.deepEqual(call("reading:list").map((e: any) => [e.title, e.minutes]), [["A", 1]]);
  assert.ok(runtime.isSaved(url));
});
