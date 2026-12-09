import assert from "node:assert/strict";
import test from "node:test";
import { CipherState, generatePrivateKey, NoiseHandshake, x25519, x25519PublicKey } from "./noise.js";
import { handshakePrologue, pairPsk } from "./pairing.js";

const run = (psk1?: Buffer, psk2?: Buffer) => {
  const si = generatePrivateKey(); const sr = generatePrivateKey();
  const prologue = handshakePrologue(1);
  const init = new NoiseHandshake({ role: "initiator", prologue, staticPrivate: si, psk: psk1 });
  const resp = new NoiseHandshake({ role: "responder", prologue, staticPrivate: sr, psk: psk2 });
  resp.readMessage(init.writeMessage(Buffer.from("p1")));
  init.readMessage(resp.writeMessage(Buffer.from("p2")));
  resp.readMessage(init.writeMessage(Buffer.from("p3")));
  return { init, resp, si, sr };
};

test("handshake: both sides learn each other's static key and share transport keys", () => {
  const { init, resp, si, sr } = run();
  assert.deepEqual(init.remoteStatic, x25519PublicKey(sr));
  assert.deepEqual(resp.remoteStatic, x25519PublicKey(si));
  const a = init.split(); const b = resp.split();
  assert.deepEqual(a.handshakeHash, b.handshakeHash);
  const ct = a.send.encryptWithAd(Buffer.alloc(0), Buffer.from("hi"));
  assert.equal(b.receive.decryptWithAd(Buffer.alloc(0), ct).toString(), "hi");
  const back = b.send.encryptWithAd(Buffer.alloc(0), Buffer.from("yo"));
  assert.equal(a.receive.decryptWithAd(Buffer.alloc(0), back).toString(), "yo");
});

test("handshake: payloads are delivered", () => {
  const prologue = handshakePrologue(1);
  const init = new NoiseHandshake({ role: "initiator", prologue, staticPrivate: generatePrivateKey() });
  const resp = new NoiseHandshake({ role: "responder", prologue, staticPrivate: generatePrivateKey() });
  assert.equal(resp.readMessage(init.writeMessage(Buffer.from("one"))).toString(), "one");
  assert.equal(init.readMessage(resp.writeMessage(Buffer.from("two"))).toString(), "two");
  assert.equal(resp.readMessage(init.writeMessage(Buffer.from("three"))).toString(), "three");
});

test("psk mismatch fails in message 3, matching psk succeeds", () => {
  const a = pairPsk("ABCDEFGHJKMN"); const b = pairPsk("ABCDEFGHJKMP");
  assert.doesNotThrow(() => run(a, a));
  assert.throws(() => run(a, b));
  assert.throws(() => run(a, undefined));
});

test("prologue mismatch fails", () => {
  const init = new NoiseHandshake({ role: "initiator", prologue: handshakePrologue(1), staticPrivate: generatePrivateKey() });
  const resp = new NoiseHandshake({ role: "responder", prologue: handshakePrologue(2), staticPrivate: generatePrivateKey() });
  resp.readMessage(init.writeMessage());
  assert.throws(() => init.readMessage(resp.writeMessage())); // the responder static key cannot be decrypted
});

test("tampered handshake message is rejected", () => {
  const prologue = handshakePrologue(1);
  const init = new NoiseHandshake({ role: "initiator", prologue, staticPrivate: generatePrivateKey() });
  const resp = new NoiseHandshake({ role: "responder", prologue, staticPrivate: generatePrivateKey() });
  resp.readMessage(init.writeMessage());
  const m2 = resp.writeMessage();
  m2[40] ^= 1;
  assert.throws(() => init.readMessage(m2));
});

test("CipherState: tamper, truncation and replay are rejected; counter only advances on success", () => {
  const key = Buffer.alloc(32, 7);
  const tx = new CipherState(key); const rx = new CipherState(key);
  const c0 = tx.encryptWithAd(Buffer.alloc(0), Buffer.from("zero"));
  const c1 = tx.encryptWithAd(Buffer.alloc(0), Buffer.from("one"));
  const bad = Buffer.from(c0); bad[0] ^= 1;
  assert.throws(() => rx.decryptWithAd(Buffer.alloc(0), bad));
  assert.throws(() => rx.decryptWithAd(Buffer.alloc(0), c0.subarray(0, 5)));
  assert.throws(() => rx.decryptWithAd(Buffer.alloc(0), c1)); // out of order
  assert.equal(rx.decryptWithAd(Buffer.alloc(0), c0).toString(), "zero");
  assert.equal(rx.decryptWithAd(Buffer.alloc(0), c1).toString(), "one");
  assert.throws(() => rx.decryptWithAd(Buffer.alloc(0), c0)); // replay
});

test("x25519 rejects low-order points", () => {
  assert.throws(() => x25519(generatePrivateKey(), Buffer.alloc(32)));
});
