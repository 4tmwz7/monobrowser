import { strict as assert } from "node:assert";
import { test } from "node:test";
import { handoffCopy } from "./handoff-i18n.js";
import { pickScriptCopy, renderHandoffSettingsCard } from "./handoff-settings-card.js";

const scriptOf = (html: string): string => {
  const match = /<script>([\s\S]*)<\/script>/.exec(html);
  assert.ok(match);
  return match[1];
};

test("the card script is valid JavaScript in both languages", () => {
  for (const language of ["pl", "en"]) {
    const script = scriptOf(renderHandoffSettingsCard(language));
    assert.doesNotThrow(() => new Function(script), language);
  }
});

test("every element id the script uses exists in the markup", () => {
  const html = renderHandoffSettingsCard("en");
  const script = scriptOf(html);
  const markup = html.slice(0, html.indexOf("<script>"));
  for (const match of script.matchAll(/el\('([\w-]+)'\)/g)) assert.ok(markup.includes(`id="${match[1]}"`), match[1]);
});

test("the card is rendered in the requested language and states the LAN-only model", () => {
  const pl = renderHandoffSettingsCard("pl");
  const en = renderHandoffSettingsCard("en");
  assert.ok(pl.includes(handoffCopy("pl").enable));
  assert.ok(en.includes(handoffCopy("en").enable));
  assert.ok(pl.includes("brak serwera pośredniczącego"));
  assert.ok(en.includes("no relay server"));
  assert.ok(pl.includes("XXXX-XXXX-XXXX"));
});

test("the script copy contains every key the script reads", () => {
  const script = scriptOf(renderHandoffSettingsCard("en"));
  const available = new Set(Object.keys(pickScriptCopy(handoffCopy("en"))));
  for (const match of script.matchAll(/copy\.(\w+)/g)) assert.ok(available.has(match[1]), match[1]);
  for (const match of script.matchAll(/copy\['(\w+)' \+/g)) assert.ok(match[1]);
  for (const kind of ["BadCode", "NotFound", "Declined", "Timeout", "Unreachable", "Disabled", "Generic"]) assert.ok(available.has(`pairError${kind}`), kind);
});
