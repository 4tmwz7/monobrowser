import assert from "node:assert/strict";
import { test } from "node:test";
import { nextPermissionState, permissionUpdateScript, renderSitePanel, ruleRestoredScript } from "./site-panel.js";

const base = {
  language: "pl", zoomPercent: 110, isPrivate: false, canPick: true, httpsOnly: true, stripTracking: false,
  permissions: { media: "allow", geolocation: "ask", notifications: "block", "clipboard-read": "ask", "idle-detection": "ask" } as const,
  removed: [{ selector: 'div[class="<x>"]', line: 'a.test##div[class="<x>"]' }],
};

test("the panel shows states, escapes selectors and keeps the popup open", () => {
  const html = renderSitePanel(base);
  assert.match(html, /id="site-perm-media"[^>]*>Zezwolono</);
  assert.match(html, /id="site-perm-notifications"[^>]*>Zablokowano</);
  assert.match(html, /110%/);
  assert.doesNotMatch(html, /<x>/);
  assert.equal(html.match(/site-permission\?p=[a-z-]+&amp;keep=1/g)?.length, 5);
});

test("private tabs get no picker, non-web origins no permissions", () => {
  const html = renderSitePanel({ ...base, permissions: null, canPick: false, removed: [] });
  assert.doesNotMatch(html, /site-pick|site-perm|site-rule/);
});

test("permission states cycle and the update scripts parse", () => {
  assert.deepEqual(["ask", "allow", "block"].map((s) => nextPermissionState(s as "ask")), ["allow", "block", "ask"]);
  for (const script of [permissionUpdateScript("en", "media", "block"), ruleRestoredScript(2, 1)]) assert.doesNotThrow(() => new Function(script));
});
