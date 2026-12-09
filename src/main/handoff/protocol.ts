// Application messages of the handoff protocol (JSON inside the encrypted channel) and their strict validation.
// Everything arriving from the peer is untrusted: every parser returns a sanitized copy or null. Pure.
import { isDeviceId } from "./pairing.js";

export type Platform = "desktop" | "android";
export type Stamp = { ts: number; by: string };

export type PageScroll = { fraction: number; anchor: { id: string; offset: number } | null };
export type PageForm = { i: number; id: string | null; name: string | null; type: string; value?: string; checked?: boolean };
export type PageMedia = { i: number; tag: "video" | "audio"; src: string; t: number; d: number | null; paused: boolean };
export type HandoffTab = { url: string; title: string; ws?: string; scroll?: PageScroll; forms?: PageForm[]; media?: PageMedia[] };
export type TabSummary = { tid: string; url: string; title: string; ws: string; active: boolean };

/** One shared tab in a co-browsing session: last-writer-wins registers (see cobrowse.ts). */
export type TabRecord = { gid: string; url: string; title: string; nav: Stamp; pos: number; posStamp: Stamp; del: boolean; delStamp: Stamp };

export type Message =
  | { t: "hello"; v: number; name: string; platform: Platform; app: string; caps: string[] }
  | { t: "ping"; n: number }
  | { t: "pong"; n: number }
  | { t: "tabs.get"; rid: string }
  | { t: "tabs"; rid: string; tabs: TabSummary[] }
  | { t: "handoff.offer"; rid: string; tab: HandoffTab }
  | { t: "handoff.result"; rid: string; status: "opened" | "dismissed" | "error" }
  | { t: "handoff.pull"; rid: string; tid: string }
  | { t: "handoff.tab"; rid: string; tab: HandoffTab | null }
  | { t: "pair.confirm"; ok: boolean }
  | { t: "cobrowse.invite"; sid: string; ws: string }
  | { t: "cobrowse.accept"; sid: string }
  | { t: "cobrowse.decline"; sid: string }
  | { t: "cobrowse.stop"; sid: string }
  | { t: "cobrowse.sync"; sid: string; tabs: TabRecord[] }
  | { t: "cobrowse.follow"; sid: string; on: boolean }
  | { t: "cobrowse.view"; sid: string; gid: string; fraction: number };

export const LIMITS = {
  url: 8192, title: 512, name: 64, wsName: 64, app: 32, caps: 16, capLength: 32,
  tabsListed: 200, forms: 100, formValue: 4096, formName: 128, media: 16, records: 500, anchorId: 256,
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown, max: number): string | null => (typeof value === "string" && value.length <= max ? value : null);
const clean = (value: unknown, max: number): string => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max) : "");
const int = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) ? value : null);
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const id16 = (value: unknown): string | null => (typeof value === "string" && /^[0-9a-f]{16}$/.test(value) ? value : null);
const requestId = (value: unknown): string | null => (typeof value === "string" && /^[0-9a-zA-Z_-]{1,32}$/.test(value) ? value : null);

/** Only http(s) pages may be opened on behalf of a peer. */
export const isOpenableUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length === 0 || value.length > LIMITS.url) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0;
  } catch {
    return false;
  }
};

const parseStamp = (value: unknown): Stamp | null => {
  if (!isRecord(value)) return null;
  const ts = int(value.ts);
  const by = value.by;
  if (ts === null || ts < 0 || !isDeviceId(by)) return null;
  return { ts, by };
};

export const parseTabRecord = (value: unknown): TabRecord | null => {
  if (!isRecord(value)) return null;
  const gid = id16(value.gid);
  const nav = parseStamp(value.nav);
  const posStamp = parseStamp(value.posStamp);
  const delStamp = parseStamp(value.delStamp);
  const pos = finite(value.pos);
  if (!gid || !nav || !posStamp || !delStamp || pos === null || typeof value.del !== "boolean") return null;
  if (!isOpenableUrl(value.url)) return null;
  return { gid, url: value.url, title: clean(value.title, LIMITS.title), nav, pos, posStamp, del: value.del, delStamp };
};

