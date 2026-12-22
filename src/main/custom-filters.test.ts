import assert from "node:assert/strict";
import { test } from "node:test";
import { applyExtraRules, countInvalidLines, decodeLists, downloadList, isDue, REFRESH_MS, validateListUrl } from "./custom-filters.js";

test("list addresses are https only", () => {
  assert.equal(validateListUrl(" https://example.com/list.txt#x "), "https://example.com/list.txt");
  for (const bad of ["http://example.com/a", "file:///etc/passwd", "https://u:p@example.com/", "nope", 4]) assert.equal(validateListUrl(bad), null);
});

test("settings decode and due time", () => {
  const lists = decodeLists(JSON.stringify({ lists: [{ id: "a", url: "https://a.com/l" }, { id: "../b", url: "https://b.com/l" }, { id: "c", url: "http://c.com" }] }))!;
  assert.deepEqual(lists.map((l) => [l.id, l.name, l.enabled]), [["a", "a.com", true]]);
  assert.equal(decodeLists("x"), null);
  assert.equal(decodeLists("{}"), null);
  assert.ok(isDue(lists[0], Date.now()));
  assert.ok(!isDue({ ...lists[0], updatedAt: 100 }, 100 + REFRESH_MS - 1));
  assert.ok(!isDue({ ...lists[0], enabled: false }, Date.now()));
});

test("download: conditional, https redirects only, size and format checks", async () => {
  const seen: Record<string, string>[] = [];
  const reply = (...responses: Response[]) => (async (_url: string, init: { headers: Record<string, string> }) => { seen.push(init.headers); return responses.shift()!; }) as unknown as typeof fetch;
  assert.deepEqual(await downloadList("https://a.com/l", { etag: "\"1\"", lastModified: "" }, reply(new Response(null, { status: 304 }))), { status: "unchanged" });
  assert.equal(seen[0]["If-None-Match"], "\"1\"");
  const moved = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  assert.deepEqual(await downloadList("https://a.com/l", null, reply(moved("/m"), new Response("||ads^", { headers: { etag: "e" } }))),
    { status: "ok", text: "||ads^", etag: "e", lastModified: "" });
  assert.deepEqual(await downloadList("https://a.com/l", null, reply(moved("http://a.com/l"))), { status: "error", error: "insecure" });
  assert.deepEqual(await downloadList("https://a.com/l", null, reply(new Response("<!doctype html>"))), { status: "error", error: "format" });
  assert.deepEqual(await downloadList("https://a.com/l", null, reply(new Response("x".repeat(10 * 1024 * 1024 + 1)))), { status: "error", error: "size" });
  assert.deepEqual(await downloadList("https://a.com/l", null, reply(new Response("", { status: 404 }))), { status: "error", error: "http" });
});

test("invalid lines are counted and extra rules reach the engine", () => {
  assert.equal(countInvalidLines("! c\n[Adblock Plus 2.0]\n\n||ads.com^\nexample.com##.x\nexample.com###promo\nexample.com##body > div:nth-of-type(2)\nexample.com##section[aria-label=\"Close ad\"]\n"), 0);
  assert.equal(countInvalidLines("||a.com^$nonsenseoption\n"), 1);
  const { FiltersEngine, Request } = require("@ghostery/adblocker") as typeof import("@ghostery/adblocker");
  const base = FiltersEngine.parse("||old.com^");
  const engine = FiltersEngine.deserialize(base.serialize());
  applyExtraRules(engine, "||new.com^\n\nexample.com##.banner\n");
  const blocked = (url: string) => engine.match(Request.fromRawDetails({ url, sourceUrl: "https://page.com/", type: "script" })).match;
  assert.ok(blocked("https://new.com/a.js") && blocked("https://old.com/a.js"));
  const styles = engine.getCosmeticsFilters({ url: "https://example.com/", hostname: "example.com", domain: "example.com" }).styles;
  assert.match(styles, /\.banner/);
});
