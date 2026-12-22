// The bookmarks part of the main menu (pure): folders as nested submenus, then the bookmarks without a folder.
import { childBookmarks, childFolders, webUrl, type BookmarkData, type BookmarkEntry } from "./bookmark-store.js";
import { escapeMenuHtml } from "./handoff-menu.js";

/** A menu is not a list view: beyond this the page monobrowser://bookmarks takes over. */
export const MAX_MENU_BOOKMARKS = 150;
const MAX_DEPTH = 4;

export const bookmarkMenuLabel = (bookmark: Pick<BookmarkEntry, "title" | "url">): string => {
  let host = "";
  try { host = new URL(bookmark.url).hostname; } catch { /* no host */ }
  const title = bookmark.title.trim() || bookmark.url;
  const label = host && !title.toLowerCase().includes(host.toLowerCase()) ? `${title} — ${host}` : title;
  return label.length > 80 ? `${label.slice(0, 77)}…` : label;
};

export const renderBookmarksMenuRows = (data: BookmarkData, copy: { remove: string }): string => {
  const e = escapeMenuHtml;
  let left = MAX_MENU_BOOKMARKS;
  const row = (bookmark: BookmarkEntry): string => {
    // Sync may bring entries that are not web pages: never a link.
    if (left <= 0 || !webUrl(bookmark.url)) return "";
    left--;
    const id = encodeURIComponent(bookmark.id);
    return `<div class="bookmark-row"><a class="menu-item" href="monobrowser-menu://bookmark-open?id=${id}" title="${e(bookmark.url)}"><span class="bookmark-title">${e(bookmarkMenuLabel(bookmark))}</span></a>`
      + `<a class="menu-item remove" href="monobrowser-menu://bookmark-remove?id=${id}" title="${e(copy.remove)}" aria-label="${e(copy.remove)}">×</a></div>`;
  };
  const level = (folderId: string | null, depth: number): string => {
    const folders = depth >= MAX_DEPTH ? "" : childFolders(data, folderId).map((folder) => {
      const body = level(folder.id, depth + 1);
      return body && `<details><summary>${e(folder.name)}</summary><div class="submenu">${body}</div></details>`;
    }).join("");
    return folders + childBookmarks(data, folderId).map(row).join("");
  };
  return level(null, 0);
};
