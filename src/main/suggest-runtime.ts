// Address bar suggestions: the overlay view below the field and the search shortcut store. Keyboard focus stays in
// the address field; the overlay only draws rows and reports clicks.
import path from "node:path";
import type { Rectangle, WebContents, WebContentsView } from "electron";
import { suggest, type Suggestion, type SuggestLink } from "./address-suggest.js";
import type { FeatureHost } from "./feature-host.js";
import { readJsonFile } from "./privacy-settings.js";
import {
  DEFAULT_SHORTCUTS, MAX_SHORTCUTS, effectiveShortcuts, isKeywordTaken, isValidKeyword, isValidTemplate, normalizeKeyword,
  removeShortcut, sanitizeShortcuts, saveShortcut, storedShortcuts, type SearchShortcut,
} from "./search-shortcuts.js";

/** Loads and saves search-shortcuts.json and serves the settings card (shortcuts:*). */
export const createShortcutStore = (host: FeatureHost) => {
  const filePath = host.dataPath("search-shortcuts.json");
  const file = readJsonFile(filePath);
  let stored: SearchShortcut[] | null = Array.isArray(file.value?.shortcuts) ? sanitizeShortcuts(file.value.shortcuts) : null;

  const list = (): SearchShortcut[] => effectiveShortcuts(stored);
  const state = () => ({ shortcuts: list(), isDefault: stored === null });
  const commit = (next: SearchShortcut[] | null) => {
    stored = next;
    if (file.writable) void host.writeJson(filePath, { shortcuts: stored }).catch((error) => console.error("shortcuts: save failed", error));
    host.pushToPage("settings", "shortcuts:state", state());
    return state();
  };

  host.handle("shortcuts:list", () => state());
  host.handle("shortcuts:save", (_event, previous: unknown, raw: unknown) => {
    const prev = typeof previous === "string" ? previous : null;
    const entry = raw as Partial<SearchShortcut> | null;
    const fail = (error: "keyword" | "url" | "taken" | "limit") => ({ ok: false as const, error, state: state() });
    if (!entry || typeof entry.keyword !== "string" || !isValidKeyword(entry.keyword)) return fail("keyword");
    if (typeof entry.url !== "string" || !isValidTemplate(entry.url)) return fail("url");
    const current = list();
    if (isKeywordTaken(current, entry.keyword, prev)) return fail("taken");
    if (current.length >= MAX_SHORTCUTS && !current.some((item) => item.keyword === prev)) return fail("limit");
    const edited = { keyword: normalizeKeyword(entry.keyword), url: entry.url, name: typeof entry.name === "string" ? entry.name : "" };
    return { ok: true as const, state: commit(storedShortcuts(saveShortcut(current, prev, edited))) };
  });
  host.handle("shortcuts:remove", (_event, keyword: unknown) =>
    typeof keyword === "string" ? commit(storedShortcuts(removeShortcut(list(), keyword))) : state());
  host.handle("shortcuts:restore", () => commit(null));

  return { list, defaults: DEFAULT_SHORTCUTS };
};

export type SuggestDeps = {
  bookmarks(): SuggestLink[];
  history(): SuggestLink[];
  shortcuts(): SearchShortcut[];
  navigate(input: string): void;
  createView(): WebContentsView | null;
  showView(view: WebContentsView, bounds: Rectangle): void;
  hideView(view: WebContentsView): void;
  contentSize(): { width: number; height: number };
  /** Window position of the view that sent the anchor (compact mode chrome overlay); default 0,0. */
  offsetFor?(sender: WebContents): { x: number; y: number };
};

export const ROW_HEIGHT = 36;
const BORDER = 2;
const MIN_WIDTH = 360;
const MAX_QUERY = 2048;

export const suggestBounds = (anchor: { x: number; y: number; width: number }, rows: number, size: { width: number; height: number }): Rectangle => {
  const width = Math.round(Math.min(Math.max(anchor.width, MIN_WIDTH), size.width));
  const x = Math.round(Math.max(0, Math.min(anchor.x, size.width - width)));
  const y = Math.round(Math.max(0, Math.min(anchor.y, size.height)));
  return { x, y, width, height: Math.max(0, Math.min(rows * ROW_HEIGHT + BORDER * 2, size.height - y)) };
};

export const createSuggestRuntime = (host: FeatureHost, deps: SuggestDeps) => {
  let view: WebContentsView | null = null;
  let visible = false;
  let items: Suggestion[] = [];
  let selected = -1;

  const alive = (): boolean => Boolean(view && !view.webContents.isDestroyed());
  const push = (): void => {
    if (alive()) view!.webContents.send("suggest:state", { items, selected });
  };

  const ensureView = (): WebContentsView | null => {
    if (alive()) return view;
    view = deps.createView();
    if (!view) return null;
    view.setBackgroundColor("#00000000");
    view.webContents.on("did-finish-load", push);
    void view.webContents.loadFile(path.join(__dirname, "../renderer/suggest.html")).catch(() => undefined);
    return view;
  };

  const hide = (): void => {
    items = [];
    selected = -1;
    if (!visible) return;
    visible = false;
    if (alive()) {
      push();
      deps.hideView(view!);
    }
  };

  host.handle("suggest:query", (event, text: unknown, anchor: unknown) => {
    const a = anchor as { x?: unknown; y?: unknown; width?: unknown } | null;
    if (typeof text !== "string" || text.length > MAX_QUERY || !a || ![a.x, a.y, a.width].every((n) => Number.isFinite(n))) {
      hide();
      return { items: [], selected: -1 };
    }
    const active = host.activeTab();
    items = suggest({
      query: text,
      tabs: host.allTabs(),
      activeTabId: active?.id ?? null,
      activeIsPrivate: active?.isPrivate ?? false,
      bookmarks: deps.bookmarks(),
      history: deps.history(),
      shortcuts: deps.shortcuts(),
      language: host.language(),
    });
    selected = -1;
    const target = items.length ? ensureView() : null;
    if (!target) {
      const result = { items, selected };
      // Without a view the rows still work from the keyboard.
      if (!items.length) hide();
      return result;
    }
    const offset = deps.offsetFor?.(event.sender) ?? { x: 0, y: 0 };
    const { x, y, width } = a as { x: number; y: number; width: number };
    visible = true;
    push();
    deps.showView(target, suggestBounds({ x: x + offset.x, y: y + offset.y, width }, items.length, deps.contentSize()));
    return { items, selected };
  });

  const validIndex = (index: unknown): index is number => Number.isInteger(index) && (index as number) >= 0 && (index as number) < items.length;

  host.on("suggest:select", (_event, index: unknown) => {
    selected = validIndex(index) ? index : -1;
    push();
  });

  host.handle("suggest:pick", (_event, index: unknown, background: unknown) => {
    if (!validIndex(index)) return false;
    const item = items[index];
    hide();
    if (item.kind === "tab" && item.tabId !== undefined) host.activateTab(item.tabId);
    else if (item.url && /^https?:\/\//i.test(item.url)) {
      if (background === true) host.openUrl(item.url, { background: true, isPrivate: host.activeTab()?.isPrivate ?? false });
      else deps.navigate(item.url);
    } else deps.navigate(item.title);
    return true;
  });

  host.on("suggest:hide", () => hide());

  return { hide, isVisible: (): boolean => visible };
};
