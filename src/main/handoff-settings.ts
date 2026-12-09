// Persisted state of the handoff feature: settings, the paired-device list and the identity file. Pure (no Electron):
// the runtime reads/writes the files, these functions validate what comes out of them.
import type { Identity } from "./handoff/channel.js";
import { parseIdentity, serializeIdentity } from "./handoff/identity.js";
import type { PairedDevice } from "./handoff/manager.js";
import { fromBase64Url, isDeviceId, isUsableAddress, sanitizeName } from "./handoff/pairing.js";

export type HandoffSettings = { enabled: boolean; deviceName: string; port: number };

export const MAX_PAIRED_DEVICES = 32;

export const defaultHandoffSettings = (hostname: string): HandoffSettings => ({ enabled: false, deviceName: sanitizeName(hostname, "MonoBrowser"), port: 0 });

export const normalizeHandoffSettings = (value: unknown, hostname: string): HandoffSettings => {
  const defaults = defaultHandoffSettings(hostname);
  if (typeof value !== "object" || value === null) return defaults;
  const raw = value as Record<string, unknown>;
  const port = typeof raw.port === "number" && Number.isInteger(raw.port) && raw.port >= 0 && raw.port <= 65535 ? raw.port : 0;
  return { enabled: raw.enabled === true, deviceName: sanitizeName(raw.deviceName, defaults.deviceName), port };
};

/** Validates devices.json: drops malformed entries and duplicates, keeps at most MAX_PAIRED_DEVICES. */
export const normalizeDevices = (value: unknown): PairedDevice[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: PairedDevice[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const raw = item as Record<string, unknown>;
    if (!isDeviceId(raw.id) || seen.has(raw.id) || typeof raw.key !== "string" || fromBase64Url(raw.key, 32) === null) continue;
    seen.add(raw.id);
    const addrs = Array.isArray(raw.addrs) ? raw.addrs.filter((addr): addr is string => typeof addr === "string" && isUsableAddress(addr)).slice(0, 4) : [];
    const port = typeof raw.port === "number" && Number.isInteger(raw.port) && raw.port >= 1 && raw.port <= 65535 ? raw.port : null;
    const finiteTime = (time: unknown): number | null => (typeof time === "number" && Number.isFinite(time) && time >= 0 ? time : null);
    out.push({
      id: raw.id, key: raw.key, name: sanitizeName(raw.name), addrs, port,
      pairedAt: finiteTime(raw.pairedAt) ?? 0, lastSeen: finiteTime(raw.lastSeen),
    });
    if (out.length >= MAX_PAIRED_DEVICES) break;
  }
  return out;
};

/** OS-level secret wrapper (Electron safeStorage); null when it is not available. */
export type SecretCipher = { encrypt: (plain: string) => Buffer; decrypt: (data: Buffer) => string };

/** identity.json: { v: 1, enc: "safeStorage" | "plain", data }. "plain" is only written when no OS keyring exists. */
export const encodeIdentityFile = (identity: Identity, cipher: SecretCipher | null): string => {
  const plain = serializeIdentity(identity);
  return JSON.stringify(cipher
    ? { v: 1, enc: "safeStorage", data: cipher.encrypt(plain).toString("base64") }
    : { v: 1, enc: "plain", data: plain });
};

export const decodeIdentityFile = (text: string, cipher: SecretCipher | null): Identity | null => {
  try {
    const file = JSON.parse(text) as { v?: unknown; enc?: unknown; data?: unknown };
    if (file.v !== 1 || typeof file.data !== "string") return null;
    if (file.enc === "plain") return parseIdentity(file.data);
    if (file.enc === "safeStorage" && cipher) return parseIdentity(cipher.decrypt(Buffer.from(file.data, "base64")));
    return null;
  } catch {
    return null;
  }
};

/** Whether the file on disk is stored unencrypted (reported in the UI/README). */
export const identityFileIsPlain = (text: string): boolean => {
  try {
    return (JSON.parse(text) as { enc?: unknown }).enc === "plain";
  } catch {
    return false;
  }
};
