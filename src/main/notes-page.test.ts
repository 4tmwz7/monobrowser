import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { notesPageCopy, renderNotesPageHtml } from "./notes-page.js";
import { readerPageCopy, renderReaderPageHtml } from "./reader-page.js";
import { readingPageCopy, renderReadingListPageHtml } from "./reading-page.js";

const pages = [[renderNotesPageHtml, notesPageCopy], [renderReaderPageHtml, readerPageCopy], [renderReadingListPageHtml, readingPageCopy]] as const;

test("pages: CSP, both languages, scripts compile, no innerHTML", () => {
  for (const [render, copy] of pages) {
    assert.deepEqual(Object.keys(copy("pl")).sort(), Object.keys(copy("en")).sort());
    for (const language of ["pl", "en"] as const) {
      const html = render({ language });
      assert.match(html, new RegExp(`<html lang="${language}">`));
      assert.match(html, /default-src 'none'/);
      assert.doesNotMatch(html, /innerHTML/);
      assert.equal(html.split("</script>").length, 2);
      new vm.Script(html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>")));
    }
  }
});
