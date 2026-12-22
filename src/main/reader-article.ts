// A page reduced to its text: the parser of the extraction script's result (port of the mobile ReaderArticle.kt) and the
// reader view settings. Pure module.
import { MAX_READER_BLOCKS } from "./reader-script.js";

export type BlockKind = "HEADING" | "PARAGRAPH" | "LIST_ITEM" | "QUOTE" | "CODE";
export const BLOCK_KINDS: readonly BlockKind[] = ["HEADING", "PARAGRAPH", "LIST_ITEM", "QUOTE", "CODE"];
export type ReaderBlock = { kind: BlockKind; text: string };
export type ReaderArticle = {
  title: string;
  site: string;
  byline: string;
  url: string;
  blocks: ReaderBlock[];
  /** `<html lang>` of the page; empty when unknown. */
  language: string;
};

/** Minimum amount of text (characters) for a page to count as readable. */
export const MIN_TEXT = 400;
const MAX_RAW = 8_000_000;

export const wordCount = (article: ReaderArticle): number =>
  article.blocks.reduce((sum, block) => sum + block.text.split(/[ \t\n\x0B\f\r]+/).filter(Boolean).length, 0);

/** Reading time at ~220 words a minute, at least one minute. */
export const readingMinutes = (article: ReaderArticle): number => Math.max(1, Math.floor((wordCount(article) + 110) / 220));

const normalize = (text: string): string => text.replace(/[\t\x0B\f\r ]+/g, " ").replace(/ *\n */g, "\n").trim();
const oneLine = (text: string): string => normalize(text).replace(/\n/g, " ");
const KINDS: Record<string, BlockKind> = { h: "HEADING", li: "LIST_ITEM", q: "QUOTE", pre: "CODE" };
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** A string field that may be missing or null; undefined for any other type. */
const field = (value: unknown, fallback: string): string | undefined => value === undefined || value === null ? fallback : typeof value === "string" ? value : undefined;

/** `raw` is the script's string result (or that string JSON-encoded once more). Null when the page is not an article. */
export const parseReaderArticle = (raw: unknown, url: string): ReaderArticle | null => {
  if (typeof raw !== "string" || raw.length > MAX_RAW) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
    if (typeof data === "string") data = JSON.parse(data);
  } catch { return null; }
  if (!isObject(data)) return null;
  const rawTitle = field(data.title, "");
  const site = field(data.site, "");
  const byline = field(data.byline, "");
  const pageUrl = field(data.url, "");
  const lang = field(data.lang, "");
  const list = data.blocks ?? [];
  if (rawTitle === undefined || site === undefined || byline === undefined || pageUrl === undefined || lang === undefined || !Array.isArray(list)) return null;
  const title = oneLine(rawTitle);
  const blocks: ReaderBlock[] = [];
  let body = false;
  for (const item of list.slice(0, MAX_READER_BLOCKS)) {
    if (!isObject(item)) return null;
    const tag = field(item.t, "p");
    const x = field(item.x, "");
    if (tag === undefined || x === undefined) return null;
    const kind: BlockKind = Object.hasOwn(KINDS, tag) ? KINDS[tag] : "PARAGRAPH";
    const text = kind === "CODE" ? x.trimEnd() : oneLine(x);
    if (!text.trim()) continue;
    // The page's own <h1> usually repeats the title shown above the text.
    if (kind === "HEADING" && !body && text.toLowerCase() === title.toLowerCase()) continue;
    // Consecutive duplicates (responsive markup often repeats a block).
    const last = blocks[blocks.length - 1];
    if (last && last.kind === kind && last.text === text) continue;
    if (kind !== "HEADING") body = true;
    blocks.push({ kind, text });
  }
  // Trailing headings have no text under them (end-of-article widgets).
  while (blocks[blocks.length - 1]?.kind === "HEADING") blocks.pop();
  const bodyLength = blocks.reduce((sum, block) => sum + (block.kind === "HEADING" ? 0 : block.text.length), 0);
  if (bodyLength < MIN_TEXT || blocks.filter((block) => block.kind === "PARAGRAPH").length < 2) return null;
  const source = /^https?:\/\//i.test(pageUrl.trim()) ? pageUrl.trim() : url.trim();
  return {
    title, site: oneLine(site), byline: oneLine(byline), url: source, blocks,
    language: /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/.test(lang.trim()) ? lang.trim() : "",
  };
};

export type ReaderSettings = { font: "serif" | "sans"; size: number; width: "narrow" | "medium" | "wide" };
export const DEFAULT_READER_SETTINGS: ReaderSettings = { font: "serif", size: 18, width: "medium" };
export const READER_SIZE_MIN = 13;
export const READER_SIZE_MAX = 30;

export const normalizeReaderSettings = (value: unknown): ReaderSettings => {
  const raw = isObject(value) ? value : {};
  const size = typeof raw.size === "number" && Number.isFinite(raw.size) ? Math.round(raw.size) : DEFAULT_READER_SETTINGS.size;
  return {
    font: raw.font === "sans" ? "sans" : "serif",
    size: Math.min(READER_SIZE_MAX, Math.max(READER_SIZE_MIN, size)),
    width: raw.width === "narrow" || raw.width === "wide" ? raw.width : "medium",
  };
};
