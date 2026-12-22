// Electron-side glue of the bookmarks: bookmarks.json, the bookmarks: IPC channels and the "bookmarks" sync source.
// Only needs the FeatureHost, so tests pass a fake one. main.ts implements bookmarks:import-file / export-file.
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  MAX_BOOKMARKS, MAX_URL, addBookmark, addFolder, cleanName, deleteFolder, editBookmark, emptyBookmarks, findByUrl, folderById,
  importInto, moveBookmark, moveFolder, newId, normalizeBookmarkData, removeBookmark, removeByUrl, renameFolder, toPortable, webUrl,
  type BookmarkData, type BookmarkEntry,
} from "./bookmark-store.js";
import { applyBookmarks, collectBookmarks } from "./bookmark-sync.js";
import { exportBookmarksHtml, exportBookmarksJson, parseBookmarksImport } from "./bookmarks-io.js";
import type { FeatureHost } from "./feature-host.js";
import { rebase } from "./sync-merge.js";
import type { SyncSource } from "./sync-runtime.js";

const FILE = "bookmarks.json";
const BACKUP = "bookmarks.v1-backup.json";
const DAMAGED = `${FILE}.damaged-`;

export type BookmarksRuntime = ReturnType<typeof createBookmarksRuntime>;

export const createBookmarksRuntime = (host: FeatureHost) => {
  let data = emptyBookmarks();
  let ready = false;
  /** bookmarks.json is there but cannot be read or moved away: never written. */
  let unreadable = false;
  let lost = false;
  const listeners = new Set<() => void>();

  const assertReady = (): void => {
    if (!ready || unreadable) throw new Error("Bookmarks are not available");
  };

  const commit = async (next: BookmarkData): Promise<void> => {
    assertReady();
    if (next === data) return;
    data = next;
    const saved = host.writeJson(host.dataPath(FILE), data);
    host.pushToPage("bookmarks", "bookmarks:changed", data);
    for (const listener of listeners) listener();
    await saved;
  };

  const damagedFiles = async (): Promise<string[]> => {
    const folder = path.dirname(host.dataPath(FILE));
    const names = await fs.readdir(folder).catch(() => [] as string[]);
    return names.filter((name) => name.startsWith(DAMAGED) && !name.endsWith(".old")).map((name) => path.join(folder, name));
  };

  const load = async (): Promise<void> => {
    const file = host.dataPath(FILE);
    unreadable = false;
    data = emptyBookmarks();
    let text: string | null = null;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (error) {
      unreadable = (error as NodeJS.ErrnoException).code !== "ENOENT";
    }
    if (text !== null) {
      let raw: unknown;
      try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { raw = undefined; }
      const parsed = normalizeBookmarkData(raw);
      if (parsed) {
        data = parsed;
        if (Array.isArray(raw)) {
          // Never replace an older backup, and do not convert without one.
          try {
            await fs.copyFile(file, host.dataPath(BACKUP), fs.constants.COPYFILE_EXCL);
          } catch (error) {
            unreadable = (error as NodeJS.ErrnoException).code !== "EEXIST";
          }
        }
      } else {
        try {
          await fs.rename(file, host.dataPath(DAMAGED + Date.now()));
        } catch {
          unreadable = true;
        }
      }
    }
    lost = (await damagedFiles()).length > 0;
    ready = true;
  };

  const toggle = async (url: string, title: string): Promise<"added" | "removed"> => {
    assertReady();
    const existing = findByUrl(data, url);
    if (existing) {
      await commit(removeByUrl(data, existing.url));
      return "removed";
    }
    const href = webUrl(url);
    if (!href) throw new Error("Only web pages can be bookmarked");
    if (data.bookmarks.length >= MAX_BOOKMARKS) {
      host.toast(host.language() === "pl" ? `Limit ${MAX_BOOKMARKS} zakładek.` : `The limit is ${MAX_BOOKMARKS} bookmarks.`);
      throw new Error("Bookmark limit reached");
    }
    // Newest first, as before folders.
    const added: BookmarkEntry = { id: newId(), url: href, title: cleanName(title) || href, createdAt: new Date().toISOString(), folderId: null };
    await commit({ ...data, bookmarks: [added, ...data.bookmarks] });
    return "added";
  };

  const remove = async (id: string): Promise<void> => commit(removeBookmark(data, id));
  const clear = async (): Promise<void> => commit(data.bookmarks.length || data.folders.length ? emptyBookmarks() : data);

  /** Throws on malformed JSON. total = entries in the file. */
  const importText = async (text: string): Promise<{ added: number; total: number }> => {
    assertReady();
    const entries = parseBookmarksImport(text);
    const result = importInto(data, entries);
    await commit(result.data);
    return { added: result.added, total: entries.length };
  };

  const exportText = (format: "html" | "json"): string =>
    (format === "json" ? exportBookmarksJson : exportBookmarksHtml)(toPortable(data));

  const syncSource: SyncSource = {
    name: "bookmarks",
    read: () => {
      assertReady();
      return collectBookmarks(data);
    },
    apply: async (seen, merged) => {
      assertReady();
      const current = collectBookmarks(data);
      const { values, skipped } = rebase(seen, merged, current);
      const next = applyBookmarks(data, values, Date.now());
      if (JSON.stringify(next) !== JSON.stringify(data)) await commit(next);
      return skipped;
    },
    // The whole file is one unit: when it was unreadable, every bookmark missing here is lost, not deleted.
    lost: () => lost,
    recovered: () => {
      if (!lost) return;
      lost = false;
      void damagedFiles().then((files) => Promise.all(files.map((file) => fs.rename(file, `${file}.old`)))).catch(() => undefined);
    },
  };

  const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
  const isId = (value: unknown): value is string => text(value, 100) && value.length > 0;
  const isTarget = (value: unknown): value is string | null => value === null || isId(value);

  host.handle("bookmarks:get", () => data);
  host.handle("bookmarks:add-folder", async (_event, name: unknown, parentId: unknown) => {
    if (!text(name, 1000) || !cleanName(name) || !isTarget(parentId)) return null;
    const result = addFolder(data, name, parentId);
    await commit(result.data);
    return result.id;
  });
  host.handle("bookmarks:rename-folder", async (_event, id: unknown, name: unknown) => {
    if (!isId(id) || !text(name, 1000)) return false;
    const next = renameFolder(data, id, name);
    const changed = next !== data;
    await commit(next);
    return changed;
  });
  host.handle("bookmarks:delete-folder", async (_event, id: unknown) => {
    if (!isId(id)) return false;
    await commit(deleteFolder(data, id));
    return true;
  });
  host.handle("bookmarks:edit", async (_event, id: unknown, title: unknown, url: unknown, folderId: unknown) => {
    if (!isId(id) || !text(title, 4096) || !text(url, MAX_URL) || !isTarget(folderId)) return false;
    const current = data.bookmarks.find((b) => b.id === id);
    if (!current) return false;
    // An address that sync brought may not be a web one: it can stay, a new one must be.
    const nextUrl = url.trim() === current.url || !url.trim() ? current.url : webUrl(url);
    if (!nextUrl || (folderId !== null && !folderById(data, folderId))) return false;
    await commit(moveBookmark(editBookmark(data, id, title, nextUrl), id, folderId));
    return true;
  });
  host.handle("bookmarks:remove", async (_event, id: unknown) => {
    if (!isId(id)) return false;
    await remove(id);
    return true;
  });
  host.handle("bookmarks:move", async (_event, kind: unknown, id: unknown, folderId: unknown) => {
    if ((kind !== "bookmark" && kind !== "folder") || !isId(id) || !isTarget(folderId)) return false;
    if (folderId !== null && !folderById(data, folderId)) return false;
    const next = kind === "folder" ? moveFolder(data, id, folderId) : data.bookmarks.some((b) => b.id === id && b.folderId !== folderId) ? moveBookmark(data, id, folderId) : data;
    const changed = next !== data;
    await commit(next);
    return changed;
  });
  host.handle("bookmarks:open", (_event, id: unknown, background: unknown) => {
    const bookmark = isId(id) ? data.bookmarks.find((b) => b.id === id) : undefined;
    const url = bookmark ? webUrl(bookmark.url) : null;
    if (url) host.openUrl(url, { background: background === true });
    return url !== null;
  });

  return {
    load,
    data: (): BookmarkData => data,
    list: (): BookmarkEntry[] => data.bookmarks,
    findByUrl: (url: string): BookmarkEntry | undefined => findByUrl(data, url),
    toggle,
    remove,
    clear,
    importText,
    exportText,
    onChanged: (callback: () => void): (() => void) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    syncSource,
  };
};
