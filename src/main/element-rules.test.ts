import assert from "node:assert/strict";
import { test } from "node:test";
import { addRuleLine, buildElementRule, elementRulesForHost, removeRuleLine, ruleHost } from "./element-rules.js";

test("rule host is exact and never widens to a suffix", () => {
  assert.equal(ruleHost("www.Example.com"), "www.example.com");
  assert.equal(ruleHost("example.com."), "example.com");
  for (const h of ["localhost", "192.168.0.1", "www.pl", "www.github.io", "m.example.com"]) assert.equal(ruleHost(h), h);
  for (const h of ["[::1]", null, "a b.com", "a#b.com", "a,b.com", "", "pl", "com", "github.io", "co.uk", "com.eg"]) assert.equal(ruleHost(h), null, String(h));
});

test("build refuses unsafe input", () => {
  assert.equal(buildElementRule("example.com", "div > p:nth-of-type(2)"), "example.com##div > p:nth-of-type(2)");
  for (const s of ["+js(x)", ".a\n||ads.com^", ""]) assert.equal(buildElementRule("example.com", s), null);
  assert.equal(buildElementRule(null, ".a"), null);
  assert.equal(buildElementRule("github.io", ".a"), null);
});

test("add once, remove exactly", () => {
  assert.equal(addRuleLine("", "a.com##.x"), "a.com##.x\n");
  assert.equal(addRuleLine("! mine\n||ads.com^", "a.com##.x"), "! mine\n||ads.com^\na.com##.x\n");
  assert.equal(addRuleLine("a.com##.x\n", "a.com##.x"), "a.com##.x\n");
  const text = "! mine\na.com##.x\n||ads.com^\n\nb.com##.y\n";
  assert.equal(removeRuleLine(text, "a.com##.x"), "! mine\n||ads.com^\n\nb.com##.y\n");
  assert.equal(removeRuleLine(text, "c.com##.z"), text);
  assert.equal(removeRuleLine("a.com##.x\n", "a.com##.x"), "");
});

test("forHost lists only that site", () => {
  const text = ["! c", "example.com##.banner", "www.example.com##div", "other.com##.banner", "sub.example.com##.sub", "example.com,other.com##.shared",
    "example.com##+js(x)", "##.generic", "example.com#@#.exception", "||example.com^", "EXAMPLE.com##.banner"].join("\n");
  assert.deepEqual(elementRulesForHost(text, "example.com").map((r) => r.line), ["example.com##.banner", "EXAMPLE.com##.banner"]);
  assert.deepEqual(elementRulesForHost(text, "www.example.com").map((r) => r.selector), ["div"]);
  assert.deepEqual(elementRulesForHost(text, null), []);
});
