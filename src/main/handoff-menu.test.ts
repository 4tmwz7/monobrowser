import { strict as assert } from "node:assert";
import { test } from "node:test";
import { HANDOFF_COPY } from "./handoff-i18n.js";
import { escapeMenuHtml, renderDevicesSubmenu, renderPerDevice, renderRemoteTabsBody, renderSendRows } from "./handoff-menu.js";

const copy = HANDOFF_COPY.en;
const phone = { id: "a".repeat(32), name: "Phone" };
const tablet = { id: "b".repeat(32), name: "Tab <b>let</b>" };

test("escapeMenuHtml escapes markup and quotes", () => {
  assert.equal(escapeMenuHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
});

test("one device gives a direct row, several give a submenu with escaped names", () => {
  const one = renderPerDevice("Send", (device) => `Send: ${device.name}`, [phone], (device) => `x?d=${device.id}`);
  assert.ok(one.startsWith("<a "));
  assert.ok(one.includes("Send: Phone"));
  const two = renderPerDevice("Send", (device) => device.name, [phone, tablet], (device) => `x?d=${device.id}`);
  assert.ok(two.startsWith("<details><summary>Send</summary>"));
  assert.ok(!two.includes("<b>"));
  assert.ok(two.includes("&lt;b&gt;let&lt;/b&gt;"));
  assert.equal(renderPerDevice("Send", (device) => device.name, [], () => "x"), "");
});

test("send rows carry the device and tab ids in the action link", () => {
  const html = renderSendRows(copy, [phone], "tab", 42);
  assert.ok(html.includes(`monobrowser-menu://handoff-send?d=${phone.id}&amp;t=42`) || html.includes(`monobrowser-menu://handoff-send?d=${phone.id}&t=42`));
  assert.ok(html.includes("Send tab to: Phone"));
  assert.ok(renderSendRows(copy, [phone], "page", 1).includes("Send page to: Phone"));
  assert.equal(renderSendRows(copy, [], "tab", 1), "");
});

test("the devices submenu offers enabling when the feature is off", () => {
  const html = renderDevicesSubmenu(copy, { enabled: false, online: [], cobrowseActive: false }, true, 1);
  assert.ok(html.includes("handoff-enable"));
  assert.ok(!html.includes("handoff-send"));
  assert.ok(!html.includes("handoff-pair"));
});

test("the devices submenu with devices online lists send / continue / share / pair", () => {
  const html = renderDevicesSubmenu(copy, { enabled: true, online: [phone], cobrowseActive: false }, true, 7);
  for (const action of ["handoff-send", "handoff-continue", "handoff-share", "handoff-pair"]) assert.ok(html.includes(action), action);
  assert.ok(!html.includes("handoff-stop"));
  const sharing = renderDevicesSubmenu(copy, { enabled: true, online: [phone], cobrowseActive: true }, false, 7);
  assert.ok(sharing.includes("handoff-stop"));
  assert.ok(!sharing.includes("handoff-share"));
  assert.ok(!sharing.includes("handoff-send"));
});

test("the devices submenu says when nobody is online", () => {
  const html = renderDevicesSubmenu(copy, { enabled: true, online: [], cobrowseActive: false }, true, 1);
  assert.ok(html.includes(copy.menuNoneOnline));
  assert.ok(html.includes("handoff-pair"));
});

test("remote tab list groups by space and escapes everything coming from the peer", () => {
  const tabs = [
    { tid: "1", url: "https://a.test/?x=<s>", title: "<script>alert(1)</script>", ws: "Main", active: false },
    { tid: "2", url: "https://b.test/", title: "", ws: "", active: false },
  ];
  const html = renderRemoteTabsBody(copy, phone, tabs);
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("Main"));
  assert.ok(html.includes(copy.remoteNoSpace));
  assert.ok(html.includes("handoff-pull?d="));
  assert.ok(renderRemoteTabsBody(copy, phone, []).includes(copy.remoteEmpty));
});
