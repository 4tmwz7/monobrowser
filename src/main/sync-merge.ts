// Port of the Android SyncMerge.kt: envelope codec, three-way merge of one collection and rebase. Pure.
// Maps everywhere (insertion ordered like Kotlin's LinkedHashMap, safe for keys such as "__proto__").

export const SYNC_FORMAT = "monobrowser-sync";
/** Long: a device that comes back after its deletions were dropped would write the deleted items back. */
export const TOMBSTONE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
/** From this many deletions on, and only when they are at least half of what was synced, a sync asks first. */
export const MASS_DELETION_MIN = 10;

/** One synced value; v === null is a deletion (tombstone), t when it was last changed (epoch ms). */
export type SyncEntry = { v: string | null; t: number };
export type SyncCollections = Map<string, Map<string, SyncEntry>>;
export type SyncFile = { format: string; version: number; updatedAt: number; updatedBy: string; collections: SyncCollections };
export type SyncBase = Map<string, Map<string, string>>;

export const emptySyncFile = (): SyncFile => ({ format: SYNC_FORMAT, version: 1, updatedAt: 0, updatedBy: "", collections: new Map() });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);
// Object.fromEntries defines own properties, so "__proto__" stays an ordinary key.
const plain = <T, R>(map: Map<string, T>, value: (item: T) => R): Record<string, R> =>
  Object.fromEntries([...map].map(([key, item]) => [key, value(item)]));

export const encodeSync = (file: SyncFile): string => JSON.stringify({
  format: file.format,
  version: file.version,
  updatedAt: file.updatedAt,
  updatedBy: file.updatedBy,
  collections: plain(file.collections, (entries) => plain(entries, (entry) => ({ v: entry.v, t: entry.t }))),
});

const parseSync = (text: string): SyncFile | null => {
  if (!text.trim()) return emptySyncFile();
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return null; }
  if (!isObject(raw)) return null;
  const file = emptySyncFile();
  const { format = file.format, version = 1, updatedAt = 0, updatedBy = "", collections = {} } = raw;
  if (format !== SYNC_FORMAT || !isInt(version) || !isInt(updatedAt) || typeof updatedBy !== "string" || !isObject(collections)) return null;
  for (const [name, entries] of Object.entries(collections)) {
    if (!isObject(entries)) return null;
    const out = new Map<string, SyncEntry>();
    for (const [key, entry] of Object.entries(entries)) {
      if (!isObject(entry)) return null;
      const { v = null, t = 0 } = entry;
      if ((v !== null && typeof v !== "string") || !isInt(t)) return null;
      out.set(key, { v, t });
    }
    file.collections.set(name, out);
  }
  return { ...file, version, updatedAt, updatedBy };
};

/**
 * An empty (new) file is an empty sync; anything that is not a MonoBrowser sync file is null. `unfinished` is what this
 * device was writing when it was last interrupted: a file left empty or cut short is read from that copy instead.
 */
export const decodeSync = (text: string, unfinished: string | null = null): SyncFile | null => {
  const own = parseSync(text);
  if (unfinished === null) return own;
  return own === null || !text.trim() ? parseSync(unfinished) ?? own : own;
};

export const encodeBase = (base: SyncBase): string =>
  JSON.stringify({ collections: plain(base, (values) => plain(values, (value) => value)) });

/** The state after the last sync; null = the text is damaged. */
export const decodeBase = (text: string): SyncBase | null => {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isObject(raw)) return null;
  const collections = raw.collections ?? {};
  if (!isObject(collections)) return null;
  const base: SyncBase = new Map();
  for (const [name, values] of Object.entries(collections)) {
    if (!isObject(values)) return null;
    const out = new Map<string, string>();
    for (const [key, value] of Object.entries(values)) {
      if (typeof value !== "string") return null;
      out.set(key, value);
    }
    base.set(name, out);
  }
  return base;
};

export const sameMap = <T>(a: Map<string, T>, b: Map<string, T>, same: (x: T, y: T) => boolean = (x, y) => x === y): boolean => {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (!b.has(key) || !same(value, b.get(key) as T)) return false;
  return true;
};

export type MergeResult = {
  /** The merged collection for this device (also the next base). */
  local: Map<string, string>;
  remote: Map<string, SyncEntry>;
  localChanged: boolean;
  remoteChanged: boolean;
  /** Keys this device deletes from the file (values other devices still have). */
  deletions: number;
};

