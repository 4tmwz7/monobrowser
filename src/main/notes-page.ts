// monobrowser://notes: the notebook (list, search, tags, editor with preview, delete with undo, autosave). Note text is
// untrusted (it syncs and quotes web pages): it reaches the DOM only through textContent / buildMdDom.
import { buildMdDom, createNoteSaver, newClientNoteId } from "./markdown-view.js";
import { renderPageShell, scriptJson, type PageOptions } from "./reader-page.js";

export const notesPageCopy = (language: "pl" | "en") => language === "pl" ? {
  title: "MonoBrowser — Notatki", heading: "Notatki", search: "Szukaj w notatkach", newNote: "Nowa", preview: "Podgląd", edit: "Edycja",
  remove: "Usuń", removed: "Notatka usunięta.", undo: "Cofnij", empty: "Brak notatek.", untitled: "Nowa notatka", editor: "Treść notatki (Markdown)",
  saving: "Zapisywanie…", saved: "Zapisano", failed: "Nie udało się zapisać (limit 200 000 znaków?)", allTags: "Wszystkie",
} : {
  title: "MonoBrowser — Notes", heading: "Notes", search: "Search notes", newNote: "New", preview: "Preview", edit: "Edit",
  remove: "Delete", removed: "Note deleted.", undo: "Undo", empty: "No notes.", untitled: "New note", editor: "Note text (Markdown)",
  saving: "Saving…", saved: "Saved", failed: "Could not save (200,000 character limit?)", allTags: "All",
};

