// Page highlights: data, limits and edits (port of HighlightModel.kt). highlights.json is the same format as on mobile.
import { promises as fs } from "node:fs";
import { cleanTrackingParams } from "./tracking-params.js";

/** quote / prefix / suffix are a W3C-style TextQuoteSelector with whitespace collapsed. */
export type Highlight = { id: string; quote: string; prefix: string; suffix: string; note: string; createdAt: number };
export type PageHighlights = { key: string; url: string; title: string; noteId: string; highlights: Highlight[]; updatedAt: number };
export type HighlightData = { version: number; pages: PageHighlights[] };

export const MAX_PAGES = 1000;
export const MAX_PER_PAGE = 100;
export const MAX_QUOTE = 2000;
export const MAX_CONTEXT = 64;
export const MAX_NOTE = 5000;
export const MAX_TITLE = 300;
const MAX_KEY = 2048;

export const emptyHighlights = (): HighlightData => ({ version: 1, pages: [] });

/** Address without the fragment and without tracking parameters (what a note links to). */
export const cleanHighlightUrl = (url: string): string => cleanTrackingParams(url.trim()).split("#")[0];

/** Identity of a page: host (+ non-default port), path without trailing slash, query. Null for anything but http(s). */
export const highlightKey = (url: string): string | null => {
  const cleaned = cleanHighlightUrl(url);
  const match = /^https?:\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i.exec(cleaned);
  if (!match) return null;
  const https = cleaned.toLowerCase().startsWith("https");
  let authority = match[1].slice(match[1].lastIndexOf("@") + 1).toLowerCase();
  const port = https ? ":443" : ":80";
  if (authority.endsWith(port)) authority = authority.slice(0, -port.length);
  if (!authority || authority.startsWith(":")) return null;
  const path = match[2].replace(/\/+$/, "") || "/";
  const query = match[3] && match[3].length > 1 ? match[3] : "";
  const key = authority + path + query;
  return key.length <= MAX_KEY ? key : null;
};

export const isHighlightId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(id);
export const newHighlightId = (now = Date.now(), random = Math.floor(Math.random() * 1_679_616)): string =>
  "h" + now.toString(36) + random.toString(36);

export const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

export const findPage = (data: HighlightData, key: string): PageHighlights | undefined => data.pages.find((page) => page.key === key);

const sameSpot = (a: Highlight, b: Highlight): boolean => a.quote === b.quote && a.prefix === b.prefix && a.suffix === b.suffix;

export type AddResult = "added" | "duplicate" | "full";

export const addHighlight = (data: HighlightData, key: string, url: string, title: string, highlight: Highlight, now: number): { data: HighlightData; result: AddResult } => {
  const existing = findPage(data, key);
  if (existing) {
    if (existing.highlights.some((h) => h.id === highlight.id || sameSpot(h, highlight))) return { data, result: "duplicate" };
    if (existing.highlights.length >= MAX_PER_PAGE) return { data, result: "full" };
  }
  const page: PageHighlights = {
    key, url, noteId: existing?.noteId ?? "",
    title: collapse(title).slice(0, MAX_TITLE) || existing?.title || "",
    highlights: [...(existing?.highlights ?? []), highlight],
    updatedAt: now,
  };
  let others = data.pages.filter((p) => p.key !== key);
  if (!existing && others.length >= MAX_PAGES) others = [...others].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_PAGES - 1);
  return { data: { ...data, pages: [page, ...others] }, result: "added" };
};

const change = (data: HighlightData, key: string, transform: (page: PageHighlights) => PageHighlights): HighlightData =>
  findPage(data, key)
    ? { ...data, pages: data.pages.map((p) => (p.key === key ? transform(p) : p)).filter((p) => p.highlights.length > 0) }
    : data;

export const removeHighlight = (data: HighlightData, key: string, id: string): HighlightData =>
  change(data, key, (page) => ({ ...page, highlights: page.highlights.filter((h) => h.id !== id) }));

