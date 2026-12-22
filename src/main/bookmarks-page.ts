// Internal page monobrowser://bookmarks: folder tree, list, search, editing and moving (drag or select). Pure: HTML plus
// an inline script; bookmark data (untrusted titles and addresses) only ever reaches the page through textContent.
import { LEGACY_ALIAS_CSS } from "./theme.js";
import { UI_BASE_END_CSS, UI_BASE_START_CSS } from "./ui-base-css.js";

export type BookmarksPageLanguage = "pl" | "en";
export type RenderBookmarksPageOptions = { language: BookmarksPageLanguage; fontDataUrl?: string };

export const bookmarksPageCopy = (language: BookmarksPageLanguage) => language === "pl" ? {
  title: "MonoBrowser — Zakładki", heading: "Zakładki", search: "Szukaj w zakładkach", root: "Główny folder", folders: "Foldery",
  addFolder: "Nowy folder", folderName: "Nazwa folderu", create: "Utwórz", rename: "Zmień nazwę", save: "Zapisz", cancel: "Anuluj",
  remove: "Usuń", confirmRemove: "Na pewno usunąć?", confirmFolder: "Usunąć z zawartością?", edit: "Edytuj", moveTo: "Przenieś folder do",
  name: "Tytuł", address: "Adres", folder: "Folder", importFile: "Importuj…", exportFile: "Eksportuj…",
  empty: "Brak zakładek w tym folderze.", noResults: "Nic nie znaleziono.", more: "Pokaż więcej", loadFailed: "Nie udało się wczytać zakładek.",
  failed: "Nie udało się. Sprawdź adres i nazwę (w jednym miejscu nie mogą być dwa foldery o tej samej nazwie).",
  notWeb: "Tego adresu nie można otworzyć.", hint: "Przeciągnij zakładkę lub folder na folder, aby przenieść.",
} : {
  title: "MonoBrowser — Bookmarks", heading: "Bookmarks", search: "Search bookmarks", root: "Top level", folders: "Folders",
  addFolder: "New folder", folderName: "Folder name", create: "Create", rename: "Rename", save: "Save", cancel: "Cancel",
  remove: "Delete", confirmRemove: "Really delete?", confirmFolder: "Delete with contents?", edit: "Edit", moveTo: "Move folder to",
  name: "Title", address: "Address", folder: "Folder", importFile: "Import…", exportFile: "Export…",
  empty: "No bookmarks in this folder.", noResults: "Nothing found.", more: "Show more", loadFailed: "Could not load the bookmarks.",
  failed: "That did not work. Check the address and the name (two folders in one place cannot share a name).",
  notWeb: "This address cannot be opened.", hint: "Drag a bookmark or folder onto a folder to move it.",
};

