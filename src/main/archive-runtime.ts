// Electron side of the tab archive: tab-archive.json, the hourly check and IPC `archive:`.
import type { FeatureHost, HostTab } from "./feature-host.js";
import { loadFileOrQuarantine } from "./highlight-model.js";
import { addToArchive, decodeArchive, isArchiveDays, selectForArchive, type ArchiveState } from "./tab-archive.js";

const CHECK_MS = 60 * 60 * 1000;

export const createArchiveRuntime = (host: FeatureHost) => {
  let state: ArchiveState = { days: 0, entries: [] };
  let writable = false;
  let loading: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const file = () => host.dataPath("tab-archive.json");

  const push = (): void => {
    host.pushToPage("archive", "archive:changed", state);
    host.pushToPage("settings", "archive:changed", state);
  };

  const save = async (next: ArchiveState): Promise<boolean> => {
    if (!writable) return false;
    try {
      await host.writeJson(file(), { version: 1, ...next });
    } catch (error) {
      console.error("archive: save failed", error);
      return false;
    }
    return true;
  };

  /** One change at a time; the memory state only moves once the disk has it. */
  const commit = (change: (current: ArchiveState) => ArchiveState): Promise<boolean> => {
    const task = queue.then(async () => {
      const next = change(state);
      if (!(await save(next))) return false;
      state = next;
      push();
      return true;
    });
    queue = task.catch(() => false);
    return task;
  };

  const archive = async (tab: HostTab, stillWanted: () => boolean): Promise<boolean> => {
    if (tab.isPrivate || !/^https?:\/\//i.test(tab.url)) return false;
    const entry = { url: tab.url, title: tab.title.slice(0, 300), archivedAt: Date.now() };
    // On disk before the tab goes away.
    if (!(await commit((current) => ({ ...current, entries: addToArchive(current.entries, [entry]) })))) return false;
    // Opened while the entry was written: keep the tab, drop the entry.
    if (!stillWanted()) {
      await commit((current) => ({ ...current, entries: current.entries.filter((e) => e.url !== entry.url) }));
      return false;
    }
    host.closeTab(tab.id);
    return true;
  };

  /** On the user's request: any web tab that is not private. */
  const archiveNow = async (tab: HostTab): Promise<boolean> => {
    await load();
    return archive(tab, () => true);
  };

  const check = async (): Promise<void> => {
    await load();
    const ids = (): number[] => {
      const active = host.activeTab()?.id;
      return selectForArchive(host.allTabs(), Date.now(), state.days, new Set(active === undefined ? [] : [active]));
    };
    for (const id of ids()) {
      const tab = ids().includes(id) ? host.allTabs().find((t) => t.id === id) : undefined;
      if (tab) await archive(tab, () => ids().includes(id));
    }
  };

  const load = (): Promise<void> => (loading ??= loadFileOrQuarantine(file(), decodeArchive)
    .then((value) => { if (value) state = value; writable = true; })
    .catch((error) => { console.error("archive: load failed", error); }));

  /** main.ts calls this once the session is restored. */
  const start = async (): Promise<void> => {
    await load();
    timer ??= setInterval(() => { void check(); }, CHECK_MS);
    timer.unref?.();
    await check();
  };

  const dispose = (): void => { if (timer) clearInterval(timer); timer = null; };

  const setDays = async (days: unknown): Promise<ArchiveState> => {
    await load();
    if (isArchiveDays(days) && (await commit((current) => ({ ...current, days })))) void check();
    return state;
  };

  host.handle("archive:get", async () => { await load(); return state; });
  host.handle("archive:set-days", (_event, days: unknown) => setDays(days));
  host.handle("archive:remove", async (_event, url: unknown) => {
    await load();
    if (typeof url === "string") await commit((c) => ({ ...c, entries: c.entries.filter((e) => e.url !== url) }));
    return state;
  });
  host.handle("archive:clear", async () => {
    await load();
    await commit((c) => ({ ...c, entries: [] }));
    return state;
  });
  host.handle("archive:reopen", async (_event, url: unknown) => {
    await load();
    // Only an address that is in the archive (decode keeps http(s) only).
    if (typeof url === "string" && state.entries.some((e) => e.url === url)) {
      host.openUrl(url);
      await commit((c) => ({ ...c, entries: c.entries.filter((e) => e.url !== url) }));
    }
    return state;
  });
  host.handle("archive:open", () => host.openInternalPage("archive"));

  return { load, start, check, archiveNow, dispose };
};
