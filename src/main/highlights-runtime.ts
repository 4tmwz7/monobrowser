// Electron side of highlights: highlights.json, drawing in tabs and the mirror into one Markdown note per page.
// Private tabs: not available (nothing is captured, shown or written).
import type { WebContents } from "electron";
import type { FeatureHost, HostTab } from "./feature-host.js";
import { applyHighlightSection, hasHighlightSection, isHighlightScaffold, newHighlightNote, removeHighlightSection } from "./highlight-markdown.js";
import {
  addHighlight, cleanHighlightUrl, decodeHighlights, emptyHighlights, findPage, highlightKey, loadFileOrQuarantine, MAX_PER_PAGE,
  newHighlightId, removeHighlight, setNoteId, type HighlightData, type PageHighlights,
} from "./highlight-model.js";
import { applyCall, captureCall, clearCall, cssAskCall, HIGHLIGHT_CSS, hitCall, parseCapture, removeCall, type CaptureFailure } from "./highlight-script.js";

export const HIGHLIGHT_WORLD_ID = 1003;

export interface NotesPort {
  list(): { id: string; title: string }[];
  read(id: string): Promise<string | null>;
  write(id: string | null, text: string): Promise<string>;
  /** Optional: lets an untouched note go away with its last highlight. */
  remove?(id: string): unknown;
}

const COPY = {
  pl: {
    added: "Zaznaczono fragment", removed: "Usunięto zaznaczenie", private: "Zaznaczenia nie działają w kartach prywatnych",
    unavailable: "Nie można zaznaczyć na tej stronie", empty: "Najpierw zaznacz tekst", long: "Zaznaczenie jest za długie",
    editable: "Nie można zaznaczać w polach edycji", unsupported: "Ta strona nie obsługuje zaznaczeń",
    duplicate: "Ten fragment jest już zaznaczony", full: `Limit ${MAX_PER_PAGE} zaznaczeń na stronę`,
    noteFailed: "Nie udało się zapisać notatki", saveFailed: "Nie udało się zapisać zaznaczenia",
  },
  en: {
    added: "Text highlighted", removed: "Highlight removed", private: "Highlights are not available in private tabs",
    unavailable: "Cannot highlight on this page", empty: "Select some text first", long: "The selection is too long",
    editable: "Cannot highlight in editable fields", unsupported: "This page does not support highlights",
    duplicate: "This passage is already highlighted", full: `Limit of ${MAX_PER_PAGE} highlights per page`,
    noteFailed: "Could not save the note", saveFailed: "Could not save the highlight",
  },
} as const;

