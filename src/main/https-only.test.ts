import { test } from "node:test";
import assert from "node:assert/strict";
import { exceptionKey, isDowngradeOf, isExcepted, isLocalTarget, offersHttpFallback, upgradeUrl, widens } from "./https-only.js";

const none = new Set<string>();
const set = (...hosts: string[]) => new Set(hosts);

test("http is upgraded keeping path, query and fragment", () => {
  assert.equal(upgradeUrl("http://example.com/a/b?q=1#x", none), "https://example.com/a/b?q=1#x");
  assert.equal(upgradeUrl("http://example.com", none), "https://example.com");
  assert.equal(upgradeUrl("HTTP://Example.com/", none), "https://Example.com/");
  assert.equal(upgradeUrl("http://example.com:80/x", none), "https://example.com/x");
  assert.equal(upgradeUrl("http://example.com:8080/x", none), null);
  for (const url of ["https://example.com/", "ftp://example.com/", "about:blank", "data:text/html,hi"]) assert.equal(upgradeUrl(url, none), null);
});

test("local hosts are never upgraded", () => {
  for (const url of ["http://localhost/", "http://a.localhost/", "http://127.0.0.1:80/", "http://2130706433/", "http://10.0.2.2/", "http://192.168.1.1/",
    "http://172.20.3.4/", "http://169.254.0.1/", "http://router/", "http://printer.local/", "http://[::1]/", "http://[fd00::1]/", "http://[::ffff:192.168.0.1]/", "http://nas.lan/"]) {
    assert.equal(upgradeUrl(url, none), null, url);
  }
  assert.equal(upgradeUrl("http://8.8.8.8/", none), "https://8.8.8.8/");
  assert.equal(upgradeUrl("http://172.32.0.1/", none), "https://172.32.0.1/");
  assert.equal(isLocalTarget("fcbarcelona.com"), false);
});

test("exceptions per host, subdomains covered, public suffixes exact", () => {
  assert.equal(exceptionKey("http://www.old.example/page"), "old.example");
  const old = set("old.example");
  for (const url of ["http://old.example/x", "http://www.old.example/y", "http://x7f3.old.example/"]) assert.equal(upgradeUrl(url, old), null);
  assert.equal(upgradeUrl("http://notold.example/", old), "https://notold.example/");
  assert.equal(upgradeUrl("http://example.org/", set("cdn.example.org")), "https://example.org/");
  for (const host of ["www.com", "www.co.uk", "www.github.io"]) assert.equal(exceptionKey(`http://${host}/`), host);
  assert.equal(exceptionKey("http://www.example.co.uk/"), "example.co.uk");
  assert.equal(upgradeUrl("http://bank.com/", set("www.com")), "https://bank.com/");
  for (const [host, entry] of [["bank.com", "com"], ["evil.co.uk", "co.uk"], ["someone.github.io", "github.io"], ["shop.com.pl", "com.pl"], ["1.8.8.8.8", "8.8.8.8"]]) {
    assert.equal(isExcepted(host, set(entry)), false, host);
  }
  assert.ok(isExcepted("co.uk", set("co.uk")));
  assert.ok(isExcepted("a.someone.github.io", set("someone.github.io")));
  assert.equal(widens("8.8.8.8"), false);
});

test("downgrade redirects and fallback codes", () => {
  assert.ok(isDowngradeOf("http://www.example.com/", "https://example.com/"));
  assert.equal(isDowngradeOf("http://other.com/", "https://example.com/"), false);
  assert.equal(isDowngradeOf("https://example.com/", "https://example.com/"), false);
  assert.ok(offersHttpFallback(-102));
  assert.ok(offersHttpFallback(-310));
  assert.equal(offersHttpFallback(-202), false);
  assert.equal(offersHttpFallback(-106), false);
});