export const renderBookmarksPageHtml = ({ language, fontDataUrl = "" }: RenderBookmarksPageOptions): string => {
  const copy = bookmarksPageCopy(language);
  const fontFace = fontDataUrl ? `@font-face { font-family:"Bebas Neue"; src:url("${fontDataUrl}") format("truetype"); font-weight:400; font-display:block; }` : "";
  const clientCopy = JSON.stringify(copy).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; img-src data:">
<title>${copy.title}</title>
<style>
  ${fontFace}
  :root { ${LEGACY_ALIAS_CSS} font-family:ui-monospace,"Cascadia Mono","Courier New",monospace; }
  ${UI_BASE_START_CSS}
  * { box-sizing:border-box; }
  [hidden] { display:none !important; }
  html, body { margin:0; height:100%; }
  body { display:flex; flex-direction:column; background:var(--white); color:var(--black); overflow:hidden; }
  header { flex:0 0 auto; display:flex; align-items:center; gap:10px; flex-wrap:wrap; padding:10px 18px; border-bottom:2px solid var(--black); font-size:13px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; }
  header h1 { margin:0; font-size:inherit; flex:1 1 auto; }
  main { flex:1 1 auto; overflow:auto; padding:18px; display:grid; grid-template-columns:minmax(180px,260px) minmax(0,1fr); gap:16px; align-content:start; align-items:start; max-width:1100px; width:100%; margin:0 auto; }
  @media (max-width:640px) { main { grid-template-columns:minmax(0,1fr); padding:10px; } }
  .card { border:2px solid var(--black); background:var(--white); padding:12px; display:grid; gap:10px; min-width:0; }
  h2 { margin:0; font-size:11px; font-weight:700; letter-spacing:.14em; text-transform:uppercase; color:var(--grey); }
  button { border:2px solid var(--black); background:transparent; color:var(--black); border-radius:0; padding:7px 10px; font:inherit; font-size:11px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; cursor:pointer; }
  button:hover:not(:disabled) { background:var(--ctl-hover-bg); }
  .row-actions, .form, .toolbar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
  .form input { flex:1 1 180px; }
  .form select, .toolbar select { max-width:100%; }
  .form label { font-size:11px; text-transform:uppercase; color:var(--grey); }
  #search { flex:1 1 180px; max-width:320px; text-transform:none; letter-spacing:0; font-weight:400; }
  .node { display:block; width:100%; text-align:left; border-color:transparent; text-transform:none; letter-spacing:0; font-size:12px; overflow-wrap:anywhere; }
  .node.selected { border-color:var(--black); }
  .over { outline:2px dashed var(--black); outline-offset:-2px; }
  .item { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; align-items:center; border-bottom:2px solid var(--black); padding:8px 0; }
  .item:last-child { border-bottom:0; }
  .item .form { grid-column:1 / -1; }
  @media (max-width:520px) { .item { grid-template-columns:minmax(0,1fr); } }
  .open { display:block; width:100%; border:0; padding:0; text-align:left; text-transform:none; letter-spacing:0; }
  .open span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
  .open small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:400; font-size:11px; color:var(--grey); }
  .hint { margin:0; font-size:11px; color:var(--grey); line-height:1.5; }
  #message { margin:0; font-size:12px; font-weight:700; }
  #message:empty { display:none; }
  ${UI_BASE_END_CSS}
</style>
</head>
<body>
<header>
  <h1>${copy.heading}</h1>
  <input id="search" type="search" maxlength="200" placeholder="${copy.search}" aria-label="${copy.search}" spellcheck="false" autocomplete="off">
  <button type="button" id="import">${copy.importFile}</button>
  <button type="button" id="export">${copy.exportFile}</button>
</header>
<main>
  <nav class="card" aria-label="${copy.folders}">
    <h2>${copy.folders}</h2>
    <div id="tree"></div>
    <form id="add-folder" class="form">
      <input id="folder-name" type="text" maxlength="200" placeholder="${copy.folderName}" aria-label="${copy.folderName}" autocomplete="off">
      <button type="submit">${copy.addFolder}</button>
    </form>
    <p class="hint">${copy.hint}</p>
  </nav>
  <section class="card">
    <h2 id="list-title"></h2>
    <div id="folder-tools" class="toolbar" hidden></div>
    <p id="message" role="status"></p>
    <div id="list"></div>
    <button type="button" id="more" hidden>${copy.more}</button>
  </section>
