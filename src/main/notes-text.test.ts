import assert from "node:assert/strict";
import test from "node:test";
import { allTags, appendPage, appendQuote, filter, fits, isBlank, matches, MAX_CHARS, noteMeta, preview, tags, title } from "./notes-text.js";

test("title and preview", () => {
  assert.equal(title("# Shopping\n- milk"), "Shopping");
  assert.equal(title("\n\n  - Milk"), "Milk");
  assert.equal(title("> quote"), "quote");
  assert.equal(title("   \n\n"), "");
  assert.equal(title("x".repeat(200)).length, 80);
  assert.equal(preview("# T\none\ntwo"), "one two");
  assert.equal(preview("only title"), "");
  assert.equal(preview("# t\n\n a \nb"), "a b");
  assert.ok(isBlank(" \n\t"));
  assert.ok(!isBlank("\u00a0"));
});

test("appendPage and appendQuote", () => {
  assert.equal(appendPage("", "Example", "https://e.example/"), "- [Example](https://e.example/)\n");
  assert.equal(appendPage("# Links\n- [A](https://a/)\n\n\n", "B", "https://b/"), "# Links\n- [A](https://a/)\n- [B](https://b/)\n");
  assert.equal(appendPage("", "  ", "https://e.example/"), "- https://e.example/\n");
  assert.equal(appendPage("", "a [b]\nc", "https://e/"), "- [a (b) c](https://e/)\n");
  assert.equal(appendQuote("Existing\n", "line one\n\n line two ", "My [page]", "https://a.com/x"), "Existing\n\n> line one\n> line two\n> — [My (page)](https://a.com/x)\n");
  assert.equal(appendQuote("", "hi", "", "https://a.com"), "> hi\n> — https://a.com\n");
  assert.equal(appendQuote("", "  \n ", "T", "https://a.com"), appendPage("", "T", "https://a.com"));
});

test("limit, tags, search", () => {
  const full = "x".repeat(MAX_CHARS);
  assert.ok(fits("", full));
  assert.ok(!fits(full, `${full}y`));
  assert.ok(fits(`${full}yy`, `${full}y`));
  assert.deepEqual(
    tags("# Heading is not a tag\nReading list #books #Books/2026 and #to-do, (#paren)\nsee https://example.com/page#section and C# and &#38;\n`#inline` code\n```\n#fenced\n```\n#last"),
    ["books", "books/2026", "to-do", "paren", "last"],
  );
  const meta = noteMeta("a", "Zakupy\nmleko, chleb i żółty ser #dom", 0);
  assert.ok(matches(meta, "ZOLTY"));
  assert.ok(matches(meta, "zakupy chleb"));
  assert.ok(!matches(meta, "chleb masło"));
  const notes = [noteMeta("a", "One #work", 3), noteMeta("b", "Two #home", 2), noteMeta("c", "Three #work report", 1)];
  assert.deepEqual(filter(notes, "work", "").map((n) => n.id), ["a", "c"]);
  assert.deepEqual(filter(notes, "work", "report").map((n) => n.id), ["c"]);
  assert.deepEqual(allTags(notes), [["work", 2], ["home", 1]]);
});
