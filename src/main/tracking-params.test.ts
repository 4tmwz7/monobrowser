import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTrackingParams as clean } from "./tracking-params.js";

test("removes trackers", () => {
  assert.equal(clean("https://a.com/x?utm_source=fb&utm_medium=social&fbclid=abc"), "https://a.com/x");
  assert.equal(clean("https://a.com/x?id=5&gclid=1&page=2&UTM_Campaign=z"), "https://a.com/x?id=5&page=2");
  assert.equal(clean("https://a.com/x?id=5&utm_source=n#part"), "https://a.com/x?id=5#part");
  assert.equal(clean("https://a.com/x?msclkid=1#part"), "https://a.com/x#part");
});

test("host specific", () => {
  assert.equal(clean("https://youtu.be/dQw4w9WgXcQ?si=XYZ&t=42"), "https://youtu.be/dQw4w9WgXcQ?t=42");
  assert.equal(clean("https://www.youtube.com/watch?v=abc&si=1&pp=2"), "https://www.youtube.com/watch?v=abc");
  assert.equal(clean("https://open.spotify.com/track/1?si=abc"), "https://open.spotify.com/track/1");
  const other = "https://example.com/search?si=1&s=term&t=3";
  assert.equal(clean(other), other);
});

test("leaves other URLs alone and is idempotent", () => {
  for (const url of ["https://a.com/", "https://a.com/x?q=kotlin", "about:blank", "mailto:a@b.c?subject=utm_source", "https://a.com/x#utm_source=1", "https://a.com/#/r?utm_source=1", "not a url?utm_source=1"]) {
    assert.equal(clean(url), url);
  }
  const once = clean("https://a.com/?a=1&&utm_x=2");
  assert.equal(clean(once), once);
});
