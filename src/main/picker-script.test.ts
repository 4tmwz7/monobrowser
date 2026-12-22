import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { parsePickerMessage, PICKER_MESSAGE_PREFIX, pickerStartCall, pickerTestCall } from "./picker-script.js";

const nonce = "abc123";
const msg = (value: unknown, n = nonce) => `${PICKER_MESSAGE_PREFIX}${n}:${JSON.stringify(value)}`;
const labels = { wider: "a", narrower: "b", preview: "c", restore: "d", remove: "e", cancel: "f", hint: "g</script>", failed: "h" };

test("generated code parses", () => {
  new vm.Script(pickerStartCall(nonce, labels));
  new vm.Script(pickerTestCall(1, ["div[a=\"x\"]", "#\\31 x"]));
  assert.ok(!pickerStartCall(nonce, labels).includes("</script>"));
});

test("messages need the nonce and are validated", () => {
  const sel = { t: "sel", r: 0, c: [{ tag: "DIV", id: "x", cl: ["a", 5], a: { role: "banner", onclick: "x" }, n: 99999, s: "2" }] };
  assert.deepEqual(parsePickerMessage(msg(sel), nonce), { type: "sel", rooted: false,
    chain: [{ tag: "div", id: "x", classes: ["a"], attrs: { role: "banner" }, nth: 9999, sameTag: 1 }] });
  assert.deepEqual(parsePickerMessage(msg({ t: "remove", selector: "evil" }), nonce), { type: "remove" });
  assert.equal(parsePickerMessage(msg(sel, "other"), nonce), null);
  assert.equal(parsePickerMessage(msg(sel), ""), null);
  for (const bad of [{ t: "x" }, { t: "sel", c: [] }, { t: "sel", c: Array(41).fill({ tag: "a" }) }, { t: "sel", c: [null] }, 5]) {
    assert.equal(parsePickerMessage(msg(bad), nonce), null);
  }
  assert.equal(parsePickerMessage(`${PICKER_MESSAGE_PREFIX}${nonce}:{`, nonce), null);
});
