// Search shortcuts of the address bar ("yt cats" or "!yt cats"). Port of the Android search/SearchShortcuts.kt. Pure.
import { isHttpUrl, isInternalSchemeInput, looksLikeHost, shortUrlLabel } from "./url-utils.js";

/** `url` holds `%s` (the encoded query) and optionally `{lang}`; a blank name means the site's host. */
export type SearchShortcut = { keyword: string; url: string; name: string };
export type ShortcutMatch = { shortcut: SearchShortcut; query: string; url: string };

export const PLACEHOLDER = "%s";
export const MAX_SHORTCUTS = 50;
export const MAX_NAME = 40;
export const MAX_URL = 2048;

export const DEFAULT_SHORTCUTS: readonly SearchShortcut[] = [
  { keyword: "w", url: "https://{lang}.wikipedia.org/w/index.php?search=%s", name: "Wikipedia" },
  { keyword: "yt", url: "https://www.youtube.com/results?search_query=%s", name: "YouTube" },
  { keyword: "g", url: "https://www.google.com/search?q=%s", name: "Google" },
  { keyword: "ddg", url: "https://duckduckgo.com/?q=%s", name: "DuckDuckGo" },
  { keyword: "gh", url: "https://github.com/search?q=%s&type=repositories", name: "GitHub" },
  { keyword: "maps", url: "https://www.openstreetmap.org/search?query=%s", name: "OpenStreetMap" },
  { keyword: "a", url: "https://allegro.pl/listing?string=%s", name: "Allegro" },
  { keyword: "tr", url: "https://translate.google.com/?sl=auto&tl={lang}&text=%s&op=translate", name: "Google Translate" },
];

// No dots, colons or slashes: a keyword can never look like a host or an address.
const KEYWORD = /^[\p{L}\p{N}_-]{1,20}$/u;
const INPUT = /^!?(\S+)\s+(.+)$/s;
const TRAILING_BANG = /^(.+?)\s+!([^\s!]+)$/s;

export const shortcutLabel = (shortcut: SearchShortcut): string =>
  shortcut.name.trim() || shortUrlLabel(shortcut.url).split(/[/?]/)[0].replace(/^\{lang\}\./, "");

/** The shortcuts in use: the stored list, or the built-in ones while the user has not changed them. */
export const effectiveShortcuts = (stored: SearchShortcut[] | null): SearchShortcut[] => stored ?? [...DEFAULT_SHORTCUTS];

/** What gets stored: null for the built-in list, so it keeps following later versions. */
export const storedShortcuts = (list: SearchShortcut[]): SearchShortcut[] | null =>
  list.length === DEFAULT_SHORTCUTS.length && list.every((entry, i) => {
    const d = DEFAULT_SHORTCUTS[i];
    return entry.keyword === d.keyword && entry.url === d.url && entry.name === d.name;
  }) ? null : list;

export const normalizeKeyword = (keyword: string): string => keyword.trim().replace(/^!/, "").toLowerCase();

export const isValidKeyword = (keyword: string): boolean => KEYWORD.test(normalizeKeyword(keyword));

/** An http(s) address with `%s` and without spaces. */
export const isValidTemplate = (url: string): boolean => {
  const v = url.trim();
  return v.length <= MAX_URL && v.includes(PLACEHOLDER) && isHttpUrl(v) && !/\s/.test(v);
};

/** Valid entries only, one per keyword. */
export const sanitizeShortcuts = (list: unknown): SearchShortcut[] => {
  const out: SearchShortcut[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(list) ? list : []) {
    const entry = raw as Partial<SearchShortcut> | null;
    if (!entry || typeof entry.keyword !== "string" || typeof entry.url !== "string") continue;
    const keyword = normalizeKeyword(entry.keyword);
    const url = entry.url.trim();
    if (!isValidKeyword(keyword) || !isValidTemplate(url) || seen.has(keyword)) continue;
    seen.add(keyword);
    out.push({ keyword, url, name: typeof entry.name === "string" ? entry.name.trim().slice(0, MAX_NAME) : "" });
    if (out.length === MAX_SHORTCUTS) break;
  }
  return out;
};

export const languageCode = (language: string): string => {
  const lower = language.toLowerCase();
  const code = ({ iw: "he", in: "id", ji: "yi", nb: "no" } as Record<string, string>)[lower] ?? lower;
  return /^[a-z]{2,3}$/.test(code) ? code : "en";
};

/** The language goes in first, so nothing typed can be taken for a placeholder. */
export const buildShortcutUrl = (template: string, query: string, language: string): string => {
  const encoded = encodeURIComponent(query.replace(/\p{Surrogate}/gu, "\ufffd"));
  return template.split("{lang}").join(languageCode(language)).split(PLACEHOLDER).join(encoded);
};

/** The shortcut search `input` stands for, or null. Addresses are never taken for a shortcut. */
export const matchShortcut = (input: string, list: readonly SearchShortcut[], lang: string): ShortcutMatch | null => {
  const trimmed = input.trim();
  if (isHttpUrl(trimmed) || looksLikeHost(trimmed) || isInternalSchemeInput(trimmed)) return null;
  const resolve = (keyword: string, rawQuery: string): ShortcutMatch | null => {
    const query = rawQuery.trim();
    const shortcut = list.find((entry) => entry.keyword === keyword.toLowerCase());
    return query && shortcut ? { shortcut, query, url: buildShortcutUrl(shortcut.url, query, lang) } : null;
  };
  const leading = INPUT.exec(trimmed);
  if (leading) {
    const hit = resolve(leading[1], leading[2]);
    if (hit) return hit;
  }
  const trailing = TRAILING_BANG.exec(trimmed);
  return trailing ? resolve(trailing[2], trailing[1]) : null;
};

/** `list` with `edited` in the place of the entry `previous` (a new one goes to the end). */
export const saveShortcut = (list: SearchShortcut[], previous: string | null, edited: SearchShortcut): SearchShortcut[] => {
  const index = list.findIndex((entry) => entry.keyword === previous);
  const next = index < 0 ? [...list, edited] : list.map((entry, i) => (i === index ? edited : entry));
  return sanitizeShortcuts(next);
};

export const removeShortcut = (list: SearchShortcut[], keyword: string): SearchShortcut[] => list.filter((entry) => entry.keyword !== keyword);

/** Another entry than `previous` already answers to `keyword`. */
export const isKeywordTaken = (list: SearchShortcut[], keyword: string, previous: string | null): boolean => {
  const k = normalizeKeyword(keyword);
  return k !== previous && list.some((entry) => entry.keyword === k);
};
