// Authenticated, encrypted channel over a TCP socket: Noise XX handshake (+ pairing psk) then AES-256-GCM frames.
// Nothing is delivered to the application before the handshake succeeded AND the peer was authorized
// (session mode: peer key is paired; pair mode: peer proved knowledge of the one-time pairing code).
import { EventEmitter } from "node:events";
import net from "node:net";
import { encodeFrame, FrameReader, MAX_HANDSHAKE_FRAME, MAX_PLAINTEXT, MAX_TRANSPORT_FRAME } from "./framing.js";
import { CipherState, NoiseHandshake } from "./noise.js";
import { deviceIdFromKey, handshakePrologue, normalizePairCode, pairPsk, PROTOCOL_VERSION } from "./pairing.js";
import { parseMessage, type Message } from "./protocol.js";

export type Identity = { privateKey: Buffer; publicKey: Buffer; id: string };
export type ChannelMode = "session" | "pair";
export const MODE_BYTE: Record<ChannelMode, number> = { session: 1, pair: 2 };

/** Marks dial errors raised while opening the TCP connection (before any handshake byte): refused, unreachable, timed out. */
export const isConnectFailure = (error: unknown): boolean => error instanceof Error && (error as Error & { connectPhase?: boolean }).connectPhase === true;

export type ChannelInfo = { mode: ChannelMode; remoteKey: Buffer; remoteId: string; handshakeHash: Buffer; initiator: boolean };

export type AcceptHooks = {
  identity: Identity;
  /** Current one-time pairing code while a pairing window is open, otherwise null (pair handshakes are refused). */
  pairingCode: () => string | null;
  isPaired: (publicKey: Buffer) => boolean;
  onPairFailure?: () => void;
};

export type DialOptions = {
  host: string;
  port: number;
  identity: Identity;
  mode: ChannelMode;
  /** Pairing code (pair mode). */
  code?: string;
  /** Called with the responder's static key after message 2, before we reveal ours. */
  verifyRemote: (publicKey: Buffer) => boolean;
  timeoutMs?: number;
  /** Test hook. */
  ephemeralPrivate?: Buffer;
};

const HANDSHAKE_TIMEOUT_MS = 10_000;
const KEEPALIVE_MS = 20_000;
const IDLE_LIMIT_MS = 60_000;
const MAX_WRITE_BACKLOG = 8 * 1024 * 1024;

export class SecureChannel extends EventEmitter {
  info!: ChannelInfo;
  private readonly reader = new FrameReader(2, MAX_HANDSHAKE_FRAME);
  private handshake: NoiseHandshake | null = null;
  private sender: CipherState | null = null;
  private receiver: CipherState | null = null;
  private state: "handshake" | "open" | "closed" = "handshake";
  private timers: NodeJS.Timeout[] = [];
  private lastReceived = Date.now();
  private pingCounter = 0;
  private settle!: { resolve: (channel: SecureChannel) => void; reject: (error: Error) => void };
  readonly ready: Promise<SecureChannel>;

  private constructor(private readonly socket: net.Socket, private readonly role: "initiator" | "responder", private readonly hooks: { accept?: AcceptHooks; dial?: DialOptions }) {
    super();
    this.ready = new Promise((resolve, reject) => { this.settle = { resolve, reject }; });
    this.ready.catch(() => undefined);
    socket.setNoDelay(true);
    socket.on("data", (chunk) => this.onData(chunk));
    socket.on("error", () => this.fail(new Error("socket error")));
    socket.on("close", () => this.fail(new Error("closed")));
    this.timers.push(setTimeout(() => this.fail(new Error("handshake timeout")), hooks.dial?.timeoutMs ?? HANDSHAKE_TIMEOUT_MS));
  }

  static accept(socket: net.Socket, hooks: AcceptHooks): Promise<SecureChannel> {
    return new SecureChannel(socket, "responder", { accept: hooks }).ready;
  }