</main>
<script>
(() => {
  const L = ${clientCopy};
  const api = window.browserApi.feature;
  const el = (id) => document.getElementById(id);
  const PAGE = 300;
  let data = { folders: [], bookmarks: [] };
  let selected = null;
  let limit = PAGE;
  let editing = null;
  let renaming = null;
  let armed = null;
  let dragged = null;
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const button = (label, handler, className) => { const node = make('button', className, label); node.type = 'button'; node.addEventListener('click', handler); return node; };
  const say = (text) => { el('message').textContent = text || ''; };
  const call = async (channel, ...args) => {
    say('');
    try { const result = await api.invoke(channel, ...args); if (result === false || result === null) say(L.failed); return result; }
    catch { say(L.failed); return false; }
  };
  const folderById = (id) => data.folders.find((folder) => folder.id === id);
  const path = (id) => { const names = []; let folder = folderById(id); for (let i = 0; folder && i < 64; i++) { names.unshift(folder.name); folder = folderById(folder.parentId); } return names; };
  const label = (id) => id === null ? L.root : path(id).join(' / ');
  const children = (parent) => data.folders.filter((folder) => folder.parentId === parent).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const inside = (id, ancestor) => { let folder = folderById(id); for (let i = 0; folder && i < 64; i++) { if (folder.id === ancestor) return true; folder = folderById(folder.parentId); } return false; };
  const isWeb = (url) => /^https?:\\/\\//i.test(url);

  const folderSelect = (value, excluded, ariaLabel) => {
    const select = make('select');
    select.setAttribute('aria-label', ariaLabel);
    const options = data.folders.filter((folder) => !excluded || !inside(folder.id, excluded)).map((folder) => [folder.id, label(folder.id)]);
    options.sort((a, b) => a[1].toLowerCase().localeCompare(b[1].toLowerCase()));
    for (const [id, text] of [[null, L.root], ...options]) { const option = make('option', '', text); option.value = id === null ? '' : id; option.selected = id === value; select.append(option); }
    return select;
  };

  const dropTarget = (node, folderId) => {
    node.addEventListener('dragover', (event) => { if (!dragged) return; event.preventDefault(); node.classList.add('over'); });
    node.addEventListener('dragleave', () => node.classList.remove('over'));
    node.addEventListener('drop', (event) => {
      event.preventDefault(); node.classList.remove('over');
      const item = dragged; dragged = null;
      if (item && item.id !== folderId) void call('bookmarks:move', item.kind, item.id, folderId);
    });
  };
  const draggable = (node, kind, id) => {
    node.draggable = true;
    node.addEventListener('dragstart', (event) => { event.stopPropagation(); dragged = { kind, id }; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id); });
    node.addEventListener('dragend', () => { dragged = null; });
  };

  const renderTree = () => {
    const tree = el('tree');
    tree.replaceChildren();
    const add = (id, name, depth) => {
      const node = button(name, () => { selected = id; limit = PAGE; armed = null; renaming = null; editing = null; el('search').value = ''; say(''); render(); }, 'node' + (selected === id ? ' selected' : ''));
      node.style.paddingLeft = (8 + Math.min(depth, 12) * 14) + 'px';
      if (selected === id) node.setAttribute('aria-current', 'true');
      dropTarget(node, id);
      if (id !== null) draggable(node, 'folder', id);
      tree.append(node);
      if (depth < 64) for (const child of children(id)) add(child.id, child.name, depth + 1);
    };
    add(null, L.root, 0);
  };

  const renderTools = (searching) => {
    const tools = el('folder-tools');
    tools.replaceChildren();
    const folder = folderById(selected);
    tools.hidden = searching || !folder;
    if (tools.hidden) return;
    if (renaming !== null) {
      const form = make('form', 'form');
      const input = make('input'); input.type = 'text'; input.maxLength = 200; input.value = renaming; input.setAttribute('aria-label', L.folderName);
      input.addEventListener('input', () => { renaming = input.value; });
      const submit = make('button', '', L.save); submit.type = 'submit';
      form.append(input, submit, button(L.cancel, () => { renaming = null; render(); }));
      form.addEventListener('submit', async (event) => { event.preventDefault(); if (await call('bookmarks:rename-folder', folder.id, input.value) || input.value.trim() === folder.name) { renaming = null; say(''); render(); } });
      tools.append(form);
      queueMicrotask(() => input.focus());
      return;
    }
    const move = folderSelect(folder.parentId, folder.id, L.moveTo);
    move.addEventListener('change', async () => { if (!await call('bookmarks:move', 'folder', folder.id, move.value || null)) render(); });
    const key = 'folder:' + folder.id;
    tools.append(button(L.rename, () => { renaming = folder.name; render(); }), make('span', 'hint', L.moveTo), move,
      button(armed === key ? L.confirmFolder : L.remove, () => {
        if (armed !== key) { armed = key; render(); return; }
        armed = null; selected = folder.parentId; void call('bookmarks:delete-folder', folder.id);
      }));
  };

  const renderItem = (bookmark, searching) => {
    const row = make('div', 'item');
    const open = button('', () => {}, 'open');
    open.append(make('span', '', bookmark.title || bookmark.url), make('small', '', (searching ? label(bookmark.folderId) + ' — ' : '') + bookmark.url));
    const go = (background) => { if (!isWeb(bookmark.url)) { say(L.notWeb); return; } void call('bookmarks:open', bookmark.id, background); };
    open.addEventListener('click', (event) => go(event.ctrlKey || event.metaKey));
    open.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });
    open.addEventListener('auxclick', (event) => { if (event.button === 1) { event.preventDefault(); go(true); } });
    const actions = make('div', 'row-actions');
    const key = 'bookmark:' + bookmark.id;
    actions.append(
      button(L.edit, () => { editing = { id: bookmark.id, title: bookmark.title, url: bookmark.url, folderId: bookmark.folderId }; render(); }),
      button(armed === key ? L.confirmRemove : L.remove, () => { if (armed !== key) { armed = key; render(); return; } armed = null; void call('bookmarks:remove', bookmark.id); }));
    row.append(open, actions);
    if (!editing || editing.id !== bookmark.id) { draggable(row, 'bookmark', bookmark.id); return row; }
    const draft = editing;
    const form = make('form', 'form');
    const field = (name, text) => {
      const input = make('input'); input.type = 'text'; input.value = draft[name]; input.setAttribute('aria-label', text); input.placeholder = text;
      input.addEventListener('input', () => { draft[name] = input.value; });
      input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { editing = null; render(); } });
      return input;
    };
    const title = field('title', L.name);
    const folder = folderSelect(draft.folderId, null, L.folder);
    folder.addEventListener('change', () => { draft.folderId = folder.value || null; });
    const submit = make('button', '', L.save); submit.type = 'submit';
    form.append(title, field('url', L.address), folder, submit, button(L.cancel, () => { editing = null; render(); }));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (await call('bookmarks:edit', draft.id, draft.title, draft.url, draft.folderId)) { editing = null; render(); }
    });
    row.append(form);
    return row;
  };

  const render = () => {
    if (selected !== null && !folderById(selected)) selected = null;
    const words = el('search').value.toLowerCase().split(/\\s+/).filter(Boolean);
    const searching = words.length > 0;
    const items = data.bookmarks.filter((bookmark) => searching
      ? words.every((word) => (bookmark.title + '\\n' + bookmark.url).toLowerCase().includes(word))
      : bookmark.folderId === selected);
    renderTree();
    renderTools(searching);
    el('list-title').textContent = (searching ? L.search : label(selected)) + ' (' + items.length + ')';
    const list = el('list');
    list.replaceChildren();
    if (!items.length) list.append(make('p', 'hint', searching ? L.noResults : L.empty));
    for (const bookmark of items.slice(0, limit)) list.append(renderItem(bookmark, searching));
    el('more').hidden = items.length <= limit;
  };

  const show = (next) => { if (next && Array.isArray(next.bookmarks)) { data = next; render(); } };
  el('search').addEventListener('input', () => { limit = PAGE; editing = null; render(); });
  el('more').addEventListener('click', () => { limit += PAGE; render(); });
  el('add-folder').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = el('folder-name');
    if (!input.value.trim()) return;
    const id = await call('bookmarks:add-folder', input.value, selected);
    if (id) { input.value = ''; selected = id; render(); }
  });
  el('import').addEventListener('click', () => { void api.invoke('bookmarks:import-file').catch(() => say(L.failed)); });
  el('export').addEventListener('click', () => { void api.invoke('bookmarks:export-file').catch(() => say(L.failed)); });
  api.on('bookmarks:changed', show);
  api.invoke('bookmarks:get').then(show).catch(() => say(L.loadFailed));
})();
</script>
</body>
</html>`;
};
