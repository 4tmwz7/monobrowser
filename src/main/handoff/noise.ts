// Noise_XX_25519_AESGCM_SHA256 and Noise_XXpsk3_25519_AESGCM_SHA256 (Noise framework rev. 34) on top of node:crypto.
// Pure, synchronous, no I/O. The Kotlin twin is handoff/Noise.kt; both are tested against docs/handoff-test-vectors.json.
import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, randomBytes } from "node:crypto";

export const DH_LEN = 32;
export const TAG_LEN = 16;
const PKCS8_X25519_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI_X25519_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

export const sha256 = (...parts: Uint8Array[]): Buffer => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

export const hmacSha256 = (key: Uint8Array, ...parts: Uint8Array[]): Buffer => {
  const hmac = createHmac("sha256", key);
  for (const part of parts) hmac.update(part);
  return hmac.digest();
};

/** Noise HKDF: up to three 32-byte outputs. */
export const noiseHkdf = (chainingKey: Uint8Array, input: Uint8Array, outputs: 2 | 3): Buffer[] => {
  const temp = hmacSha256(chainingKey, input);
  const out1 = hmacSha256(temp, Buffer.from([1]));
  const out2 = hmacSha256(temp, out1, Buffer.from([2]));
  if (outputs === 2) return [out1, out2];
  return [out1, out2, hmacSha256(temp, out2, Buffer.from([3]))];
};

export const generatePrivateKey = (): Buffer => randomBytes(32);

export const x25519PublicKey = (privateKey: Uint8Array): Buffer => {
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_X25519_PREFIX, privateKey]), format: "der", type: "pkcs8" });
  const der = createPublicKey(key).export({ format: "der", type: "spki" });
  return Buffer.from(der.subarray(der.length - DH_LEN));
};

export const x25519 = (privateKey: Uint8Array, publicKey: Uint8Array): Buffer => {
  if (publicKey.length !== DH_LEN) throw new Error("bad public key length");
  const shared = diffieHellman({
    privateKey: createPrivateKey({ key: Buffer.concat([PKCS8_X25519_PREFIX, privateKey]), format: "der", type: "pkcs8" }),
    publicKey: createPublicKey({ key: Buffer.concat([SPKI_X25519_PREFIX, publicKey]), format: "der", type: "spki" }),
  });
  // A low-order peer key yields the all-zero secret; never accept it.
  if (shared.every((byte) => byte === 0)) throw new Error("degenerate DH output");
  return shared;
};

const aesNonce = (counter: number): Buffer => {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(counter), 4);
  return nonce;
};

/** Noise CipherState (AESGCM: nonce = 4 zero bytes || 64-bit big-endian counter). */
export class CipherState {
  private n = 0;
  constructor(private key: Buffer | null = null) {}

  hasKey(): boolean {
    return this.key !== null;
  }

  setKey(key: Buffer): void {
    this.key = key;
    this.n = 0;
  }

  encryptWithAd(ad: Uint8Array, plaintext: Uint8Array): Buffer {
    if (!this.key) return Buffer.from(plaintext);
    const cipher = createCipheriv("aes-256-gcm", this.key, aesNonce(this.n), { authTagLength: TAG_LEN });
    cipher.setAAD(ad);
    const out = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    this.n += 1;
    return out;
  }

  /** Throws when authentication fails; the counter only advances on success. */
  decryptWithAd(ad: Uint8Array, ciphertext: Uint8Array): Buffer {
    if (!this.key) return Buffer.from(ciphertext);
    if (ciphertext.length < TAG_LEN) throw new Error("ciphertext too short");
    const decipher = createDecipheriv("aes-256-gcm", this.key, aesNonce(this.n), { authTagLength: TAG_LEN });
    decipher.setAAD(ad);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - TAG_LEN));
    const out = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - TAG_LEN)), decipher.final()]);
    this.n += 1;
    return out;
  }
}

export type NoiseRole = "initiator" | "responder";

export type NoiseOptions = {
  role: NoiseRole;
  prologue: Uint8Array;
  staticPrivate: Uint8Array;
  /** 32-byte pre-shared key: selects Noise_XXpsk3 instead of Noise_XX. */
  psk?: Uint8Array;
  /** Test hook only: fixed ephemeral private key. */
  ephemeralPrivate?: Uint8Array;
};

export type SplitResult = { send: CipherState; receive: CipherState; handshakeHash: Buffer };

export class NoiseHandshake {
  private readonly role: NoiseRole;
  private readonly psk: Buffer | null;
  private h: Buffer;
  private ck: Buffer;
  private readonly cipher = new CipherState();
  private readonly s: { privateKey: Buffer; publicKey: Buffer };
  private e: { privateKey: Buffer; publicKey: Buffer } | null = null;
  private re: Buffer | null = null;
  private rs: Buffer | null = null;
  private step = 0;
  private readonly fixedEphemeral: Buffer | null;

