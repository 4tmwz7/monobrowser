// Device identity helpers, the pairing offer (QR / typed code) and the pairing secret. Pure.
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { hmacSha256 } from "./noise.js";

export const PROTOCOL_VERSION = 1;
export const SERVICE_TYPE = "monobrowser";
export const PAIR_CODE_LENGTH = 12;
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const PAIR_PSK_KEY = Buffer.from("MonoBrowser-Handoff-v1 pairing psk", "ascii");
const PAIR_CALLBACK_KEY = Buffer.from("monobrowser-pair-callback-v1", "ascii");
export const PROLOGUE_PREFIX = "MonoBrowser-Handoff-v1";

/** Device id = first 16 bytes of SHA-256(public key), lowercase hex (32 chars). Self-certifying. */
export const deviceIdFromKey = (publicKey: Uint8Array): string => createHash("sha256").update(publicKey).digest().subarray(0, 16).toString("hex");

export const isDeviceId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);

export const toBase64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

export const fromBase64Url = (text: string, expectedLength?: number): Buffer | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const bytes = Buffer.from(text, "base64url");
  if (expectedLength !== undefined && bytes.length !== expectedLength) return null;
  return bytes;
};

/** Random 60-bit pairing secret as 12 Crockford base32 characters. */
export const generatePairCode = (randomBytes: (n: number) => Uint8Array): string => {
  const bytes = randomBytes(PAIR_CODE_LENGTH);
  let out = "";
  for (let i = 0; i < PAIR_CODE_LENGTH; i += 1) out += CROCKFORD[bytes[i] & 31];
  return out;
};

/** Upper-case, drops dashes/spaces, maps O->0 and I/L->1. Returns null when it is not a valid code. */
export const normalizePairCode = (input: string): string | null => {
  const cleaned = input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (cleaned.length !== PAIR_CODE_LENGTH) return null;
  for (const char of cleaned) if (!CROCKFORD.includes(char)) return null;
  return cleaned;
};

export const formatPairCode = (code: string): string => code.replace(/(.{4})(?=.)/g, "$1-");

export const pairPsk = (code: string): Buffer => hmacSha256(PAIR_PSK_KEY, Buffer.from(code, "ascii"));

/**
 * Public tag a device advertises (mDNS TXT `cb`) while it waits for the other side to dial it back during pairing:
 * lowercase hex of the first 8 bytes of HMAC-SHA256("monobrowser-pair-callback-v1", NORMALIZED code). Reveals nothing usable
 * about the code; only a device that knows the code can recognise the tag. 16 hex chars.
 */
export const callbackTag = (code: string): string => hmacSha256(PAIR_CALLBACK_KEY, Buffer.from(code, "ascii")).subarray(0, 8).toString("hex");

export const isCallbackTag = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{16}$/.test(value);

export const handshakePrologue = (mode: number): Buffer => Buffer.concat([Buffer.from(PROLOGUE_PREFIX, "ascii"), Buffer.from([mode])]);

/** 6-digit short authentication string both sides show after a pairing handshake. */
export const shortAuthString = (handshakeHash: Uint8Array): string => {
  const value = Buffer.from(handshakeHash).readUInt32BE(0) % 1_000_000;
  const text = value.toString().padStart(6, "0");
  return `${text.slice(0, 3)} ${text.slice(3)}`;
};

export type PairingOffer = {
  id: string;
  name: string;
  key: Buffer;
  code: string;
  port: number;
  addrs: string[];
};

const MAX_ADDRS = 4;

export const sanitizeName = (value: unknown, fallback = "Device"): string => {
  if (typeof value !== "string") return fallback;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 48);
  return text || fallback;
};

export const isUsableAddress = (value: string): boolean => {
  const kind = isIP(value);
  if (kind === 0) return false;
  if (kind === 4) return !/^(0\.|127\.|22[4-9]\.|23\d\.|24\d\.|25[0-5]\.)/.test(value);
  const lower = value.toLowerCase();
  return !(lower === "::" || lower === "::1" || lower.startsWith("fe80") || lower.startsWith("ff"));
};

export const encodePairingUri = (offer: PairingOffer): string => {
  const params = new URLSearchParams();
  params.set("v", String(PROTOCOL_VERSION));
  params.set("id", offer.id);
  params.set("n", sanitizeName(offer.name));
  params.set("k", toBase64Url(offer.key));
  params.set("s", offer.code);
  params.set("p", String(offer.port));
  params.set("a", offer.addrs.filter(isUsableAddress).slice(0, MAX_ADDRS).join(","));
  return `monobrowser://pair?${params.toString()}`;
};

export const parsePairingUri = (text: string): PairingOffer | null => {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "monobrowser:" || url.hostname !== "pair") return null;
  const params = url.searchParams;
  if (params.get("v") !== String(PROTOCOL_VERSION)) return null;
  const key = fromBase64Url(params.get("k") ?? "", 32);
  const code = normalizePairCode(params.get("s") ?? "");
  const id = params.get("id") ?? "";
  const port = Number(params.get("p"));
  if (!key || !code || !isDeviceId(id) || deviceIdFromKey(key) !== id) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const addrs = (params.get("a") ?? "").split(",").filter((item) => item && isUsableAddress(item)).slice(0, MAX_ADDRS);
  return { id, name: sanitizeName(params.get("n")), key, code, port, addrs };
};
