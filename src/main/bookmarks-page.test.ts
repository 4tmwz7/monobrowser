import assert from "node:assert/strict";
import { test } from "node:test";
import { bookmarksPageCopy, renderBookmarksPageHtml } from "./bookmarks-page.js";
import { renderSyncSettingsCard, syncSettingsCopy } from "./sync-settings-card.js";

const scriptOf = (html: string): string => /<script>([\s\S]*?)<\/script>/.exec(html)![1];

test("bookmarks page: both languages, CSP, script parses, no innerHTML", () => {
  for (const language of ["pl", "en"] as const) {
    const html = renderBookmarksPageHtml({ language });
    assert.match(html, /default-src 'none'/);
    assert.doesNotMatch(html, /innerHTML|border-radius:[1-9]/);
    assert.doesNotThrow(() => new Function(scriptOf(html)));
  }
  assert.deepEqual(Object.keys(bookmarksPageCopy("pl")), Object.keys(bookmarksPageCopy("en")));
});

test("sync card: both languages, script parses, says the file is not encrypted", () => {
  for (const language of ["pl", "en"]) {
    const html = renderSyncSettingsCard(language);
    assert.doesNotMatch(html, /innerHTML/);
    assert.doesNotThrow(() => new Function(scriptOf(html)));
  }
  assert.match(syncSettingsCopy("en").description, /NOT encrypted/);
  assert.deepEqual(Object.keys(syncSettingsCopy("pl")), Object.keys(syncSettingsCopy("en")));
});
