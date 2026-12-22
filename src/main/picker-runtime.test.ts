import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { FeatureHost, HostTab } from "./feature-host.js";
import { createPickerRuntime } from "./picker-runtime.js";
import { PICKER_MESSAGE_PREFIX } from "./picker-script.js";

test("a selection becomes a rule built in the main process; forged messages do nothing", async () => {
  let nonce = "";
  const css: string[] = [];
  const rules: string[] = [];
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, getURL: () => "https://news.example.com/x", focus: () => undefined,
    insertCSS: async (c: string) => { css.push(c); return ""; },
    executeJavaScriptInIsolatedWorld: async (_w: number, [{ code }]: { code: string }[]) => {
      nonce = /MBPICK:([0-9a-f]+):/.exec(code)?.[1] ?? nonce;
      return code.includes(".test(") ? 0 : 1;
    },
  });
  const host = { language: () => "en", toast: () => undefined } as unknown as FeatureHost;
  const runtime = createPickerRuntime(host, { addRule: async (rule) => { rules.push(rule); } });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
  await runtime.start({ isPrivate: true, contents } as unknown as HostTab);
  assert.equal(runtime.isActive(contents as never), false);
  await runtime.start({ isPrivate: false, contents } as unknown as HostTab);
  const send = (value: unknown, n = nonce) => runtime.handleConsoleMessage(contents as never, `${PICKER_MESSAGE_PREFIX}${n}:${JSON.stringify(value)}`);
  assert.equal(runtime.handleConsoleMessage(contents as never, "hello"), false);
  send({ t: "sel", c: [{ tag: "div", id: "promo" }] }, "00ff");
  send({ t: "remove" });
  await tick();
  assert.deepEqual(rules, []);
  send({ t: "sel", c: [{ tag: "div", id: "promo" }] });
  send({ t: "remove" });
  await tick();
  assert.deepEqual(rules, ["news.example.com###promo"]);
  assert.deepEqual(css, ["#promo{display:none !important}"]);
  assert.equal(runtime.isActive(contents as never), false);
});
