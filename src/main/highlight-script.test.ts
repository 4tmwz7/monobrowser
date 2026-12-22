import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { MAX_QUOTE } from "./highlight-model.js";
import { applyCall, captureCall, HIGHLIGHT_SCRIPT, parseCapture, removeCall } from "./highlight-script.js";

test("generated code parses and keeps page text inside literals", () => {
  new vm.Script(HIGHLIGHT_SCRIPT);
  const nasty = { id: "h1", quote: "</script>\u2028\"'`${x}", prefix: "\\", suffix: "", note: "n", createdAt: 0 };
  const code = applyCall([nasty]);
  new vm.Script(code);
  assert.ok(!code.includes("</script>"));
  new vm.Script(captureCall("h1"));
  assert.throws(() => removeCall("a\");x(\""));
});

test("capture answers are validated", () => {
  assert.deepEqual(parseCapture({ ok: true, q: " a \n b ", p: "x".repeat(200), s: "y".repeat(200) }),
    { ok: true, quote: "a b", prefix: "x".repeat(64), suffix: "y".repeat(64) });
  assert.deepEqual(parseCapture({ ok: false, e: "editable" }), { ok: false, reason: "editable" });
  assert.deepEqual(parseCapture({ ok: false, e: "nonsense" }), { ok: false, reason: "unknown" });
  assert.deepEqual(parseCapture({ ok: true, q: "  " }), { ok: false, reason: "empty" });
  assert.deepEqual(parseCapture({ ok: true, q: "a".repeat(MAX_QUOTE + 1) }), { ok: false, reason: "long" });
  assert.deepEqual(parseCapture(null), { ok: false, reason: "unknown" });
});
