// The user's own filters (pure): rules text, up to 20 HTTPS list subscriptions, conditional download and applying the
// extra text to an adblock engine.
export const MAX_RULES_BYTES = 200_000;
export const MAX_LISTS = 20;
export const MAX_LIST_BYTES = 10 * 1024 * 1024;
export const MAX_NAME = 100;
export const MAX_URL = 2048;
export const REFRESH_MS = 4 * 24 * 60 * 60 * 1000;

export type FilterList = {
  id: string; url: string; name: string; enabled: boolean;
  /** Last successful check (ms); 0 = never downloaded. */
  updatedAt: number;
  etag: string; lastModified: string;
  /** Error code of the last attempt; empty = fine. */
  error: string;
};

export const isListId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{1,40}$/.test(id);

/** The normalized address, or null for anything but plain https. */
export const validateListUrl = (raw: unknown): string | null => {
  if (typeof raw !== "string" || raw.length > MAX_URL) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    url.hash = "";
    return url.href.length <= MAX_URL ? url.href : null;
  } catch { return null; }
};

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

export const decodeLists = (text: string): FilterList[] | null => {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  const raw = (value as { lists?: unknown } | null)?.lists;
  if (!Array.isArray(raw)) return null;
  const lists: FilterList[] = [];
  for (const item of raw as Record<string, unknown>[]) {
    const url = validateListUrl(item?.url);
    if (!url || !isListId(item.id) || lists.some((l) => l.id === item.id || l.url === url)) continue;
    lists.push({
      id: item.id, url, name: str(item.name, MAX_NAME) || new URL(url).hostname, enabled: item.enabled !== false,
      updatedAt: typeof item.updatedAt === "number" && item.updatedAt > 0 ? item.updatedAt : 0,
      etag: str(item.etag, 512), lastModified: str(item.lastModified, 128), error: str(item.error, 40),
    });
    if (lists.length >= MAX_LISTS) break;
  }
  return lists;
};

export const isDue = (list: FilterList, now: number): boolean => list.enabled && (now - list.updatedAt >= REFRESH_MS || list.updatedAt > now);

export type DownloadResult =
  | { status: "ok"; text: string; etag: string; lastModified: string }
  | { status: "unchanged" }
  | { status: "error"; error: "network" | "http" | "insecure" | "size" | "format" };

/** Conditional GET, https only (also across redirects), size limited. */
export const downloadList = async (
  url: string, previous: { etag: string; lastModified: string } | null, fetchImpl: typeof fetch = fetch,
): Promise<DownloadResult> => {
  const fail = (error: "network" | "http" | "insecure" | "size" | "format"): DownloadResult => ({ status: "error", error });
  let current = validateListUrl(url);
  if (!current) return fail("insecure");
  const headers: Record<string, string> = {};
  if (previous?.etag) headers["If-None-Match"] = previous.etag;
  if (previous?.lastModified) headers["If-Modified-Since"] = previous.lastModified;
  const signal = AbortSignal.timeout(60_000);
  try {
    for (let hop = 0; hop <= 5; hop++) {
      const response: Response = await fetchImpl(current, { headers, redirect: "manual", signal });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        const next: string | null = location ? validateListUrl(new URL(location, current).href) : null;
        if (!next) return fail("insecure");
        current = next;
        continue;
      }
      if (response.status === 304) return { status: "unchanged" };
      if (response.status !== 200) return fail("http");
      if (Number(response.headers.get("content-length") ?? 0) > MAX_LIST_BYTES) return fail("size");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > MAX_LIST_BYTES) return fail("size");
        chunks.push(chunk);
      }
      const text = Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, "");
      // A login or error page is not a filter list.
      if (!text.trim() || text.trimStart().startsWith("<")) return fail("format");
      return { status: "ok", text, etag: str(response.headers.get("etag"), 512), lastModified: str(response.headers.get("last-modified"), 128) };
    }
    return fail("http");
  } catch {
    return fail("network");
  }
};

/** Lines that are neither blank, comments, headers nor a rule the engine understands. */
export const countInvalidLines = (text: string): number => {
  const { parseFilter } = require("@ghostery/adblocker-electron") as typeof import("@ghostery/adblocker-electron");
  let invalid = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("!") || /^\[.*\]$/.test(line) || line === "#" || line.startsWith("# ")) continue;
    if (!parseFilter(line)) invalid++;
  }
  return invalid;
};

type EngineLike = { updateFromDiff(diff: { added: string[] }): boolean };

/**
 * Adds the extra rules to a built (or freshly deserialized) engine without refetching or reparsing the lists. To drop a
 * rule, start again from the cached base engine; serialize the base BEFORE calling this.
 */
export const applyExtraRules = (engine: EngineLike, text: string): void => {
  const added = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (added.length) engine.updateFromDiff({ added });
};
