// Electron side of the user's filters: user-rules.txt, custom-filters.json, the list cache in "filters/" and IPC `filters:`.
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  countInvalidLines, decodeLists, downloadList, isDue, isListId, MAX_LISTS, MAX_NAME, MAX_RULES_BYTES, validateListUrl, type FilterList,
} from "./custom-filters.js";
import { addRuleLine, elementRulesForHost, removeRuleLine, type RemovedElement } from "./element-rules.js";
import type { FeatureHost } from "./feature-host.js";
import { loadFileOrQuarantine } from "./highlight-model.js";

export type FiltersState = {
  userRules: string;
  invalid: number;
  lists: { id: string; url: string; name: string; enabled: boolean; updatedAt: number; error: string }[];
};

const CHECK_MS = 6 * 60 * 60 * 1000;

export const createFiltersRuntime = (host: FeatureHost, deps: { rebuild(): Promise<void>; fetch?: typeof fetch }) => {
  let rules = "";
  let lists: FilterList[] = [];
  let rulesWritable = false;
  let listsWritable = false;
  let loading: Promise<void> | null = null;
  let rulesQueue: Promise<unknown> = Promise.resolve();
  let rebuilding: Promise<void> | null = null;
  let rebuildAgain = false;
  let timer: NodeJS.Timeout | null = null;
  const refreshing = new Set<string>();

  const rulesPath = () => host.dataPath("user-rules.txt");
  const configPath = () => host.dataPath("custom-filters.json");
  const listPath = (id: string) => path.join(host.dataPath("filters"), `${id}.txt`);
  const tooBig = (text: string): boolean => Buffer.byteLength(text, "utf8") > MAX_RULES_BYTES;

  const load = (): Promise<void> => (loading ??= (async () => {
    try {
      const text = await loadFileOrQuarantine(rulesPath(), (t) => (tooBig(t) || t.includes("\0") ? null : t));
      rules = text ?? "";
      rulesWritable = true;
    } catch (error) { console.error("filters: cannot read the rules", error); }
    try {
      lists = (await loadFileOrQuarantine(configPath(), decodeLists)) ?? [];
      listsWritable = true;
    } catch (error) { console.error("filters: cannot read the list settings", error); }
    timer = setInterval(() => { void refresh(); }, CHECK_MS);
    timer.unref?.();
    // Not awaited: start-up must not wait for the network.
    void refresh();
  })());

  const state = (): FiltersState => ({
    userRules: rules,
    invalid: countInvalidLines(rules),
    lists: lists.map(({ id, url, name, enabled, updatedAt, error }) => ({ id, url, name, enabled, updatedAt, error })),
  });
  const push = (): void => host.pushToPage("settings", "filters:changed", state());

  /** Calls made while a rebuild runs collapse into one more run. */
  const rebuild = (): Promise<void> => {
    if (rebuilding) { rebuildAgain = true; return rebuilding; }
    rebuilding = (async () => {
      try {
        do { rebuildAgain = false; await deps.rebuild(); } while (rebuildAgain);
      } catch (error) { console.error("filters: rebuild failed", error); }
      finally { rebuilding = null; }
    })();
    return rebuilding;
  };

  const saveLists = async (): Promise<void> => {
    if (listsWritable) await host.writeJson(configPath(), { version: 1, lists });
  };

  /** Edits are queued so that two of them never race on the text or the temporary file. */
  const editRules = (edit: (text: string) => string): Promise<boolean> => {
    const task = rulesQueue.then(async () => {
      await load();
      const next = edit(rules);
      if (next === rules) return false;
      if (!rulesWritable || tooBig(next)) throw new Error("rules cannot be saved");
      const temporary = `${rulesPath()}.tmp`;
      await fs.writeFile(temporary, next, "utf8");
      await fs.rename(temporary, rulesPath());
      rules = next;
      push();
      await rebuild();
      return true;
    });
    rulesQueue = task.catch(() => undefined);
    return task;
  };

  const addRule = async (rule: string): Promise<void> => {
    if (!rule.trim() || rule.includes("\n") || rule.includes("\r")) throw new Error("bad rule");
    await editRules((text) => addRuleLine(text, rule.trim()));
  };
  const removeRule = async (rule: string): Promise<void> => { await editRules((text) => removeRuleLine(text, rule.trim())); };

  /** Downloads one list; true when its cached text changed. */
  const update = async (list: FilterList): Promise<boolean> => {
    if (refreshing.has(list.id)) return false;
    refreshing.add(list.id);
    try {
      const cached = await fs.stat(listPath(list.id)).then(() => true, () => false);
      const result = await downloadList(list.url, cached ? list : null, deps.fetch);
      // Removed while downloading.
      if (!lists.includes(list)) return false;
      if (result.status === "error") { list.error = result.error; return false; }
      list.error = "";
      list.updatedAt = Date.now();
      if (result.status === "unchanged") return false;
      await fs.mkdir(path.dirname(listPath(list.id)), { recursive: true });
      await fs.writeFile(`${listPath(list.id)}.tmp`, result.text, "utf8");
      await fs.rename(`${listPath(list.id)}.tmp`, listPath(list.id));
      list.etag = result.etag;
      list.lastModified = result.lastModified;
      return true;
    } catch (error) {
      console.error("filters: updating a list failed", error);
      list.error = "network";
      return false;
    } finally { refreshing.delete(list.id); }
  };

  /** Without arguments: the lists older than four days. With an id: that one; "all": every enabled list. */
  const refresh = async (which?: string): Promise<void> => {
    await load();
    const due = lists.filter((l) => (which === undefined ? isDue(l, Date.now()) : which === "all" ? l.enabled : l.id === which));
    if (!due.length) return;
    let changed = false;
    for (const list of due) if (await update(list) && list.enabled) changed = true;
    await saveLists();
    push();
    if (changed) await rebuild();
  };

  const extraRulesText = async (): Promise<string> => {
    await load();
    const parts = [rules];
    for (const list of lists) {
      if (list.enabled) parts.push(await fs.readFile(listPath(list.id), "utf8").catch(() => ""));
    }
    return parts.filter(Boolean).join("\n");
  };

  const userRulesText = async (): Promise<string> => { await load(); return rules; };
  const rulesForHost = (hostName: string): RemovedElement[] => elementRulesForHost(rules, hostName);

  host.handle("filters:get", async () => { await load(); return state(); });
  host.handle("filters:save-rules", async (_event, text: unknown) => {
    if (typeof text !== "string" || text.length > MAX_RULES_BYTES || tooBig(text) || text.includes("\0")) return { error: "size", state: state() };
    try { await editRules(() => text.replace(/\r\n?/g, "\n")); } catch { return { error: "save", state: state() }; }
    return { state: state() };
  });
  host.handle("filters:add-list", async (_event, rawUrl: unknown, rawName: unknown) => {
    await load();
    const url = validateListUrl(rawUrl);
    if (!url) return { error: "url", state: state() };
    if (lists.some((l) => l.url === url)) return { error: "duplicate", state: state() };
    if (lists.length >= MAX_LISTS) return { error: "limit", state: state() };
    const name = (typeof rawName === "string" ? rawName.trim().slice(0, MAX_NAME) : "") || new URL(url).hostname;
    const id = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    lists.push({ id, url, name, enabled: true, updatedAt: 0, etag: "", lastModified: "", error: "" });
    await refresh(id);
    return { state: state() };
  });
  host.handle("filters:remove-list", async (_event, id: unknown) => {
    await load();
    if (isListId(id) && lists.some((l) => l.id === id)) {
      const removed = lists.find((l) => l.id === id)!;
      lists = lists.filter((l) => l !== removed);
      await saveLists();
      await fs.rm(listPath(id), { force: true });
      if (removed.enabled) await rebuild();
    }
    return { state: state() };
  });
  host.handle("filters:toggle-list", async (_event, id: unknown, enabled: unknown) => {
    await load();
    const list = isListId(id) ? lists.find((l) => l.id === id) : undefined;
    if (list && typeof enabled === "boolean" && list.enabled !== enabled) {
      list.enabled = enabled;
      await saveLists();
      if (enabled && isDue(list, Date.now())) await update(list).then(saveLists);
      await rebuild();
    }
    return { state: state() };
  });
  host.handle("filters:update-now", async (_event, id: unknown) => {
    await refresh(isListId(id) ? id : "all");
    return { state: state() };
  });

  const dispose = (): void => { if (timer) clearInterval(timer); timer = null; };

  return { load, extraRulesText, userRulesText, addRule, removeRule, rulesForHost, refresh, dispose };
};
