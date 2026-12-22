// Archive of inactive tabs (port of TabArchive.kt), pure: which tabs, and what happens to the list.
export const DAY_MS = 24 * 60 * 60 * 1000;
export const ARCHIVE_DAYS = [0, 7, 14, 30, 60] as const;
export const MAX_ARCHIVED = 500;

export type ArchivedTab = { url: string; title: string; archivedAt: number };
export type ArchiveState = { days: number; entries: ArchivedTab[] };

export type ArchiveCandidate = {
  id: number; url: string; isPrivate: boolean; isPinned: boolean; keepAwake: boolean; isAudible: boolean;
  /** Wall clock; 0 = unknown. */
  lastActiveAt: number;
};

const isHttp = (url: string): boolean => /^https?:\/\/[^/]/i.test(url);
export const isArchiveDays = (days: unknown): days is number => (ARCHIVE_DAYS as readonly unknown[]).includes(days);

/** May this tab be archived at all (age aside)? */
export const isArchivable = (tab: ArchiveCandidate): boolean =>
  !tab.isPrivate && !tab.isPinned && !tab.keepAwake && !tab.isAudible && isHttp(tab.url);

/** The tabs not looked at for `days` days. A tab of unknown age, or one "from the future", stays. */
export const selectForArchive = (tabs: ArchiveCandidate[], now: number, days: number, visible: ReadonlySet<number>): number[] =>
  days <= 0 ? [] : tabs
    .filter((t) => isArchivable(t) && !visible.has(t.id) && t.lastActiveAt > 0 && now - t.lastActiveAt >= days * DAY_MS)
    .map((t) => t.id);

/** `added` in front, one entry per address (the newest), at most MAX_ARCHIVED. */
export const addToArchive = (archive: ArchivedTab[], added: ArchivedTab[]): ArchivedTab[] => {
  const seen = new Set<string>();
  return [...added, ...archive].filter((e) => !seen.has(e.url) && Boolean(seen.add(e.url))).slice(0, MAX_ARCHIVED);
};

/** Backup import: replace takes theirs (unless empty), else both, newest first. */
export const mergeArchive = (ours: ArchivedTab[], theirs: ArchivedTab[], replace: boolean): ArchivedTab[] => {
  if (!theirs.length) return ours;
  return addToArchive([], replace ? theirs : [...ours, ...theirs].sort((a, b) => b.archivedAt - a.archivedAt));
};

export const decodeArchive = (text: string): ArchiveState | null => {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  const raw = value as { days?: unknown; entries?: unknown } | null;
  if (!raw || !Array.isArray(raw.entries)) return null;
  const entries: ArchivedTab[] = [];
  for (const item of raw.entries as Record<string, unknown>[]) {
    if (typeof item?.url !== "string" || !isHttp(item.url) || item.url.length > 8192) continue;
    entries.push({
      url: item.url,
      title: typeof item.title === "string" ? item.title.slice(0, 300) : "",
      archivedAt: typeof item.archivedAt === "number" && item.archivedAt > 0 ? item.archivedAt : 0,
    });
  }
  return { days: isArchiveDays(raw.days) ? raw.days : 0, entries: addToArchive([], entries) };
};
