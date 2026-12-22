import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPrivacySettingsCard } from "./privacy-settings-card.js";
import { renderShortcutsSettingsCard } from "./shortcuts-settings-card.js";

test("card scripts parse in both languages", () => {
  for (const lang of ["pl", "en"]) {
    for (const html of [renderPrivacySettingsCard(lang), renderShortcutsSettingsCard(lang)]) {
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
      assert.equal(scripts.length, 1);
      assert.doesNotThrow(() => new Function(scripts[0][1]));
    }
  }
});
