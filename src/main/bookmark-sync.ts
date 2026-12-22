// Port of the Android BookmarkSync.kt: bookmarks as sync collections. Local ids differ between devices, so folders are
// keyed by their path of names and bookmarks by folder path + URL. Pure.
import { newId, pathResolver, type BookmarkData, type BookmarkEntry, type BookmarkFolder } from "./bookmark-store.js";

/** Between path parts and before the URL; never typed in names. */
const SEP = "\u001f";
/** Key prefixes inside the one "bookmarks" collection (browser/SyncSetup.kt). */
const FOLDER = "f\u001e";
const BOOKMARK = "b\u001e";

export const folderKey = (path: string[]): string => path.join(SEP);
export const bookmarkKey = (path: string[], url: string): string => folderKey(path) + SEP + SEP + url;

/** folders: path -> ""; bookmarks: path + url -> title. */
export const toCollections = (data: BookmarkData): { folders: Map<string, string>; bookmarks: Map<string, string> } => {
  const path = pathResolver(data);
  return {
    folders: new Map(data.folders.map((f) => [folderKey(path(f.id)), ""])),
    bookmarks: new Map(data.bookmarks.map((b) => [bookmarkKey(path(b.folderId), b.url), b.title])),
  };
};

const parts = (key: string): string[] => key.split(SEP).filter((part) => part !== "");

/**
 * Rebuilds the tree from merged collections, keeping the ids (and order) of what already exists in current; new folders
 * and bookmarks are appended. Folders a bookmark lives in are created even if missing. No limits here: dropping
 * something would look like a deletion on the next sync.
 */
export const fromCollections = (
  current: BookmarkData,
  folders: Map<string, string>,
  bookmarks: Map<string, string>,
  now: number,
  nextId: () => string = newId,
): BookmarkData => {
  const path = pathResolver(current);
  const existingFolders = new Map(current.folders.map((f) => [folderKey(path(f.id)), f]));
  const pathToId = new Map<string, string>();
  const outFolders: BookmarkFolder[] = [];

  const ensureFolder = (names: string[]): string | null => {
    if (names.length === 0) return null;
    const key = folderKey(names);
    const known = pathToId.get(key);
    if (known !== undefined) return known;
    const parentId = ensureFolder(names.slice(0, -1));
    const id = existingFolders.get(key)?.id ?? nextId();
    outFolders.push({ id, name: names[names.length - 1], parentId });
    pathToId.set(key, id);
    return id;
  };

  // Existing folders first (their order), then new ones.
  const wanted = new Set([...[...existingFolders.keys()].filter((key) => folders.has(key)), ...folders.keys()]);
  for (const key of wanted) ensureFolder(parts(key));

  const existing = new Map(current.bookmarks.map((b) => [bookmarkKey(path(b.folderId), b.url), b]));
  const ordered = new Set([...[...existing.keys()].filter((key) => bookmarks.has(key)), ...bookmarks.keys()]);
  const outBookmarks: BookmarkEntry[] = [...ordered].map((key) => {
    const cut = key.indexOf(SEP + SEP);
    const folderId = ensureFolder(parts(cut < 0 ? key : key.slice(0, cut)));
    const url = cut < 0 ? key : key.slice(cut + 2);
    const title = bookmarks.get(key) as string;
    const known = existing.get(key);
    return known ? { ...known, title, folderId } : { id: nextId(), url, title, createdAt: new Date(now).toISOString(), folderId };
  });
  return { version: 2, folders: outFolders, bookmarks: outBookmarks };
};

/** The "bookmarks" collection of the sync file: folders first, then bookmarks. */
export const collectBookmarks = (data: BookmarkData): Map<string, string> => {
  const { folders, bookmarks } = toCollections(data);
  return new Map([
    ...[...folders].map(([key, value]) => [FOLDER + key, value] as const),
    ...[...bookmarks].map(([key, value]) => [BOOKMARK + key, value] as const),
  ]);
};

export const applyBookmarks = (
  current: BookmarkData,
  values: Map<string, string>,
  now: number,
  nextId: () => string = newId,
): BookmarkData => {
  const pick = (prefix: string): Map<string, string> =>
    new Map([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), value]));
  return fromCollections(current, pick(FOLDER), pick(BOOKMARK), now, nextId);
};
