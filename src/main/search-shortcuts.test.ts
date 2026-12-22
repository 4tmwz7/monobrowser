import { test } from "node:test";
import assert from "node:assert/strict";
import * as S from "./search-shortcuts.js";

const defaults = [...S.DEFAULT_SHORTCUTS];
const match = (input: string, lang = "pl") => S.matchShortcut(input, defaults, lang);

test("keyword and query, bang, case and spaces", () => {
  assert.equal(match("w polska")!.url, "https://pl.wikipedia.org/w/index.php?search=polska");
  assert.equal(S.shortcutLabel(match("w polska")!.shortcut), "Wikipedia");
  assert.equal(match("yt muzyka")!.url, "https://www.youtube.com/results?search_query=muzyka");
  assert.equal(match("!w polska")!.query, "polska");
  assert.equal(match("polska !w")!.url, "https://pl.wikipedia.org/w/index.php?search=polska");
  assert.equal(match("kot domowy !YT")!.url, "https://www.youtube.com/results?search_query=kot%20domowy");
  assert.equal(match("  W    polska  ")!.query, "polska");
  assert.equal(match("w rzeka wisła")!.query, "rzeka wisła");
});

test("nothing special without a query or a known keyword; addresses never match", () => {
  for (const input of ["w", "!w", "w ", "!w   ", "wiki polska", "! w polska", "!!w polska", "polska w", "polska !!w", "polska !", "",
    "w.pl", "!w.pl", "w.pl polska", "w.pl/yt muzyka", "yt.com", "https://w.org x", "http://g search", "localhost:3000", "w:8080", "monobrowser://settings"]) {
    assert.equal(match(input), null, input);
  }
  assert.equal(S.isValidKeyword("w.pl"), false);
});

test("query is encoded and cannot act as a placeholder", () => {
  assert.equal(match("g a & b=c#d")!.url, "https://www.google.com/search?q=a%20%26%20b%3Dc%23d");
  assert.equal(match("g %s {lang}")!.url, "https://www.google.com/search?q=%25s%20%7Blang%7D");
  assert.equal(match("tr good day")!.url, "https://translate.google.com/?sl=auto&tl=pl&text=good%20day&op=translate");
  assert.equal(match("w x", "en")!.url, "https://en.wikipedia.org/w/index.php?search=x");
  assert.ok(match("g \ud800"));
});

test("language codes and templates", () => {
  assert.equal(S.languageCode("iw"), "he");
  assert.equal(S.languageCode("in"), "id");
  assert.equal(S.languageCode("PL"), "pl");
  assert.equal(S.languageCode(""), "en");
  assert.ok(S.isValidTemplate("https://example.com/?q=%s"));
  for (const url of ["https://example.com/", "javascript:alert(%s)", "example.com/?q=%s", "https://exa mple.com/%s", ""]) assert.equal(S.isValidTemplate(url), false, url);
});

test("editing", () => {
  const added = S.saveShortcut(defaults, null, { keyword: "!Me", url: " https://me.example/s?q=%s ", name: "" });
  assert.equal(added.at(-1)!.keyword, "me");
  assert.equal(S.shortcutLabel(added.at(-1)!), "me.example");
  const renamed = S.saveShortcut(added, "w", { keyword: "wiki", url: defaults[0].url, name: "Wikipedia" });
  assert.equal(renamed[0].keyword, "wiki");
  assert.equal(renamed.length, added.length);
  assert.ok(S.isKeywordTaken(added, "YT", "w"));
  assert.equal(S.isKeywordTaken(added, "w", "w"), false);
  assert.equal(S.storedShortcuts(S.removeShortcut(added, "me")), null);
  assert.notEqual(S.storedShortcuts(S.removeShortcut(added, "w")), null);
});

test("stored lists are sanitized; an empty list stays empty", () => {
  const list = [
    { keyword: "X", url: "https://x.example/?q=%s" }, { keyword: "x", url: "https://other.example/?q=%s" },
    { keyword: "bad", url: "ftp://x.example/%s" }, { keyword: "a.b", url: "https://x.example/?q=%s" }, { keyword: "z" }, null,
  ];
  assert.deepEqual(S.sanitizeShortcuts(list), [{ keyword: "x", url: "https://x.example/?q=%s", name: "" }]);
  assert.deepEqual(S.effectiveShortcuts([]), []);
  assert.equal(S.effectiveShortcuts(null).length, defaults.length);
});
