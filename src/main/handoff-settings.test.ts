import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createIdentity } from "./handoff/identity.js";
import { deviceIdFromKey, toBase64Url } from "./handoff/pairing.js";
import {
  decodeIdentityFile, defaultHandoffSettings, encodeIdentityFile, identityFileIsPlain, MAX_PAIRED_DEVICES, normalizeDevices, normalizeHandoffSettings,
  type SecretCipher,
} from "./handoff-settings.js";

test("settings default to disabled with the host name and a random port", () => {
  assert.deepEqual(defaultHandoffSettings("my-laptop"), { enabled: false, deviceName: "my-laptop", port: 0 });
  assert.deepEqual(normalizeHandoffSettings(null, "host"), { enabled: false, deviceName: "host", port: 0 });
  assert.deepEqual(normalizeHandoffSettings("junk", "host"), { enabled: false, deviceName: "host", port: 0 });
});

test("settings are validated field by field", () => {
  assert.deepEqual(normalizeHandoffSettings({ enabled: true, deviceName: "  Biuro \n PC ", port: 45000 }, "h"), { enabled: true, deviceName: "Biuro PC", port: 45000 });
  assert.equal(normalizeHandoffSettings({ enabled: "yes" }, "h").enabled, false);
  assert.equal(normalizeHandoffSettings({ port: 70000 }, "h").port, 0);
  assert.equal(normalizeHandoffSettings({ port: 12.5 }, "h").port, 0);
  assert.equal(normalizeHandoffSettings({ deviceName: "" }, "fallback").deviceName, "fallback");
  assert.equal(normalizeHandoffSettings({ deviceName: "x".repeat(200) }, "h").deviceName.length, 48);
});

const validDevice = () => {
  const key = createIdentity().publicKey;
  return { id: deviceIdFromKey(key), key: toBase64Url(key), name: "Phone", pairedAt: 5, addrs: ["192.168.1.9"], port: 4000, lastSeen: 7 };
};

test("paired devices: valid entries survive, malformed ones and duplicates are dropped", () => {
  const good = validDevice();
  const out = normalizeDevices([good, good, null, "x", { ...good, id: "nope" }, { ...good, id: "a".repeat(32), key: "short" }, { ...validDevice(), addrs: ["127.0.0.1", "8.8.8.8", 5], port: 0, lastSeen: "x", name: 3 }]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], good);
  assert.deepEqual(out[1].addrs, ["8.8.8.8"]);
  assert.equal(out[1].port, null);
  assert.equal(out[1].lastSeen, null);
  assert.equal(out[1].name, "Device");
  assert.deepEqual(normalizeDevices("nope"), []);
});

test("paired device list is capped", () => {
  const list = Array.from({ length: MAX_PAIRED_DEVICES + 5 }, () => validDevice());
  assert.equal(normalizeDevices(list).length, MAX_PAIRED_DEVICES);
});

const fakeCipher: SecretCipher = {
  encrypt: (plain) => Buffer.from(plain, "utf8").reverse(),
  decrypt: (data) => Buffer.from(data).reverse().toString("utf8"),
};

test("identity file round-trips with an OS cipher and the key is not readable in the file", () => {
  const identity = createIdentity();
  const text = encodeIdentityFile(identity, fakeCipher);
  assert.equal(identityFileIsPlain(text), false);
  assert.ok(!text.includes(toBase64Url(identity.privateKey)));
  const back = decodeIdentityFile(text, fakeCipher);
  assert.ok(back);
  assert.equal(back.id, identity.id);
  assert.ok(back.privateKey.equals(identity.privateKey));
  // Without the cipher the encrypted file is unreadable (the runtime then starts a fresh identity).
  assert.equal(decodeIdentityFile(text, null), null);
});

test("identity file falls back to plain storage when no keyring exists", () => {
  const identity = createIdentity();
  const text = encodeIdentityFile(identity, null);
  assert.equal(identityFileIsPlain(text), true);
  assert.equal(decodeIdentityFile(text, null)?.id, identity.id);
  assert.equal(decodeIdentityFile(text, fakeCipher)?.id, identity.id);
});

test("corrupt identity files decode to null", () => {
  for (const text of ["", "{", "[]", JSON.stringify({ v: 2, enc: "plain", data: "x" }), JSON.stringify({ v: 1, enc: "plain", data: "not json" }), JSON.stringify({ v: 1, enc: "other", data: "x" })]) {
    assert.equal(decodeIdentityFile(text, fakeCipher), null, text);
  }
  assert.equal(identityFileIsPlain("garbage"), false);
});
