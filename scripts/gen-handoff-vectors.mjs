// Regenerates docs/handoff-test-vectors.json from the compiled TypeScript implementation (run `npm run build:main` first).
// The Android repo keeps a byte-identical copy (app/src/test/resources/handoff-test-vectors.json); both test suites check it.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = (name) => require(path.join(root, "dist/main/handoff", name));
const { NoiseHandshake, x25519PublicKey, sha256 } = dist("noise.js");
const { encodeFrame } = dist("framing.js");
const { deviceIdFromKey, handshakePrologue, pairPsk, normalizePairCode, shortAuthString, encodePairingUri, formatPairCode } = dist("pairing.js");
const { CobrowseState } = dist("cobrowse.js");

const fill = (start) => Buffer.from(Array.from({ length: 32 }, (_, i) => (start + i * 7) & 0xff));
const hex = (buffer) => Buffer.from(buffer).toString("hex");

const keys = {
  initiatorStatic: fill(1), responderStatic: fill(50), initiatorEphemeral: fill(100), responderEphemeral: fill(150),
};

const noiseCase = (name, mode, code) => {
  const psk = code ? pairPsk(code) : undefined;
  const prologue = handshakePrologue(mode);
  const initiator = new NoiseHandshake({ role: "initiator", prologue, staticPrivate: keys.initiatorStatic, psk, ephemeralPrivate: keys.initiatorEphemeral });
  const responder = new NoiseHandshake({ role: "responder", prologue, staticPrivate: keys.responderStatic, psk, ephemeralPrivate: keys.responderEphemeral });
  const m1 = initiator.writeMessage(); responder.readMessage(m1);
  const m2 = responder.writeMessage(); initiator.readMessage(m2);
  const m3 = initiator.writeMessage(); responder.readMessage(m3);
  const a = initiator.split(); const b = responder.split();
  const plain = [{ t: "ping", n: 1 }, { t: "tabs.get", rid: "r1" }].map((value) => Buffer.from(JSON.stringify(value)));
  const i2r = plain.map((p) => a.send.encryptWithAd(Buffer.alloc(0), p));
  const r2i = plain.map((p) => b.send.encryptWithAd(Buffer.alloc(0), p));
  return {
    name, mode, code: code ?? null, prologue: hex(prologue), psk: psk ? hex(psk) : null,
    initiatorStatic: hex(keys.initiatorStatic), responderStatic: hex(keys.responderStatic),
    initiatorEphemeral: hex(keys.initiatorEphemeral), responderEphemeral: hex(keys.responderEphemeral),
    messages: [hex(m1), hex(m2), hex(m3)], handshakeHash: hex(a.handshakeHash), sas: shortAuthString(a.handshakeHash),
    transport: {
      plaintexts: plain.map((p) => p.toString("utf8")),
      initiatorToResponder: i2r.map(hex), responderToInitiator: r2i.map(hex),
    },
  };
};

const dev = (n) => n.repeat(32);
const A = dev("a"), B = dev("b");
const stamp = (ts, by) => ({ ts, by });
const rec = (gid, url, title, nav, pos, posStamp, del = false, delStamp = nav) => ({ gid, url, title, nav, pos, posStamp, del, delStamp });
const g1 = "0000000000000001", g2 = "0000000000000002", g3 = "0000000000000003";
const mergeCases = [
  { name: "open new tab", local: [], remote: [rec(g1, "https://a.test/", "A", stamp(10, B), 1, stamp(10, B))] },
  { name: "later navigation wins", local: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A))], remote: [rec(g1, "https://b.test/", "B", stamp(12, B), 1, stamp(10, A))] },
  { name: "older navigation loses", local: [rec(g1, "https://a.test/2", "A2", stamp(20, A), 1, stamp(10, A))], remote: [rec(g1, "https://b.test/", "B", stamp(12, B), 1, stamp(10, A))] },
  { name: "equal timestamps break ties by device id", local: [rec(g1, "https://a.test/", "A", stamp(30, A), 1, stamp(10, A))], remote: [rec(g1, "https://b.test/", "B", stamp(30, B), 1, stamp(10, A))] },
  { name: "title-only update", local: [rec(g1, "https://a.test/", "", stamp(10, A), 1, stamp(10, A))], remote: [rec(g1, "https://a.test/", "Hello", stamp(11, B), 1, stamp(10, A))] },
  { name: "close", local: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A))], remote: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A), true, stamp(15, B))] },
  { name: "navigation after remote close does not resurrect", local: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A), true, stamp(15, B))], remote: [rec(g1, "https://c.test/", "C", stamp(20, A), 1, stamp(10, A))] },
  { name: "reorder", local: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A)), rec(g2, "https://b.test/", "B", stamp(11, A), 2, stamp(11, A))], remote: [rec(g2, "https://b.test/", "B", stamp(11, A), 0.5, stamp(40, B))] },
  { name: "idempotent re-delivery", local: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A))], remote: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A))] },
  { name: "concurrent open of different tabs", local: [rec(g1, "https://a.test/", "A", stamp(10, A), 1, stamp(10, A))], remote: [rec(g3, "https://c.test/", "C", stamp(10, B), 1, stamp(10, B)), rec(g2, "https://b.test/", "B", stamp(11, B), 2, stamp(11, B))] },
].map((testCase) => {
  const state = new CobrowseState(A, () => 0);
  state.applyRemote(testCase.local);
  const changes = state.applyRemote(testCase.remote).map((change) => (change.record ? `${change.kind}:${change.record.gid}` : change.kind));
  const snapshot = state.snapshot().sort((x, y) => (x.gid < y.gid ? -1 : 1));
  return { ...testCase, changes, result: snapshot, order: state.ordered().map((record) => record.gid) };
});

