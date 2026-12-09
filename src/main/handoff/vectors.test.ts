// Checks the TypeScript implementation against docs/handoff-test-vectors.json (the same file the Android tests verify).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { CobrowseState } from "./cobrowse.js";
import { encodeFrame } from "./framing.js";
import { NoiseHandshake, sha256, x25519, x25519PublicKey } from "./noise.js";
import { deviceIdFromKey, encodePairingUri, formatPairCode, handshakePrologue, normalizePairCode, pairPsk, parsePairingUri, shortAuthString } from "./pairing.js";

// dist/main/handoff/vectors.test.js -> repo root/docs
const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../docs/handoff-test-vectors.json"), "utf8"));
const buf = (hex: string): Buffer => Buffer.from(hex, "hex");

test("RFC 7748 X25519 vector", () => {
  const alice = buf("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a");
  assert.equal(x25519PublicKey(alice).toString("hex"), "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a");
  const shared = x25519(alice, buf("de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f"));
  assert.equal(shared.toString("hex"), "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742");
});

test("primitive vectors", () => {
  for (const item of vectors.x25519) assert.equal(x25519PublicKey(buf(item.privateKey)).toString("hex"), item.publicKey);
  for (const item of vectors.deviceIds) assert.equal(deviceIdFromKey(buf(item.publicKey)), item.id);
  for (const item of vectors.sha256) assert.equal(sha256(Buffer.from(item.input)).toString("hex"), item.output);
  for (const item of vectors.frames) assert.equal(encodeFrame(buf(item.body), item.prefix).toString("hex"), item.frame);
});

test("pairing vectors", () => {
  for (const item of vectors.pairing.codes) assert.equal(normalizePairCode(item.input), item.normalized);
  for (const item of vectors.pairing.psk) assert.equal(pairPsk(item.code).toString("hex"), item.psk);
  for (const item of vectors.pairing.formatted) assert.equal(formatPairCode(item.code), item.text);
  for (const item of vectors.pairing.uri) {
    const offer = { id: item.id, name: item.name, key: buf(item.key), code: item.code, port: item.port, addrs: item.addrs };
    assert.equal(encodePairingUri(offer), item.uri);
    const parsed = parsePairingUri(item.uri);
    assert.deepEqual(parsed, offer);
  }
});

test("noise handshake vectors (XX and XXpsk3) reproduce byte for byte", () => {
  for (const item of vectors.noise) {
    const psk = item.psk ? buf(item.psk) : undefined;
    const prologue = handshakePrologue(item.mode);
    assert.equal(prologue.toString("hex"), item.prologue);
    const init = new NoiseHandshake({ role: "initiator", prologue, staticPrivate: buf(item.initiatorStatic), psk, ephemeralPrivate: buf(item.initiatorEphemeral) });
    const resp = new NoiseHandshake({ role: "responder", prologue, staticPrivate: buf(item.responderStatic), psk, ephemeralPrivate: buf(item.responderEphemeral) });
    const m1 = init.writeMessage(); resp.readMessage(m1);
    const m2 = resp.writeMessage(); init.readMessage(m2);
    const m3 = init.writeMessage(); resp.readMessage(m3);
    assert.deepEqual([m1, m2, m3].map((m) => m.toString("hex")), item.messages, item.name);
    const a = init.split(); const b = resp.split();
    assert.equal(a.handshakeHash.toString("hex"), item.handshakeHash);
    assert.equal(shortAuthString(a.handshakeHash), item.sas);
    item.transport.plaintexts.forEach((plain: string, index: number) => {
      const c1 = a.send.encryptWithAd(Buffer.alloc(0), Buffer.from(plain));
      assert.equal(c1.toString("hex"), item.transport.initiatorToResponder[index]);
      assert.equal(b.receive.decryptWithAd(Buffer.alloc(0), c1).toString(), plain);
      const c2 = b.send.encryptWithAd(Buffer.alloc(0), Buffer.from(plain));
      assert.equal(c2.toString("hex"), item.transport.responderToInitiator[index]);
      assert.equal(a.receive.decryptWithAd(Buffer.alloc(0), c2).toString(), plain);
    });
  }
});

test("co-browsing merge vectors", () => {
  const device = "a".repeat(32);
  for (const item of vectors.cobrowseMerge) {
    const state = new CobrowseState(device, () => 0);
    state.applyRemote(item.local);
    const changes = state.applyRemote(item.remote).map((change) => ("record" in change ? `${change.kind}:${change.record.gid}` : change.kind));
    assert.deepEqual(changes, item.changes, item.name);
    assert.deepEqual(state.snapshot().sort((x, y) => (x.gid < y.gid ? -1 : 1)), item.result, item.name);
    assert.deepEqual(state.ordered().map((record) => record.gid), item.order, item.name);
  }
});

test("co-browsing local operation vectors", () => {
  const local = vectors.cobrowseLocal;
  const clock = { now: 1000 };
  const state = new CobrowseState(local.device, () => clock.now);
  const times = [1000, 1001, 1001, 1002, 1003, 1004];
  const run = [
    () => [state.localOpen("https://a.test/", "A", "0000000000000001")],
    () => [state.localOpen("https://b.test/", "B", "0000000000000002")],
    () => [state.localOpen("https://c.test/", "C", "0000000000000003")],
    () => [state.localNavigate("0000000000000001", "https://a.test/x", "AX")],
    () => state.localMove("0000000000000003", 0),
    () => [state.localClose("0000000000000002")],
  ];
  run.forEach((step, index) => {
    clock.now = times[index];
    assert.deepEqual(step(), local.steps[index].records, `step ${index}`);
  });
  assert.deepEqual(state.ordered().map((record) => record.gid), local.order);
});
