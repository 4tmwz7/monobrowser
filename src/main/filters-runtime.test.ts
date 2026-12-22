import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { FeatureHost } from "./feature-host.js";
import { createFiltersRuntime } from "./filters-runtime.js";

test("rules and lists are stored, combined and rebuilt without refetching", async () => {
  const dir = await fs.mkdtemp(path.join(os.homedir(), ".local/temporary/flt-"));
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const host = {
    language: () => "en", dataPath: (n: string) => path.join(dir, n), pushToPage: () => undefined,
    writeJson: (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value)),
    handle: (channel: string, listener: (...args: unknown[]) => unknown) => { handlers.set(channel, listener); },
  } as unknown as FeatureHost;
  let fetches = 0;
  let rebuilds = 0;
  const runtime = createFiltersRuntime(host, {
    rebuild: async () => { rebuilds++; },
    fetch: (async () => { fetches++; return new Response("||list.com^"); }) as unknown as typeof fetch,
  });
  await runtime.load();
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args) as Promise<{ error?: string; state: { lists: { id: string }[] } }>;
  assert.equal((await call("filters:add-list", "http://a.com/l", "")).error, "url");
  const added = await call("filters:add-list", "https://a.com/l", "A");
  assert.equal((await call("filters:add-list", "https://a.com/l", "")).error, "duplicate");
  await runtime.addRule("a.com##.x");
  await assert.rejects(runtime.addRule("a\nb"));
  assert.equal(await runtime.extraRulesText(), "a.com##.x\n\n||list.com^");
  assert.equal(runtime.rulesForHost("a.com").length, 1);
  await runtime.removeRule("a.com##.x");
  assert.equal(await runtime.userRulesText(), "");
  assert.equal(fetches, 1);
  assert.equal(rebuilds, 3);
  assert.equal((await call("filters:save-rules", "x".repeat(200_001))).error, "size");
  await call("filters:toggle-list", added.state.lists[0].id, false);
  assert.equal(await runtime.extraRulesText(), "");
  await call("filters:remove-list", added.state.lists[0].id);
  assert.deepEqual(await fs.readdir(path.join(dir, "filters")), []);
  runtime.dispose();
  await fs.rm(dir, { recursive: true });
});
