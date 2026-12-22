import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { renderArchivePageHtml } from "./archive-page.js";
import { renderArchiveSettingsCard } from "./archive-settings-card.js";

test("page and card render in both languages and their scripts parse", () => {
  for (const language of ["pl", "en"] as const) {
    for (const html of [renderArchivePageHtml({ language }), renderArchiveSettingsCard(language)]) {
      new vm.Script(/<script>([\s\S]*)<\/script>/.exec(html)![1]);
    }
  }
});
