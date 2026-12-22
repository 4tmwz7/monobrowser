// The notes side panel (Ctrl+Shift+M): the notebook of monobrowser://notes in 340 px.
import { buildMdDom, createNoteSaver, newClientNoteId, parseMarkdown } from "../main/markdown-view.js";

type AppLanguage = "pl" | "en";

type NotesApi = {
  hideNotesWindow: () => Promise<boolean>;
  getLanguage: () => Promise<AppLanguage>;
  onLanguageChanged: (callback: (language: AppLanguage) => void) => () => void;
  feature: {
    invoke: (channel: string, ...args: unknown[]) => Promise<any>;
    on: (channel: string, callback: (data: unknown) => void) => () => void;
  };
};

declare global {
  interface Window {
    browserApi: NotesApi;
  }
}

const translations = {
  pl: {
    title: "Notatki", toggle: "Podgląd", toggleBack: "Edycja", newNote: "Nowa", full: "Pełna strona", untitled: "Nowa notatka",
    saved: "Zapisano", saving: "Zapisywanie…", error: "Nie zapisano (limit?)", editor: "Treść notatki (Markdown)",
  },
  en: {
    title: "Notes", toggle: "Preview", toggleBack: "Edit", newNote: "New", full: "Full page", untitled: "New note",
    saved: "Saved", saving: "Saving…", error: "Not saved (limit?)", editor: "Note text (Markdown)",
  },
} as const;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const titleElement = byId("notes-title");
const toggleButton = byId<HTMLButtonElement>("notes-toggle");
const newButton = byId<HTMLButtonElement>("notes-new");
const fullButton = byId<HTMLButtonElement>("notes-full");
const select = byId<HTMLSelectElement>("notes-select");
const editor = byId<HTMLTextAreaElement>("notes-editor");
const preview = byId<HTMLDivElement>("notes-preview");
const stateLabel = byId("notes-state");

const api = window.browserApi;
let language: AppLanguage = "pl";
let previewMode = false;
let notes: Array<{ id: string; title: string }> = [];
let ticket = 0;

const saver = createNoteSaver(
  (id, text, base) => api.feature.invoke("notebook:write", id, text, base),
  (state) => { stateLabel.textContent = translations[language][state]; },
);

const renderPreview = (): void => {
  if (!previewMode) return;
  preview.replaceChildren();
  buildMdDom(document, preview, parseMarkdown(editor.value), (url) => { void api.feature.invoke("notebook:open-url", url); });
};

const renderSelect = (): void => {
  const current = saver.id();
  const options = notes.map((note) => new Option(note.title || translations[language].untitled, note.id));
  if (current && !notes.some((note) => note.id === current)) options.unshift(new Option(translations[language].untitled, current));
  select.replaceChildren(...options);
  if (current) select.value = current;
};

const show = (id: string, text: string): void => {
  saver.open(id, text);
  editor.value = text;
  stateLabel.textContent = "";
  renderSelect();
  renderPreview();
};

const refresh = async (): Promise<void> => {
  notes = (await api.feature.invoke("notebook:list", "", null)).notes;
  renderSelect();
};

const leave = async (): Promise<void> => {
  const id = saver.id();
  await saver.flush();
  if (id && !editor.value.trim()) await api.feature.invoke("notebook:discard-if-blank", id);
};

const open = async (id: string): Promise<void> => {
  const mine = ++ticket;
  if (id !== saver.id()) await leave();
  const text: string | null = await api.feature.invoke("notebook:read", id);
  if (mine !== ticket || (id === saver.id() && saver.dirty())) return;
  if (id !== saver.id() || (text ?? "") !== editor.value) show(id, text ?? "");
  await refresh();
};

/** Shows what is on disk now, unless something is being typed. `latest`: the note edited last (panel opened again). */
const sync = async (latest: boolean): Promise<void> => {
  await refresh();
  if (saver.dirty()) return;
  const current = saver.id();
  const listed = notes.some((note) => note.id === current);
  // A blank draft that was never written stays unless a newer note should be shown.
  const draft = current !== null && !listed && !editor.value.trim();
  const target = latest || (!listed && !draft) ? notes[0]?.id : current;
  if (target && (listed || !draft || latest)) await open(target);
  else if (!draft) show(newClientNoteId(), "");
};

const applyLanguage = (next: AppLanguage): void => {
  language = next;
  const copy = translations[next];
  document.documentElement.lang = next;
  titleElement.textContent = copy.title;
  toggleButton.textContent = previewMode ? copy.toggleBack : copy.toggle;
  newButton.textContent = copy.newNote;
  fullButton.textContent = copy.full;
  select.setAttribute("aria-label", copy.title);
  editor.setAttribute("aria-label", copy.editor);
  editor.placeholder = copy.editor;
  renderSelect();
};

const setPreviewMode = (enabled: boolean): void => {
  previewMode = enabled;
  editor.hidden = enabled;
  preview.hidden = !enabled;
  toggleButton.textContent = translations[language][enabled ? "toggleBack" : "toggle"];
  toggleButton.classList.toggle("active", enabled);
  if (enabled) {
    renderPreview();
    preview.scrollTop = 0;
  }
};

toggleButton.addEventListener("click", () => setPreviewMode(!previewMode));
select.addEventListener("change", () => { void open(select.value); });
newButton.addEventListener("click", async () => {
  const mine = ++ticket;
  await leave();
  if (mine !== ticket) return;
  show(newClientNoteId(), "");
  setPreviewMode(false);
  editor.focus();
});
fullButton.addEventListener("click", async () => {
  await saver.flush();
  const id = saver.id();
  await api.hideNotesWindow();
  await api.feature.invoke("notebook:open-page", id);
});
editor.addEventListener("input", () => saver.input(editor.value));
editor.addEventListener("blur", () => { void saver.flush(); });
window.addEventListener("blur", () => { void saver.flush(); });
window.addEventListener("pagehide", () => { void saver.flush(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) void saver.flush(); });
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    void saver.flush();
    void api.hideNotesWindow();
  }
});

api.onLanguageChanged(applyLanguage);
api.feature.on("notebook:changed", () => { void sync(false); });

// The view is kept between uses: the main process dispatches this when the notes are shown again.
window.addEventListener("mb:overlay-open", () => {
  setPreviewMode(false);
  editor.focus();
  void saver.flush().then(() => sync(true));
});

void (async () => {
  applyLanguage(await api.getLanguage());
  await sync(true);
  editor.focus();
})();
