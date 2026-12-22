// Tab hover previews: thumbnails (memory only, never of private tabs), a card view beside the hovered tab and IPC `previews:`.
import path from "node:path";
import type { WebContents, WebContentsView } from "electron";
import type { FeatureHost, HostTab } from "./feature-host.js";
import { loadFileOrQuarantine } from "./highlight-model.js";

export type Rect = { x: number; y: number; width: number; height: number };
export type Side = "below" | "right" | "left";
export type PreviewsDeps = {
  createView(): WebContentsView | null;
  showView(view: WebContentsView, bounds: Rect): void;
  hideView(view: WebContentsView): void;
  contentSize(): { width: number; height: number };
  /** Converts a rect of the sending shell view to window content coordinates (compact strip); default: unchanged. */
  areaFor?(anchor: Rect, sender: WebContents): Rect;
};

export const MAX_THUMBNAILS = 60;
const THUMB_WIDTH = 320;
const CARD_WIDTH = 284;
const TEXT_HEIGHT = 66;
const GAP = 6;

export class Lru<V> {
  private items = new Map<number, V>();
  constructor(private readonly limit: number) {}
  get(key: number): V | undefined {
    const value = this.items.get(key);
    if (value !== undefined) { this.items.delete(key); this.items.set(key, value); }
    return value;
  }
  set(key: number, value: V): void {
    this.items.delete(key);
    this.items.set(key, value);
    if (this.items.size > this.limit) this.items.delete(this.items.keys().next().value!);
  }
  delete(key: number): void { this.items.delete(key); }
  clear(): void { this.items.clear(); }
}

export const parseRect = (value: unknown): Rect | null => {
  if (!value || typeof value !== "object") return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const ok = [x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 100_000);
  return ok ? { x: x as number, y: y as number, width: width as number, height: height as number } : null;
};

/** Beside the tab (never over it, so it does not take the pointer), kept inside the window. Null when there is no room. */
export const placeCard = (anchor: Rect, side: Side, height: number, content: { width: number; height: number }): Rect | null => {
  const width = Math.min(CARD_WIDTH, content.width);
  const clamp = (v: number, max: number) => Math.round(Math.max(0, Math.min(v, max)));
  if (side === "below") {
    const y = Math.round(anchor.y + anchor.height + GAP);
    return y + height > content.height ? null : { x: clamp(anchor.x, content.width - width), y, width, height };
  }
  const x = Math.round(side === "right" ? anchor.x + anchor.width + GAP : anchor.x - GAP - width);
  return x < 0 || x + width > content.width ? null : { x, y: clamp(anchor.y, content.height - height), width, height };
};

