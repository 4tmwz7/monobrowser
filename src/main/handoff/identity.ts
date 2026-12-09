// Device identity: a long-term X25519 key pair. The device id is derived from the public key (see pairing.ts).
import type { Identity } from "./channel.js";
import { generatePrivateKey, x25519PublicKey } from "./noise.js";
import { deviceIdFromKey, fromBase64Url, toBase64Url } from "./pairing.js";

export const createIdentity = (): Identity => {
  const privateKey = generatePrivateKey();
  const publicKey = x25519PublicKey(privateKey);
  return { privateKey, publicKey, id: deviceIdFromKey(publicKey) };
};

export const identityFromPrivateKey = (privateKey: Buffer): Identity => {
  const publicKey = x25519PublicKey(privateKey);
  return { privateKey, publicKey, id: deviceIdFromKey(publicKey) };
};

/** Serialized form (before optional OS-level encryption): { v: 1, privateKey: base64url }. */
export const serializeIdentity = (identity: Identity): string => JSON.stringify({ v: 1, privateKey: toBase64Url(identity.privateKey) });

export const parseIdentity = (text: string): Identity | null => {
  try {
    const data = JSON.parse(text) as { v?: unknown; privateKey?: unknown };
    if (data.v !== 1 || typeof data.privateKey !== "string") return null;
    const key = fromBase64Url(data.privateKey, 32);
    return key ? identityFromPrivateKey(key) : null;
  } catch {
    return null;
  }
};
