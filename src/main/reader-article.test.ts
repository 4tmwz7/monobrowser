import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { normalizeReaderSettings, parseReaderArticle, readingMinutes } from "./reader-article.js";
import { buildReaderScript } from "./reader-script.js";

const para = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.";
const url = "https://example.com/a";
const raw = (blocks: unknown[], title = "My title") => JSON.stringify({ title, site: "example.com", byline: "Jan", url, blocks });
const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => ({ t: "p", x: `${para} ${i}` }));

test("parses the script result, also JSON-encoded once more", () => {
  for (const input of [raw(paragraphs(6)), JSON.stringify(raw(paragraphs(6)))]) {
    const article = parseReaderArticle(input, url)!;
    assert.equal(article.title, "My title");
    assert.equal(article.byline, "Jan");
    assert.equal(article.blocks.length, 6);
    assert.ok(article.blocks.every((b) => b.kind === "PARAGRAPH"));
  }
});

test("garbage, wrong types and short pages give null", () => {
  for (const input of [null, undefined, 5, {}, "", "null", "not json", JSON.stringify("nope"), raw([{ t: "p", x: "short" }, { t: "p", x: "also short" }]),
    raw(Array.from({ length: 30 }, () => ({ t: "li", x: para }))), JSON.stringify({ title: 3, blocks: paragraphs(6) })]) {
    assert.equal(parseReaderArticle(input, url), null);
  }
});

test("kinds, title heading, trailing headings, whitespace and duplicates", () => {
  const article = parseReaderArticle(raw([
    { t: "h", x: "My Title" }, { t: "p", x: `  a   lot\t of   space  ${para}` }, { t: "h", x: "Section" }, { t: "li", x: "item" },
    { t: "q", x: "quoted" }, { t: "pre", x: "code  line\n  indented  " }, { t: "p", x: `${para} ${para}` }, { t: "p", x: `${para} ${para}` },
    { t: "p", x: `${para} ${para} ${para}` }, { t: "h", x: "Related articles" },
  ]), url)!;
  assert.deepEqual(article.blocks.map((b) => b.kind), ["PARAGRAPH", "HEADING", "LIST_ITEM", "QUOTE", "CODE", "PARAGRAPH", "PARAGRAPH"]);
  assert.equal(article.blocks[0].text, `a lot of space ${para}`);
  assert.equal(article.blocks[4].text, "code  line\n  indented");
});

test("reading time, language and url fallback", () => {
  const words = Array.from({ length: 660 }, () => "word").join(" ");
  const long = parseReaderArticle(raw([{ t: "p", x: words }, { t: "p", x: para }]), url)!;
  assert.equal(readingMinutes(long), 3);
  assert.equal(readingMinutes(parseReaderArticle(raw(paragraphs(5)), url)!), 1);
  const bare = JSON.stringify({ lang: "en-GB", url: "javascript:1", blocks: paragraphs(5) });
  assert.equal(parseReaderArticle(bare, url)!.url, url);
  assert.equal(parseReaderArticle(bare, url)!.language, "en-GB");
  assert.equal(parseReaderArticle(JSON.stringify({ lang: "<x>", blocks: paragraphs(5) }), url)!.language, "");
});

test("the script is a self-contained expression that compiles", () => {
  const script = buildReaderScript();
  assert.ok(script.startsWith("(function"));
  assert.ok(script.endsWith("})()"));
  assert.ok(script.includes("blocks.length > 2000"));
  new vm.Script(script);
});

test("reader settings are clamped", () => {
  assert.deepEqual(normalizeReaderSettings(null), { font: "serif", size: 18, width: "medium" });
  assert.deepEqual(normalizeReaderSettings({ font: "sans", size: 500, width: "x" }), { font: "sans", size: 30, width: "medium" });
});