export const createPreviewsRuntime = (host: FeatureHost, deps: PreviewsDeps) => {
  let enabled = true;
  let writable = false;
  let loading: Promise<void> | null = null;
  let view: WebContentsView | null = null;
  let ready: Promise<unknown> = Promise.resolve();
  let shown = false;
  let hoverToken = 0;
  let loadTimer: NodeJS.Timeout | null = null;
  const thumbnails = new Lru<{ data: string; ratio: number; url: string }>(MAX_THUMBNAILS);
  const file = () => host.dataPath("previews-settings.json");

  const load = (): Promise<void> => (loading ??= loadFileOrQuarantine(file(), (text) => {
    try {
      const value = JSON.parse(text) as { enabled?: unknown };
      return typeof value?.enabled === "boolean" ? value.enabled : null;
    } catch { return null; }
  }).then((value) => { if (value !== null) enabled = value; writable = true; })
    .catch((error) => { console.error("previews: load failed", error); }));

  const hide = (): void => {
    hoverToken++;
    if (view && shown) deps.hideView(view);
    shown = false;
  };

  const capture = async (tab: HostTab): Promise<void> => {
    const contents = tab.contents;
    if (!enabled || tab.isPrivate || !contents || contents.isDestroyed()) return;
    const url = contents.getURL();
    try {
      const image = await contents.capturePage();
      // A hidden view captures as empty: keep the older picture then.
      if (image.isEmpty() || contents.isDestroyed() || contents.getURL() !== url) return;
      const small = image.resize({ width: THUMB_WIDTH });
      const size = small.getSize();
      if (!size.width || !size.height) return;
      thumbnails.set(tab.id, { data: `data:image/jpeg;base64,${small.toJPEG(70).toString("base64")}`, ratio: size.height / size.width, url });
    } catch (error) { console.warn("previews: capture failed", error); }
  };

  const onTabLeaving = (tab: HostTab): void => { hide(); void capture(tab); };

  /** After a load of the active tab. */
  const onTabLoaded = (tab: HostTab): void => {
    if (loadTimer) clearTimeout(loadTimer);
    loadTimer = setTimeout(() => { if (host.activeTab()?.id === tab.id) void capture(tab); }, 800);
    loadTimer.unref?.();
  };

  const forget = (tabId: number): void => { thumbnails.delete(tabId); hide(); };

  const ensureView = (): WebContentsView | null => {
    if (view && !view.webContents.isDestroyed()) return view;
    view = deps.createView();
    if (!view) return null;
    view.setBackgroundColor("#00000000");
    ready = view.webContents.loadFile(path.join(__dirname, "../renderer/tab-preview.html"));
    return view;
  };

  const show = async (tabId: number, anchor: Rect, side: Side): Promise<void> => {
    const token = ++hoverToken;
    await load();
    const tab = host.allTabs().find((t) => t.id === tabId);
    if (!enabled || !tab || token !== hoverToken) { if (token === hoverToken) hide(); return; }
    // A thumbnail of an earlier page of this tab would mislead.
    const stored = tab.isPrivate ? undefined : thumbnails.get(tabId);
    const thumb = stored?.url === tab.url ? stored : undefined;
    const thumbHeight = thumb ? Math.min(Math.round((CARD_WIDTH - 4) * thumb.ratio), 190) : 0;
    const bounds = placeCard(anchor, side, TEXT_HEIGHT + thumbHeight, deps.contentSize());
    const card = bounds && ensureView();
    if (!bounds || !card) { hide(); return; }
    let hostName = "";
    try { hostName = new URL(tab.url).host; } catch { /* no host line */ }
    const pl = host.language() === "pl";
    const state = tab.isAudible ? (pl ? "Odtwarza" : "Playing") : tab.isSleeping ? (pl ? "Uśpiona" : "Sleeping") : "";
    const data = { title: tab.title || tab.url, host: hostName, state, image: thumb?.data ?? "", imageHeight: thumbHeight };
    try {
      await ready;
      await card.webContents.executeJavaScript(`window.__preview(${JSON.stringify(data).replace(/</g, "\\u003c")})`);
    } catch (error) { console.warn("previews: card failed", error); return; }
    if (token !== hoverToken) return;
    deps.showView(card, bounds);
    shown = true;
  };

  host.on("previews:hover", (event, payload: unknown) => {
    const { tabId, rect, side } = (payload ?? {}) as Record<string, unknown>;
    const parsed = parseRect(rect);
    if (typeof tabId !== "number" || !Number.isInteger(tabId) || !parsed) return;
    const anchor = deps.areaFor ? deps.areaFor(parsed, event.sender) : parsed;
    void show(tabId, anchor, side === "right" || side === "left" ? side : "below");
  });
  host.on("previews:leave", () => hide());
  host.handle("previews:get", async () => { await load(); return { enabled }; });
  host.handle("previews:set", async (_event, value: unknown) => {
    await load();
    if (typeof value === "boolean") {
      enabled = value;
      if (!enabled) { hide(); thumbnails.clear(); }
      if (writable) await host.writeJson(file(), { enabled });
    }
    return { enabled };
  });

  return { load, hide, onTabLeaving, onTabLoaded, forget };
};
