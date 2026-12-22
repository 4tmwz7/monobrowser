// The Markdown note that mirrors the highlights of one page (port of HighlightMarkdown.kt). Only the text between the two
// comment markers belongs to the app; everything else in the note is the user's.
import { collapse, type PageHighlights } from "./highlight-model.js";

export const HIGHLIGHT_TAG = "#highlights";
export const HIGHLIGHT_END = "<!-- /monobrowser:highlights -->";

export const highlightBegin = (key: string): string =>
  "<!-- monobrowser:highlights " + key.replace(/[\n\r]/g, " ").replace(/</g, "%3C").replace(/>/g, "%3E") + " -->";

/** Text that must never close the section early or open a comment inside it. */
const safe = (text: string): string => text.replace(/<!--/g, "&lt;!--").replace(/-->/g, "--&gt;");

const shortLabel = (url: string): string => url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");

export const highlightHeader = (page: PageHighlights): string =>
  `# ${safe(collapse(page.title) || shortLabel(page.url))}\n\n${page.url}\n\n${HIGHLIGHT_TAG}\n`;

export const highlightSection = (page: PageHighlights): string => {
  let out = highlightBegin(page.key);
  for (const h of page.highlights) {
    out += "\n\n" + h.quote.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => "> " + safe(l)).join("\n");
    const note = h.note.trim();
    if (note) out += "\n\n" + note.split(/\r?\n/).map((l) => safe(l.trimEnd())).join("\n");
  }
  return out + "\n\n" + HIGHLIGHT_END;
};

export const newHighlightNote = (page: PageHighlights): string => `${highlightHeader(page)}\n${highlightSection(page)}\n`;

/** [start, endExclusive] of the section of key: the innermost begin marker before the first end marker after it. */
export const findHighlightSection = (text: string, key: string): [number, number] | null => {
  const begin = highlightBegin(key);
  const first = text.indexOf(begin);
  if (first < 0) return null;
  const end = text.indexOf(HIGHLIGHT_END, first + begin.length);
  if (end < 0) return null;
  return [text.lastIndexOf(begin, end), end + HIGHLIGHT_END.length];
};

export const hasHighlightSection = (text: string, key: string): boolean => findHighlightSection(text, key) !== null;

export const applyHighlightSection = (existing: string, page: PageHighlights): string => {
  const section = highlightSection(page);
  const range = findHighlightSection(existing, page.key);
  if (range) return existing.slice(0, range[0]) + section + existing.slice(range[1]);
  const base = existing.trimEnd();
  return base ? `${base}\n\n${section}\n` : `${section}\n`;
};

export const removeHighlightSection = (existing: string, key: string): string => {
  const range = findHighlightSection(existing, key);
  if (!range) return existing;
  const before = existing.slice(0, range[0]).trimEnd();
  const after = existing.slice(range[1]).trim();
  if (!before && !after) return "";
  if (!before) return after + "\n";
  if (!after) return before + "\n";
  return `${before}\n\n${after}\n`;
};

/** True when the text holds nothing but what highlightHeader writes: the user added nothing. */
export const isHighlightScaffold = (text: string, pageUrl: string): boolean => {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.filter((l) => l.startsWith("# ")).length > 1) return false;
  return lines.every((l) => l.startsWith("# ") || l === pageUrl || l === HIGHLIGHT_TAG);
};
