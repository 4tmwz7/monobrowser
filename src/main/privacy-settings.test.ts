import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizePrivacySettings, readJsonFile, rewriteMainFrameUrl } from "./privacy-settings.js";

test("normalize", () => {
  assert.deepEqual(normalizePrivacySettings(null), { stripTrackingParams: true, httpsOnly: false });
  assert.deepEqual(normalizePrivacySettings({ stripTrackingParams: false, httpsOnly: "yes" }), { stripTrackingParams: false, httpsOnly: false });
});

test("rewrite is GET only and idempotent", () => {
  const both = { stripTrackingParams: true, httpsOnly: true };
  const out = rewriteMainFrameUrl("http://a.com/x?utm_a=1&q=2", "GET", both, new Set())!;
  assert.equal(out, "https://a.com/x?q=2");
  assert.equal(rewriteMainFrameUrl(out, "GET", both, new Set()), null);
  assert.equal(rewriteMainFrameUrl("http://a.com/?utm_a=1", "POST", both, new Set()), null);
  assert.equal(rewriteMainFrameUrl("http://a.com/?utm_a=1", "GET", both, new Set(["a.com"])), "http://a.com/");
  assert.equal(rewriteMainFrameUrl("http://a.com/", "GET", { stripTrackingParams: true, httpsOnly: false }, new Set()), null);
});

test("damaged files are moved aside", (t) => {
  const base = path.join(os.homedir(), ".local/temporary/monobrowser");
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, "a-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "x.json");
  assert.deepEqual(readJsonFile(file), { value: null, writable: true });
  fs.writeFileSync(file, "{oops");
  assert.deepEqual(readJsonFile(file), { value: null, writable: true });
  assert.ok(fs.readdirSync(dir).some((name) => name.startsWith("x.json.damaged-")));
  fs.writeFileSync(file, '{"a":1}');
  assert.deepEqual(readJsonFile(file).value, { a: 1 });
});
