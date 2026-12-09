// Length-prefixed framing. Handshake frames: u16 big-endian length; transport frames: u32 big-endian length.
// Pure. The reader hands out one frame at a time so the caller can switch from handshake to transport framing.

export const MAX_HANDSHAKE_FRAME = 1024;
export const MAX_PLAINTEXT = 1024 * 1024;
export const MAX_TRANSPORT_FRAME = MAX_PLAINTEXT + 16;

export const encodeFrame = (body: Uint8Array, prefix: 2 | 4): Buffer => {
  const out = Buffer.alloc(prefix + body.length);
  if (prefix === 2) {
    if (body.length > 0xffff) throw new Error("frame too large");
    out.writeUInt16BE(body.length, 0);
  } else {
    out.writeUInt32BE(body.length, 0);
  }
  out.set(body, prefix);
  return out;
};

export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0);
  constructor(private prefix: 2 | 4, private max: number) {}

  switchTo(prefix: 2 | 4, max: number): void {
    this.prefix = prefix;
    this.max = max;
  }

  push(chunk: Uint8Array): void {
    this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, chunk]);
  }

  /** Returns the next complete frame, null when more bytes are needed; throws on an oversize/zero-length frame. */
  next(): Buffer | null {
    if (this.buffer.length < this.prefix) return null;
    const length = this.prefix === 2 ? this.buffer.readUInt16BE(0) : this.buffer.readUInt32BE(0);
    if (length === 0 || length > this.max) throw new Error("bad frame length");
    if (this.buffer.length < this.prefix + length) return null;
    const frame = Buffer.from(this.buffer.subarray(this.prefix, this.prefix + length));
    this.buffer = this.buffer.subarray(this.prefix + length);
    return frame;
  }
}
