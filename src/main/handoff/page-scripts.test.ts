import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { buildCaptureScript, buildRestoreScript, buildScrollToScript, SCROLL_FRACTION_SCRIPT } from "./page-scripts.js";

test("scripts are syntactically valid JavaScript", () => {
  for (const source of [buildCaptureScript(true), buildCaptureScript(false), SCROLL_FRACTION_SCRIPT, buildScrollToScript(0.4),
    buildRestoreScript({ scroll: { fraction: 0.5, anchor: { id: "x</script>", offset: 3 } }, forms: [{ i: 0, id: null, name: "q", type: "text", value: "</script>" }] })]) {
    assert.doesNotThrow(() => new vm.Script(source));
  }
});

test("capture without forms never mentions form handling; restore escapes </", () => {
  assert.equal(buildCaptureScript(false).includes("querySelectorAll('input"), false);
  assert.equal(buildRestoreScript({ forms: [{ i: 0, id: null, name: null, type: "text", value: "</script>" }] }).includes("</script>"), false);
});

// A tiny DOM stand-in is enough to exercise capture's filtering rules.
const fakeControl = (props: Record<string, unknown>) => ({
  tagName: "INPUT", type: "text", name: "", id: "", value: "", disabled: false, readOnly: false, checked: false, offsetParent: {},
  getAttribute: (key: string) => (props.autocomplete && key === "autocomplete" ? props.autocomplete : null), ...props,
});

const runCapture = (controls: Array<ReturnType<typeof fakeControl>>, withForms = true) => {
  const sandbox = {
    window: { scrollY: 500, innerHeight: 800 },
    document: {
      scrollingElement: { scrollHeight: 2800, scrollTop: 500 },
      querySelectorAll: (selector: string) => (selector === '[id]' ? [] : selector.startsWith("input") ? controls : []),
    },
    getComputedStyle: () => ({ position: "static" }),
    isFinite,
    JSON,
  };
  return JSON.parse(vm.runInNewContext(buildCaptureScript(withForms), sandbox) as string);
};

test("capture reports the scroll fraction and keeps only safe, non-empty form fields", () => {
  const result = runCapture([
    fakeControl({ name: "q", value: "hello" }),
    fakeControl({ type: "password", name: "pw", value: "secret" }),
    fakeControl({ type: "hidden", name: "csrf", value: "x" }),
    fakeControl({ name: "card_number", value: "4111" }),
    fakeControl({ name: "email", autocomplete: "cc-number", value: "4111" }),
    fakeControl({ name: "empty", value: "" }),
    fakeControl({ type: "checkbox", name: "agree", checked: true }),
    fakeControl({ type: "checkbox", name: "off", checked: false }),
    fakeControl({ name: "ro", value: "v", readOnly: true }),
  ]);
  assert.equal(result.scroll.fraction, 0.25);
  assert.deepEqual(result.forms.map((f: { name: string }) => f.name), ["q", "agree"]);
  assert.equal(runCapture([fakeControl({ name: "q", value: "hello" })], false).forms.length, 0);
});
