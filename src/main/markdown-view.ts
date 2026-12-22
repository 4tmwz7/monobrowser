// Safe Markdown for the notebook: the text becomes a description of elements (a fixed set of tags, http(s) links only),
// which buildMdDom turns into DOM nodes through textContent. markdown-lite.ts produces HTML strings, so it is not used here.
// Browser-safe (the side panel bundles it) - no Node imports.

export type MdElement = { tag: string; children: MdNode[]; href?: string; checked?: boolean };
export type MdNode = string | MdElement;

const INLINE = /`([^`\n]{1,1000})`|\[([^\[\]\n]{0,500})\]\((https?:\/\/(?:[^()\s]|\([^()\s]{0,500}\)){1,2000})\)|(https?:\/\/[^\s<>"'`]{1,2000})|\*\*([^*\n]{1,1000})\*\*|(?<![*\w])\*([^*\s\n][^*\n]{0,1000})\*(?![*\w])|(?<![_\w])_([^_\s\n][^_\n]{0,1000})_(?![_\w])|(?<=^|[\s([{,;])(#[\p{L}\p{N}][\p{L}\p{N}_/-]{0,49})/u;

const el = (tag: string, children: MdNode[], extra: Partial<MdElement> = {}): MdElement => ({ tag, children, ...extra });

export const parseInline = (text: string, depth = 0): MdNode[] => {
  const out: MdNode[] = [];
  const scan = new RegExp(INLINE.source, "gu");
  let at = 0;
  for (let match = scan.exec(text); match; match = scan.exec(text)) {
    const [all, code, label, linkUrl, bare, bold, star, underscore, tag] = match;
    if (match.index > at) out.push(text.slice(at, match.index));
    at = match.index + all.length;
    const inner = (value: string): MdNode[] => depth < 3 ? parseInline(value, depth + 1) : [value];
    if (code !== undefined) out.push(el("code", [code]));
    else if (linkUrl !== undefined) out.push(el("a", [label || linkUrl], { href: linkUrl }));
    else if (bare !== undefined) {
      const url = bare.replace(/[.,;:)\]]+$/, "");
      out.push(el("a", [url], { href: url }));
      at = match.index + url.length;
      scan.lastIndex = at;
    } else if (bold !== undefined) out.push(el("strong", inner(bold)));
    else if (star !== undefined || underscore !== undefined) out.push(el("em", inner(star ?? underscore)));
    else out.push(el("span", [tag]));
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
};

export const parseMarkdown = (source: string): MdElement[] => {
  const lines = source.split(/\r\n|\n|\r/);
  const out: MdElement[] = [];
  let paragraph: string[] = [];
  let quote: string[] = [];
  let list: MdElement | null = null;
  const flush = (): void => {
    if (paragraph.length) out.push(el("p", parseInline(paragraph.join(" "))));
    if (quote.length) out.push(el("blockquote", quote.flatMap((line, i) => i ? [el("br", []), ...parseInline(line)] : parseInline(line))));
    paragraph = [];
    quote = [];
    list = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line.startsWith("```")) {
      flush();
      const code: string[] = [];
      for (i += 1; i < lines.length && !lines[i].trim().startsWith("```"); i += 1) code.push(lines[i]);
      out.push(el("pre", [el("code", [code.join("\n")])]));
      continue;
    }
    if (!line) { flush(); continue; }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) { flush(); out.push(el(`h${heading[1].length}`, parseInline(heading[2]))); continue; }
    if (/^([-*_])(\s*\1){2,}$/.test(line)) { flush(); out.push(el("hr", [])); continue; }
    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) {
      if (paragraph.length || list) flush();
      quote.push(quoted[1]);
      continue;
    }
    const item = /^(?:([-*+])|\d{1,9}[.)])\s+(.*)$/.exec(line);
    if (item) {
      const tag = item[1] ? "ul" : "ol";
      if (!list || list.tag !== tag) {
        flush();
        list = el(tag, []);
        out.push(list);
      }
      const task = /^\[([ xX])\](?:\s+(.*))?$/.exec(item[2]);
      list.children.push(task
        ? el("li", [el("input", [], { checked: task[1] !== " " }), ...parseInline(task[2] ?? "")])
        : el("li", parseInline(item[2])));
      continue;
    }
    if (quote.length || list) flush();
    paragraph.push(line);
  }
  flush();
  return out;
};

/** Self-contained (also embedded in the notes page through toString()): no references to anything outside. */
export function buildMdDom(doc: any, parent: any, nodes: any[], openLink: (url: string) => void): void {
  for (const node of nodes) {
    if (typeof node === "string") { parent.appendChild(doc.createTextNode(node)); continue; }
    const element = doc.createElement(node.tag);
    if (node.tag === "a") {
      element.href = node.href;
      element.addEventListener("click", (event: any) => { event.preventDefault(); openLink(node.href); });
      element.addEventListener("auxclick", (event: any) => { event.preventDefault(); });
    }
    if (node.tag === "input") { element.type = "checkbox"; element.disabled = true; element.checked = !!node.checked; }
    if (node.tag === "span") element.className = "md-tag";
    buildMdDom(doc, element, node.children, openLink);
    parent.appendChild(element);
  }
}

/**
 * Autosave of one editor, shared by the notes page (embedded through toString(), so self-contained) and the side panel.
 * `write` gets the text the edit started from, so a version changed elsewhere is not lost. The id of a new note is made
 * by the caller, so saving never has to wait for an answer.
 */
export function createNoteSaver(
  write: (id: string, text: string, base: string) => Promise<unknown>,
  onState: (state: "saving" | "saved" | "error") => void,
  delay = 500,
) {
  let note: { id: string; base: string; text: string } | null = null;
  let timer: any = null;
  const flush = (): Promise<void> => {
    clearTimeout(timer);
    const current = note;
    if (!current || current.text === current.base) return Promise.resolve();
    const base = current.base;
    const text = current.text;
    current.base = text;
    const failed = () => { if (current.base === text) current.base = base; onState("error"); };
    return write(current.id, text, base).then((id) => { if (id) onState("saved"); else failed(); }, failed);
  };
  return {
    flush,
    open(id: string, text: string): void { void flush(); note = { id, base: text, text }; },
    /** Forgets the note without saving (it was deleted). */
    drop(): void { clearTimeout(timer); note = null; },
    input(text: string): void {
      if (!note) return;
      note.text = text;
      onState("saving");
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    id: (): string | null => note ? note.id : null,
    text: (): string => note ? note.text : "",
    dirty: (): boolean => !!note && note.text !== note.base,
  };
}

export const newClientNoteId = (): string => `n-${Date.now().toString(36)}-${Math.floor(Math.random() * 46656).toString(36)}`;
