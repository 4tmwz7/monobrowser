import assert from "node:assert/strict";
import test from "node:test";
import { parseServiceTxt, serviceInstanceName } from "./discovery.js";

test("TXT parsing accepts strings and buffers and rejects foreign services", () => {
  const id = "a".repeat(32);
  assert.deepEqual(parseServiceTxt({ v: "1", id, pair: "1" }), { id, pairing: true });
  assert.deepEqual(parseServiceTxt({ v: Buffer.from("1"), id: Buffer.from(id) }), { id, pairing: false });
  assert.equal(parseServiceTxt({ v: "2", id }), null);
  assert.equal(parseServiceTxt({ v: "1", id: "short" }), null);
  assert.equal(parseServiceTxt(null), null);
});

test("instance names are derived from the id only", () => {
  assert.equal(serviceInstanceName("0123456789abcdef0123456789abcdef"), "mb-0123456789ab");
});
