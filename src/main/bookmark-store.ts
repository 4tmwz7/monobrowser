// Port of the Android BookmarkOps (data/Bookmarks.kt): bookmarks in folders. Pure; every operation returns a new value,
// or the very same one when it does nothing.
import type { PortableBookmark } from "./bookmarks-io.js";

export type BookmarkEntry = { id: string; url: string; title: string; createdAt: string; folderId: string | null };
export type BookmarkFolder = { id: string; name: string; parentId: string | null };
export type BookmarkData = { version: 2; folders: BookmarkFolder[]; bookmarks: BookmarkEntry[] };

export const MAX_NAME = 200;
export const MAX_BOOKMARKS = 5000;
export const MAX_FOLDERS = 500;
/** Loading keeps more than the limits: what a sync brought in must not vanish (it would count as deleted). */
const HARD_BOOKMARKS = 50_000;
const HARD_FOLDERS = 5000;
const MAX_DEPTH = 64;
export const MAX_URL = 8192;

export const emptyBookmarks = (): BookmarkData => ({ version: 2, folders: [], bookmarks: [] });

export const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The href of an http(s) address, null for anything else. */
export const webUrl = (value: string): string | null => {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
};

// Control characters are the separators of the sync keys.
export const cleanName = (name: string): string => name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_NAME);

export const findByUrl = (data: BookmarkData, url: string): BookmarkEntry | undefined => {
  const exact = data.bookmarks.find((b) => b.url === url);
  if (exact) return exact;
  const href = webUrl(url);
  return href === null ? undefined : data.bookmarks.find((b) => webUrl(b.url) === href);
};

export const folderById = (data: BookmarkData, id: string | null): BookmarkFolder | undefined =>
  id === null ? undefined : data.folders.find((f) => f.id === id);

const byName = (a: string, b: string): number => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0);

export const childFolders = (data: BookmarkData, parentId: string | null): BookmarkFolder[] =>
  data.folders.filter((f) => f.parentId === parentId).sort((a, b) => byName(a.name, b.name));

export const childBookmarks = (data: BookmarkData, folderId: string | null): BookmarkEntry[] =>
  data.bookmarks.filter((b) => b.folderId === folderId);

/** Folder id -> names from the top level down; one cache for many lookups. */
export const pathResolver = (data: BookmarkData): ((folderId: string | null) => string[]) => {
  const byId = new Map(data.folders.map((f) => [f.id, f]));
  const cache = new Map<string, string[]>();
  return (folderId) => {
    if (folderId === null) return [];
    let names = cache.get(folderId);
    if (!names) {
      names = [];
      let current = byId.get(folderId);
      for (let guard = 0; current && guard < MAX_DEPTH; guard++) {
        names.unshift(current.name);
        current = current.parentId === null ? undefined : byId.get(current.parentId);
      }
      cache.set(folderId, names);
    }
    return names;
  };
};

export const folderPath = (data: BookmarkData, folderId: string | null): string[] => pathResolver(data)(folderId);

/** folderId and every folder below it. */
export const descendants = (data: BookmarkData, folderId: string): Set<string> => {
  const result = new Set([folderId]);
  for (let added = true; added;) {
    added = false;
    for (const f of data.folders) {
      if (f.parentId !== null && result.has(f.parentId) && !result.has(f.id)) { result.add(f.id); added = true; }
    }
  }
  return result;
};

const existingFolder = (data: BookmarkData, id: string | null): string | null => (folderById(data, id) ? id : null);
const sibling = (data: BookmarkData, parentId: string | null, name: string, except?: string): BookmarkFolder | undefined =>
  data.folders.find((f) => f.parentId === parentId && f.name === name && f.id !== except);

/** Adds at the end; the same URL in the same folder is not added twice. */
export const addBookmark = (data: BookmarkData, url: string, title: string, folderId: string | null = null, createdAt = "", id = newId()): BookmarkData => {
  const target = existingFolder(data, folderId);
  if (data.bookmarks.length >= MAX_BOOKMARKS || data.bookmarks.some((b) => b.url === url && b.folderId === target)) return data;
  return { ...data, bookmarks: [...data.bookmarks, { id, url, title: cleanName(title), createdAt, folderId: target }] };
};

