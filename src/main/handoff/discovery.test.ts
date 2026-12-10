import assert from "node:assert/strict";
import test from "node:test";
import { parseServiceTxt, serviceInstanceName } from "./discovery.js";

test("TXT parsing accepts strings and buffers and rejects foreign services", () => {
  const id = "a".repeat(32);
  assert.deepEqual(parseServiceTxt({ v: "1", id, pair: "1" }), { id, pairing: true, callback: null });
  assert.deepEqual(parseServiceTxt({ v: Buffer.from("1"), id: Buffer.from(id) }), { id, pairing: false, callback: null });
  assert.equal(parseServiceTxt({ v: "2", id }), null);
  assert.equal(parseServiceTxt({ v: "1", id: "short" }), null);
  assert.equal(parseServiceTxt(null), null);
});

test("TXT callback tag is accepted only as exactly 16 lowercase hex characters", () => {
  const id = "a".repeat(32);
  const tag = "0123456789abcdef";
  assert.deepEqual(parseServiceTxt({ v: "1", id, pair: "0", cb: tag }), { id, pairing: false, callback: tag });
  assert.equal(parseServiceTxt({ v: "1", id, cb: Buffer.from(tag) })?.callback, tag);
  for (const bad of ["", "0123456789abcde", "0123456789abcdef0", "0123456789ABCDEF", "0123456789abcdeg", " 123456789abcdef"]) {
    assert.equal(parseServiceTxt({ v: "1", id, cb: bad })?.callback, null, bad);
  }
  assert.equal(parseServiceTxt({ v: "1", id })?.callback, null);
});

test("instance names are derived from the id only", () => {
  assert.equal(serviceInstanceName("0123456789abcdef0123456789abcdef"), "mb-0123456789ab");
});
