// `host##selector` lines in the user's own filter rules (port of ElementRules.kt). Pure text handling.
import { isSafeSelector } from "./element-selector.js";

export type RemovedElement = { selector: string; line: string };

// A compact public-suffix list (no PSL dependency), as on mobile.
const PUBLIC_SUFFIXES = new Set((
  "co.uk org.uk ac.uk gov.uk ltd.uk plc.uk me.uk net.uk nhs.uk sch.uk com.pl net.pl org.pl edu.pl gov.pl info.pl biz.pl waw.pl " +
  "com.au net.au org.au edu.au gov.au co.jp ne.jp or.jp ac.jp go.jp co.nz org.nz net.nz com.br net.br org.br gov.br co.in net.in " +
  "org.in gov.in co.za org.za gov.za com.cn net.cn org.cn gov.cn com.tw com.hk com.sg com.mx com.ar com.tr co.kr or.kr com.ua " +
  "co.il co.id com.my com.ph com.vn co.th com.es com.co com.ru co.at or.at gv.at github.io gitlab.io appspot.com herokuapp.com " +
  "vercel.app netlify.app pages.dev workers.dev blogspot.com web.app firebaseapp.com azurewebsites.net cloudfront.net " +
  "amazonaws.com glitch.me repl.co surge.sh now.sh fly.dev onrender.com wordpress.com tumblr.com neocities.org codeberg.page " +
  "ngrok.io ngrok-free.app duckdns.org no-ip.org"
).split(" "));
const SECOND_LEVEL = new Set("co com org net gov edu ac or ne go gv mil sch nom ltd plc".split(" "));

export const isPublicSuffix = (host: string): boolean => {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (!h.includes(".") || PUBLIC_SUFFIXES.has(h)) return true;
  const labels = h.split(".");
  return labels.length === 2 && labels[1].length === 2 && SECOND_LEVEL.has(labels[0]);
};

/** The exact host a rule may be written for; null for IPv6, junk, single labels (except localhost) and public suffixes. */
export const ruleHost = (pageHost: string | null | undefined): string | null => {
  const host = pageHost?.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253) return null;
  const labels = host.split(".");
  if (!labels.every((l) => /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/.test(l))) return null;
  if (labels.length === 1) return host === "localhost" ? host : null;
  return isPublicSuffix(host) ? null : host;
};

export const buildElementRule = (pageHost: string | null | undefined, selector: string): string | null => {
  const host = ruleHost(pageHost);
  return host && isSafeSelector(selector) ? `${host}##${selector}` : null;
};

export const elementRulesForHost = (rulesText: string, pageHost: string | null | undefined): RemovedElement[] => {
  const host = ruleHost(pageHost);
  if (!host) return [];
  const found = new Map<string, RemovedElement>();
  for (const raw of rulesText.split("\n")) {
    const line = raw.trim();
    const i = line.indexOf("##");
    if (i <= 0 || line.startsWith("!") || line.startsWith("#")) continue;
    const selector = line.slice(i + 2);
    if (line.slice(0, i).toLowerCase() !== host || !selector.trim() || selector.startsWith("+js(") || selector.startsWith("^")) continue;
    found.set(line, { selector, line });
  }
  return [...found.values()];
};

export const addRuleLine = (rulesText: string, rule: string): string => {
  if (rulesText.split("\n").some((l) => l.trim() === rule)) return rulesText;
  const base = !rulesText || rulesText.endsWith("\n") ? rulesText : rulesText + "\n";
  return `${base}${rule}\n`;
};

export const removeRuleLine = (rulesText: string, rule: string): string =>
  rulesText.split("\n").filter((l) => l.trim() !== rule).join("\n");
