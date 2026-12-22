// Sync through a file the user keeps in any cloud folder: port of the Android SyncManager.kt on the file system. Each
// sync reads the file, merges every source three-way with the state of the last sync, applies what came in and writes
// the file back when something went out. Electron is only required lazily (dialogs, window focus).
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FeatureHost } from "./feature-host.js";
import {
  decodeBase, decodeSync, emptySyncFile, encodeBase, encodeSync, isMassDeletion, merge, type MergeResult, type SyncBase,
} from "./sync-merge.js";

/** One kind of synced data: read this device's collection, take the merged one back. */
export interface SyncSource {
  name: string;
  /** Throws when the data cannot be read: missing keys would count as deleted. */
  read(): Promise<Map<string, string>> | Map<string, string>;
  /** Applies what changed from `seen` to `merged`; anything edited since `seen` stays. Returns the keys left out. */
  apply(seen: Map<string, string>, merged: Map<string, string>): Promise<Set<string>> | Set<string>;
  /** This device lost `key` to a damaged file: it then counts as never synced. */
  lost?(key: string): boolean;
  recovered?(): void;
  /** Where the other version of a value edited on two devices is kept (absent: this device's version wins). */
  conflictKey?(key: string, value: string): string;
}

export type MassDeletion = "ask" | "delete" | "restore";
export type SyncError = "missing" | "no-access" | "not-a-sync-file" | "too-large" | "io" | "mass-deletion";
export type SyncState = {
  enabled: boolean;
  filePath: string;
  running: boolean;
  lastSyncAt: number;
  error: SyncError | null;
  /** Device that wrote the file last. */
  lastWriter: string;
  /** With "mass-deletion": how many items would be deleted from the sync file. */
  heldDeletions: number;
};

export const MAX_SYNC_BYTES = 50 * 1024 * 1024;
export const DEFAULT_FILE_NAME = "monobrowser-sync.json";
const SETTINGS = "sync-settings.json";
const BASE = "sync-base.json";
const OUT = "sync-out.json";
/** How often a sync starts over because another device wrote the file meanwhile. */
const MAX_ATTEMPTS = 3;
const START_DELAY_MS = 4000;
const DIRTY_DELAY_MS = 5000;
const FOCUS_GAP_MS = 30_000;
const INTERVAL_MS = 5 * 60_000;
const POLL_MS = 15_000;
const SHUTDOWN_WAIT_MS = 4000;

export type SyncRuntimeOptions = { now?: () => number; deviceName?: string };

class SyncFailure extends Error {
  constructor(readonly code: SyncError, readonly held = 0) { super(code); }
}

const errorCode = (error: unknown): SyncError => {
  if (error instanceof SyncFailure) return error.code;
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOENT") return "missing";
  return code === "EACCES" || code === "EPERM" || code === "EROFS" ? "no-access" : "io";
};

/** Whole file, at most 50 MB. */
const readLimited = async (file: string): Promise<string> => {
  const stats = await fs.stat(file);
  if (!stats.isFile()) throw new SyncFailure("not-a-sync-file");
  if (stats.size > MAX_SYNC_BYTES) throw new SyncFailure("too-large");
  return fs.readFile(file, "utf8");
};

/** Temporary file in the same folder + rename; some cloud folders refuse that, then in place. */
const writeText = async (file: string, text: string): Promise<void> => {
  const target = await fs.realpath(file).catch(() => file);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    const handle = await fs.open(temporary, "wx");
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync().catch(() => undefined);
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, target);
  } catch {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    await fs.writeFile(target, text, "utf8");
  }
};

