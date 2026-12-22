// monobrowser://reading-list: saved articles with search, open, remove with undo. Entry data goes in through textContent.
import { renderPageShell, scriptJson, type PageOptions } from "./reader-page.js";

export const readingPageCopy = (language: "pl" | "en") => language === "pl" ? {
  title: "MonoBrowser — Do przeczytania", heading: "Do przeczytania", search: "Szukaj", empty: "Lista jest pusta.", noMatch: "Nic nie pasuje.",
  original: "Otwórz oryginał", remove: "Usuń", removed: "Usunięto z listy.", undo: "Cofnij", minutes: "min", linkOnly: "tylko odnośnik",
} : {
  title: "MonoBrowser — Reading list", heading: "Reading list", search: "Search", empty: "The list is empty.", noMatch: "Nothing matches.",
  original: "Open original", remove: "Remove", removed: "Removed from the list.", undo: "Undo", minutes: "min", linkOnly: "link only",
};

export const renderReadingListPageHtml = (options: PageOptions): string => {
  const copy = readingPageCopy(options.language);
  return renderPageShell(options, {
    title: copy.title,
    css: `
  main { flex:1 1 auto; overflow:auto; padding:18px 18px 80px; width:100%; max-width:900px; margin:0 auto; display:grid; gap:12px; align-content:start; grid-template-columns:minmax(0,1fr); }
  #search { width:100%; }
  .entry { display:flex; flex-wrap:wrap; gap:8px; align-items:center; border:2px solid var(--black); padding:12px; }
  .entry .open { flex:1 1 220px; min-width:0; display:grid; gap:4px; padding:0; border:0; background:transparent; color:var(--black); text-align:left; text-transform:none; letter-spacing:0; overflow-wrap:anywhere; }
  .entry .name { font-size:14px; font-weight:700; } .entry .meta { font-size:11px; font-weight:400; color:var(--grey); }`,
    body: `<header><h1>${copy.heading}</h1></header>
<main>
  <input type="search" id="search" placeholder="${copy.search}" aria-label="${copy.search}" maxlength="200">
  <div id="list" style="display:grid;gap:12px;grid-template-columns:minmax(0,1fr)"></div>
</main>
<div class="toast" id="toast" role="status" hidden><span>${copy.removed}</span><button type="button" id="undo">${copy.undo}</button></div>`,
    script: `const L = ${scriptJson(copy)};
  const api = window.browserApi.feature;
  const list = document.getElementById('list');
  const search = document.getElementById('search');
  const toast = document.getElementById('toast');
  let entries = [];
  let undoId = null;
  let timer = null;
  const make = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };
  const fold = (value) => String(value).toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\\p{M}+/gu, '');
  const render = () => {
    const words = fold(search.value).split(/\\s+/).filter(Boolean);
    const shown = entries.filter((e) => { const text = fold(e.title + ' ' + e.site + ' ' + e.url); return words.every((w) => text.includes(w)); });
    list.replaceChildren();
    if (!shown.length) list.appendChild(make('p', 'empty', entries.length ? L.noMatch : L.empty));
    for (const entry of shown) {
      const row = make('article', 'entry');
      const open = make('button', 'open');
      open.type = 'button';
      const meta = [entry.site, entry.minutes ? entry.minutes + ' ' + L.minutes : L.linkOnly];
      if (entry.savedAt) meta.push(new Date(entry.savedAt).toLocaleDateString(document.documentElement.lang));
      open.append(make('span', 'name', entry.title || entry.url), make('span', 'meta', meta.filter(Boolean).join(' · ')));
      open.addEventListener('click', () => { void api.invoke('reading:open', entry.id); });
      const original = make('button', 'secondary', L.original);
      original.type = 'button';
      original.addEventListener('click', () => { void api.invoke('reading:open-original', entry.id, false); });
      original.addEventListener('auxclick', (event) => { if (event.button === 1) { event.preventDefault(); void api.invoke('reading:open-original', entry.id, true); } });
      const remove = make('button', 'secondary', L.remove);
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        if (!await api.invoke('reading:remove', entry.id)) return;
        undoId = entry.id;
        toast.hidden = false;
        clearTimeout(timer);
        timer = setTimeout(() => { toast.hidden = true; undoId = null; }, 8000);
        void refresh();
      });
      row.append(open, original, remove);
      list.appendChild(row);
    }
  };
  const refresh = async () => { entries = await api.invoke('reading:list'); render(); };
  document.getElementById('undo').addEventListener('click', async () => {
    const id = undoId;
    toast.hidden = true;
    undoId = null;
    if (id) { await api.invoke('reading:restore', id); void refresh(); }
  });
  search.addEventListener('input', render);
  api.on('reading:changed', () => { void refresh(); });
  void refresh();`,
  });
};
