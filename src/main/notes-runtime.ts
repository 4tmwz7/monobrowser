// Electron glue of the notebook (see notes-store.ts). IPC prefix "notebook:"; used by monobrowser://notes and the side panel.
import type { FeatureHost } from "./feature-host.js";
import { parseMarkdown } from "./markdown-view.js";
import { createNotesStore, conflictId, isValidNoteId } from "./notes-store.js";
import { filter, type NoteMeta } from "./notes-text.js";
import type { SyncSource } from "./sync-runtime.js";

/** No single edit is larger than this; the note limit itself is checked by the store. */
const MAX_IPC_CHARS = 2_000_000;
const isText = (value: unknown, max = MAX_IPC_CHARS): value is string => typeof value === "string" && value.length <= max;
const isHttp = (url: string): boolean => /^https?:\/\//i.test(url);

export const createNotesRuntime = (host: FeatureHost) => {
  const store = createNotesStore(host.dataPath("notes"));
  const listeners: Array<() => void> = [];
  /** Note the full page should show (asked for by the side panel). */
  let selected: string | null = null;
  let loaded = false;

  const changed = (): void => {
    host.pushToPage("notes", "notebook:changed", null);
    for (const listener of listeners) listener();
  };

  const write = async (id: string | null, text: string, base?: string): Promise<string> => {
    const before = id ? store.read(id) : null;
    const result = store.write(id, text, base);
    if (result === null) throw new Error("Note rejected");
    if (before !== store.read(result)) changed();
    return result;
  };

  const remove = (id: string): void => { if (store.remove(id)) changed(); };

  const appended = (id: string): string => { changed(); return id; };

  const load = (): void => {
    if (loaded) return;
    loaded = true;
    try { store.migrate(host.dataPath("notes.md"), host.dataPath("notes.v1-backup.md")); }
    catch (error) { console.error("Failed to move the old note into the notebook:", error); }

    host.handle("notebook:list", (_event, query: unknown, tag: unknown) => {
      const notes = filter(store.list(), isText(tag, 60) && tag ? tag : null, isText(query, 200) ? query : "");
      return {
        notes: notes.map(({ searchKey: _key, ...meta }) => meta),
        tags: store.tags(),
      };
    });
    host.handle("notebook:read", (_event, id: unknown) => isValidNoteId(id) ? store.read(id) : null);
    host.handle("notebook:write", async (_event, id: unknown, text: unknown, base: unknown) => {
      if (!(id === null || isValidNoteId(id)) || !isText(text)) return null;
      try { return await write(id, text, isText(base) ? base : undefined); }
      catch (error) { console.error("Failed to save a note:", error); return null; }
    });
    host.handle("notebook:remove", (_event, id: unknown) => { if (isValidNoteId(id)) remove(id); });
    host.handle("notebook:discard-if-blank", (_event, id: unknown) => { if (isValidNoteId(id) && store.discardIfBlank(id)) changed(); });
    host.handle("notebook:render", (_event, text: unknown) => isText(text) ? parseMarkdown(text) : []);
    host.handle("notebook:open-url", (_event, url: unknown) => { if (isText(url, 4096) && isHttp(url)) host.openUrl(url); });
    host.handle("notebook:open-page", async (_event, id: unknown) => {
      selected = isValidNoteId(id) ? id : null;
      await host.openInternalPage("notes");
      host.pushToPage("notes", "notebook:changed", null);
    });
    host.handle("notebook:selected", () => {
      const id = selected;
      selected = null;
      return id;
    });
  };

  const syncSource: SyncSource = {
    name: "notes",
    read: async () => store.snapshot(),
    apply: async (seen, merged) => {
      const skipped = store.applySynced(seen, merged);
      changed();
      return skipped;
    },
    conflictKey: (_key, value) => conflictId(value),
  };

  return {
    load,
    list: (): NoteMeta[] => store.list(),
    read: (id: string): string | null => store.read(id),
    write,
    remove,
    /** Edits are written as they arrive, so there is nothing left to write. */
    flush: async (): Promise<void> => undefined,
    /** Never call these for a private tab. */
    appendPage: async (url: string, title: string): Promise<string | null> =>
      isHttp(url) ? appended(store.appendPage(url, title)) : null,
    appendQuote: async (quote: string, url: string, title: string): Promise<string | null> =>
      isHttp(url) ? appended(store.appendQuote(quote.slice(0, 20_000), url, title)) : null,
    onChanged: (listener: () => void): void => { listeners.push(listener); },
    syncSource,
  };
};