const localOps = (() => {
  const clock = { now: 1000 };
  const state = new CobrowseState(A, () => clock.now);
  const out = [];
  out.push(["open", state.localOpen("https://a.test/", "A", g1)]);
  clock.now = 1001; out.push(["open", state.localOpen("https://b.test/", "B", g2)]);
  clock.now = 1001; out.push(["open", state.localOpen("https://c.test/", "C", g3)]); // same wall clock: stamps must still increase
  clock.now = 1002; out.push(["navigate", state.localNavigate(g1, "https://a.test/x", "AX")]);
  clock.now = 1003; out.push(["move", state.localMove(g3, 0)]);
  clock.now = 1004; out.push(["close", state.localClose(g2)]);
  return { steps: out.map(([op, value]) => ({ op, records: Array.isArray(value) ? value : [value] })), order: state.ordered().map((record) => record.gid), snapshot: state.snapshot().sort((x, y) => (x.gid < y.gid ? -1 : 1)) };
})();

const pubOf = (priv) => x25519PublicKey(priv);
const offerKey = pubOf(keys.responderStatic);
const offer = { id: deviceIdFromKey(offerKey), name: "Desk PC", key: offerKey, code: "ABCDEFGHJKMN", port: 41234, addrs: ["192.168.1.20", "10.0.0.5"] };

const vectors = {
  description: "Shared test vectors for the MonoBrowser handoff protocol v1 (docs/handoff-protocol.md). Generated by scripts/gen-handoff-vectors.mjs.",
  version: 1,
  x25519: [{ privateKey: hex(keys.initiatorStatic), publicKey: hex(pubOf(keys.initiatorStatic)) }, { privateKey: hex(keys.responderStatic), publicKey: hex(offerKey) }],
  deviceIds: [{ publicKey: hex(offerKey), id: offer.id }],
  sha256: [{ input: "abc", output: hex(sha256(Buffer.from("abc"))) }],
  pairing: {
    codes: [{ input: "abcd-efgh jkmn", normalized: normalizePairCode("abcd-efgh jkmn") }, { input: "oIl0 1111 1111", normalized: normalizePairCode("oIl0 1111 1111") }, { input: "short", normalized: null }, { input: "ABCDEFGHJKMU", normalized: null }],
    psk: [{ code: "ABCDEFGHJKMN", psk: hex(pairPsk("ABCDEFGHJKMN")) }],
    formatted: [{ code: "ABCDEFGHJKMN", text: formatPairCode("ABCDEFGHJKMN") }],
    uri: [{ id: offer.id, name: offer.name, key: hex(offer.key), code: offer.code, port: offer.port, addrs: offer.addrs, uri: encodePairingUri(offer) }],
  },
  noise: [noiseCase("XX", 1, null), noiseCase("XXpsk3", 2, "ABCDEFGHJKMN")],
  frames: [
    { prefix: 2, body: hex(Buffer.from("hello")), frame: hex(encodeFrame(Buffer.from("hello"), 2)) },
    { prefix: 4, body: hex(Buffer.from("hello")), frame: hex(encodeFrame(Buffer.from("hello"), 4)) },
  ],
  cobrowseMerge: mergeCases,
  cobrowseLocal: { device: A, ...localOps },
};
writeFileSync(path.join(root, "docs/handoff-test-vectors.json"), `${JSON.stringify(vectors, null, 1)}\n`);
console.log("written docs/handoff-test-vectors.json");