export const renderNotesPageHtml = (options: PageOptions): string => {
  const copy = notesPageCopy(options.language);
  return renderPageShell(options, {
    title: copy.title,
    css: `
  main { flex:1 1 auto; min-height:0; display:grid; grid-template-columns:minmax(200px,300px) minmax(0,1fr); }
  aside { display:flex; flex-direction:column; gap:8px; min-height:0; padding:12px; border-right:2px solid var(--black); }
  #tags { display:flex; flex-wrap:wrap; gap:6px; max-height:92px; overflow:auto; }
  #tags button { padding:3px 7px; text-transform:none; }
  #list { flex:1 1 auto; min-height:0; overflow:auto; display:flex; flex-direction:column; gap:8px; }
  #list button { flex:0 0 auto; display:grid; gap:4px; text-align:left; text-transform:none; letter-spacing:0; overflow-wrap:anywhere; }
  #list .name { font-size:13px; } #list .meta { font-size:11px; font-weight:400; }
  section { display:flex; flex-direction:column; min-width:0; min-height:0; }
  #editor, #preview { flex:1 1 auto; min-height:0; width:100%; margin:0; padding:16px 18px; font-size:13px; line-height:1.6; overflow:auto; }
  textarea#editor { border:0; resize:none; font-family:inherit; }
  #preview { overflow-wrap:anywhere; }
  #preview h1 { font-size:20px; } #preview h2 { font-size:15px; } #preview h3, #preview h4, #preview h5, #preview h6 { font-size:13px; }
  #preview pre { border:2px solid var(--black); padding:10px; overflow:auto; }
  #preview code { font-family:inherit; border:1px solid var(--line); padding:0 3px; } #preview pre code { border:0; padding:0; }
  #preview blockquote { margin:8px 0; padding:4px 12px; border-left:4px solid var(--black); color:var(--grey); }
  #preview a { color:var(--black); text-decoration:underline; } #preview hr { border:0; border-top:2px solid var(--black); }
  #preview .md-tag { font-weight:700; }
  #status { flex:0 0 auto; padding:6px 12px; border-top:2px solid var(--black); font-size:11px; color:var(--grey); min-height:28px; }
  @media (max-width:640px) {
    main { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,38%) minmax(0,1fr); }
    aside { border-right:0; border-bottom:2px solid var(--black); }
  }`,
    body: `<header><h1>${copy.heading}</h1>
  <button type="button" id="new">${copy.newNote}</button>
  <button type="button" class="secondary" id="toggle" aria-pressed="false">${copy.preview}</button>
  <button type="button" class="secondary" id="delete">${copy.remove}</button>
</header>
<main>
  <aside>
    <input type="search" id="search" placeholder="${copy.search}" aria-label="${copy.search}" maxlength="200">
    <div id="tags"></div>
    <div id="list"></div>
  </aside>
  <section>
    <textarea id="editor" spellcheck="false" aria-label="${copy.editor}" placeholder="${copy.editor}"></textarea>
    <div id="preview" hidden></div>
    <div id="status" role="status"></div>
  </section>
</main>
<div class="toast" id="toast" role="status" hidden><span>${copy.removed}</span><button type="button" id="undo">${copy.undo}</button></div>`,
    script: `const L = ${scriptJson(copy)};
  const api = window.browserApi.feature;
  const byId = (id) => document.getElementById(id);
  const editor = byId('editor'), preview = byId('preview'), list = byId('list'), search = byId('search'), status = byId('status');
  const buildMdDom = ${buildMdDom.toString()};
  const createNoteSaver = ${createNoteSaver.toString()};
  const newId = ${newClientNoteId.toString()};
  const saver = createNoteSaver((id, text, base) => api.invoke('notebook:write', id, text, base),
    (state) => { status.textContent = state === 'saving' ? L.saving : state === 'saved' ? L.saved : L.failed; });
  let notes = [], tag = null, previewing = false, undo = null, undoTimer = null, ticket = 0;
  const make = (tagName, className, text) => { const el = document.createElement(tagName); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };
  const renderPreview = async () => {
    if (!previewing) return;
    const nodes = await api.invoke('notebook:render', editor.value);
    preview.replaceChildren();
    buildMdDom(document, preview, nodes, (url) => { void api.invoke('notebook:open-url', url); });
  };
  const renderList = () => {
    list.replaceChildren();
    if (!notes.length) list.appendChild(make('p', 'hint', L.empty));
    for (const note of notes) {
      const item = make('button', 'secondary');
      item.type = 'button';
      item.setAttribute('aria-pressed', String(note.id === saver.id()));
      item.append(make('span', 'name', note.title || L.untitled),
        make('span', 'meta', [new Date(note.modified).toLocaleDateString(document.documentElement.lang), note.preview].filter(Boolean).join(' · ')));
      item.addEventListener('click', () => { void select(note.id); editor.focus(); });
      list.appendChild(item);
    }
  };
  const renderTags = (tags) => {
    const box = byId('tags');
    box.replaceChildren();
    if (!tags.length) { tag = null; return; }
    for (const entry of [[null, 0], ...tags]) {
      const item = make('button', 'secondary', entry[0] === null ? L.allTags : '#' + entry[0] + ' ' + entry[1]);
      item.type = 'button';
      item.setAttribute('aria-pressed', String(entry[0] === tag));
      item.addEventListener('click', () => { tag = entry[0]; void refresh(); });
      box.appendChild(item);
    }
  };
  const refresh = async () => {
    const data = await api.invoke('notebook:list', search.value, tag);
    notes = data.notes;
    renderTags(data.tags);
    renderList();
  };
  const leave = async () => {
    const id = saver.id();
    await saver.flush();
    if (id && !editor.value.trim()) await api.invoke('notebook:discard-if-blank', id);
  };
  const show = (id, text) => {
    saver.open(id, text);
    editor.value = text;
    status.textContent = '';
    void renderPreview();
  };
  const select = async (id) => {
    if (id === saver.id()) return;
    const mine = ++ticket;
    await leave();
    const text = await api.invoke('notebook:read', id);
    if (mine !== ticket) return;
    show(id, text === null ? '' : text);
    await refresh();
  };
  const create = async () => {
    const mine = ++ticket;
    await leave();
    if (mine !== ticket) return;
    show(newId(), '');
    setPreview(false);
    editor.focus();
    await refresh();
  };
  const setPreview = (on) => {
    previewing = on;
    editor.hidden = on;
    preview.hidden = !on;
    byId('toggle').textContent = on ? L.edit : L.preview;
    byId('toggle').setAttribute('aria-pressed', String(on));
    void renderPreview();
  };
  // Another editor, "add page" or sync changed the files: show it, unless something is being typed here.
  const external = async () => {
    const wanted = await api.invoke('notebook:selected');
    if (wanted && wanted !== saver.id()) await select(wanted);
    await refresh();
    const id = saver.id();
    if (!id || saver.dirty()) return;
    const text = await api.invoke('notebook:read', id);
    if (saver.id() !== id || saver.dirty()) return;
    if (text !== null) { if (text !== editor.value) show(id, text); }
    else if (editor.value.trim()) {
      saver.drop();
      if (notes.length) await select(notes[0].id); else show(newId(), '');
    }
  };
  editor.addEventListener('input', () => { saver.input(editor.value); });
  search.addEventListener('input', () => { void refresh(); });
  byId('new').addEventListener('click', () => { void create(); });
  byId('toggle').addEventListener('click', () => setPreview(!previewing));
  byId('delete').addEventListener('click', async () => {
    const id = saver.id(), text = editor.value;
    if (!id) return;
    ++ticket;
    saver.drop();
    await api.invoke('notebook:remove', id);
    if (text.trim()) {
      undo = { id, text };
      byId('toast').hidden = false;
      clearTimeout(undoTimer);
      undoTimer = setTimeout(() => { byId('toast').hidden = true; undo = null; }, 8000);
    }
    await refresh();
    if (notes.length) await select(notes[0].id); else show(newId(), '');
  });
  byId('undo').addEventListener('click', async () => {
    const note = undo;
    undo = null;
    byId('toast').hidden = true;
    if (!note) return;
    await api.invoke('notebook:write', note.id, note.text);
    await select(note.id);
    await refresh();
  });
  editor.addEventListener('blur', () => { void saver.flush(); });
  window.addEventListener('pagehide', () => { void saver.flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void saver.flush(); });
  api.on('notebook:changed', () => { void external(); });
  void (async () => {
    const wanted = await api.invoke('notebook:selected');
    await refresh();
    const first = wanted || (notes[0] && notes[0].id);
    if (first) await select(first); else show(newId(), '');
  })();`,
  });
};
