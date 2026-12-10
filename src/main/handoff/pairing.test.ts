import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { callbackTag, deviceIdFromKey, encodePairingUri, generatePairCode, isUsableAddress, normalizePairCode, parsePairingUri, sanitizeName, shortAuthString, toBase64Url } from "./pairing.js";

const key = randomBytes(32);
const offer = { id: deviceIdFromKey(key), name: "Phone", key, code: generatePairCode(randomBytes), port: 5000, addrs: ["192.168.0.2"] };

test("pairing URI round trip", () => {
  assert.deepEqual(parsePairingUri(encodePairingUri(offer)), offer);
});

test("pairing URI is rejected when the id does not match the key or fields are bad", () => {
  const uri = encodePairingUri({ ...offer, id: "0".repeat(32) });
  assert.equal(parsePairingUri(uri), null);
  assert.equal(parsePairingUri("https://example.com/"), null);
  assert.equal(parsePairingUri(encodePairingUri(offer).replace("v=1", "v=2")), null);
  assert.equal(parsePairingUri(encodePairingUri(offer).replace("p=5000", "p=70000")), null);
  assert.equal(parsePairingUri(encodePairingUri(offer).replace(offer.code, "TOOSHORT")), null);
  assert.equal(parsePairingUri(`monobrowser://pair?k=${toBase64Url(key)}`), null);
});

test("pair codes are 12 valid characters and normalization is forgiving", () => {
  const code = generatePairCode(randomBytes);
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{12}$/);
  assert.equal(normalizePairCode(code.toLowerCase().replace(/(.{4})/g, "$1 ")), code);
  assert.equal(normalizePairCode("ABC"), null);
});

test("addresses: loopback, link-local and multicast are not advertised", () => {
  assert.equal(isUsableAddress("192.168.1.5"), true);
  assert.equal(isUsableAddress("127.0.0.1"), false);
  assert.equal(isUsableAddress("fe80::1"), false);
  assert.equal(isUsableAddress("not an ip"), false);
  assert.equal(isUsableAddress("fd00::5"), true);
});

test("sanitizeName strips control characters and truncates", () => {
  assert.equal(sanitizeName("  a\nb\u0000c  "), "a b c");
  assert.equal(sanitizeName(5), "Device");
  assert.equal(sanitizeName("x".repeat(100)).length, 48);
});

test("short authentication string has the form 000 000", () => {
  assert.match(shortAuthString(randomBytes(32)), /^\d{3} \d{3}$/);
});

test("callback tag test vector (shared with the Android app)", () => {
  assert.equal(callbackTag("ABCDEFGHJKMN"), "8332f7143f30cf1a");
  assert.match(callbackTag(generatePairCode(randomBytes)), /^[0-9a-f]{16}$/);
});
