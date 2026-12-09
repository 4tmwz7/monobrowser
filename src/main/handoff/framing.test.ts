import assert from "node:assert/strict";
import test from "node:test";
import { encodeFrame, FrameReader } from "./framing.js";

test("frames survive arbitrary chunking and several frames per chunk", () => {
  const stream = Buffer.concat([encodeFrame(Buffer.from("alpha"), 4), encodeFrame(Buffer.from("beta"), 4), encodeFrame(Buffer.from("g"), 4)]);
  for (const step of [1, 2, 3, 7, stream.length]) {
    const reader = new FrameReader(4, 100);
    const got: string[] = [];
    for (let i = 0; i < stream.length; i += step) {
      reader.push(stream.subarray(i, i + step));
      for (let frame = reader.next(); frame; frame = reader.next()) got.push(frame.toString());
    }
    assert.deepEqual(got, ["alpha", "beta", "g"]);
  }
});

test("oversize and zero-length frames are errors", () => {
  const reader = new FrameReader(2, 10);
  reader.push(Buffer.from([0, 11]));
  assert.throws(() => reader.next());
  const empty = new FrameReader(2, 10);
  empty.push(Buffer.from([0, 0]));
  assert.throws(() => empty.next());
});

test("the framing mode can change between frames", () => {
  const reader = new FrameReader(2, 100);
  reader.push(Buffer.concat([encodeFrame(Buffer.from("hs"), 2), encodeFrame(Buffer.from("tr"), 4)]));
  assert.equal(reader.next()!.toString(), "hs");
  reader.switchTo(4, 100);
  assert.equal(reader.next()!.toString(), "tr");
});