export const removeBookmark = (data: BookmarkData, id: string): BookmarkData =>
  data.bookmarks.some((b) => b.id === id) ? { ...data, bookmarks: data.bookmarks.filter((b) => b.id !== id) } : data;

/** Removes every bookmark of url (the star). */
export const removeByUrl = (data: BookmarkData, url: string): BookmarkData =>
  data.bookmarks.some((b) => b.url === url) ? { ...data, bookmarks: data.bookmarks.filter((b) => b.url !== url) } : data;

export const editBookmark = (data: BookmarkData, id: string, title: string, url: string): BookmarkData => ({
  ...data,
  bookmarks: data.bookmarks.map((b) => (b.id === id ? { ...b, title: cleanName(title), url: url.trim() || b.url } : b)),
});

export const moveBookmark = (data: BookmarkData, id: string, folderId: string | null): BookmarkData => {
  const target = existingFolder(data, folderId);
  return { ...data, bookmarks: data.bookmarks.map((b) => (b.id === id ? { ...b, folderId: target } : b)) };
};

/**
 * A folder of that name in the same parent is reused (as mobile's import does): sync keys folders by their names, so
 * two siblings with one name would merge on another device. id is null at the folder limit.
 */
export const addFolder = (data: BookmarkData, name: string, parentId: string | null = null, id = newId()): { data: BookmarkData; id: string | null } => {
  const parent = existingFolder(data, parentId);
  const label = cleanName(name) || "?";
  const same = sibling(data, parent, label);
  if (same) return { data, id: same.id };
  if (data.folders.length >= MAX_FOLDERS) return { data, id: null };
  return { data: { ...data, folders: [...data.folders, { id, name: label, parentId: parent }] }, id };
};

export const renameFolder = (data: BookmarkData, id: string, name: string): BookmarkData => {
  const label = cleanName(name);
  const folder = folderById(data, id);
  if (!label || !folder || label === folder.name || sibling(data, folder.parentId, label, id)) return data;
  return { ...data, folders: data.folders.map((f) => (f.id === id ? { ...f, name: label } : f)) };
};

/** A move into itself or one of its descendants, or next to a folder of the same name, is ignored. */
export const moveFolder = (data: BookmarkData, id: string, parentId: string | null): BookmarkData => {
  const folder = folderById(data, id);
  if (!folder || folder.parentId === parentId) return data;
  if (parentId !== null && (!folderById(data, parentId) || descendants(data, id).has(parentId))) return data;
  if (sibling(data, parentId, folder.name, id)) return data;
  return { ...data, folders: data.folders.map((f) => (f.id === id ? { ...f, parentId } : f)) };
};

/** Deletes the folder with everything inside it. */
export const deleteFolder = (data: BookmarkData, id: string): BookmarkData => {
  if (!folderById(data, id)) return data;
  const doomed = descendants(data, id);
  return {
    ...data,
    folders: data.folders.filter((f) => !doomed.has(f.id)),
    bookmarks: data.bookmarks.filter((b) => b.folderId === null || !doomed.has(b.folderId)),
  };
};

