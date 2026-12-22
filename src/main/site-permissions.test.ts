import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "./site-permissions.js";

test("set, get, remove, list", () => {
  let all: P.SitePermissions = {};
  all = P.setPermissionDecision(all, "https://a.com", "media", "allow");
  all = P.setPermissionDecision(all, "https://a.com", "geolocation", "block");
  assert.equal(P.getPermission(all, "https://a.com", "media"), "allow");
  assert.equal(P.listPermissions(all).length, 2);
  all = P.removePermission(all, "https://a.com", "media");
  assert.equal(P.getPermission(all, "https://a.com", "media"), undefined);
  assert.deepEqual(P.removePermission(all, "https://a.com", "geolocation"), {});
  assert.deepEqual(P.removePermission(all, "https://a.com"), {});
});

test("http only on loopback; unknown names and origins dropped", () => {
  assert.equal(P.isPersistableOrigin("http://a.com"), false);
  assert.ok(P.isPersistableOrigin("http://localhost:3000"));
  assert.equal(P.isPersistableOrigin("https://a.com/path"), false);
  assert.deepEqual(P.setPermissionDecision({}, "http://a.com", "media", "allow"), {});
  assert.deepEqual(P.setPermissionDecision({}, "https://a.com", "usb", "allow"), {});
  assert.equal(P.getPermission({}, "constructor", "media"), undefined);
  assert.deepEqual(P.normalizeSitePermissions({ "https://a.com": { media: "yes", usb: "allow" }, x: { media: "allow" }, "https://b.com": { media: "block" } }),
    { "https://b.com": { media: "block" } });
  assert.deepEqual(P.normalizeSitePermissions([1]), {});
});

test("limit of 500 origins drops the oldest", () => {
  let all: P.SitePermissions = {};
  for (let i = 0; i <= P.MAX_ORIGINS; i++) all = P.setPermissionDecision(all, `https://s${i}.com`, "media", "allow");
  assert.equal(Object.keys(all).length, P.MAX_ORIGINS);
  assert.equal(P.getPermission(all, "https://s0.com", "media"), undefined);
});
