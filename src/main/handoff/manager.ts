// Framework-agnostic handoff manager: owns the listener, discovery, the paired device list, pairing windows and the
// live authenticated connections. Electron/UI specifics live in handoff-runtime.ts; this file is testable with plain sockets.
import { EventEmitter } from "node:events";
import net from "node:net";
import { randomBytes } from "node:crypto";
import { isConnectFailure, SecureChannel, type AcceptHooks, type Identity } from "./channel.js";
import {
  callbackTag, deviceIdFromKey, fromBase64Url, generatePairCode, isUsableAddress, normalizePairCode, PROTOCOL_VERSION, sanitizeName, shortAuthString, toBase64Url,
  type PairingOffer,
} from "./pairing.js";
import type { Message, Platform } from "./protocol.js";

export type PairedDevice = { id: string; name: string; key: string; pairedAt: number; addrs: string[]; port: number | null; lastSeen: number | null };

/** `callback`: callback tag (TXT `cb`) while the device waits for the other side to dial it back during pairing, else null. */
export type DiscoveredService = { id: string; addrs: string[]; port: number; pairing: boolean; callback: string | null };
export interface Discovery {
  publish(info: { id: string; port: number; pairing: boolean; callback: string | null }): void;
  browse(onUp: (service: DiscoveredService) => void, onDown: (id: string) => void): () => void;
  stop(): void;
}

export type PeerState = "offline" | "found" | "connecting" | "online";
export type PeerView = { id: string; name: string; platform: Platform | null; state: PeerState; caps: string[]; lastSeen: number | null };

export type PairRequest = { remoteId: string; name: string; platform: Platform; sas: string };

export type ManagerOptions = {
  identity: Identity;
  platform: Platform;
  appVersion: string;
  deviceName: () => string;
  devices: PairedDevice[];
  onDevicesChanged: (devices: PairedDevice[]) => void;
  discovery: Discovery;
  localAddresses: () => string[];
  /** Test hook: accept loopback addresses. */
  addressFilter?: (address: string) => boolean;
  /** Preferred listen port (0 = random). */
  port?: number;
  onPortChosen?: (port: number) => void;
  now?: () => number;
  /** Test hook: shorten the callback / reconnect timings. */
  timings?: Partial<{ callbackWaitMs: number; largerDialDelayMs: number; reconnectSmallerMs: number; reconnectLargerMs: number }>;
};

const PAIRING_WINDOW_MS = 5 * 60_000;
const PAIRING_MAX_FAILURES = 3;
const CALLBACK_WAIT_MS = 60_000;
const LARGER_DIAL_DELAY_MS = 5000;
const RECONNECT_SMALLER_MS = 2000;
const RECONNECT_LARGER_MS = 6000;
const HELLO_TIMEOUT_MS = 5000;
const MAX_PENDING_SOCKETS = 8;
const CAPS = ["tabs", "handoff", "cobrowse"];

type Live = { channel: SecureChannel; hello: Extract<Message, { t: "hello" }> | null };
type PairingWindow = { code: string; tag: string; expiresAt: number; failures: number; timer: NodeJS.Timeout; tried: Set<string> };
/** The scanner / typed-code side could not dial the device showing the code: it advertises a callback tag and waits to be dialed. */
type CallbackWait = {
  code: string; tag: string; expectedKey: Buffer | null; fallbackPort: number | null; timer: NodeJS.Timeout; originalError: unknown;
  resolve: (device: PairedDevice) => void; reject: (error: unknown) => void;
};
type DialResult = { channel: SecureChannel; host: string; port: number } | { error: unknown; connectOnly: boolean };

export class HandoffManager extends EventEmitter {
  private devices: PairedDevice[];
  private server: net.Server | null = null;
  private port = 0;
  private readonly live = new Map<string, Live>();
  private readonly services = new Map<string, DiscoveredService>();
  private readonly connecting = new Map<string, Promise<void>>();
  private readonly reconnect = new Map<string, { timer: NodeJS.Timeout; delay: number }>();
  private readonly delayedDial = new Map<string, NodeJS.Timeout>();
  private pairing: PairingWindow | null = null;
  private callbackWait: CallbackWait | null = null;
  private stopBrowse: (() => void) | null = null;
  private pendingSockets = 0;
  private readonly now: () => number;

