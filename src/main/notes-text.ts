// Pure helpers for note text (port of the mobile NoteText.kt). No Node imports.

export const MAX_CHARS = 200_000;
const MAX_TITLE = 80;
export const MAX_PREVIEW = 120;
const MAX_TAGS = 50;

export type NoteMeta = { id: string; title: string; preview: string; modified: number; tags: string[]; searchKey: string; blank: boolean };

// Blank as Kotlin sees it (no-break spaces and U+FEFF are text), so both sides sync the same set of notes.
const BLANK = /^[\t\n\x0B\f\r\x1C-\x1F \u1680\u2000-\u2006\u2008-\u200A\u2028\u2029\u205F\u3000]*$/;
export const isBlank = (text: string): boolean => BLANK.test(text);

const lines = (text: string): string[] => text.split(/\r\n|\n|\r/);
const LEADING_MARKUP = /^\s*(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+/;

/** First non-blank line without leading Markdown markers; empty for a blank note. */
export const title = (text: string): string => {
  const line = lines(text).map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("```")) ?? "";
  return line.replace(LEADING_MARKUP, "").trim().slice(0, MAX_TITLE);
};

/** The first content after the title line, flattened to one line. */
export const preview = (text: string): string => {
  let out = "";
  let first = true;
  for (const raw of lines(text)) {
    const line = raw.trim();
    if (!line) continue;
    if (first) { first = false; continue; }
    if (/^<!--.*-->$/.test(line)) continue;
    out += out ? ` ${line}` : line;
    if (out.length >= MAX_PREVIEW) break;
  }
  return out.slice(0, MAX_PREVIEW);
};

const linkLabel = (pageTitle: string): string => pageTitle.replace(/\s+/g, " ").trim().replace(/\[/g, "(").replace(/\]/g, ")");
const trimEndBreaks = (text: string): string => {
  let end = text.length;
  while (end > 0 && "\n \t".includes(text[end - 1])) end -= 1;
  return text.slice(0, end);
};

/** Appends a link to a page as a list item (single trailing newline). */
export const appendPage = (existing: string, pageTitle: string, url: string): string => {
  const label = linkLabel(pageTitle);
  const item = !label || label === url ? `- ${url}` : `- [${label}](${url})`;
  const base = trimEndBreaks(existing);
  return base ? `${base}\n${item}\n` : `${item}\n`;
};

/** Appends selected text as a quote with the page it came from. */
export const appendQuote = (existing: string, quote: string, pageTitle: string, url: string): string => {
  const quoted = lines(quote.trim()).map((l) => l.trim()).filter(Boolean);
  if (!quoted.length) return appendPage(existing, pageTitle, url);
  const label = linkLabel(pageTitle);
  const source = !label || label === url ? url : `[${label}](${url})`;
  const block = `${quoted.map((l) => `> ${l}`).join("\n")}\n> — ${source}`;
  const base = trimEndBreaks(existing);
  return base ? `${base}\n\n${block}\n` : `${block}\n`;
};

/** Whether an edit may be taken: a note does not grow past MAX_CHARS, a longer one can be shortened. */
export const fits = (old: string, next: string): boolean => next.length <= MAX_CHARS || next.length <= old.length;

const TAG = /(?:^|(?<=[\s([{,;]))#([\p{L}\p{N}][\p{L}\p{N}_/-]{0,49})/gu;

/** `#tags` outside code, lower case, in order of appearance, without repeats. */
export const tags = (text: string): string[] => {
  const result = new Set<string>();
  let fenced = false;
  for (const line of lines(text)) {
    if (line.trimStart().startsWith("```")) { fenced = !fenced; continue; }
    if (fenced) continue;
    for (const match of line.replace(/`[^`]*`/g, " ").matchAll(TAG)) result.add(match[1].replace(/[/-]+$/, "").toLowerCase());
    if (result.size >= MAX_TAGS) break;
  }
  return [...result].filter(Boolean).slice(0, MAX_TAGS);
};

/** Folded text for search: lower case, accents removed (ł -> l), whitespace collapsed. */
export const searchKey = (text: string): string =>
  text.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}+/gu, "").replace(/\s+/g, " ").trim();

export const noteMeta = (id: string, text: string, modified: number): NoteMeta =>
  ({ id, title: title(text), preview: preview(text), modified, tags: tags(text), searchKey: searchKey(text), blank: isBlank(text) });

/** Every word of `query` appears in the note. Blank matches all. */
export const matches = (meta: NoteMeta, query: string): boolean => {
  const words = searchKey(query).split(" ").filter(Boolean);
  const haystack = meta.searchKey || searchKey(`${meta.title} ${meta.preview}`);
  return words.every((word) => haystack.includes(word));
};

/** Notes with `tag` (null = all), then `query`; order is kept. */
export const filter = (notes: NoteMeta[], tag: string | null, query: string): NoteMeta[] =>
  notes.filter((note) => (tag === null || note.tags.includes(tag)) && matches(note, query));

/** Every tag with its count, most used first (then by name). */
export const allTags = (notes: NoteMeta[]): Array<[string, number]> => {
  const count = new Map<string, number>();
  for (const note of notes) for (const tag of note.tags) count.set(tag, (count.get(tag) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
};