/** Every word must be in the title or the address. */
export const searchBookmarks = (data: BookmarkData, query: string): BookmarkEntry[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return data.bookmarks;
  return data.bookmarks.filter((b) => {
    const text = `${b.title}\n${b.url}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
};

/** Merges imported entries; non-http(s) addresses and ones already in the same folder are skipped. */
export const importInto = (
  data: BookmarkData,
  entries: PortableBookmark[],
  now = new Date().toISOString(),
  nextId: () => string = newId,
): { data: BookmarkData; added: number; skipped: number } => {
  const folders = [...data.folders];
  const bookmarks = [...data.bookmarks];
  const key = (parent: string | null, value: string): string => JSON.stringify([parent, value]);
  const folderIndex = new Map(folders.map((f) => [key(f.parentId, f.name), f.id]));
  const existing = new Set(bookmarks.map((b) => key(b.folderId, b.url)));
  let added = 0;
  let skipped = 0;
  for (const entry of entries) {
    const url = webUrl(entry.url);
    if (!url || url.length > MAX_URL || bookmarks.length >= MAX_BOOKMARKS) { skipped++; continue; }
    let parent: string | null = null;
    for (const raw of (entry.folder ?? []).slice(0, MAX_DEPTH)) {
      const name = cleanName(raw);
      if (!name) continue;
      let id = folderIndex.get(key(parent, name));
      if (id === undefined) {
        if (folders.length >= MAX_FOLDERS) break;
        id = nextId();
        folders.push({ id, name, parentId: parent });
        folderIndex.set(key(parent, name), id);
      }
      parent = id;
    }
    if (existing.has(key(parent, url))) { skipped++; continue; }
    existing.add(key(parent, url));
    const time = entry.createdAt ? Date.parse(entry.createdAt) : NaN;
    bookmarks.push({
      id: nextId(), url, folderId: parent,
      title: cleanName(entry.title.trim() ? entry.title : url),
      createdAt: Number.isFinite(time) ? new Date(time).toISOString() : now,
    });
    added++;
  }
  return { data: added ? { version: 2, folders, bookmarks } : data, added, skipped };
};

/** For export: top-level bookmarks first, then by folder path, keeping the order inside a folder. */
export const toPortable = (data: BookmarkData): PortableBookmark[] => {
  const path = pathResolver(data);
  return data.bookmarks
    .map((b) => ({ b, folder: path(b.folderId), sort: path(b.folderId).join("/").toLowerCase() }))
    .sort((x, y) => Number(x.folder.length > 0) - Number(y.folder.length > 0) || (x.sort < y.sort ? -1 : x.sort > y.sort ? 1 : 0))
    .map(({ b, folder }) => ({
      url: b.url,
      title: b.title,
      createdAt: b.createdAt || undefined,
      ...(folder.length ? { folder } : {}),
    }));
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The stored file: version 2, or the old plain array (all in the root). Repairs duplicate ids, orphaned and cyclic
 * folders. Null = not a bookmarks file. Addresses are kept as written (sync keys depend on them).
 */
export const normalizeBookmarkData = (value: unknown): BookmarkData | null => {
  const legacy = Array.isArray(value);
  if (!legacy && !(isRecord(value) && value.version === 2 && Array.isArray(value.folders) && Array.isArray(value.bookmarks))) return null;
  const rawFolders: unknown[] = legacy ? [] : (value as { folders: unknown[] }).folders;
  const rawBookmarks: unknown[] = legacy ? (value as unknown[]) : (value as { bookmarks: unknown[] }).bookmarks;
  const seen = new Set<string>();
  const folders: BookmarkFolder[] = [];
  for (const f of rawFolders) {
    if (folders.length >= HARD_FOLDERS) break;
    if (!isRecord(f) || typeof f.id !== "string" || !f.id || seen.has(f.id) || typeof f.name !== "string") continue;
    const name = cleanName(f.name);
    if (!name) continue;
    seen.add(f.id);
    folders.push({ id: f.id, name, parentId: typeof f.parentId === "string" ? f.parentId : null });
  }
  const byId = new Map(folders.map((f) => [f.id, f]));
  for (const f of folders) if (f.parentId !== null && (f.parentId === f.id || !byId.has(f.parentId))) f.parentId = null;
  // A folder whose ancestor chain does not end at the top level is moved to the top.
  for (const f of folders) {
    let current = f.parentId;
    for (let steps = 0; current !== null && steps <= folders.length; steps++) current = byId.get(current)?.parentId ?? null;
    if (current !== null) f.parentId = null;
  }
  const bookmarks: BookmarkEntry[] = [];
  for (const b of rawBookmarks) {
    if (bookmarks.length >= HARD_BOOKMARKS) break;
    if (!isRecord(b) || typeof b.url !== "string" || !b.url.trim()) continue;
    // Old file: only what the old loader accepted.
    if (legacy && !webUrl(b.url)) continue;
    let id = typeof b.id === "string" && b.id ? b.id : newId();
    if (seen.has(id)) {
      if (!legacy) continue;
      id = newId();
    }
    seen.add(id);
    bookmarks.push({
      id,
      url: b.url,
      title: typeof b.title === "string" ? b.title : b.url,
      createdAt: typeof b.createdAt === "string" ? b.createdAt : "",
      folderId: typeof b.folderId === "string" && byId.has(b.folderId) ? b.folderId : null,
    });
  }
  return { version: 2, folders, bookmarks };
};
