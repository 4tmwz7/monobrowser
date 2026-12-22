import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { renderFiltersSettingsCard } from "./filters-settings-card.js";

test("card renders in both languages and its script parses", () => {
  for (const language of ["pl", "en"]) {
    const html = renderFiltersSettingsCard(language);
    new vm.Script(/<script>([\s\S]*)<\/script>/.exec(html)![1]);
    assert.ok(html.includes("fl-rules"));
  }
});
