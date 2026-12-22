// Notes as `<dir>/<id>.md` files, stored and synced like the mobile NotesStore/NotesRepository. Synchronous file access on
// purpose: every operation (snapshot and applySynced included) is atomic with respect to the rest of the main process.
import { createHash, randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allTags, appendPage, appendQuote, fits, isBlank, noteMeta, type NoteMeta } from "./notes-text.js";

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const isValidNoteId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

/** Temporary file + fsync + rename in the same folder. */
export const writeTextAtomic = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  const handle = fs.openSync(temp, "w");
  try {
    fs.writeFileSync(handle, text, "utf8");
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(temp, file);
};

export const createNotesStore = (dir: string) => {
  const file = (id: string) => path.join(dir, `${id}.md`);
  const cache = new Map<string, { mtimeMs: number; size: number; meta: NoteMeta }>();

  /** Ids of the note files. Throws when the folder is there but cannot be listed. */
  const ids = (): string[] => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    return entries.filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => e.name.slice(0, -3)).filter(isValidNoteId);
  };

  const read = (id: string): string | null => {
    if (!isValidNoteId(id)) return null;
    try { return fs.readFileSync(file(id), "utf8"); } catch { return null; }
  };

  /** Newest first. */
  const list = (): NoteMeta[] => {
    let names: string[] = [];
    try { names = ids(); } catch { /* unreadable folder: show nothing */ }
    const metas: NoteMeta[] = [];
    for (const id of names) {
      try {
        const stat = fs.statSync(file(id));
        let row = cache.get(id);
        if (!row || row.mtimeMs !== stat.mtimeMs || row.size !== stat.size) {
          row = { mtimeMs: stat.mtimeMs, size: stat.size, meta: noteMeta(id, fs.readFileSync(file(id), "utf8"), Math.round(stat.mtimeMs)) };
          cache.set(id, row);
        }
        metas.push(row.meta);
      } catch { /* gone or unreadable */ }
    }
    return metas.sort((a, b) => b.modified - a.modified || a.id.localeCompare(b.id));
  };

  const put = (id: string, text: string): void => {
    writeTextAtomic(file(id), text);
    cache.delete(id);
  };

  const remove = (id: string): boolean => {
    if (!isValidNoteId(id)) return false;
    cache.delete(id);
    try { fs.unlinkSync(file(id)); return true; } catch { return false; }
  };

  const newId = (): string => {
    for (;;) {
      const id = `n-${Date.now().toString(36)}-${randomInt(46656).toString(36)}`;
      if (!fs.existsSync(file(id))) return id;
    }
  };

  /**
   * Returns the id, or null when the text may not be taken. `base` is what the editor had before this edit: when the file
   * holds something else meanwhile (sync, "add page", another editor), that version stays as a note of its own.
   * A blank new note is not written.
   */
  const write = (id: string | null, text: string, base?: string): string | null => {
    const target = id ?? newId();
    if (!isValidNoteId(target)) return null;
    const old = read(target);
    if (!fits(old ?? "", text)) return null;
    if (old === text || (old === null && isBlank(text))) return target;
    if (base !== undefined && old !== null && old !== base && !isBlank(old)) {
      const copy = conflictId(old);
      if (read(copy) === null) put(copy, old);
    }
    put(target, text);
    return target;
  };

  const discardIfBlank = (id: string): boolean => {
    const text = read(id);
    return text !== null && isBlank(text) && remove(id);
  };

  const latest = (): string => list()[0]?.id ?? newId();

  const append = (change: (existing: string) => string): string => {
    const id = latest();
    put(id, change(read(id) ?? ""));
    return id;
  };

  /** Every non-blank note (id -> text). Throws when one cannot be read: a note missing here would count as deleted. */
  const snapshot = (): Map<string, string> => {
    const out = new Map<string, string>();
    for (const id of ids()) {
      const text = fs.readFileSync(file(id), "utf8");
      if (!isBlank(text)) out.set(id, text);
    }
    return out;
  };

  /** Applies what changed from `seen` to `merged`; notes changed here since `seen` stay, their ids are returned. */
  const applySynced = (seen: Map<string, string>, merged: Map<string, string>): Set<string> => {
    const skipped = new Set<string>();
    for (const id of new Set([...seen.keys(), ...merged.keys()])) {
      const wanted = merged.get(id);
      if (wanted === seen.get(id) || !isValidNoteId(id)) continue;
      const onDisk = read(id);
      const current = onDisk === null || isBlank(onDisk) ? undefined : onDisk;
      if (current === wanted) continue;
      // A file that is there but cannot be read is left alone.
      if (current !== seen.get(id) || (onDisk === null && fs.existsSync(file(id)))) { skipped.add(id); continue; }
      try {
        if (wanted === undefined) remove(id);
        else put(id, wanted);
      } catch {
        skipped.add(id);
      }
    }
    return skipped;
  };

  /** First run: the single notes.md of earlier versions becomes a note; the file itself is kept as `backupFile`. */
  const migrate = (legacyFile: string, backupFile: string): void => {
    if (fs.existsSync(backupFile)) return;
    let text: string;
    try { text = fs.readFileSync(legacyFile, "utf8"); } catch { return; }
    if (!isBlank(text)) {
      // The id depends on the text, so a run that stopped half way does not make a second copy.
      const id = `n-v1-${createHash("sha256").update(text).digest("hex").slice(0, 24)}`;
      if (read(id) === null) put(id, text);
    }
    fs.renameSync(legacyFile, backupFile);
  };

  return {
    list, read, write, remove, newId, discardIfBlank, snapshot, applySynced, migrate,
    tags: () => allTags(list()),
    appendPage: (url: string, title: string): string => append((old) => appendPage(old, title, url)),
    appendQuote: (quote: string, url: string, title: string): string => append((old) => appendQuote(old, quote, title, url)),
  };
};

export type NotesStore = ReturnType<typeof createNotesStore>;

/** Id of the note that keeps the other version of a note edited on two devices. */
export const conflictId = (text: string): string => `c-${createHash("sha256").update(text, "utf8").digest("hex").slice(0, 24)}`;
