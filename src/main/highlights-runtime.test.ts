import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { FeatureHost, HostTab } from "./feature-host.js";
import { createHighlightsRuntime } from "./highlights-runtime.js";

test("highlight, mirror into a note, remove; nothing for private tabs or plain pages", async () => {
  const dir = await fs.mkdtemp(path.join(os.homedir(), ".local/temporary/hlr-"));
  const scripts: string[] = [];
  let hit = "";
  const contents = {
    isDestroyed: () => false, getURL: () => "https://example.com/a?utm_source=x", getZoomFactor: () => 2, insertCSS: async () => "",
    executeJavaScriptInIsolatedWorld: async (_world: number, [{ code }]: { code: string }[]) => {
      scripts.push(code);
      if (code.includes("fromSelection(\"")) { hit = /fromSelection\("(\w+)"\)/.exec(code)![1]; return { ok: true, q: "Passage", p: "", s: "" }; }
      return code.includes(".at(5,6)") ? hit : false;
    },
  };
  const tab = { id: 1, url: "https://example.com/a", title: "T", isPrivate: false, contents } as unknown as HostTab;
  const host = {
    language: () => "en", dataPath: (n: string) => path.join(dir, n), toast: () => undefined, tabOf: () => tab,
    writeJson: (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value)),
  } as unknown as FeatureHost;
  const notes = new Map<string, string>();
  const runtime = createHighlightsRuntime(host, {
    list: () => [...notes.keys()].map((id) => ({ id, title: "" })),
    read: async (id) => notes.get(id) ?? null,
    write: async (id, text) => { const real = id ?? "n-1"; notes.set(real, text); return real; },
    remove: async (id) => { notes.delete(id); },
  });
  await runtime.restore(contents as never);
  assert.equal(scripts.length, 0);
  assert.equal(await runtime.addFromSelection({ ...tab, isPrivate: true }), false);
  assert.equal(scripts.length, 0);
  assert.equal(await runtime.addFromSelection(tab), true);
  assert.equal(runtime.countFor("http://example.com/a#x"), 1);
  assert.match(notes.get("n-1")!, /#highlights[\s\S]*> Passage/);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, "highlights.json"), "utf8")).pages[0].noteId, "n-1");
  assert.equal(await runtime.removeAt(tab, 10, 12), hit);
  assert.equal(runtime.countFor("https://example.com/a"), 0);
  assert.equal(notes.size, 0);
  await fs.rm(dir, { recursive: true });
});
