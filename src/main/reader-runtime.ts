// Electron glue of reader view and the reading list (see reader-article.ts, reading-list.ts). Reaches the browser only
// through FeatureHost.
import fs from "node:fs";
import type { FeatureHost, HostTab } from "./feature-host.js";
import { DEFAULT_READER_SETTINGS, normalizeReaderSettings, parseReaderArticle, readingMinutes, type ReaderArticle, type ReaderSettings } from "./reader-article.js";
import { buildReaderScript, READER_WORLD_ID } from "./reader-script.js";
import { createReadingList } from "./reading-list.js";

const COPY = {
  pl: {
    noArticle: "Ta strona nie wygląda na artykuł.", saved: "Zapisano na później.", removed: "Usunięto z listy.",
    private: "Z kart prywatnych nic nie jest zapisywane.", failed: "Nie udało się zapisać strony.", missing: "Nie udało się otworzyć artykułu.",
  },
  en: {
    noArticle: "This page does not look like an article.", saved: "Saved for later.", removed: "Removed from the list.",
    private: "Nothing is saved from private tabs.", failed: "Could not save the page.", missing: "Could not open the article.",
  },
};

const isHttp = (url: string): boolean => /^https?:\/\//i.test(url);
const EXTRACT_TIMEOUT_MS = 10_000;

export const createReaderRuntime = (host: FeatureHost) => {
  const list = createReadingList(host.dataPath("reading"));
  const settingsFile = host.dataPath("reader-settings.json");
  let settings: ReaderSettings = DEFAULT_READER_SETTINGS;
  /** The article of the reader page. From a private tab it lives only here. */
  let current: { article: ReaderArticle; isPrivate: boolean } | null = null;
  let loaded = false;
  const copy = () => COPY[host.language()];
  const pushReader = () => host.pushToPage("reader", "reader:changed", null);

  list.onChanged(() => {
    host.pushToPage("reading-list", "reading:changed", null);
    host.pushToPage("reader", "reading:changed", null);
  });

  const extract = async (tab: HostTab): Promise<ReaderArticle | null> => {
    const contents = tab.contents;
    if (!contents || contents.isDestroyed()) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const raw = await Promise.race([
        contents.executeJavaScriptInIsolatedWorld(READER_WORLD_ID, [{ code: buildReaderScript() }]),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), EXTRACT_TIMEOUT_MS); }),
      ]);
      return parseReaderArticle(raw, tab.url);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const openFromTab = async (tab: HostTab): Promise<void> => {
    const article = isHttp(tab.url) ? await extract(tab) : null;
    if (!article) { host.toast(copy().noArticle); return; }
    current = { article, isPrivate: tab.isPrivate };
    pushReader();
    await host.openInternalPage("reader");
  };

  const store = (article: ReaderArticle): boolean => {
    try {
      list.save(article);
      host.toast(copy().saved);
      return true;
    } catch (error) {
      console.error("Failed to save the article:", error);
      host.toast(copy().failed);
      return false;
    }
  };

  const saveFromTab = async (tab: HostTab): Promise<void> => {
    if (tab.isPrivate) { host.toast(copy().private); return; }
    const { url, title, contents } = tab;
    if (!isHttp(url)) { host.toast(copy().failed); return; }
    const article = await extract(tab);
    // The page moved on while it was read: what would be saved is not what was asked for.
    if (contents && (contents.isDestroyed() || contents.getURL() !== url)) { host.toast(copy().failed); return; }
    if (article) { store(article); return; }
    // No article: a link only, and never in place of an entry that has text.
    if (list.isSaved(url)) { host.toast(copy().saved); return; }
    let site = "";
    try { site = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keep empty */ }
    store({ url, title: title.trim() || site || url, site, byline: "", blocks: [], language: "" });
  };

  const load = (): void => {
    if (loaded) return;
    loaded = true;
    try {
      const text = fs.readFileSync(settingsFile, "utf8");
      try { settings = normalizeReaderSettings(JSON.parse(text)); }
      catch { fs.renameSync(settingsFile, `${settingsFile}.damaged-${Date.now()}`); }
    } catch { /* first run */ }

    host.handle("reader:get", () => ({
      settings,
      article: current && {
        ...current.article,
        minutes: readingMinutes(current.article),
        isPrivate: current.isPrivate,
        saved: list.isSaved(current.article.url),
      },
    }));
    host.handle("reader:settings", (_event, value: unknown) => {
      settings = normalizeReaderSettings(value);
      void host.writeJson(settingsFile, settings).catch(() => undefined);
      return settings;
    });
    // The url says which article the page shows: another tab may have opened a different one since.
    host.handle("reader:save", (_event, url: unknown) =>
      !!current && !current.isPrivate && current.article.url === url && store(current.article));
    host.handle("reader:remove", (_event, url: unknown) => {
      const entry = typeof url === "string" ? list.list().find((e) => e.url === url) : undefined;
      if (!entry || !list.remove(entry.id)) return false;
      host.toast(copy().removed);
      return true;
    });
    host.handle("reader:open-original", (_event, url: unknown) => {
      if (!current || current.article.url !== url || !isHttp(url as string)) return false;
      host.openUrl(current.article.url, { isPrivate: current.isPrivate });
      return true;
    });
    host.handle("reading:list", () => list.list());
    host.handle("reading:open", async (_event, id: unknown) => {
      const stored = typeof id === "string" ? list.load(id) : null;
      if (!stored) { host.toast(copy().missing); return false; }
      // An entry saved without text has nothing to read: open the page itself.
      if (!stored.article.blocks.length) {
        if (isHttp(stored.article.url)) host.openUrl(stored.article.url);
        return true;
      }
      current = { article: stored.article, isPrivate: false };
      pushReader();
      await host.openInternalPage("reader");
      return true;
    });
    host.handle("reading:open-original", (_event, id: unknown, background: unknown) => {
      const url = typeof id === "string" ? list.load(id)?.article.url : undefined;
      if (!url || !isHttp(url)) return false;
      host.openUrl(url, { background: background === true });
      return true;
    });
    host.handle("reading:remove", (_event, id: unknown) => typeof id === "string" && list.remove(id));
    host.handle("reading:restore", (_event, id: unknown) => typeof id === "string" && list.restore(id));
  };

  return {
    load,
    openFromTab,
    saveFromTab,
    isSaved: (url: string): boolean => list.isSaved(url),
    onChanged: (listener: () => void): void => list.onChanged(listener),
    clearPrivate(): void {
      if (!current?.isPrivate) return;
      current = null;
      pushReader();
    },
    syncSource: list.syncSource,
  };
};
