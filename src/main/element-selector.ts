// CSS selectors for the element picker (port of ElementSelector.kt). isSafeSelector is the last gate before a selector
// becomes a filter rule, so a hostile page cannot smuggle other filter syntax into the user's rules.

export type NodeInfo = {
  tag: string;
  id: string | null;
  classes: string[];
  attrs: Record<string, string>;
  /** 1-based position among siblings with the same tag, and how many there are (itself included). */
  nth: number;
  sameTag: number;
};

export const STABLE_ATTRS = [
  "data-testid", "data-test-id", "data-test", "data-qa", "data-cy", "data-component", "data-role", "data-ad-slot",
  "aria-label", "role", "name", "itemprop",
] as const;
export const MAX_CHAIN = 40;
export const MAX_SELECTOR = 2048;
export const MAX_CANDIDATES = 30;
export const MAX_NTH = 9999;
const MAX_ANCHORS = 4;

const TAG = /^[a-z][a-z0-9-]{0,30}$/;
const ATTR_VALUE = /^[\p{L}\p{N} _.\-/]{1,80}$/u;
const PLAIN_IDENT = /^-?[A-Za-z_][A-Za-z0-9_-]*$/;
const GENERATED_PREFIX = /^(css|sc|jsx|svelte|emotion|ember|yui|_ngcontent|_nghost|ng)[-_]/;
const CAMEL_WORDS = /^[A-Za-z][a-z]{2,}([A-Z][a-z]{2,})+$/;

/** A class / id that looks generated and will not survive the next build or page load. */
export const looksRandom = (token: string): boolean => {
  if (!token || token.length > 60) return true;
  if (/[^\p{L}\p{N}_-]/u.test(token)) return true;
  if (GENERATED_PREFIX.test(token)) return true;
  if (token.length >= 8 && /^[0-9a-f]{8,}$/.test(token.replace(/[-_]/g, ""))) return true;
  for (const segment of token.split(/[-_]/)) {
    if (!segment) continue;
    const digits = (segment.match(/\p{Nd}/gu) ?? []).length;
    const letters = (segment.match(/\p{L}/gu) ?? []).length;
    const upper = (segment.match(/\p{Lu}/gu) ?? []).length;
    if (digits === segment.length && segment.length >= 4) return true;
    if (segment.length >= 5 && digits >= 2 && letters >= 1) return true;
    if (segment.length >= 5 && digits >= 1 && letters >= 1 && upper > 0 && /\p{Ll}/u.test(segment)) return true;
    if (segment.length >= 5 && segment.length <= 12 && upper >= 2 && !CAMEL_WORDS.test(segment) && digits === 0 && upper !== segment.length) return true;
  }
  return false;
};

