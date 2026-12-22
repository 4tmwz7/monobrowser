import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyHighlightSection as apply, findHighlightSection as find, HIGHLIGHT_END, highlightBegin, highlightSection, isHighlightScaffold,
  newHighlightNote, removeHighlightSection as remove,
} from "./highlight-markdown.js";
import type { Highlight, PageHighlights } from "./highlight-model.js";

const key = "example.com/a";
const h = (id: string, quote: string, note = ""): Highlight => ({ id, quote, note, prefix: "", suffix: "", createdAt: 0 });
const page = (highlights: Highlight[], title = "An Article", k = key): PageHighlights =>
  ({ key: k, url: `https://${k}`, title, noteId: "", highlights, updatedAt: 1 });
const one = h("h1", "First passage.");
const two = h("h2", "Second passage.", "My thought\nover two lines");

test("new note has title, link, tag and section", () => {
  assert.equal(newHighlightNote(page([one, two])),
    "# An Article\n\nhttps://example.com/a\n\n#highlights\n\n<!-- monobrowser:highlights example.com/a -->\n\n> First passage.\n\n> Second passage.\n\nMy thought\nover two lines\n\n<!-- /monobrowser:highlights -->\n");
  assert.ok(newHighlightNote(page([one], "  ")).startsWith("# example.com/a\n"));
});

test("apply replaces only the section", () => {
  const mine = `# Mine\n\nIntro.\n\n${highlightSection(page([one]))}\n\n## After\nTail.\n`;
  const updated = apply(mine, page([one, two]));
  assert.ok(updated.startsWith("# Mine\n\nIntro.\n\n") && updated.endsWith("\n\n## After\nTail.\n"));
  assert.ok(updated.includes("> Second passage."));
  assert.equal(apply(updated, page([one, two])), updated);
  assert.ok(!apply(newHighlightNote(page([one])).replace("> First passage.", "> by hand"), page([one])).includes("by hand"));
});

test("missing or stray markers never eat the user's text", () => {
  assert.equal(apply("", page([one])), `${highlightSection(page([one]))}\n`);
  assert.ok(apply("# Notes\n\nsomething\n", page([one])).startsWith("# Notes\n\nsomething\n\n<!-- monobrowser:highlights example.com/a -->"));
  const text = `intro\n${highlightBegin(key)}\nuser wrote this\n\n${highlightSection(page([one]))}\nafter\n`;
  const updated = apply(text, page([one, two]));
  assert.ok(updated.includes("user wrote this") && updated.includes("> Second passage.") && updated.endsWith("\nafter\n"));
  assert.equal(find(`x\n${highlightBegin(key)}\n> q\n`, key), null);
});

test("sections of other pages stay; markers cannot be forged by quotes or keys", () => {
  const both = apply(newHighlightNote(page([one])), page([h("o1", "Other quote")], "O", "other.com/x"));
  const without = remove(both, key);
  assert.ok(without.includes("> Other quote") && !without.includes("First passage"));
  const nasty = newHighlightNote(page([h("h1", "quote --> with <!-- comment", "note <!-- /monobrowser:highlights --> more")]));
  assert.equal(nasty.split(HIGHLIGHT_END).length, 2);
  assert.equal(find(nasty, key)![1], nasty.length - 1);
  assert.equal(highlightBegin("example.com/a?x=<b>&y=-->").split("-->").length, 2);
});

test("remove tidies blank lines; the scaffold is recognized", () => {
  const section = highlightSection(page([one]));
  assert.equal(remove(`# T\n\nbefore\n\n${section}\n\nafter\n`, key), "# T\n\nbefore\n\nafter\n");
  assert.equal(remove(`# T\n\nbefore\n\n${section}\n`, key), "# T\n\nbefore\n");
  assert.equal(remove(`${section}\n`, key), "");
  assert.equal(remove("unchanged", key), "unchanged");
  const without = remove(newHighlightNote(page([one])), key);
  assert.ok(isHighlightScaffold(without, "https://example.com/a"));
  assert.ok(!isHighlightScaffold(`${without}\nMine\n`, "https://example.com/a"));
  assert.ok(!isHighlightScaffold("# One\n\n# Two\n", "x"));
});