export const setHighlightNote = (data: HighlightData, key: string, id: string, note: string, now: number): HighlightData =>
  change(data, key, (page) => ({
    ...page, updatedAt: now,
    highlights: page.highlights.map((h) => (h.id === id ? { ...h, note: note.trim().slice(0, MAX_NOTE) } : h)),
  }));

export const setNoteId = (data: HighlightData, key: string, noteId: string): HighlightData =>
  findPage(data, key)?.noteId === noteId ? data : change(data, key, (page) => ({ ...page, noteId }));

/** replace takes theirs; otherwise every page and highlight we do not have (by id or by spot) is added. */
export const mergeHighlights = (ours: HighlightData, theirs: HighlightData, replace: boolean): HighlightData => {
  if (replace) return sanitizeHighlights(theirs);
  let pages = ours.pages;
  for (const their of theirs.pages) {
    const mine = pages.find((p) => p.key === their.key);
    if (!mine) {
      if (pages.length < MAX_PAGES) pages = [...pages, their];
      continue;
    }
    const extra = their.highlights
      .filter((t) => !mine.highlights.some((h) => h.id === t.id || sameSpot(h, t)))
      .slice(0, Math.max(0, MAX_PER_PAGE - mine.highlights.length));
    if (!extra.length) continue;
    pages = pages.map((p) => (p === mine ? { ...mine, highlights: [...mine.highlights, ...extra], updatedAt: Math.max(mine.updatedAt, their.updatedAt) } : p));
  }
  return sanitizeHighlights({ version: 1, pages });
};

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const context = (value: unknown): string => str(value).slice(0, MAX_CONTEXT).replace(/\s+/g, " ");

/** Drops what cannot be valid (a key that is not its URL's key, bad ids, empty quotes) and enforces every limit. */
export const sanitizeHighlights = (value: unknown): HighlightData => {
  const seenKeys = new Set<string>();
  const pages: PageHighlights[] = [];
  for (const rawPage of list(obj(value).pages)) {
    const page = obj(rawPage);
    const key = str(page.key);
    const url = cleanHighlightUrl(str(page.url));
    if (!key || highlightKey(url) !== key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const seenIds = new Set<string>();
    const highlights: Highlight[] = [];
    for (const rawHighlight of list(page.highlights)) {
      const h = obj(rawHighlight);
      const id = str(h.id);
      const quote = collapse(str(h.quote));
      if (!isHighlightId(id) || !quote || quote.length > MAX_QUOTE || seenIds.has(id)) continue;
      seenIds.add(id);
      highlights.push({ id, quote, prefix: context(h.prefix), suffix: context(h.suffix), note: str(h.note).trim().slice(0, MAX_NOTE), createdAt: num(h.createdAt) });
      if (highlights.length >= MAX_PER_PAGE) break;
    }
    if (!highlights.length) continue;
    const noteId = str(page.noteId);
    pages.push({
      key, url, title: collapse(str(page.title)).slice(0, MAX_TITLE),
      noteId: /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(noteId) ? noteId : "",
      highlights, updatedAt: num(page.updatedAt),
    });
  }
  pages.sort((a, b) => b.updatedAt - a.updatedAt);
  return { version: 1, pages: pages.slice(0, MAX_PAGES) };
};

/** Null when the text is not a highlights file at all. */
export const decodeHighlights = (text: string): HighlightData | null => {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? sanitizeHighlights(value) : null;
  } catch {
    return null;
  }
};

/** Reads a stored file; a damaged one is renamed aside (never overwritten) and reads as null, like a missing one. */
export const loadFileOrQuarantine = async <T>(filePath: string, decode: (text: string) => T | null): Promise<T | null> => {
  let text: string;
  try {
    text = await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const value = decode(text);
  if (value === null) await fs.rename(filePath, `${filePath}.damaged-${Date.now()}`);
  return value;
};