export const parseHandoffTab = (value: unknown): HandoffTab | null => {
  if (!isRecord(value) || !isOpenableUrl(value.url)) return null;
  const tab: HandoffTab = { url: value.url, title: clean(value.title, LIMITS.title) };
  if (typeof value.ws === "string") tab.ws = clean(value.ws, LIMITS.wsName);
  if (isRecord(value.scroll)) {
    const fraction = finite(value.scroll.fraction);
    if (fraction !== null) {
      let anchor: PageScroll["anchor"] = null;
      if (isRecord(value.scroll.anchor)) {
        const anchorId = str(value.scroll.anchor.id, LIMITS.anchorId);
        const offset = finite(value.scroll.anchor.offset);
        if (anchorId && offset !== null) anchor = { id: anchorId, offset: Math.max(-100000, Math.min(100000, offset)) };
      }
      tab.scroll = { fraction: Math.max(0, Math.min(1, fraction)), anchor };
    }
  }
  if (Array.isArray(value.forms)) {
    const forms: PageForm[] = [];
    for (const raw of value.forms.slice(0, LIMITS.forms)) {
      if (!isRecord(raw)) continue;
      const i = int(raw.i);
      const type = str(raw.type, 32);
      if (i === null || i < 0 || !type || type === "password" || type === "hidden" || type === "file") continue;
      const form: PageForm = { i, id: str(raw.id, LIMITS.formName), name: str(raw.name, LIMITS.formName), type };
      if (typeof raw.value === "string" && raw.value.length <= LIMITS.formValue) form.value = raw.value;
      if (typeof raw.checked === "boolean") form.checked = raw.checked;
      forms.push(form);
    }
    if (forms.length > 0) tab.forms = forms;
  }
  if (Array.isArray(value.media)) {
    const media: PageMedia[] = [];
    for (const raw of value.media.slice(0, LIMITS.media)) {
      if (!isRecord(raw)) continue;
      const i = int(raw.i);
      const t = finite(raw.t);
      if (i === null || i < 0 || t === null || t < 0 || (raw.tag !== "video" && raw.tag !== "audio")) continue;
      media.push({ i, tag: raw.tag, src: clean(raw.src, LIMITS.url), t, d: finite(raw.d), paused: raw.paused !== false });
    }
    if (media.length > 0) tab.media = media;
  }
  return tab;
};

export const parseMessage = (raw: unknown): Message | null => {
  if (!isRecord(raw) || typeof raw.t !== "string") return null;
  switch (raw.t) {
    case "hello": {
      const v = int(raw.v);
      if (v === null || (raw.platform !== "desktop" && raw.platform !== "android")) return null;
      const caps = Array.isArray(raw.caps) ? raw.caps.filter((cap): cap is string => typeof cap === "string" && cap.length <= LIMITS.capLength).slice(0, LIMITS.caps) : [];
      return { t: "hello", v, name: clean(raw.name, LIMITS.name).trim() || "Device", platform: raw.platform, app: clean(raw.app, LIMITS.app), caps };
    }
    case "ping":
    case "pong": {
      const n = int(raw.n);
      return n === null ? null : { t: raw.t, n };
    }
    case "tabs.get": {
      const rid = requestId(raw.rid);
      return rid ? { t: "tabs.get", rid } : null;
    }
    case "tabs": {
      const rid = requestId(raw.rid);
      if (!rid || !Array.isArray(raw.tabs)) return null;
      const tabs: TabSummary[] = [];
      for (const item of raw.tabs.slice(0, LIMITS.tabsListed)) {
        if (!isRecord(item) || !isOpenableUrl(item.url)) continue;
        const tid = str(item.tid, 32);
        if (!tid) continue;
        tabs.push({ tid, url: item.url, title: clean(item.title, LIMITS.title), ws: clean(item.ws, LIMITS.wsName), active: item.active === true });
      }
      return { t: "tabs", rid, tabs };
    }
    case "handoff.offer": {
      const rid = requestId(raw.rid);
      const tab = parseHandoffTab(raw.tab);
      return rid && tab ? { t: "handoff.offer", rid, tab } : null;
    }
    case "handoff.result": {
      const rid = requestId(raw.rid);
      if (!rid || (raw.status !== "opened" && raw.status !== "dismissed" && raw.status !== "error")) return null;
      return { t: "handoff.result", rid, status: raw.status };
    }
    case "handoff.pull": {
      const rid = requestId(raw.rid);
      const tid = str(raw.tid, 32);
      return rid && tid ? { t: "handoff.pull", rid, tid } : null;
    }
    case "handoff.tab": {
      const rid = requestId(raw.rid);
      if (!rid) return null;
      if (raw.tab === null) return { t: "handoff.tab", rid, tab: null };
      const tab = parseHandoffTab(raw.tab);
      return tab ? { t: "handoff.tab", rid, tab } : null;
    }
    case "pair.confirm":
      return typeof raw.ok === "boolean" ? { t: "pair.confirm", ok: raw.ok } : null;
    case "cobrowse.invite": {
      const sid = id16(raw.sid);
      return sid ? { t: "cobrowse.invite", sid, ws: clean(raw.ws, LIMITS.wsName) } : null;
    }
    case "cobrowse.accept":
    case "cobrowse.decline":
    case "cobrowse.stop": {
      const sid = id16(raw.sid);
      return sid ? { t: raw.t, sid } : null;
    }
    case "cobrowse.sync": {
      const sid = id16(raw.sid);
      if (!sid || !Array.isArray(raw.tabs)) return null;
      const tabs = raw.tabs.slice(0, LIMITS.records).map(parseTabRecord).filter((record): record is TabRecord => record !== null);
      return { t: "cobrowse.sync", sid, tabs };
    }
    case "cobrowse.follow": {
      const sid = id16(raw.sid);
      return sid && typeof raw.on === "boolean" ? { t: "cobrowse.follow", sid, on: raw.on } : null;
    }
    case "cobrowse.view": {
      const sid = id16(raw.sid);
      const gid = id16(raw.gid);
      const fraction = finite(raw.fraction);
      return sid && gid && fraction !== null ? { t: "cobrowse.view", sid, gid, fraction: Math.max(0, Math.min(1, fraction)) } : null;
    }
    default:
      return null;
  }
};
