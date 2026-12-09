import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fmt, HANDOFF_COPY, handoffCopy } from "./handoff-i18n.js";

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

test("Polish and English dictionaries have the same keys", () => {
  assert.deepEqual(Object.keys(HANDOFF_COPY.pl).sort(), Object.keys(HANDOFF_COPY.en).sort());
});

test("every text is filled in and uses the same placeholders in both languages", () => {
  for (const key of Object.keys(HANDOFF_COPY.pl) as Array<keyof typeof HANDOFF_COPY.pl>) {
    assert.ok(HANDOFF_COPY.pl[key].trim().length > 0, `pl.${key} is empty`);
    assert.ok(HANDOFF_COPY.en[key].trim().length > 0, `en.${key} is empty`);
    assert.deepEqual(placeholders(HANDOFF_COPY.pl[key]), placeholders(HANDOFF_COPY.en[key]), `placeholders of ${key} differ`);
  }
});

test("the two languages are really translated (not identical copies)", () => {
  const same = (Object.keys(HANDOFF_COPY.pl) as Array<keyof typeof HANDOFF_COPY.pl>).filter((key) => HANDOFF_COPY.pl[key] === HANDOFF_COPY.en[key]);
  // Only language-neutral entries may match (a product name and the shared search keywords).
  assert.deepEqual(same, ["platformAndroid", "paletteKeywords"]);
});

test("handoffCopy picks the language, English is the fallback", () => {
  assert.equal(handoffCopy("pl"), HANDOFF_COPY.pl);
  assert.equal(handoffCopy("en"), HANDOFF_COPY.en);
  assert.equal(handoffCopy("de"), HANDOFF_COPY.en);
});

test("fmt replaces known placeholders and leaves unknown ones", () => {
  assert.equal(fmt("{a} i {b} i {a}", { a: "x", b: 2 }), "x i 2 i x");
  assert.equal(fmt("{missing}", {}), "{missing}");
});
