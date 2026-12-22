import { test } from "node:test";
import assert from "node:assert/strict";
import type { FeatureHost } from "./feature-host.js";
import { createPrivacyRuntime } from "./privacy-runtime.js";

const fake = () => {
  const handlers = new Map<string, (...args: any[]) => any>();
  const writes: [string, any][] = [];
  const host = {
    dataPath: (name: string) => `/nonexistent-monobrowser-test/${name}`,
    writeJson: async (file: string, value: unknown) => { writes.push([file, value]); },
    handle: (channel: string, listener: any) => handlers.set(channel, (...args) => listener({}, ...args)),
    pushToPage: () => undefined,
  } as unknown as FeatureHost;
  return { host, writes, call: (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args) };
};

test("settings, upgrades and fallback", () => {
  const { host, writes, call } = fake();
  const privacy = createPrivacyRuntime(host);
  assert.equal(privacy.upgrade("http://a.com/", false), null);
  call("privacy:set", { httpsOnly: true, junk: 1 });
  assert.deepEqual(writes.at(-1)![1], { stripTrackingParams: true, httpsOnly: true });
  assert.equal(privacy.rewrite("http://a.com/", "GET", false), "https://a.com/");
  assert.equal(privacy.httpFallback("https://www.a.com/", -102, false), "http://a.com/");
  assert.equal(privacy.httpFallback("https://a.com/", -202, false), null);
  assert.equal(privacy.httpFallback("https://a.com/", -102, true), null);
  privacy.allowHttp("a.com", false);
  assert.equal(privacy.upgrade("http://a.com/", false), null);
  assert.equal(privacy.upgrade("http://a.com/", true), "https://a.com/");
  privacy.allowHttp("a.com", true);
  privacy.clearPrivate();
  assert.equal(privacy.upgrade("http://a.com/", true), "https://a.com/");
  privacy.rewrite("http://b.com/", "GET", false);
  privacy.loaded("https://b.com/", false);
  assert.equal(privacy.httpFallback("https://b.com/", -102, false), null);
});

test("permissions over IPC", () => {
  const { host, writes, call } = fake();
  const privacy = createPrivacyRuntime(host);
  call("permissions:set", "http://a.com", "media", "allow");
  call("permissions:set", "https://a.com", "media", "maybe");
  assert.equal(writes.length, 0);
  call("permissions:set", "https://a.com", "media", "block");
  assert.equal(privacy.permission("https://a.com", "media"), false);
  privacy.setPermission("https://a.com", "media", "ask");
  assert.equal(privacy.permission("https://a.com", "media"), undefined);
  call("permissions:set", "https://a.com", "media", "allow");
  assert.deepEqual(call("permissions:reset"), []);
});
