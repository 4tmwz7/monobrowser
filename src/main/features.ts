// Puts the feature modules together: one object main.ts creates at start-up. Each module keeps its own file, storage and
// IPC channels and reaches the browser only through FeatureHost.
import type { Rectangle, WebContents, WebContentsView } from "electron";
import { createArchiveRuntime } from "./archive-runtime.js";
import { createBookmarksFiles } from "./bookmarks-files.js";
import { createBookmarksRuntime } from "./bookmarks-runtime.js";
import type { SuggestLink } from "./address-suggest.js";
import type { FeatureHost } from "./feature-host.js";
import { createFiltersRuntime } from "./filters-runtime.js";
import { createHighlightsRuntime } from "./highlights-runtime.js";
import { createNotesRuntime } from "./notes-runtime.js";
import { createPickerRuntime } from "./picker-runtime.js";
import { createPreviewsRuntime, type Rect } from "./previews-runtime.js";
import { createPrivacyRuntime } from "./privacy-runtime.js";
import { createReaderRuntime } from "./reader-runtime.js";
import { createShortcutStore, createSuggestRuntime } from "./suggest-runtime.js";
import { createSyncRuntime } from "./sync-runtime.js";

export type FeatureDeps = {
  history(): SuggestLink[];
  /** Loads what was typed or picked in the address bar in the active tab. */
  navigate(input: string): void;
  /** A transparent overlay view; `trusted` ones get the preload bridge. */
  createOverlay(trusted: boolean): WebContentsView | null;
  showOverlay(view: WebContentsView, bounds: Rectangle): void;
  hideOverlay(view: WebContentsView): void;
  contentSize(): { width: number; height: number };
  /** Rect of a tab in the sending shell view -> window coordinates. */
  areaFor(anchor: Rect, sender: WebContents): Rect;
  /** Rebuilds the content blocker with the current extra rules. */
  rebuildFilters(): Promise<void>;
};

export const createFeatures = (host: FeatureHost, deps: FeatureDeps) => {
  const privacy = createPrivacyRuntime(host);
  const shortcuts = createShortcutStore(host);
  const bookmarks = createBookmarksRuntime(host);
  const bookmarkFiles = createBookmarksFiles(host, bookmarks);
  const reader = createReaderRuntime(host);
  const notes = createNotesRuntime(host);
  const filters = createFiltersRuntime(host, { rebuild: deps.rebuildFilters });
  const highlights = createHighlightsRuntime(host, {
    list: () => notes.list(),
    read: async (id) => notes.read(id),
    write: (id, text) => notes.write(id, text),
    remove: (id) => notes.remove(id),
  });
  const picker = createPickerRuntime(host, { addRule: filters.addRule });
  const archive = createArchiveRuntime(host);
  const previews = createPreviewsRuntime(host, {
    createView: () => deps.createOverlay(false),
    showView: deps.showOverlay,
    hideView: deps.hideOverlay,
    contentSize: deps.contentSize,
    areaFor: deps.areaFor,
  });
  const suggest = createSuggestRuntime(host, {
    bookmarks: () => bookmarks.list(),
    history: deps.history,
    shortcuts: shortcuts.list,
    navigate: deps.navigate,
    createView: () => deps.createOverlay(true),
    showView: deps.showOverlay,
    hideView: deps.hideOverlay,
    contentSize: deps.contentSize,
  });
  const sync = createSyncRuntime(host, [bookmarks.syncSource, reader.syncSource, notes.syncSource]);

  /** Everything that must be read before the first tab opens or the first write happens. */
  const load = async (): Promise<void> => {
    reader.load();
    notes.load();
    await Promise.all([bookmarks.load(), highlights.load(), filters.load(), archive.load(), previews.load()]);
    bookmarks.onChanged(sync.markDirty);
    reader.onChanged(sync.markDirty);
    notes.onChanged(sync.markDirty);
  };

  /** After the window is shown and the session restored. */
  const start = async (): Promise<void> => {
    await archive.start();
    await sync.init();
  };

  /** Nothing of the private tabs stays in memory once the last one is closed. */
  const clearPrivate = (): void => {
    privacy.clearPrivate();
    reader.clearPrivate();
  };

  const hideOverlays = (): void => {
    suggest.hide();
    previews.hide();
  };

  const shutdown = async (): Promise<void> => {
    archive.dispose();
    filters.dispose();
    await sync.shutdown();
  };

  return {
    privacy, shortcuts, bookmarks, bookmarkFiles, reader, notes, filters, highlights, picker, archive, previews, suggest, sync,
    load, start, clearPrivate, hideOverlays, shutdown,
  };
};

export type Features = ReturnType<typeof createFeatures>;
