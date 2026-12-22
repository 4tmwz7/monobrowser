// "Read later": articles saved as `<dir>/<id>.json`, the file format and sync behaviour of the mobile ReadingList.kt
// (offline web archives are not ported: the saved text is the offline copy). Synchronous file access, as in notes-store.ts.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeTextAtomic } from "./notes-store.js";
import { BLOCK_KINDS, readingMinutes, type BlockKind, type ReaderArticle } from "./reader-article.js";
import { rebase } from "./sync-merge.js";
import type { SyncSource } from "./sync-runtime.js";

export type SavedArticleInfo = { id: string; url: string; title: string; site: string; minutes: number; savedAt: number };
export type StoredArticle = { article: ReaderArticle; savedAt: number };

export const idFor = (url: string): string => createHash("sha256").update(url.trim(), "utf8").digest("hex").slice(0, 24);
const ID = /^[0-9a-f]{24}$/;

/** Byte compatible with the mobile codec: fields that hold their default (version too) are left out. */
export const encodeArticle = (article: ReaderArticle, savedAt: number): string => JSON.stringify({
  url: article.url,
  title: article.title || undefined,
  site: article.site || undefined,
  byline: article.byline || undefined,
  savedAt: savedAt || undefined,
  blocks: article.blocks.length ? article.blocks.map((b) => ({ k: b.kind, t: b.text })) : undefined,
  lang: article.language || undefined,
});

/** Null for a damaged file. Unknown block kinds read as paragraphs. */
export const decodeArticle = (text: string): StoredArticle | null => {
  let data: any;
  try { data = JSON.parse(text); } catch { return null; }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const { url, title = "", site = "", byline = "", savedAt = 0, blocks = [], lang = "", version = 1 } = data;
  if (typeof url !== "string" || !url.trim() || [title, site, byline, lang].some((v) => typeof v !== "string")) return null;
  if (!Number.isInteger(savedAt) || !Number.isInteger(version) || !Array.isArray(blocks)) return null;
  if (!blocks.every((b) => typeof b?.k === "string" && typeof b?.t === "string")) return null;
  return {
    savedAt,
    article: {
      url, title, site, byline, language: lang,
      blocks: blocks.map((b: { k: string; t: string }) => ({ kind: (BLOCK_KINDS.includes(b.k as BlockKind) ? b.k : "PARAGRAPH") as BlockKind, text: b.t })),
    },
  };
};

export const createReadingList = (dir: string, clock: () => number = Date.now) => {
  const file = (id: string) => path.join(dir, `${id}.json`);
  const rows = new Map<string, { mtimeMs: number; size: number; info: SavedArticleInfo }>();
  const removed = new Map<string, string>();
  const listeners: Array<() => void> = [];
  let urls: Set<string> | null = null;

  const changed = (): void => {
    urls = null;
    for (const listener of listeners) listener();
  };

  /** Entry file names. Throws when the folder is there but cannot be listed. */
  const ids = (): string[] => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => e.name.slice(0, -5));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  };

  const readEntry = (id: string): StoredArticle | null => {
    try { return decodeArticle(fs.readFileSync(file(id), "utf8")); } catch { return null; }
  };

  /** Newest first; damaged files are left out. */
  const list = (): SavedArticleInfo[] => {
    let names: string[] = [];
    try { names = ids(); } catch { /* unreadable folder: show nothing */ }
    const out: SavedArticleInfo[] = [];
    for (const id of names) {
      try {
        const stat = fs.statSync(file(id));
        let row = rows.get(id);
        if (!row || row.mtimeMs !== stat.mtimeMs || row.size !== stat.size) {
          const stored = readEntry(id);
          if (!stored) continue;
          const { article, savedAt } = stored;
          const minutes = article.blocks.length ? readingMinutes(article) : 0;
          row = { mtimeMs: stat.mtimeMs, size: stat.size, info: { id, url: article.url, title: article.title, site: article.site, minutes, savedAt } };
          rows.set(id, row);
        }
        out.push(row.info);
      } catch { /* gone */ }
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  };

  /** A damaged file is moved aside, never written over. */
  const writeEntry = (id: string, text: string): void => {
    if (fs.existsSync(file(id)) && !readEntry(id)) fs.renameSync(file(id), `${file(id)}.damaged-${Date.now()}`);
    rows.delete(id);
    writeTextAtomic(file(id), text);
  };

  const unlink = (id: string): void => {
    rows.delete(id);
    fs.rmSync(file(id), { force: true });
  };

  const snapshot = (): Map<string, string> => {
    const out = new Map<string, string>();
    for (const id of ids()) {
      const text = fs.readFileSync(file(id), "utf8");
      const url = decodeArticle(text)?.article.url;
      if (url) out.set(url, text);
    }
    return out;
  };

  /** The entry is there but unreadable: missing from the snapshot without having been removed. */
  const isDamaged = (url: string): boolean => {
    const id = idFor(url);
    return fs.existsSync(file(id)) && !readEntry(id);
  };

  const applySynced = (seen: Map<string, string>, merged: Map<string, string>): Set<string> => {
    const current = snapshot();
    const { values, skipped } = rebase(seen, merged, current);
    let touched = false;
    for (const [url, text] of values) {
      if (current.get(url) === text || !decodeArticle(text)) continue;
      try { writeEntry(idFor(url), text); touched = true; } catch { skipped.add(url); }
    }
    for (const url of current.keys()) {
      if (values.has(url)) continue;
      try { unlink(idFor(url)); touched = true; } catch { skipped.add(url); }
    }
    if (touched) changed();
    return skipped;
  };

  const syncSource: SyncSource = {
    name: "reading",
    read: async () => snapshot(),
    apply: async (seen, merged) => applySynced(seen, merged),
    lost: isDamaged,
  };

  return {
    list,
    load: (id: string): StoredArticle | null => ID.test(id) ? readEntry(id) : null,
    save(article: ReaderArticle): string {
      const id = idFor(article.url);
      writeEntry(id, encodeArticle(article, clock()));
      removed.delete(id);
      changed();
      return id;
    },
    remove(id: string): boolean {
      if (!ID.test(id) || !fs.existsSync(file(id))) return false;
      removed.set(id, fs.readFileSync(file(id), "utf8"));
      unlink(id);
      changed();
      return true;
    },
    /** Undo of remove() (kept in memory only). */
    restore(id: string): boolean {
      const text = removed.get(id);
      if (text === undefined || fs.existsSync(file(id))) return false;
      writeEntry(id, text);
      removed.delete(id);
      changed();
      return true;
    },
    isSaved(url: string): boolean {
      urls ??= new Set(list().map((entry) => entry.url));
      return urls.has(url);
    },
    onChanged(listener: () => void): void { listeners.push(listener); },
    snapshot, applySynced, isDamaged, syncSource,
  };
};
