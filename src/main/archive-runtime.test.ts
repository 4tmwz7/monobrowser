import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createArchiveRuntime } from "./archive-runtime.js";
import type { FeatureHost, HostTab } from "./feature-host.js";

test("the entry is on disk before the tab closes; a failed write keeps the tab", async () => {
  const dir = await fs.mkdtemp(path.join(os.homedir(), ".local/temporary/arc-"));
  const file = path.join(dir, "tab-archive.json");
  const closed: number[] = [];
  const tab = { id: 1, url: "https://a.com/", title: "A", isPrivate: false, isPinned: false, keepAwake: false, isAudible: false, lastActiveAt: 1 } as unknown as HostTab;
  let fail = false;
  let onDiskAtClose = "";
  const host = {
    dataPath: (n: string) => path.join(dir, n), pushToPage: () => undefined, handle: () => undefined,
    activeTab: () => null, allTabs: () => [tab],
    closeTab: (id: number) => { onDiskAtClose = require("node:fs").readFileSync(file, "utf8"); closed.push(id); },
    writeJson: async (p: string, v: unknown) => { if (fail) throw new Error("full"); await fs.writeFile(p, JSON.stringify(v)); },
  } as unknown as FeatureHost;
  const runtime = createArchiveRuntime(host);
  assert.equal(await runtime.archiveNow({ ...tab, isPrivate: true }), false);
  fail = true;
  assert.equal(await runtime.archiveNow(tab), false);
  assert.deepEqual(closed, []);
  fail = false;
  assert.equal(await runtime.archiveNow(tab), true);
  assert.ok(onDiskAtClose.includes("https://a.com/"));
  assert.deepEqual(closed, [1]);
  await runtime.check();
  assert.deepEqual(closed, [1]);
  await fs.rm(dir, { recursive: true });
});