export type MergeOptions = {
  tombstoneTtlMs?: number;
  /** Where the other device's text goes when both sides changed a key; must give the same key for the same text. */
  conflictKey?: (key: string, value: string) => string;
};

/**
 * base = what both sides agreed on at the last sync, local = this device now, remote = the file now. A key changed here
 * since the last sync goes out (stamped now); otherwise the file's value comes in. An edit made elsewhere beats a
 * deletion here. What this device has and the file lacks is written back.
 */
export const merge = (
  base: Map<string, string>,
  local: Map<string, string>,
  remote: Map<string, SyncEntry>,
  now: number,
  { tombstoneTtlMs = TOMBSTONE_TTL_MS, conflictKey }: MergeOptions = {},
): MergeResult => {
  const outLocal = new Map<string, string>();
  const outRemote = new Map<string, SyncEntry>();
  const copies = new Map<string, string>();
  let deletions = 0;
  const keys = new Set<string>([...local.keys(), ...remote.keys(), ...base.keys()]);
  for (const key of keys) {
    const b = base.get(key) ?? null;
    const l = local.get(key) ?? null;
    const r = remote.get(key);
    if (r && l === r.v) {
      // Both sides already say the same (also: written by a sync that did not finish here).
      if (l !== null) outLocal.set(key, l);
      outRemote.set(key, r);
    } else if (l === null && b !== null && r && r.v !== null && r.v !== b) {
      // Deleted here, edited elsewhere since the last sync: the edit stays.
      outLocal.set(key, r.v);
      outRemote.set(key, r);
    } else if (l !== b) {
      // Changed on this device since the last sync (added, edited or deleted): this device's version goes out.
      if (l !== null) outLocal.set(key, l);
      outRemote.set(key, { v: l, t: now });
      if (l === null && r && r.v !== null) deletions++;
      if (conflictKey && l !== null && r && r.v !== null && r.v !== b) copies.set(conflictKey(key, r.v), r.v);
    } else if (r) {
      // Unchanged here and the file knows the key: the file's version wins (it may be newer or a deletion).
      if (r.v !== null) outLocal.set(key, r.v);
      outRemote.set(key, r);
    } else if (l !== null) {
      // Unchanged here, unknown to the file (new or reset file): keep it and write it back.
      outLocal.set(key, l);
      outRemote.set(key, { v: l, t: now });
    }
  }
  for (const [key, value] of copies) {
    if (!keys.has(key)) {
      outLocal.set(key, value);
      outRemote.set(key, { v: value, t: now });
    }
  }
  // Old deletions have reached every device by now.
  for (const [key, entry] of outRemote) if (entry.v === null && now - entry.t > tombstoneTtlMs) outRemote.delete(key);
  return {
    local: outLocal,
    remote: outRemote,
    localChanged: !sameMap(outLocal, local),
    remoteChanged: !sameMap(outRemote, remote, (x, y) => x.v === y.v && x.t === y.t),
    deletions,
  };
};

/** Deleting this many of `synced` keys at once is more likely lost data than a decision: ask before it spreads. */
export const isMassDeletion = (deletions: number, synced: number): boolean => deletions >= MASS_DELETION_MIN && deletions * 2 >= synced;

export type Rebased = {
  values: Map<string, string>;
  /** Keys edited here while the sync ran whose incoming change was left out: the next sync decides about them. */
  skipped: Set<string>;
};

/** Applies what the merge changed (seen -> merged) to current, leaving alone every key edited since seen. */
export const rebase = (seen: Map<string, string>, merged: Map<string, string>, current: Map<string, string>): Rebased => {
  if (sameMap(current, seen)) return { values: merged, skipped: new Set() };
  const values = new Map<string, string>();
  const skipped = new Set<string>();
  for (const key of new Set<string>([...current.keys(), ...merged.keys(), ...seen.keys()])) {
    const now = current.get(key);
    const wanted = merged.get(key);
    let value = wanted;
    if (now !== seen.get(key)) {
      if (wanted !== seen.get(key) && wanted !== now) skipped.add(key);
      value = now;
    }
    if (value !== undefined) values.set(key, value);
  }
  return { values, skipped };
};