/** `"value"` for an attribute selector. */
export const quoteValue = (value: string): string => `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;

/** CSS.escape for the identifiers the picker uses; null for control characters or an empty string. */
export const escapeIdent = (s: string): string | null => {
  if (!s || /[\u0000-\u001f\u007f]/.test(s)) return null;
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c.charCodeAt(0) >= 0x80 || /[A-Za-z_-]/.test(c)) out += c === "-" && s.length === 1 ? "\\-" : c;
    else if (/[0-9]/.test(c)) out += i === 0 || (i === 1 && s[0] === "-") ? `\\3${c} ` : c;
    else out += "\\" + c;
  }
  return out;
};

const stableId = (n: NodeInfo): string | null => (n.id && !looksRandom(n.id) ? n.id : null);
const stableClasses = (n: NodeInfo): string[] => [...new Set(n.classes.filter((c) => c && PLAIN_IDENT.test(c) && !looksRandom(c)))].slice(0, 6);
const stableAttrs = (n: NodeInfo): [string, string][] => STABLE_ATTRS.flatMap((name): [string, string][] => {
  const value = Object.hasOwn(n.attrs, name) ? n.attrs[name] : undefined;
  if (value === undefined || !ATTR_VALUE.test(value)) return [];
  const words = name === "role" || name === "aria-label";
  return !words && looksRandom(value.replace(/[ /.]/g, "-")) ? [] : [[name, value]];
});
const tagOf = (n: NodeInfo): string | null => (TAG.test(n.tag.toLowerCase()) ? n.tag.toLowerCase() : null);
const strong = (n: NodeInfo): boolean => stableId(n) !== null || stableAttrs(n).length > 0 || stableClasses(n).length > 0;

const simple = (n: NodeInfo): string[] => {
  const tag = tagOf(n);
  if (!tag) return [];
  const out = new Set<string>();
  const id = stableId(n);
  const escapedId = id ? escapeIdent(id) : null;
  if (escapedId) out.add("#" + escapedId);
  for (const [name, value] of stableAttrs(n)) out.add(`${tag}[${name}=${quoteValue(value)}]`);
  const escaped = stableClasses(n).map(escapeIdent).filter((c): c is string => c !== null);
  for (const c of escaped) out.add(`${tag}.${c}`);
  if (escaped.length >= 2) out.add(tag + "." + escaped.slice(0, 2).join("."));
  if (escaped.length >= 3) out.add(tag + "." + escaped.slice(0, 3).join("."));
  return [...out];
};

const step = (n: NodeInfo): string | null => {
  const tag = tagOf(n);
  if (!tag) return null;
  return n.sameTag > 1 && n.nth >= 1 ? `${tag}:nth-of-type(${n.nth})` : tag;
};

/**
 * Candidate selectors for chain[level] (chain[0] = element, then ancestors up to below body), best first; the structural
 * path is always last. rooted = the chain reaches body, so the path may start with `body > `.
 */
export const selectorCandidates = (chain: NodeInfo[], level: number, rooted = true): string[] => {
  if (level < 0 || level >= chain.length || !Number.isInteger(level)) return [];
  const out = new Set<string>();
  const add = (s: string, limit = MAX_CANDIDATES - 1): void => { if (out.size < limit && isSafeSelector(s)) out.add(s); };
  const own = simple(chain[level]);
  own.forEach((s) => add(s));
  let anchors = 0;
  for (let j = level + 1; j < chain.length && anchors < MAX_ANCHORS; j++) {
    if (!strong(chain[j])) continue;
    const anchor = simple(chain[j])[0];
    if (!anchor) continue;
    anchors++;
    const path = chain.slice(level, j).reverse().map(step);
    if (path.some((s) => s === null)) continue;
    if (own[0]) add(`${anchor} ${own[0]}`);
    add(`${anchor} > ${path.join(" > ")}`);
    if (j > level + 1) add(`${anchor} ${path.join(" > ")}`);
  }
  const full = chain.slice(level).reverse().map(step);
  if (!full.some((s) => s === null)) add((rooted ? "body > " : "") + full.join(" > "), MAX_CANDIDATES);
  return [...out];
};

/** Only what selectorCandidates can produce: tags, #id, .class, [attr="value"], :nth-of-type(n), descendant/child. */
export const isSafeSelector = (selector: string): boolean => {
  if (typeof selector !== "string" || !selector.trim() || selector.length > MAX_SELECTOR || selector !== selector.trim()) return false;
  if (!/^[\p{L}#.[]/u.test(selector)) return false;
  if (["##", "#@#", "#?#", "#$#", "/*", "*/", "\u2028", "\u2029"].some((s) => selector.includes(s))) return false;
  const forbidden = /[{};<@!$%^&|`',()+~\u0000-\u001f\u007f]/;
  const quoted = /"(?:[^"\\]|\\.)*"/g;
  for (const value of selector.match(quoted) ?? []) {
    const rest = value.replace(/\\[\\"]/g, "");
    if (forbidden.test(rest) || /[\\"]/.test(rest.slice(1, -1))) return false;
  }
  const skeleton = selector.replace(quoted, "\"\"").replace(/\\(?:3[0-9] |-)/g, "x").replace(/:nth-of-type\(\d{1,4}\)/g, "");
  if (skeleton.includes(":") || skeleton.includes("\\")) return false;
  if (skeleton.trimEnd().endsWith(">") || />\s*>/.test(skeleton)) return false;
  if (forbidden.test(skeleton) || skeleton.replace(/""/g, "").includes("\"")) return false;
  let depth = 0;
  for (const c of skeleton) {
    if (c === "[") depth++;
    if (c === "]") depth--;
    if (depth < 0 || depth > 1) return false;
  }
  return depth === 0;
};