  constructor(private readonly options: ManagerOptions) {
    super();
    this.devices = options.devices.map((device) => ({ ...device }));
    this.now = options.now ?? Date.now;
  }

  get enabled(): boolean { return this.server !== null; }
  get listenPort(): number { return this.port; }
  get identity(): Identity { return this.options.identity; }
  get pairingOpen(): boolean { return this.pairing !== null; }
  pairedDevices(): PairedDevice[] { return this.devices.map((device) => ({ ...device })); }

  // ---- lifecycle ----

  async enable(): Promise<void> {
    if (this.server) return;
    const server = net.createServer((socket) => this.onSocket(socket));
    const listen = (port: number): Promise<void> => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen({ port, host: "::", ipv6Only: false }, () => { server.removeListener("error", reject); resolve(); });
    });
    try {
      await listen(this.options.port ?? 0);
    } catch {
      await listen(0);
    }
    this.server = server;
    this.port = (server.address() as net.AddressInfo).port;
    this.options.onPortChosen?.(this.port);
    this.publish();
    this.startBrowse();
    this.emit("state");
  }

  disable(): void {
    this.cancelPairing();
    this.cancelCallbackWait();
    this.stopBrowse?.();
    this.stopBrowse = null;
    this.options.discovery.stop();
    for (const entry of this.reconnect.values()) clearTimeout(entry.timer);
    this.reconnect.clear();
    for (const timer of this.delayedDial.values()) clearTimeout(timer);
    this.delayedDial.clear();
    for (const live of [...this.live.values()]) live.channel.close();
    this.live.clear();
    this.services.clear();
    this.server?.close();
    this.server = null;
    this.port = 0;
    this.emit("state");
    this.emit("peers");
  }

  private publish(): void {
    if (this.server) this.options.discovery.publish({ id: this.options.identity.id, port: this.port, pairing: this.pairing !== null, callback: this.callbackWait?.tag ?? null });
  }

  private startBrowse(): void {
    this.stopBrowse = this.options.discovery.browse(
      (service) => this.onServiceUp(service),
      (id) => this.onServiceDown(id),
    );
  }

  // ---- paired devices ----

  private findDevice(id: string): PairedDevice | undefined { return this.devices.find((device) => device.id === id); }
  private save(): void { this.options.onDevicesChanged(this.pairedDevices()); this.emit("peers"); }

  renameDevice(id: string, name: string): void {
    const device = this.findDevice(id);
    if (!device) return;
    device.name = sanitizeName(name, device.name);
    this.save();
  }

  forgetDevice(id: string): void {
    this.devices = this.devices.filter((device) => device.id !== id);
    this.live.get(id)?.channel.close();
    this.live.delete(id);
    this.clearRedial(id);
    this.save();
  }

  /** Drops the pending reconnect and delayed-dial timers of a device (it is connected, or forgotten). */
  private clearRedial(id: string): void {
    const reconnect = this.reconnect.get(id);
    if (reconnect) clearTimeout(reconnect.timer);
    this.reconnect.delete(id);
    const delayed = this.delayedDial.get(id);
    if (delayed) clearTimeout(delayed);
    this.delayedDial.delete(id);
  }

  private addDevice(key: Buffer, name: string, addrs: string[], port: number | null): PairedDevice {
    const id = deviceIdFromKey(key);
    const existing = this.findDevice(id);
    if (existing) {
      existing.name = sanitizeName(name, existing.name);
      this.save();
      return existing;
    }
    const device: PairedDevice = { id, name: sanitizeName(name), key: toBase64Url(key), pairedAt: this.now(), addrs, port, lastSeen: this.now() };
    this.devices.push(device);
    this.save();
    this.maybeAutoConnect(id);
    return device;
  }

  peers(): PeerView[] {
    return this.devices.map((device) => {
      const live = this.live.get(device.id);
      const online = live?.hello != null;
      const state: PeerState = online ? "online" : this.connecting.has(device.id) || live ? "connecting" : this.services.has(device.id) ? "found" : "offline";
      return { id: device.id, name: device.name, platform: live?.hello?.platform ?? null, state, caps: live?.hello?.caps ?? [], lastSeen: device.lastSeen };
    });
  }

  isOnline(id: string): boolean { return this.live.get(id)?.hello != null; }
  peerHello(id: string): Extract<Message, { t: "hello" }> | null { return this.live.get(id)?.hello ?? null; }

  // ---- pairing: QR-code side ----

  startPairing(): PairingOffer {
    if (!this.server) throw new Error("handoff is not enabled");
    this.cancelPairing();
    const code = generatePairCode(randomBytes);
    const window: PairingWindow = { code, tag: callbackTag(code), expiresAt: this.now() + PAIRING_WINDOW_MS, failures: 0, timer: setTimeout(() => this.closePairingWindow(), PAIRING_WINDOW_MS), tried: new Set() };
    this.pairing = window;
    this.publish();
    this.emit("state");
    return {
      id: this.options.identity.id, name: this.options.deviceName(), key: this.options.identity.publicKey, code, port: this.port,
      addrs: this.options.localAddresses().filter(this.options.addressFilter ?? isUsableAddress),
    };
  }

  /** Cancels our own pairing window and a pending callback wait (the UI left show / scan mode). */
  cancelPairing(): void {
    this.closePairingWindow();
    this.cancelCallbackWait();
  }

  /** Closes only our own window (also used when it is consumed: single-use). */
  private closePairingWindow(): void {
    if (!this.pairing) return;
    clearTimeout(this.pairing.timer);
    this.pairing = null;
    this.publish();
    this.emit("state");
  }

  get pairingCode(): string | null { return this.pairing?.code ?? null; }

  // ---- pairing: scanner / code side ----

  async pairWithOffer(offer: PairingOffer): Promise<PairedDevice> {
    this.cancelCallbackWait();
    const result = await this.dialPair(offer.addrs.map((host) => ({ host, port: offer.port })), offer.code, (key) => key.equals(offer.key));
    if ("channel" in result) return this.runScannerSide(result.channel, result.host, result.port);
    if (!result.connectOnly) throw result.error;
    return this.waitForCallback(offer.code, offer.key, offer.port, result.error);
  }

  /** Typed-code pairing: tries every service that currently advertises an open pairing window. */
  async pairWithCode(input: string, searchMs = 6000): Promise<PairedDevice> {
    const code = normalizePairCode(input);
    if (!code) throw new Error("bad pairing code");
    this.cancelCallbackWait();
    const found = new Map<string, DiscoveredService>();
    const stop = this.options.discovery.browse((service) => { if (service.pairing && service.id !== this.options.identity.id) found.set(service.id, service); }, () => undefined);
    let lastError: unknown = new Error("no device is showing a pairing code");
    let connectOnly = true; // every attempt so far failed before any handshake (or nothing was found)
    try {
      const deadline = this.now() + searchMs;
      const tried = new Set<string>();
      while (this.now() < deadline) {
        for (const service of [...found.values()]) {
          if (tried.has(service.id)) continue;
          tried.add(service.id);
          const result = await this.dialPair(service.addrs.map((host) => ({ host, port: service.port })), code, () => true);
          if ("channel" in result) {
            try {
              return await this.runScannerSide(result.channel, result.host, result.port);
            } catch (error) {
              lastError = error;
              connectOnly = false;
            }
          } else {
            lastError = result.error;
            if (!result.connectOnly) connectOnly = false;
          }
        }
        if (tried.size > 0 && tried.size >= found.size && found.size > 0) await new Promise((resolve) => setTimeout(resolve, 300));
        else await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } finally {
      stop();
    }
    if (!connectOnly) throw lastError;
    return this.waitForCallback(code, null, null, lastError);
  }

  /** Dials the candidates one by one in pair mode; resolves with the first channel or with the last error. */
  private async dialPair(candidates: Array<{ host: string; port: number }>, code: string, verifyKey: (key: Buffer) => boolean): Promise<DialResult> {
    let lastError: unknown = new Error("no reachable address");
    let connectOnly = true;
    for (const candidate of candidates) {
      try {
        const channel = await SecureChannel.dial({ host: candidate.host, port: candidate.port, identity: this.options.identity, mode: "pair", code, verifyRemote: verifyKey });
        return { channel, host: candidate.host, port: candidate.port };
      } catch (error) {
        lastError = error;
        if (!isConnectFailure(error)) connectOnly = false;
      }
    }
    return { error: lastError, connectOnly };
  }

  /** Scanner-side logic on an established pair channel (we dialed, or the shower called back): hello, SAS, confirm, store. */
  private runScannerSide(channel: SecureChannel, host: string | undefined, port: number | null): Promise<PairedDevice> {
    return new Promise<PairedDevice>((resolve, reject) => {
      let hello: Extract<Message, { t: "hello" }> | null = null;
      const timer = setTimeout(() => { channel.close(); reject(new Error("pairing timed out")); }, 120_000);
      channel.on("close", () => { clearTimeout(timer); reject(new Error("pairing was declined")); });
      channel.on("message", (message: Message) => {
        if (message.t === "hello") { hello = message; return; }
        if (message.t !== "pair.confirm") return;
        clearTimeout(timer);
        if (!message.ok || !hello) { channel.close(); reject(new Error("pairing was declined")); return; }
        const device = this.addDevice(channel.info.remoteKey, hello.name, host ? [host] : [], port);
        channel.end();
        resolve(device);
      });
      channel.send(this.helloMessage());
      this.emit("pair-sas", shortAuthString(channel.info.handshakeHash));
    });
  }

  /**
   * No candidate could be dialed (firewalled shower): advertise the callback tag and let the other side dial us.
   * Settles with the scanner-side result of the callback connection, or fails with the original dial error on timeout / cancel.
   */
  private waitForCallback(code: string, expectedKey: Buffer | null, fallbackPort: number | null, originalError: unknown): Promise<PairedDevice> {
    if (!this.server) return Promise.reject(originalError);
    return new Promise<PairedDevice>((resolve, reject) => {
      const timer = setTimeout(() => this.cancelCallbackWait(), this.options.timings?.callbackWaitMs ?? CALLBACK_WAIT_MS);
      timer.unref?.();
      this.callbackWait = { code, tag: callbackTag(code), expectedKey, fallbackPort, timer, originalError, resolve, reject };
      this.publish();
    });
  }

  /** Ends a pending callback wait with its original dial error (timeout, cancel, disable, a new pairing call). */
  private cancelCallbackWait(): void {
    const wait = this.callbackWait;
    if (!wait) return;
    this.callbackWait = null;
    clearTimeout(wait.timer);
    this.publish();
    wait.reject(wait.originalError);
  }

  /** A pair-mode channel arrived while we wait for a callback: run the scanner side on it (unless the key is not the expected one). */
  private adoptCallback(channel: SecureChannel, wait: CallbackWait): void {
    if (wait.expectedKey && !channel.info.remoteKey.equals(wait.expectedKey)) { channel.close(); return; }
    this.callbackWait = null;
    clearTimeout(wait.timer);
    this.publish();
    const remote = channel.remoteAddress?.replace(/^::ffff:/, "");
    const port = this.services.get(channel.info.remoteId)?.port ?? wait.fallbackPort;
    this.runScannerSide(channel, remote, port).then(wait.resolve, wait.reject);
  }

  // ---- connections ----

  private helloMessage(): Message {
    return { t: "hello", v: PROTOCOL_VERSION, name: sanitizeName(this.options.deviceName()), platform: this.options.platform, app: this.options.appVersion, caps: CAPS };
  }

  private acceptHooks(): AcceptHooks {
    return {
      identity: this.options.identity,
      pairingCode: () => this.callbackWait?.code ?? (this.pairing && this.now() < this.pairing.expiresAt ? this.pairing.code : null),
      isPaired: (key) => this.findDevice(deviceIdFromKey(key))?.key === toBase64Url(key),
      onPairFailure: () => {
        if (this.callbackWait) return; // a bad callback handshake is not a failed guess at our own window
        if (this.pairing && ++this.pairing.failures >= PAIRING_MAX_FAILURES) this.cancelPairing();
      },
    };
  }

  private onSocket(socket: net.Socket): void {
    if (this.pendingSockets >= MAX_PENDING_SOCKETS) { socket.destroy(); return; }
    this.pendingSockets += 1;
    SecureChannel.accept(socket, this.acceptHooks()).then(
      (channel) => { this.pendingSockets -= 1; this.adopt(channel); },
      () => { this.pendingSockets -= 1; },
    );
  }

  /** Common post-handshake handling for both directions. */
  private adopt(channel: SecureChannel): void {
    if (channel.info.mode === "pair") {
      const wait = this.callbackWait;
      if (wait) return this.adoptCallback(channel, wait);
      return this.runShowerSide(channel, channel.remoteAddress, null);
    }
    const id = channel.info.remoteId;
    const existing = this.live.get(id);
    if (existing && existing.channel.isOpen) {
      // Two simultaneous connections (both sides may dial): keep the one initiated by the lexicographically smaller device id.
      const keepNew = channel.info.initiator ? this.options.identity.id < id : id < this.options.identity.id;
      if (!keepNew) { channel.close(); return; }
      existing.channel.close();
    }
    const live: Live = { channel, hello: null };
    this.live.set(id, live);
    const helloTimer = setTimeout(() => channel.close(), HELLO_TIMEOUT_MS);
    channel.on("close", () => {
      clearTimeout(helloTimer);
      if (this.live.get(id) === live) {
        this.live.delete(id);
        this.emit("peers");
        this.emit("peer-disconnected", id);
        this.scheduleReconnect(id);
      }
    });
    channel.on("message", (message: Message) => {
      if (message.t === "hello") {
        if (live.hello || message.v !== PROTOCOL_VERSION) { channel.close(); return; }
        live.hello = message;
        clearTimeout(helloTimer);
        this.clearRedial(id);
        const device = this.findDevice(id);
        if (device) { device.lastSeen = this.now(); device.name = device.name || message.name; }
        this.emit("peers");
        this.emit("peer-connected", id);
        return;
      }
      if (!live.hello) return;
      this.emit("message", id, message);
    });
    channel.send(this.helloMessage());
  }

  /** Shower-side logic on an established pair channel (accepted, or we dialed a callback): the window is single-use. */
  private runShowerSide(channel: SecureChannel, remoteAddress: string | undefined, port: number | null): void {
    this.closePairingWindow();
    let hello: Extract<Message, { t: "hello" }> | null = null;
    const timer = setTimeout(() => channel.close(), 120_000);
    channel.on("close", () => clearTimeout(timer));
    channel.on("message", (message: Message) => {
      if (message.t !== "hello" || hello) return;
      hello = message;
      const request: PairRequest = { remoteId: channel.info.remoteId, name: message.name, platform: message.platform, sas: shortAuthString(channel.info.handshakeHash) };
      let decided = false;
      const decide = (ok: boolean): void => {
        if (decided) return;
        decided = true;
        channel.send({ t: "pair.confirm", ok });
        if (ok) this.addDevice(channel.info.remoteKey, message.name, remoteAddress ? [remoteAddress.replace(/^::ffff:/, "")] : [], port);
        channel.end();
        this.emit("pair-done", ok, message.name);
      };
      if (this.listenerCount("pair-request") === 0) decide(false);
      else this.emit("pair-request", request, decide);
    });
    channel.send(this.helloMessage());
  }

  private candidateAddresses(device: PairedDevice): Array<{ host: string; port: number }> {
    const service = this.services.get(device.id);
    const out: Array<{ host: string; port: number }> = [];
    const seen = new Set<string>();
    const add = (host: string, port: number | null): void => {
      if (!port || !(this.options.addressFilter ?? isUsableAddress)(host) || seen.has(`${host}:${port}`)) return;
      seen.add(`${host}:${port}`);
      out.push({ host, port });
    };
    for (const host of service?.addrs ?? []) add(host, service!.port);
    for (const host of device.addrs) add(host, device.port);
    return out;
  }

  /** Dials a paired device (no-op when already online/connecting). */
  connect(id: string): Promise<void> {
    const device = this.findDevice(id);
    if (!device || !this.server) return Promise.reject(new Error("unknown device or handoff disabled"));
    if (this.isOnline(id)) return Promise.resolve();
    const running = this.connecting.get(id);
    if (running) return running;
    const task = (async () => {
      const key = fromBase64Url(device.key, 32)!;
      let lastError: unknown = new Error("device not reachable");
      for (const candidate of this.candidateAddresses(device)) {
        try {
          const channel = await SecureChannel.dial({ host: candidate.host, port: candidate.port, identity: this.options.identity, mode: "session", verifyRemote: (remote) => remote.equals(key) });
          device.addrs = [candidate.host, ...device.addrs.filter((host) => host !== candidate.host)].slice(0, 4);
          device.port = candidate.port;
          this.adopt(channel);
          // Wait for the hello (or failure).
          await new Promise<void>((resolve, reject) => {
            const onConnected = (peer: string): void => { if (peer === id) { cleanup(); resolve(); } };
            const onClose = (): void => { cleanup(); reject(new Error("connection closed")); };
            const cleanup = (): void => { this.off("peer-connected", onConnected); channel.off("close", onClose); };
            this.on("peer-connected", onConnected);
            channel.on("close", onClose);
            if (this.isOnline(id)) onConnected(id);
          });
          return;
        } catch (error) {
          if (this.isOnline(id)) return; // an inbound connection won the race while we were dialing
          lastError = error;
        }
      }
      throw lastError;
    })();
    this.connecting.set(id, task);
    this.emit("peers");
    const clear = (): void => { this.connecting.delete(id); this.emit("peers"); };
    task.then(clear, clear);
    return task;
  }

  send(id: string, message: Message): boolean {
    const live = this.live.get(id);
    return live?.hello != null && live.channel.send(message);
  }

  closePeer(id: string): void { this.live.get(id)?.channel.close(); }

  // ---- discovery + reconnect ----

  private onServiceUp(service: DiscoveredService): void {
    if (service.id === this.options.identity.id) return;
    this.services.set(service.id, service);
    if (this.findDevice(service.id)) {
      const device = this.findDevice(service.id)!;
      device.lastSeen = this.now();
      this.emit("peers");
      this.maybeAutoConnect(service.id);
    }
    const window = this.pairing;
    if (window && service.callback && service.callback === window.tag && !window.tried.has(service.id)) {
      window.tried.add(service.id);
      void this.dialBack(service, window);
    }
  }

  /** A device that could not reach us advertises the tag of our code: dial it ourselves and run the shower side there. */
  private async dialBack(service: DiscoveredService, window: PairingWindow): Promise<void> {
    for (const host of service.addrs) {
      if (this.pairing !== window || this.now() >= window.expiresAt) return;
      let channel: SecureChannel;
      try {
        // The pairing code (psk) already proves the peer knows the code, so any static key is accepted.
        channel = await SecureChannel.dial({ host, port: service.port, identity: this.options.identity, mode: "pair", code: window.code, verifyRemote: () => true });
      } catch {
        continue;
      }
      if (this.pairing !== window) { channel.close(); return; } // the window was consumed or closed meanwhile
      this.runShowerSide(channel, host, service.port);
      return;
    }
  }

  private onServiceDown(id: string): void {
    this.services.delete(id);
    this.emit("peers");
  }

  /** The device with the smaller id dials at once; the larger one dials too, but only after a delay and if still not connected. */
  private maybeAutoConnect(id: string): void {
    if (!this.server || this.isOnline(id) || this.connecting.has(id)) return;
    if (this.options.identity.id < id) {
      this.connect(id).then(() => this.reconnect.delete(id), () => this.scheduleReconnect(id));
      return;
    }
    if (this.delayedDial.has(id)) return;
    const timer = setTimeout(() => {
      this.delayedDial.delete(id);
      if (!this.server || !this.findDevice(id) || this.isOnline(id) || this.connecting.has(id)) return;
      this.connect(id).then(() => this.reconnect.delete(id), () => this.scheduleReconnect(id));
    }, this.options.timings?.largerDialDelayMs ?? LARGER_DIAL_DELAY_MS);
    timer.unref?.();
    this.delayedDial.set(id, timer);
  }

  private scheduleReconnect(id: string): void {
    if (!this.server || !this.findDevice(id) || !this.services.has(id)) return;
    const previous = this.reconnect.get(id);
    if (previous) clearTimeout(previous.timer);
    const smaller = this.options.identity.id < id;
    const base = smaller ? this.options.timings?.reconnectSmallerMs ?? RECONNECT_SMALLER_MS : this.options.timings?.reconnectLargerMs ?? RECONNECT_LARGER_MS;
    const delay = Math.min(60_000, previous ? previous.delay * 2 : base);
    const timer = setTimeout(() => {
      // The entry stays until a connection succeeds so that failures keep doubling the delay.
      if (this.services.has(id)) this.connect(id).then(() => this.reconnect.delete(id), () => this.scheduleReconnect(id));
      else this.reconnect.delete(id);
    }, delay);
    timer.unref?.();
    this.reconnect.set(id, { timer, delay });
  }
}