  static dial(options: DialOptions): Promise<SecureChannel> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: options.host, port: options.port });
      const connectTimer = setTimeout(() => { socket.destroy(); reject(Object.assign(new Error("connect timeout"), { connectPhase: true })); }, options.timeoutMs ?? 5000);
      socket.once("error", (error) => { clearTimeout(connectTimer); reject(Object.assign(error, { connectPhase: true })); });
      socket.once("connect", () => {
        clearTimeout(connectTimer);
        socket.removeAllListeners("error");
        const channel = new SecureChannel(socket, "initiator", { dial: options });
        channel.startInitiator();
        channel.ready.then(resolve, reject);
      });
    });
  }

  private startInitiator(): void {
    const options = this.hooks.dial!;
    const code = options.mode === "pair" ? normalizePairCode(options.code ?? "") : null;
    if (options.mode === "pair" && !code) return this.fail(new Error("bad pairing code"));
    this.handshake = new NoiseHandshake({
      role: "initiator", prologue: handshakePrologue(MODE_BYTE[options.mode]), staticPrivate: options.identity.privateKey,
      psk: code ? pairPsk(code) : undefined, ephemeralPrivate: options.ephemeralPrivate,
    });
    const first = this.handshake.writeMessage();
    this.writeRaw(encodeFrame(Buffer.concat([Buffer.from([PROTOCOL_VERSION, MODE_BYTE[options.mode]]), first]), 2));
  }

  private onData(chunk: Buffer): void {
    if (this.state === "closed") return;
    this.lastReceived = Date.now();
    this.reader.push(chunk);
    this.pump();
  }

  private pump(): void {
    try {
      for (;;) {
        if ((this.state as string) === "closed") return;
        const frame = this.reader.next();
        if (!frame) return;
        if (this.state === "handshake") {
          this.onHandshakeFrame(frame);
          // Let the owner attach its listeners (promise continuation) before the first transport frame is delivered.
          if ((this.state as string) === "open") { setImmediate(() => this.pump()); return; }
        } else {
          this.onTransportFrame(frame);
        }
      }
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error("protocol error"));
    }
  }

  private onHandshakeFrame(frame: Buffer): void {
    if (this.role === "responder") return this.responderFrame(frame);
    const options = this.hooks.dial!;
    const handshake = this.handshake!;
    handshake.readMessage(frame);
    const remote = handshake.remoteStatic!;
    if (!options.verifyRemote(remote)) throw new Error("peer not accepted");
    this.writeRaw(encodeFrame(handshake.writeMessage(), 2));
    this.open(options.mode, remote);
  }

  private responderFrame(frame: Buffer): void {
    const hooks = this.hooks.accept!;
    if (!this.handshake) {
      if (frame.length < 2 || frame[0] !== PROTOCOL_VERSION) throw new Error("unsupported version");
      const mode: ChannelMode | null = frame[1] === MODE_BYTE.session ? "session" : frame[1] === MODE_BYTE.pair ? "pair" : null;
      if (!mode) throw new Error("unknown mode");
      let psk: Buffer | undefined;
      if (mode === "pair") {
        const code = hooks.pairingCode();
        if (!code) throw new Error("pairing closed");
        psk = pairPsk(code);
      }
      this.pairMode = mode === "pair";
      this.handshake = new NoiseHandshake({ role: "responder", prologue: handshakePrologue(frame[1]), staticPrivate: hooks.identity.privateKey, psk });
      this.handshake.readMessage(frame.subarray(2));
      this.writeRaw(encodeFrame(this.handshake.writeMessage(), 2));
      return;
    }
    try {
      this.handshake.readMessage(frame);
    } catch (error) {
      if (this.pairMode) hooks.onPairFailure?.();
      throw error;
    }
    const remote = this.handshake.remoteStatic!;
    if (!this.pairMode && !hooks.isPaired(remote)) throw new Error("peer not paired");
    this.open(this.pairMode ? "pair" : "session", remote);
  }

  private pairMode = false;

  private open(mode: ChannelMode, remoteKey: Buffer): void {
    const split = this.handshake!.split();
    this.sender = split.send;
    this.receiver = split.receive;
    this.info = { mode, remoteKey, remoteId: deviceIdFromKey(remoteKey), handshakeHash: split.handshakeHash, initiator: this.role === "initiator" };
    this.handshake = null;
    this.reader.switchTo(4, MAX_TRANSPORT_FRAME);
    this.state = "open";
    this.clearTimers();
    this.lastReceived = Date.now();
    this.timers.push(setInterval(() => this.keepalive(), KEEPALIVE_MS));
    this.settle.resolve(this);
  }

  private keepalive(): void {
    if (Date.now() - this.lastReceived > IDLE_LIMIT_MS) return this.fail(new Error("idle timeout"));
    this.sendRaw({ t: "ping", n: ++this.pingCounter });
  }

  private onTransportFrame(frame: Buffer): void {
    const plaintext = this.receiver!.decryptWithAd(Buffer.alloc(0), frame);
    let json: unknown;
    try {
      json = JSON.parse(plaintext.toString("utf8"));
    } catch {
      return; // authenticated but malformed: ignore
    }
    const message = parseMessage(json);
    if (!message) return;
    if (message.t === "ping") { this.sendRaw({ t: "pong", n: message.n }); return; }
    if (message.t === "pong") return;
    this.emit("message", message);
  }

  private sendRaw(message: object): boolean {
    if (this.state !== "open") return false;
    const body = Buffer.from(JSON.stringify(message), "utf8");
    if (body.length > MAX_PLAINTEXT) return false;
    if (this.socket.writableLength > MAX_WRITE_BACKLOG) { this.fail(new Error("write backlog")); return false; }
    this.writeRaw(encodeFrame(this.sender!.encryptWithAd(Buffer.alloc(0), body), 4));
    return true;
  }

  send(message: Message): boolean {
    return this.sendRaw(message);
  }

  private writeRaw(data: Buffer): void {
    if (!this.socket.destroyed) this.socket.write(data);
  }

  private clearTimers(): void {
    for (const timer of this.timers) { clearTimeout(timer); clearInterval(timer); }
    this.timers = [];
  }

  private fail(error: Error): void {
    if (this.state === "closed") return;
    const wasOpen = this.state === "open";
    this.state = "closed";
    this.clearTimers();
    this.socket.destroy();
    if (!wasOpen) this.settle.reject(error);
    this.emit("close", error);
  }

  get isOpen(): boolean {
    return this.state === "open";
  }

  close(): void {
    this.fail(new Error("closed locally"));
  }

  /** Flushes pending writes, then closes (used after the last pairing message). */
  end(): void {
    if (this.state === "closed") return;
    this.socket.end();
    this.timers.push(setTimeout(() => this.close(), 2000));
  }

  get remoteAddress(): string | undefined {
    return this.socket.remoteAddress;
  }
}