export const createSyncRuntime = (host: FeatureHost, sources: SyncSource[], options: SyncRuntimeOptions = {}) => {
  const now = options.now ?? Date.now;
  const deviceName = (options.deviceName ?? os.hostname()).slice(0, 60);
  let state: SyncState = { enabled: false, filePath: "", running: false, lastSyncAt: 0, error: null, lastWriter: "", heldDeletions: 0 };
  let dirty = false;
  let lastAttemptAt = 0;
  /** mtime + size of the sync file after the last sync: another writer changes it. */
  let seenStamp = "";
  let queue: Promise<unknown> = Promise.resolve();
  let dirtyTimer: NodeJS.Timeout | undefined;
  let startTimer: NodeJS.Timeout | undefined;
  let intervalTimer: NodeJS.Timeout | undefined;
  let pollTimer: NodeJS.Timeout | undefined;
  let removeFocus: (() => void) | undefined;

  const publish = (patch: Partial<SyncState>): void => {
    state = { ...state, ...patch };
    host.pushToPage("settings", "sync:state", state);
  };

  /** A damaged local file is moved aside, never overwritten. */
  const readOwn = async <T>(name: string, parse: (text: string) => T | null): Promise<T | null> => {
    const file = host.dataPath(name);
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const value = parse(text);
    if (value === null) await fs.rename(file, `${file}.damaged-${Date.now()}`);
    return value;
  };

  const stamp = async (file: string): Promise<string> => {
    const stats = await fs.stat(file).catch(() => null);
    return stats ? `${stats.mtimeMs}:${stats.size}` : "";
  };

  const writeRemote = async (file: string, text: string): Promise<void> => {
    if (Buffer.byteLength(text) > MAX_SYNC_BYTES) throw new SyncFailure("too-large");
    const out = host.dataPath(OUT);
    await writeText(out, text);
    await writeText(file, text);
    await fs.rm(out, { force: true });
  };

  /** Returns who wrote the file last (this device when it wrote). */
  const syncOnce = async (file: string, mode: MassDeletion): Promise<string> => {
    const storedBase = await readOwn(BASE, decodeBase);
    const base: SyncBase = storedBase ?? new Map();
    let text = await readLimited(file);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      // The last write may have been cut short (the process ended while the file was being replaced).
      const unfinished = await fs.readFile(host.dataPath(OUT), "utf8").catch(() => null);
      const remote = decodeSync(text, unfinished);
      if (!remote) throw new SyncFailure("not-a-sync-file");
      const time = now();
      const merges: { source: SyncSource; seen: Map<string, string>; result: MergeResult }[] = [];
      for (const source of sources) {
        const seen = await source.read();
        let known = [...(base.get(source.name) ?? [])].filter(([key]) => seen.has(key) || !source.lost?.(key));
        if (mode === "restore") known = known.filter(([key]) => seen.has(key));
        const result = merge(new Map(known), seen, remote.collections.get(source.name) ?? new Map(), time, {
          conflictKey: source.conflictKey?.bind(source),
        });
        if (mode === "ask" && isMassDeletion(result.deletions, known.length)) throw new SyncFailure("mass-deletion", result.deletions);
        merges.push({ source, seen, result });
      }
      let writer = remote.updatedBy;
      if (unfinished !== null || merges.some((m) => m.result.remoteChanged)) {
        // Another device may have written meanwhile: its changes must not be overwritten unseen.
        const latest = await readLimited(file);
        if (latest !== text && attempt < MAX_ATTEMPTS - 1) {
          text = latest;
          continue;
        }
        writer = deviceName;
        // Collections nobody here knows (the phone's "pinned") stay as they are.
        const collections = new Map(remote.collections);
        for (const m of merges) collections.set(m.source.name, m.result.remote);
        await writeRemote(file, encodeSync({ ...emptySyncFile(), updatedAt: time, updatedBy: writer, collections }));
      }
      const newBase: SyncBase = new Map(base);
      for (const { source, seen, result } of merges) {
        const skipped = result.localChanged ? await source.apply(seen, result.local) : new Set<string>();
        // A key edited here meanwhile keeps its old base: the next sync then sees both changes.
        const next = new Map([...result.local].filter(([key]) => !skipped.has(key)));
        for (const [key, value] of base.get(source.name) ?? []) if (skipped.has(key)) next.set(key, value);
        newBase.set(source.name, next);
      }
      const encoded = encodeBase(newBase);
      if (!storedBase || encoded !== encodeBase(base)) await writeText(host.dataPath(BASE), encoded);
      for (const source of sources) source.recovered?.();
      return writer;
    }
    throw new SyncFailure("io"); // the file keeps changing
  };

  /** One sync at a time, and never while the file is being switched. */
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const syncNow = (mode: MassDeletion = "ask"): Promise<SyncState> => exclusive(async () => {
    const file = state.filePath;
    if (!file) return state;
    publish({ running: true });
    lastAttemptAt = now();
    dirty = false; // an edit made from here on is for the next sync
    try {
      const writer = await syncOnce(file, mode);
      publish({ running: false, lastSyncAt: now(), error: null, lastWriter: writer, heldDeletions: 0 });
    } catch (error) {
      dirty = true;
      publish({ running: false, error: errorCode(error), heldDeletions: error instanceof SyncFailure ? error.held : 0 });
    }
    seenStamp = await stamp(file);
    return state;
  });

  const markDirty = (): void => {
    if (!state.filePath) return;
    dirty = true;
    clearTimeout(dirtyTimer);
    dirtyTimer = setTimeout(() => void syncNow(), DIRTY_DELAY_MS);
  };

  const poll = async (): Promise<void> => {
    const file = state.filePath;
    if (!file || state.running) return;
    if (await stamp(file) !== seenStamp) await syncNow();
  };

  const onFocus = (): void => {
    if (state.filePath && now() - lastAttemptAt >= FOCUS_GAP_MS) void syncNow();
  };

  /** Switches the file (empty = off). The first sync with another file unites both sides. */
  const adopt = (filePath: string): Promise<void> => exclusive(async () => {
    await fs.rm(host.dataPath(BASE), { force: true });
    await fs.rm(host.dataPath(OUT), { force: true });
    await host.writeJson(host.dataPath(SETTINGS), { filePath });
    clearTimeout(dirtyTimer);
    dirty = false;
    seenStamp = "";
    publish({ enabled: filePath !== "", filePath, running: false, lastSyncAt: 0, error: null, lastWriter: "", heldDeletions: 0 });
  });

  const chooseFile = async (mode: "open" | "create"): Promise<SyncState> => {
    const { dialog } = require("electron") as typeof import("electron");
    const window = host.window();
    if (!window) return state;
    const pl = host.language() === "pl";
    const filters = [{ name: pl ? "Plik synchronizacji (JSON)" : "Sync file (JSON)", extensions: ["json"] }];
    let chosen: string | undefined;
    if (mode === "open") {
      const result = await dialog.showOpenDialog(window, { title: pl ? "Wybierz plik synchronizacji" : "Choose the sync file", properties: ["openFile"], filters });
      chosen = result.canceled ? undefined : result.filePaths[0];
    } else {
      const result = await dialog.showSaveDialog(window, { title: pl ? "Nowy plik synchronizacji" : "New sync file", defaultPath: DEFAULT_FILE_NAME, filters });
      chosen = result.canceled ? undefined : result.filePath;
    }
    if (!chosen) return state;
    try {
      // An existing file is never emptied; it is checked before this device switches to it.
      if (mode === "create") await fs.writeFile(chosen, "", { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
      if (!decodeSync(await readLimited(chosen))) throw new SyncFailure("not-a-sync-file");
    } catch (error) {
      publish({ error: errorCode(error) });
      return state;
    }
    await adopt(chosen);
    return syncNow();
  };

  host.handle("sync:get", () => state);
  host.handle("sync:choose-file", (_event, mode: unknown) => (mode === "open" || mode === "create" ? chooseFile(mode) : state));
  host.handle("sync:now", () => syncNow());
  host.handle("sync:disconnect", async () => {
    await adopt("");
    return state;
  });
  host.handle("sync:resolve-deletions", (_event, choice: unknown) =>
    (choice === "delete" || choice === "restore") && state.error === "mass-deletion" ? syncNow(choice) : state);

  const init = async (): Promise<void> => {
    const settings = await readOwn(SETTINGS, (text) => {
      try {
        const raw = JSON.parse(text) as { filePath?: unknown };
        return typeof raw?.filePath === "string" ? { filePath: raw.filePath } : null;
      } catch {
        return null;
      }
    }).catch(() => null);
    const filePath = settings && path.isAbsolute(settings.filePath) ? settings.filePath : "";
    publish({ enabled: filePath !== "", filePath });
    startTimer = setTimeout(() => void syncNow(), START_DELAY_MS);
    intervalTimer = setInterval(() => void syncNow(), INTERVAL_MS);
    pollTimer = setInterval(() => void poll(), POLL_MS);
    for (const timer of [startTimer, intervalTimer, pollTimer]) timer.unref?.();
    try {
      const { app } = require("electron") as typeof import("electron");
      app.on("browser-window-focus", onFocus);
      removeFocus = () => app.removeListener("browser-window-focus", onFocus);
    } catch {
      // Outside Electron (tests) there are no windows.
    }
  };

  /** Stops the timers and pushes unsent edits, waiting a few seconds at most. */
  const shutdown = async (): Promise<void> => {
    clearTimeout(dirtyTimer);
    clearTimeout(startTimer);
    clearInterval(intervalTimer);
    clearInterval(pollTimer);
    removeFocus?.();
    const last = dirty && state.error !== "mass-deletion" ? syncNow() : queue;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([last, new Promise((resolve) => { timer = setTimeout(resolve, SHUTDOWN_WAIT_MS); })]);
    clearTimeout(timer);
  };

  return { init, syncNow, markDirty, shutdown, adopt, state: (): SyncState => state };
};
