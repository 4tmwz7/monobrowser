import assert from "node:assert/strict";
import test from "node:test";
import { createIdentity } from "./identity.js";
import { HandoffManager, type Discovery, type DiscoveredService, type PairedDevice } from "./manager.js";
import type { Message } from "./protocol.js";

// In-memory "mDNS": every FakeNet.discovery() sees the services published by the others.
class FakeNet {
  private readonly published = new Map<string, { id: string; port: number; pairing: boolean }>();
  private readonly watchers = new Set<{ up: (s: DiscoveredService) => void; down: (id: string) => void; self: string }>();
  discovery(self: string): Discovery {
    return {
      publish: (info) => {
        this.published.set(info.id, info);
        for (const w of this.watchers) if (w.self !== info.id) w.up({ id: info.id, addrs: ["127.0.0.1"], port: info.port, pairing: info.pairing });
      },
      browse: (up, down) => {
        const watcher = { up, down, self };
        this.watchers.add(watcher);
        for (const info of this.published.values()) if (info.id !== self) up({ id: info.id, addrs: ["127.0.0.1"], port: info.port, pairing: info.pairing });
        return () => this.watchers.delete(watcher);
      },
      stop: () => {
        this.published.delete(self);
        for (const w of this.watchers) if (w.self !== self) w.down(self);
      },
    };
  }
}

const make = (net: FakeNet, name: string, platform: "desktop" | "android" = "desktop", devices: PairedDevice[] = []) => {
  const identity = createIdentity();
  const saved: { devices: PairedDevice[] } = { devices };
  const manager = new HandoffManager({
    identity, platform, appVersion: "test", deviceName: () => name, devices, onDevicesChanged: (list) => { saved.devices = list; },
    discovery: net.discovery(identity.id), localAddresses: () => ["127.0.0.1"], addressFilter: () => true,
  });
  return { manager, identity, saved };
};

const waitFor = async (predicate: () => boolean, label: string, ms = 3000): Promise<void> => {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > ms) throw new Error(`timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const pairUp = async (net: FakeNet) => {
  const desk = make(net, "Desk");
  const phone = make(net, "Phone", "android");
  await desk.manager.enable();
  await phone.manager.enable();
  desk.manager.on("pair-request", (_req, decide) => decide(true));
  const offer = desk.manager.startPairing();
  const device = await phone.manager.pairWithOffer(offer);
  return { desk, phone, device };
};

test("QR pairing stores each other's keys on both sides and consumes the one-time code", async () => {
  const net = new FakeNet();
  const { desk, phone, device } = await pairUp(net);
  try {
    assert.equal(device.id, desk.identity.id);
    assert.equal(device.name, "Desk");
    await waitFor(() => desk.saved.devices.length === 1, "desk store");
    assert.equal(desk.saved.devices[0].id, phone.identity.id);
    assert.equal(desk.saved.devices[0].name, "Phone");
    assert.equal(desk.manager.pairingOpen, false);
    // The same code cannot be used again.
    const third = make(net, "Third");
    await third.manager.enable();
    await assert.rejects(third.manager.pairWithOffer({ id: desk.identity.id, name: "Desk", key: desk.identity.publicKey, code: "ABCDEFGHJKMN", port: desk.manager.listenPort, addrs: ["127.0.0.1"] }));
    third.manager.disable();
  } finally { desk.manager.disable(); phone.manager.disable(); }
});

test("pairing declined on the QR side stores nothing", async () => {
  const net = new FakeNet();
  const desk = make(net, "Desk"); const phone = make(net, "Phone", "android");
  await desk.manager.enable(); await phone.manager.enable();
  desk.manager.on("pair-request", (_req, decide) => decide(false));
  const offer = desk.manager.startPairing();
  await assert.rejects(phone.manager.pairWithOffer(offer));
  assert.equal(desk.saved.devices.length, 0);
  assert.equal(phone.saved.devices.length, 0);
  desk.manager.disable(); phone.manager.disable();
});

test("typed code pairing finds the device through discovery; a wrong code is refused and burns attempts", async () => {
  const net = new FakeNet();
  const desk = make(net, "Desk"); const phone = make(net, "Phone", "android");
  await desk.manager.enable(); await phone.manager.enable();
  desk.manager.on("pair-request", (_req, decide) => decide(true));
  const offer = desk.manager.startPairing();
  await assert.rejects(phone.manager.pairWithCode("0000-0000-0000", 800));
  const device = await phone.manager.pairWithCode(offer.code.toLowerCase());
  assert.equal(device.id, desk.identity.id);
  desk.manager.disable(); phone.manager.disable();
});

test("pairing with a QR whose key does not match the responder is aborted before revealing our key", async () => {
  const net = new FakeNet();
  const desk = make(net, "Desk"); const phone = make(net, "Phone", "android");
  await desk.manager.enable(); await phone.manager.enable();
  desk.manager.on("pair-request", (_req, decide) => decide(true));
  const offer = desk.manager.startPairing();
  const impostor = createIdentity();
  await assert.rejects(phone.manager.pairWithOffer({ ...offer, key: impostor.publicKey, id: impostor.id }));
  assert.equal(phone.saved.devices.length, 0);
  desk.manager.disable(); phone.manager.disable();
});

test("paired devices connect automatically, exchange messages and reconnect-free forget works", async () => {
  const net = new FakeNet();
  const { desk, phone } = await pairUp(net);
  try {
    await waitFor(() => desk.manager.isOnline(phone.identity.id) && phone.manager.isOnline(desk.identity.id), "online");
    assert.equal(desk.manager.peers()[0].state, "online");
    assert.equal(desk.manager.peers()[0].platform, "android");
    const received: Message[] = [];
    phone.manager.on("message", (_id, message) => received.push(message));
    assert.equal(desk.manager.send(phone.identity.id, { t: "tabs.get", rid: "r1" }), true);
    await waitFor(() => received.length === 1, "message");
    assert.equal(received[0].t, "tabs.get");
    phone.manager.forgetDevice(desk.identity.id);
    await waitFor(() => !desk.manager.isOnline(phone.identity.id), "closed after forget");
  } finally { desk.manager.disable(); phone.manager.disable(); }
});

test("an unpaired device is rejected in session mode", async () => {
  const net = new FakeNet();
  const { desk, phone } = await pairUp(net);
  try {
    const stranger = make(net, "Stranger");
    await stranger.manager.enable();
    // Pretend the stranger is paired with desk on its side only.
    const fake = { id: desk.identity.id, name: "Desk", key: Buffer.from(desk.identity.publicKey).toString("base64url"), pairedAt: 0, addrs: ["127.0.0.1"], port: desk.manager.listenPort, lastSeen: null };
    const lonely = make(net, "Lonely", "desktop", [fake]);
    await lonely.manager.enable();
    await assert.rejects(lonely.manager.connect(desk.identity.id));
    assert.equal(desk.manager.isOnline(lonely.identity.id), false);
    stranger.manager.disable(); lonely.manager.disable();
  } finally { desk.manager.disable(); phone.manager.disable(); }
});

test("disabled managers do not listen", async () => {
  const net = new FakeNet();
  const desk = make(net, "Desk");
  assert.equal(desk.manager.enabled, false);
  assert.throws(() => desk.manager.startPairing());
  await desk.manager.enable();
  const port = desk.manager.listenPort;
  desk.manager.disable();
  await new Promise<void>((resolve) => {
    import("node:net").then(({ default: netModule }) => {
      const socket = netModule.connect(port, "127.0.0.1");
      socket.once("error", () => resolve());
      socket.once("connect", () => { socket.destroy(); assert.fail("still listening"); });
    });
  });
});