  constructor(options: NoiseOptions) {
    this.role = options.role;
    this.psk = options.psk ? Buffer.from(options.psk) : null;
    if (this.psk && this.psk.length !== 32) throw new Error("psk must be 32 bytes");
    const name = Buffer.from(this.psk ? "Noise_XXpsk3_25519_AESGCM_SHA256" : "Noise_XX_25519_AESGCM_SHA256", "ascii");
    this.h = name.length <= 32 ? Buffer.concat([name, Buffer.alloc(32 - name.length)]) : sha256(name);
    this.ck = this.h;
    this.mixHash(options.prologue);
    const privateKey = Buffer.from(options.staticPrivate);
    this.s = { privateKey, publicKey: x25519PublicKey(privateKey) };
    this.fixedEphemeral = options.ephemeralPrivate ? Buffer.from(options.ephemeralPrivate) : null;
  }

  get remoteStatic(): Buffer | null {
    return this.rs;
  }

  get finished(): boolean {
    return this.step === 3;
  }

  private mixHash(data: Uint8Array): void {
    this.h = sha256(this.h, data);
  }

  private mixKey(input: Uint8Array): void {
    const [ck, k] = noiseHkdf(this.ck, input, 2);
    this.ck = ck;
    this.cipher.setKey(k);
  }

  private mixKeyAndHash(input: Uint8Array): void {
    const [ck, tempH, tempK] = noiseHkdf(this.ck, input, 3);
    this.ck = ck;
    this.mixHash(tempH);
    this.cipher.setKey(tempK);
  }

  private encryptAndHash(plaintext: Uint8Array): Buffer {
    const out = this.cipher.encryptWithAd(this.h, plaintext);
    this.mixHash(out);
    return out;
  }

  private decryptAndHash(ciphertext: Uint8Array): Buffer {
    const out = this.cipher.decryptWithAd(this.h, ciphertext);
    this.mixHash(ciphertext);
    return out;
  }

  private writeE(): Buffer {
    const privateKey = this.fixedEphemeral ?? generatePrivateKey();
    this.e = { privateKey, publicKey: x25519PublicKey(privateKey) };
    this.mixHash(this.e.publicKey);
    if (this.psk) this.mixKey(this.e.publicKey);
    return this.e.publicKey;
  }

  private readE(message: Uint8Array, offset: number): number {
    if (message.length < offset + DH_LEN) throw new Error("handshake message too short");
    this.re = Buffer.from(message.subarray(offset, offset + DH_LEN));
    this.mixHash(this.re);
    if (this.psk) this.mixKey(this.re);
    return offset + DH_LEN;
  }

  private readS(message: Uint8Array, offset: number): number {
    const length = DH_LEN + TAG_LEN;
    if (message.length < offset + length) throw new Error("handshake message too short");
    this.rs = this.decryptAndHash(message.subarray(offset, offset + length));
    return offset + length;
  }

  private ee(): void { this.mixKey(x25519(this.e!.privateKey, this.re!)); }

  writeMessage(payload: Uint8Array = Buffer.alloc(0)): Buffer {
    const parts: Buffer[] = [];
    const initiator = this.role === "initiator";
    if (this.step === 0 && initiator) {
      parts.push(this.writeE());
    } else if (this.step === 1 && !initiator) {
      parts.push(this.writeE());
      this.ee();
      parts.push(this.encryptAndHash(this.s.publicKey));
      this.mixKey(x25519(this.s.privateKey, this.re!)); // es (responder side: s, re)
    } else if (this.step === 2 && initiator) {
      parts.push(this.encryptAndHash(this.s.publicKey));
      this.mixKey(x25519(this.s.privateKey, this.re!)); // se (initiator side: s, re)
      if (this.psk) this.mixKeyAndHash(this.psk);
    } else {
      throw new Error("not this side's turn to write");
    }
    parts.push(this.encryptAndHash(payload));
    this.step += 1;
    return Buffer.concat(parts);
  }

  readMessage(message: Uint8Array): Buffer {
    const initiator = this.role === "initiator";
    let offset = 0;
    if (this.step === 0 && !initiator) {
      offset = this.readE(message, 0);
    } else if (this.step === 1 && initiator) {
      offset = this.readE(message, 0);
      this.ee();
      offset = this.readS(message, offset);
      this.mixKey(x25519(this.e!.privateKey, this.rs!)); // es (initiator side: e, rs)
    } else if (this.step === 2 && !initiator) {
      offset = this.readS(message, 0);
      this.mixKey(x25519(this.e!.privateKey, this.rs!)); // se (responder side: e, rs)
      if (this.psk) this.mixKeyAndHash(this.psk);
    } else {
      throw new Error("not this side's turn to read");
    }
    const payload = this.decryptAndHash(message.subarray(offset));
    this.step += 1;
    return payload;
  }

  split(): SplitResult {
    if (!this.finished) throw new Error("handshake not finished");
    const [k1, k2] = noiseHkdf(this.ck, Buffer.alloc(0), 2);
    const first = new CipherState(k1);
    const second = new CipherState(k2);
    return this.role === "initiator"
      ? { send: first, receive: second, handshakeHash: this.h }
      : { send: second, receive: first, handshakeHash: this.h };
  }
}
