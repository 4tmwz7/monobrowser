import assert from "node:assert/strict";
import test from "node:test";
import { createNoteSaver, parseInline, parseMarkdown } from "./markdown-view.js";

test("blocks: headings, lists, tasks, quotes, code", () => {
  const nodes = parseMarkdown("# T\ntext\nmore\n\n- a\n- [x] done\n- [ ] todo\n1. one\n> q1\n> q2\n```\n<b> #no\n```\n---");
  assert.deepEqual(nodes.map((n) => n.tag), ["h1", "p", "ul", "ol", "blockquote", "pre", "hr"]);
  const list = nodes[2].children as any[];
  assert.equal(list[1].children[0].checked, true);
  assert.equal(list[2].children[0].checked, false);
  assert.deepEqual(nodes[5].children, [{ tag: "code", children: ["<b> #no"] }]);
  assert.deepEqual(nodes[4].children, ["q1", { tag: "br", children: [] }, "q2"]);
});

test("inline: only http(s) links, markup, tags, plain HTML stays text", () => {
  assert.deepEqual(parseInline("[x](javascript:alert(1)) <img src=x>"), ["[x](javascript:alert(1)) <img src=x>"]);
  assert.deepEqual(parseInline("[w](https://e/a_(b)) and https://e/c."), [
    { tag: "a", href: "https://e/a_(b)", children: ["w"] }, " and ", { tag: "a", href: "https://e/c", children: ["https://e/c"] }, ".",
  ]);
  assert.deepEqual(parseInline("**b** *i* `c` #tag snake_case_name").filter((n) => typeof n !== "string").map((n: any) => n.tag), ["strong", "em", "code", "span"]);
});

test("saver: debounced, flushes the old note on open, passes the base, retries after a failure", async () => {
  const writes: string[][] = [];
  let fail = false;
  const saver = createNoteSaver(async (id, text, base) => { writes.push([id, text, base]); return fail ? null : id; }, () => undefined, 5);
  saver.open("a", "1");
  saver.input("12");
  saver.input("123");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(writes, [["a", "123", "1"]]);
  saver.input("1234");
  saver.open("b", "");
  assert.deepEqual(writes[1], ["a", "1234", "123"]);
  fail = true;
  saver.input("x");
  await saver.flush();
  assert.ok(saver.dirty());
  fail = false;
  await saver.flush();
  assert.ok(!saver.dirty());
  saver.input("y");
  saver.drop();
  await saver.flush();
  assert.equal(writes.length, 4);
});
