// Pure helpers between the browser's tab model and the handoff protocol: which tabs may leave the device, how a
// remote reorder is merged into the global tab order, how the form-field confirmation lists fields, and so on.
import { isOpenableUrl, LIMITS, type PageForm, type TabSummary } from "./handoff/protocol.js";

export type ShareableCandidate = { url: string; isPrivate: boolean; internalKind?: string | undefined };

/** Private tabs, MonoBrowser internal pages and anything that is not http(s) never leave this device. */
export const isShareableTab = (tab: ShareableCandidate): boolean => !tab.isPrivate && !tab.internalKind && isOpenableUrl(tab.url);

export const selectShareableTabs = <T extends ShareableCandidate>(tabs: readonly T[]): T[] => tabs.filter(isShareableTab);

/**
 * Applies a desired relative order of some tabs to the global tab order. The tabs in `desired` keep occupying the same
 * slots they occupied before (so unrelated tabs - other spaces, private tabs - do not move); they are only permuted
 * among those slots. Ids of `desired` unknown to `globalOrder` (or repeated) are ignored; all other tabs stay in place.
 */
export const mergeOrderIntoSlots = (globalOrder: readonly number[], desired: readonly number[]): number[] => {
  const known = new Set(globalOrder);
  const wanted = desired.filter((id, index) => known.has(id) && desired.indexOf(id) === index);
  const wantedSet = new Set(wanted);
  let next = 0;
  return globalOrder.map((id) => (wantedSet.has(id) ? wanted[next++] : id));
};

export type SummarySource = ShareableCandidate & { id: number; title: string; workspaceId: string };

/** The `tabs` reply: shareable tabs only, `ws` = space name, at most LIMITS.tabsListed entries. */
export const buildTabSummaries = (
  tabs: readonly SummarySource[],
  workspaceName: (workspaceId: string) => string,
  activeTabId: number | null,
): TabSummary[] =>
  selectShareableTabs(tabs).slice(0, LIMITS.tabsListed).map((tab) => ({
    tid: String(tab.id), url: tab.url, title: tab.title.slice(0, LIMITS.title), ws: workspaceName(tab.workspaceId).slice(0, LIMITS.wsName), active: tab.id === activeTabId,
  }));

/** Groups a remote tab list by space name, keeping the first-seen order of both groups and tabs. */
export const groupRemoteTabs = (tabs: readonly TabSummary[]): Array<{ ws: string; tabs: TabSummary[] }> => {
  const groups = new Map<string, TabSummary[]>();
  for (const tab of tabs) {
    const list = groups.get(tab.ws);
    if (list) list.push(tab);
    else groups.set(tab.ws, [tab]);
  }
  return [...groups].map(([ws, list]) => ({ ws, tabs: list }));
};

/** Field names shown in the confirmation (never the values): name, else id, else "#index (type)". */
export const formFieldLabels = (forms: readonly PageForm[], max = 8): { labels: string[]; more: number } => {
  const names: string[] = [];
  for (const form of forms) {
    const label = (form.name || form.id || `#${form.i + 1} (${form.type})`).slice(0, 48);
    if (!names.includes(label)) names.push(label);
  }
  return { labels: names.slice(0, max), more: Math.max(0, names.length - max) };
};

export type PairErrorKind = "badCode" | "notFound" | "declined" | "timeout" | "unreachable" | "disabled" | "generic";

/** Maps the English error messages of HandoffManager to a UI message kind. */
export const classifyPairError = (message: string): PairErrorKind => {
  const text = message.toLowerCase();
  if (text.includes("bad pairing code")) return "badCode";
  if (text.includes("no device is showing")) return "notFound";
  if (text.includes("declined")) return "declined";
  if (text.includes("timed out")) return "timeout";
  if (text.includes("not enabled") || text.includes("disabled")) return "disabled";
  if (text.includes("no reachable") || text.includes("econn") || text.includes("ehost") || text.includes("enet") || text.includes("etimedout")) return "unreachable";
  return "generic";
};

const MAX_WORKSPACE_NAME = 40;

/** Name of the space the acceptor creates: "<space> · <device>", within the space-name length limit. */
export const sharedWorkspaceName = (workspaceName: string, deviceName: string): string => {
  const suffix = ` · ${deviceName}`.slice(0, 24);
  const base = workspaceName.slice(0, Math.max(1, MAX_WORKSPACE_NAME - suffix.length)).trim() || "Space";
  return `${base}${suffix}`.slice(0, MAX_WORKSPACE_NAME);
};

/** Host (or the URL when it has none) for the one-line description of an incoming tab. */
export const hostOf = (url: string): string => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};

export const formatCountdown = (ms: number): string => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
