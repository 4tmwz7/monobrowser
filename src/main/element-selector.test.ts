import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeIdent, isSafeSelector, looksRandom, MAX_CANDIDATES, MAX_CHAIN, MAX_SELECTOR, quoteValue, selectorCandidates, type NodeInfo } from "./element-selector.js";

const node = (o: Partial<NodeInfo> = {}): NodeInfo => ({ tag: "div", id: null, classes: [], attrs: {}, nth: 1, sameTag: 1, ...o });

test("plain words are not random, generated names are", () => {
  for (const w of ["header", "ad-banner", "main-content", "col-md-6", "btn_primary", "sidebar", "h1", "footerLinks", "newsletterPopup", "grid-12", "MuiBox-root", "cookie-consent"]) assert.ok(!looksRandom(w), w);
  for (const w of ["css-1x2y3z", "sc-bdVaJa", "jsx-3892174", "_ngcontent-abc-c12", "ember123", "a1b2c3d4", "e0f1a2b3c4d5", "x7Kq92", "svelte-1abcd", "post-12345", ":r1:", "md:flex", "550e8400-e29b-41d4-a716-446655440000", "bdVaJa", "", "aB3cD", "Banner_root__aB3cD", "Button_label__x9Ypq"]) assert.ok(looksRandom(w), w);
});

test("stable ids, classes and attributes come first", () => {
  assert.equal(selectorCandidates([node({ id: "cookie-banner", classes: ["x"] })], 0)[0], "#cookie-banner");
  const c = selectorCandidates([node({ id: "a1b2c3d4", classes: ["promo", "css-9x8y7z"] })], 0);
  assert.equal(c[0], "div.promo");
  assert.ok(c.every((s) => !s.includes("a1b2") && !s.includes("css-")));
  const d = selectorCandidates([node({ tag: "section", attrs: { "data-testid": "ad-slot", "aria-label": "Advertisement" } })], 0);
  assert.equal(d[0], "section[data-testid=\"ad-slot\"]");
  assert.ok(d.includes("section[aria-label=\"Advertisement\"]"));
  const bad = selectorCandidates([node({ attrs: { "aria-label": "a\"]{}b", "data-testid": "x,y" } })], 0);
  assert.ok(bad.every((s) => !s.includes("aria-label") && !s.includes("data-testid")));
});

test("anchors, paths, levels", () => {
  const chain = [node({ tag: "p", nth: 2, sameTag: 3 }), node(), node({ id: "sidebar" }), node({ tag: "main" })];
  assert.ok(selectorCandidates(chain, 0).includes("#sidebar > div > p:nth-of-type(2)"));
  const path = selectorCandidates([node({ tag: "span", sameTag: 2 }), node({ nth: 3, sameTag: 4 }), node({ tag: "section" })], 0);
  assert.equal(path.at(-1), "body > section > div:nth-of-type(3) > span:nth-of-type(1)");
  const levels = [node({ tag: "a", classes: ["link"] }), node({ tag: "li", classes: ["item"] }), node({ tag: "ul", classes: ["menu"] })];
  assert.equal(selectorCandidates(levels, 2)[0], "ul.menu");
  assert.equal(selectorCandidates(levels, 1)[0], "li.item");
  assert.deepEqual(selectorCandidates(levels, 3), []);
  const deep = [node({ tag: "span", sameTag: 2 }), ...Array.from({ length: 9 }, () => node()), node({ id: "content" }), node()];
  assert.ok(selectorCandidates(deep, 0, false).some((s) => s.startsWith("#content > ") && s.endsWith("span:nth-of-type(1)")));
  assert.deepEqual(selectorCandidates([node({ tag: "a b" })], 0), []);
});

test("candidates are safe, bounded and end with the full path", () => {
  const chain = Array.from({ length: 8 }, () => node({ classes: ["ax", "bx", "cx", "dx"], attrs: { "data-component": "box" }, nth: 2, sameTag: 3 }));
  const c = selectorCandidates(chain, 0);
  assert.ok(c.length <= MAX_CANDIDATES && c.every(isSafeSelector));
  assert.ok(c.at(-1)!.startsWith("body > div:nth-of-type(2) > "));
  const cut = selectorCandidates(Array.from({ length: MAX_CHAIN }, () => node({ nth: 2, sameTag: 3 })), 0, false);
  assert.ok(cut.length && cut.every((s) => !s.startsWith("body") && isSafeSelector(s)));
});

test("escaping", () => {
  assert.equal(escapeIdent("a:b"), "a\\:b");
  assert.equal(escapeIdent("123"), "\\31 23");
  assert.equal(escapeIdent("1x"), "\\31 x");
  assert.equal(escapeIdent("-1x"), "-\\31 x");
  assert.equal(escapeIdent("w.x"), "w\\.x");
  assert.equal(escapeIdent("a\nb"), null);
  assert.equal(escapeIdent(""), null);
  assert.equal(quoteValue("a\"b\\"), "\"a\\\"b\\\\\"");
});

test("the safety gate accepts only what the builder makes", () => {
  for (const s of ["#a", ".b", "div.c.d", "a[href=\"x/y\"]", "body > div:nth-of-type(2) > p", "#x div > p:nth-of-type(12)", "section[aria-label=\"Close ad\"]", "[data-x=\"1\"]", "div.\\31 x", "#\\-", "div:nth-of-type(9999)", "a[title=\"a\\\"b\\\\\"]"]) assert.ok(isSafeSelector(s), s);
  for (const s of ["", " ", "+js(set-constant, a, b)", "^script:has-text(x)", "div\n||evil.com^", "div##.x", "div#@#x", "div:has-text(ad)", "div:not(.x)", "div:matches-css(display: block)", "div{display:none}", "div;", "/* c */ div", "div[a=\"x\"", "div]", "div[[a]]", "a > ", "div\u0000", "div[a=\"x{y}\"]", "div'x'", "x".repeat(MAX_SELECTOR + 1), "!comment", "div,p", "div:nth-of-type(2", "-div", "div\\{background\\:red\\}", "div\\", ".a\\:b", "div[a=\"\\:style(x)\"]", "a[b=\"\\\"]", "a >", "a > > b", "a > b >", "div:nth-of-type(10000)", "a+b", "a~b"]) assert.ok(!isSafeSelector(s), s);
});