export const createHighlightsRuntime = (host: FeatureHost, notes: NotesPort) => {
  let data: HighlightData = emptyHighlights();
  let writable = false;
  let loading: Promise<void> | null = null;
  let mirrorQueue: Promise<void> = Promise.resolve();
  const applied = new WeakSet<WebContents>();
  const copy = () => COPY[host.language()];
  const file = () => host.dataPath("highlights.json");

  const load = (): Promise<void> => (loading ??= loadFileOrQuarantine(file(), decodeHighlights)
    .then((value) => { if (value) data = value; writable = true; })
    .catch((error) => { console.error("highlights: load failed", error); }));

  const save = async (): Promise<boolean> => {
    if (!writable) return false;
    try { await host.writeJson(file(), data); return true; }
    catch (error) { console.error("highlights: save failed", error); host.toast(copy().saveFailed); return false; }
  };

  const run = (contents: WebContents, code: string): Promise<unknown> =>
    contents.isDestroyed() ? Promise.resolve(null) : contents.executeJavaScriptInIsolatedWorld(HIGHLIGHT_WORLD_ID, [{ code }]);

  const insertStyle = async (contents: WebContents, needed: unknown): Promise<void> => {
    if (needed === true && !contents.isDestroyed()) await contents.insertCSS(HIGHLIGHT_CSS);
  };

  /** Called after a load or an in-page navigation. Pages without highlights run no script. */
  const restore = async (contents: WebContents): Promise<void> => {
    await load();
    if (contents.isDestroyed()) return;
    const tab = host.tabOf(contents);
    const key = tab && !tab.isPrivate ? highlightKey(contents.getURL()) : null;
    const page = key ? findPage(data, key) : undefined;
    try {
      if (page) {
        applied.add(contents);
        await insertStyle(contents, await run(contents, applyCall(page.highlights)));
      } else if (applied.has(contents)) {
        applied.delete(contents);
        await run(contents, clearCall);
      }
    } catch (error) { console.warn("highlights: restore failed", error); }
  };

  // --- Markdown mirror (queued, so two edits never create two notes) ---

  const findNote = async (page: PageHighlights): Promise<{ id: string; text: string } | null> => {
    const ids = [page.noteId, ...notes.list().map((n) => n.id)];
    for (const id of new Set(ids)) {
      if (!id) continue;
      const text = await notes.read(id);
      if (text !== null && hasHighlightSection(text, page.key)) return { id, text };
    }
    return null;
  };

  const mirrorNow = async (key: string, removedFrom?: PageHighlights): Promise<void> => {
    const page = findPage(data, key);
    if (!page) {
      if (!removedFrom) return;
      const note = await findNote(removedFrom);
      if (!note) return;
      const without = removeHighlightSection(note.text, key);
      if ((!without.trim() || isHighlightScaffold(without, removedFrom.url)) && notes.remove) await notes.remove(note.id);
      else await notes.write(note.id, without);
      return;
    }
    const note = await findNote(page);
    let id: string;
    if (!note) {
      id = await notes.write(null, newHighlightNote(page));
    } else {
      id = note.id;
      const next = applyHighlightSection(note.text, page);
      if (next !== note.text) await notes.write(id, next);
    }
    if (findPage(data, key)?.noteId !== id) { data = setNoteId(data, key, id); await save(); }
  };

  const mirror = (key: string, removedFrom?: PageHighlights): Promise<void> =>
    (mirrorQueue = mirrorQueue.then(() => mirrorNow(key, removedFrom)).catch((error) => {
      console.error("highlights: note mirror failed", error);
      host.toast(copy().noteFailed);
    }));

  // --- Actions ---

  const failureText = (reason: CaptureFailure): string => (reason === "unknown" ? copy().unavailable : copy()[reason]);

  const addFromSelection = async (tab: HostTab): Promise<boolean> => {
    await load();
    if (tab.isPrivate) { host.toast(copy().private); return false; }
    const contents = tab.contents;
    const key = contents && !contents.isDestroyed() ? highlightKey(contents.getURL()) : null;
    if (!contents || !key) { host.toast(copy().unavailable); return false; }
    const url = contents.getURL();
    const title = tab.title;
    const id = newHighlightId();
    let raw: unknown;
    try {
      raw = await run(contents, captureCall(id));
      // The page may have moved on while the script ran: the answer belongs to the page it was asked about.
      if (contents.isDestroyed() || highlightKey(contents.getURL()) !== key) return false;
      await insertStyle(contents, await run(contents, cssAskCall));
    } catch { host.toast(copy().unavailable); return false; }
    const capture = parseCapture(raw);
    if (!capture.ok) { host.toast(failureText(capture.reason)); return false; }
    const { quote, prefix, suffix } = capture;
    const added = addHighlight(data, key, cleanHighlightUrl(url), title, { id, quote, prefix, suffix, note: "", createdAt: Date.now() }, Date.now());
    if (added.result !== "added") {
      await run(contents, removeCall(id)).catch(() => undefined);
      host.toast(added.result === "duplicate" ? copy().duplicate : copy().full);
      return false;
    }
    data = added.data;
    applied.add(contents);
    if (!(await save())) return false;
    await mirror(key);
    host.toast(copy().added);
    return true;
  };

  /** x, y as in Electron's context-menu params. The id of the highlight there, or null. */
  const highlightAt = async (tab: HostTab, x: number, y: number): Promise<string | null> => {
    const contents = tab.contents;
    if (tab.isPrivate || !contents || contents.isDestroyed() || !applied.has(contents)) return null;
    const zoom = contents.getZoomFactor() || 1;
    const id = await run(contents, hitCall(x / zoom, y / zoom)).catch(() => null);
    const key = highlightKey(contents.getURL());
    return key && typeof id === "string" && findPage(data, key)?.highlights.some((h) => h.id === id) ? id : null;
  };

  const removeAt = async (tab: HostTab, x: number, y: number): Promise<string | null> => {
    const id = await highlightAt(tab, x, y);
    const contents = tab.contents;
    if (!id || !contents) return null;
    const key = highlightKey(contents.getURL());
    const before = key ? findPage(data, key) : undefined;
    if (!key || !before) return null;
    data = removeHighlight(data, key, id);
    await run(contents, removeCall(id)).catch(() => undefined);
    if (!(await save())) return null;
    await mirror(key, before);
    host.toast(copy().removed);
    return id;
  };

  const countFor = (url: string): number => {
    const key = highlightKey(url);
    return (key && findPage(data, key)?.highlights.length) || 0;
  };

  return { load, addFromSelection, highlightAt, removeAt, restore, countFor };
};
