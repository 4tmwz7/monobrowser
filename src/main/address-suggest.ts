// Address bar suggestions from local data only (no network while typing). Ranking ported from the Android
// ui/palette/PaletteEngine.kt. Pure.
import { matchShortcut, shortcutLabel, type SearchShortcut } from "./search-shortcuts.js";
import {
  displayUrl, hostInputToUrl, isAboutBlankUrl, isExtensionUrl, isFileUrl, isHttpUrl, isInternalSchemeInput,
  isViewSourceUrl, looksLikeHost, recoverEmbeddedUrl, shortUrlLabel,
} from "./url-utils.js";

export type SuggestionKind = "search" | "shortcut" | "tab" | "bookmark" | "history" | "url";
export type Suggestion = { kind: SuggestionKind; title: string; detail: string; url?: string; tabId?: number };
export type SuggestLink = { url: string; title: string };
export type SuggestTab = { id: number; url: string; title: string; isPrivate: boolean };
export type SuggestInput = {
  query: string;
  tabs: readonly SuggestTab[];
  activeTabId: number | null;
  activeIsPrivate: boolean;
  bookmarks: readonly SuggestLink[];
  history: readonly SuggestLink[];
  shortcuts: readonly SearchShortcut[];
  language: "pl" | "en";
};

export const MAX_SUGGESTIONS = 8;
const MAX_TABS = 3;
const MAX_BOOKMARKS = 5;
const RESERVED_HISTORY = 2;
export const MAX_HISTORY_INPUT = 500;

const COPY = {
  pl: { search: "Szukaj", open: "Otwórz adres", switchTab: "Przełącz na kartę", shortcut: "Szukaj w: " },
  en: { search: "Search", open: "Open address", switchTab: "Switch to tab", shortcut: "Search " },
};

/** Lower case without diacritics; letters that do not decompose are mapped by hand. */
export const fold = (value: string): string =>
  value.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "")
    .replace(/ł/g, "l").replace(/ø/g, "o").replace(/đ/g, "d").replace(/ħ/g, "h").replace(/ß/g, "ss").replace(/æ/g, "ae").replace(/œ/g, "oe");

const decoded = (url: string): string => {
  try { return decodeURI(url); } catch { return url; }
};

const urlKey = (url: string): string => {
  try { return new URL(url).href.replace(/\/$/, ""); } catch { return url; }
};

/** Lower is better: host prefix < title prefix < title word start < anything else; null = no match. */
const rank = (words: string[], title: string, url: string): number | null => {
  const t = fold(title);
  const u = fold(shortUrlLabel(decoded(url)));
  // The scheme only counts when it is typed: "http" alone would match everything.
  const full = words.some((word) => word.includes("://")) ? fold(decoded(url)) : u;
  if (!words.every((word) => t.includes(word) || full.includes(word))) return null;
  const first = words[0];
  if (u.startsWith(first) || full.startsWith(first)) return 0;
  if (t.startsWith(first)) return 1;
  return t.includes(` ${first}`) ? 2 : 3;
};

/** What Enter does with the raw text (mirrors normalizeInputToUrl in main.ts). */
const enterRows = (input: string, shortcuts: readonly SearchShortcut[], language: "pl" | "en"): Suggestion[] => {
  const copy = COPY[language];
  const search: Suggestion = { kind: "search", title: input, detail: copy.search };
  const open = (url?: string): Suggestion => ({ kind: "url", title: input, detail: copy.open, ...(url ? { url } : {}) });
  if (isHttpUrl(input)) return [open(input)];
  if (isAboutBlankUrl(input) || isFileUrl(input) || isViewSourceUrl(input) || isExtensionUrl(input)) return [open()];
  if (isInternalSchemeInput(input)) return [open(recoverEmbeddedUrl(input) ?? undefined)];
  if (looksLikeHost(input)) return [open(hostInputToUrl(input))];
  const match = matchShortcut(input, shortcuts, language);
  if (!match) return [search];
  return [{ kind: "shortcut", title: match.query, detail: copy.shortcut + shortcutLabel(match.shortcut), url: match.url }, search];
};

export const suggest = (input: SuggestInput): Suggestion[] => {
  const query = input.query.trim();
  if (!query) return [];
  const out = enterRows(query, input.shortcuts, input.language);
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return out;
  const copy = COPY[input.language];

  // Tabs of the other privacy kind are never listed; the active tab is never offered.
  const open = new Map<string, SuggestTab>();
  for (const tab of input.tabs) {
    if (tab.isPrivate !== input.activeIsPrivate || tab.id === input.activeTabId || !tab.url || isAboutBlankUrl(tab.url)) continue;
    const key = urlKey(tab.url);
    if (!open.has(key)) open.set(key, tab);
  }

  type Hit = { rank: number; order: number; key: string; item: Suggestion };
  const tabHits = new Map<string, Hit>();
  let order = 0;
  const addTab = (key: string, tab: SuggestTab, score: number): void => {
    const known = tabHits.get(key);
    if (known && known.rank <= score) return;
    tabHits.set(key, {
      rank: score, order: order++, key,
      item: { kind: "tab", title: tab.title || displayUrl(tab.url), detail: `${copy.switchTab} · ${shortUrlLabel(tab.url)}`, url: tab.url, tabId: tab.id },
    });
  };
  for (const [key, tab] of open) {
    const score = rank(words, tab.title, tab.url);
    if (score !== null) addTab(key, tab, score);
  }

  const seen = new Set<string>(out.flatMap((row) => (row.url ? [urlKey(row.url)] : [])));
  const links = (list: readonly SuggestLink[], kind: "bookmark" | "history"): Hit[] => {
    const hits: Hit[] = [];
    for (const link of list) {
      if (!isHttpUrl(link.url)) continue;
      const score = rank(words, link.title, link.url);
      if (score === null) continue;
      const key = urlKey(link.url);
      const tab = open.get(key);
      if (tab) { addTab(key, tab, score); continue; }
      hits.push({ rank: score, order: order++, key, item: { kind, title: link.title || displayUrl(link.url), detail: shortUrlLabel(link.url), url: link.url } });
    }
    // Stable: the source order (newest first) is kept within a rank.
    return hits.sort((a, b) => a.rank - b.rank);
  };
  const bookmarks = links(input.bookmarks, "bookmark");
  const history = links(input.history.slice(0, MAX_HISTORY_INPUT), "history");

  const take = (hits: Hit[], limit: number): Suggestion[] => {
    const picked: Suggestion[] = [];
    for (const hit of hits) {
      if (picked.length >= limit) break;
      if (seen.has(hit.key)) continue;
      seen.add(hit.key);
      picked.push(hit.item);
    }
    return picked;
  };
  const tabs = [...tabHits.values()].sort((a, b) => a.rank - b.rank || a.order - b.order).slice(0, MAX_TABS);
  for (const hit of tabs) { out.push(hit.item); seen.add(hit.key); }
  const room = MAX_SUGGESTIONS - out.length;
  const reserved = Math.min(RESERVED_HISTORY, history.length);
  out.push(...take(bookmarks, Math.max(0, Math.min(MAX_BOOKMARKS, room - reserved))));
  out.push(...take(history, MAX_SUGGESTIONS - out.length));
  return out;
};
