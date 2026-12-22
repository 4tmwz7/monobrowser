import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ReaderArticle } from "./reader-article.js";
import { createReadingList, decodeArticle, encodeArticle, idFor } from "./reading-list.js";

const article: ReaderArticle = {
  title: "Tytuł", site: "example.com", byline: "Jan", url: "https://example.com/a", language: "",
  blocks: [{ kind: "HEADING", text: "H" }, { kind: "PARAGRAPH", text: "Łódź \"quoted\"" }, { kind: "CODE", text: "a\n  b" }],
};
const temp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mb-reading-")), "reading");

test("codec: round trip, byte form of the mobile codec", () => {
  assert.deepEqual(decodeArticle(encodeArticle(article, 1234)), { article, savedAt: 1234 });
  assert.equal(
    encodeArticle(article, 1234),
    '{"url":"https://example.com/a","title":"Tytuł","site":"example.com","byline":"Jan","savedAt":1234,"blocks":[{"k":"HEADING","t":"H"},{"k":"PARAGRAPH","t":"Łódź \\"quoted\\""},{"k":"CODE","t":"a\\n  b"}]}',
  );
  assert.equal(encodeArticle({ url: "https://a.com", title: "", site: "", byline: "", blocks: [], language: "" }, 0), '{"url":"https://a.com"}');
});

test("codec: ids and damaged files", () => {
  assert.match(idFor("https://a.com"), /^[0-9a-f]{24}$/);
  assert.equal(idFor("https://a.com"), idFor(" https://a.com "));
  assert.notEqual(idFor("https://a.com"), idFor("https://b.com"));
  assert.equal(decodeArticle("nope"), null);
  assert.equal(decodeArticle('{"url":""}'), null);
  assert.equal(decodeArticle('{"url":"https://a.com","title":null}'), null);
  assert.equal(decodeArticle('{"url":"https://a.com","blocks":[{"k":"VIDEO","t":"x"}]}')!.article.blocks[0].kind, "PARAGRAPH");
});

test("list newest first, remove with undo, damaged file is moved aside before a write", () => {
  const dir = temp();
  let now = 1;
  const list = createReadingList(dir, () => now++);
  assert.deepEqual(list.list(), []);
  const first = list.save(article);
  list.save({ ...article, url: "https://b.com/", blocks: [] });
  assert.deepEqual(list.list().map((e) => [e.url, e.minutes]), [["https://b.com/", 0], [article.url, 1]]);
  assert.ok(list.isSaved(article.url));
  assert.ok(list.remove(first));
  assert.ok(!list.isSaved(article.url));
  assert.ok(list.restore(first));
  assert.ok(list.isSaved(article.url));
  assert.equal(list.load("../x"), null);

  fs.writeFileSync(path.join(dir, `${first}.json`), "{broken");
  assert.ok(list.isDamaged(article.url));
  assert.deepEqual(list.list().map((e) => e.url), ["https://b.com/"]);
  list.save(article);
  assert.ok(!list.isDamaged(article.url));
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith(`${first}.json.damaged-`)));
});

test("sync: apply keeps entries changed here since the snapshot", async () => {
  const list = createReadingList(temp());
  const source = list.syncSource;
  list.save({ ...article, url: "https://a/" });
  list.save({ ...article, url: "https://gone/" });
  const seen = await source.read();
  list.save({ ...article, url: "https://a/", title: "edited here" });
  const incoming = encodeArticle({ ...article, url: "https://new/" }, 5);
  const skipped = await source.apply(seen, new Map([["https://a/", encodeArticle({ ...article, url: "https://a/", title: "pc" }, 5)], ["https://new/", incoming]]));
  assert.deepEqual([...skipped], ["https://a/"]);
  const after = await source.read();
  assert.deepEqual([...after.keys()].sort(), ["https://a/", "https://new/"]);
  assert.equal(after.get("https://new/"), incoming);
  assert.equal(decodeArticle(after.get("https://a/")!)!.article.title, "edited here");
});
