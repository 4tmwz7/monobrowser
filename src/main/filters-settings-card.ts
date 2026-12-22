// "Own filters" card of monobrowser://settings. Pure: HTML plus an inline script using window.browserApi.feature.
import { MAX_LISTS, MAX_NAME, MAX_URL } from "./custom-filters.js";

const COPY = {
  pl: {
    heading: "Własne filtry", description: "Reguły dodawane do wbudowanego blokera. Działają, gdy bloker jest włączony.",
    rules: "Twoje reguły", save: "Zapisz", saved: "Zapisano.", invalid: "Nierozpoznane linie: {n}", lists: "Listy z adresu (HTTPS)",
    url: "Adres listy", name: "Nazwa (opcjonalnie)", add: "Dodaj", remove: "Usuń", update: "Aktualizuj teraz", empty: "Brak własnych list.",
    enabled: "Włączona", never: "jeszcze nie pobrana", updated: "aktualizacja: {date}", working: "Pobieranie…",
    syntax: "Składnia jak w uBlock Origin / EasyList: ||domena^ blokuje adresy, host##selektor ukrywa elementy, @@ dodaje wyjątek, linie z ! to komentarze. Filtry proceduralne i część opcji nie są obsługiwane. Dodawaj tylko listy z zaufanych źródeł.",
    eUrl: "Podaj adres zaczynający się od https://", eDuplicate: "Ta lista już jest dodana.", eLimit: `Można dodać najwyżej ${MAX_LISTS} list.`,
    eSize: "Reguły mogą zajmować najwyżej 200 kB.", eSave: "Nie udało się zapisać.", eNetwork: "błąd sieci", eHttp: "błąd serwera",
    eInsecure: "przekierowanie poza HTTPS", eTooBig: "lista większa niż 10 MB", eFormat: "to nie jest lista filtrów",
  },
  en: {
    heading: "Own filters", description: "Rules added to the built-in blocker. They work while the blocker is on.",
    rules: "Your rules", save: "Save", saved: "Saved.", invalid: "Unrecognized lines: {n}", lists: "Lists from an address (HTTPS)",
    url: "List address", name: "Name (optional)", add: "Add", remove: "Remove", update: "Update now", empty: "No own lists.",
    enabled: "Enabled", never: "not downloaded yet", updated: "updated: {date}", working: "Downloading…",
    syntax: "uBlock Origin / EasyList syntax: ||domain^ blocks addresses, host##selector hides elements, @@ adds an exception, lines with ! are comments. Procedural filters and some options are not supported. Only add lists from sources you trust.",
    eUrl: "Enter an address starting with https://", eDuplicate: "This list is already added.", eLimit: `At most ${MAX_LISTS} lists can be added.`,
    eSize: "Rules can take at most 200 kB.", eSave: "Could not save.", eNetwork: "network error", eHttp: "server error",
    eInsecure: "redirect away from HTTPS", eTooBig: "list larger than 10 MB", eFormat: "not a filter list",
  },
} as const;

const escapeHtml = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const renderFiltersSettingsCard = (language: string): string => {
  const copy = COPY[language === "pl" ? "pl" : "en"];
  const e = escapeHtml;
  const json = JSON.stringify(copy).replace(/</g, "\\u003c");
  return `<section class="card" id="filters-card">
<style>
  #filters-card textarea { width:100%; min-height:160px; resize:vertical; padding:9px; border:2px solid var(--mb-border,#0a0a0a); border-radius:0; background:var(--mb-surface,#f0efe9); color:var(--mb-fg,#0a0a0a); font:12px ui-monospace,"Cascadia Mono","Courier New",monospace; white-space:pre; }
  #filters-card input[type=text] { flex:1 1 200px; min-width:0; }
  #filters-card .fl-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  #filters-card .fl-list { display:grid; gap:6px; padding:10px 0; border-bottom:2px solid var(--mb-border,#0a0a0a); }
  #filters-card .fl-name { font-size:13px; font-weight:700; overflow-wrap:anywhere; }
  #filters-card .fl-meta { font-size:11px; color:var(--mb-muted,#5c5b57); overflow-wrap:anywhere; }
  #filters-card .fl-msg { min-height:16px; font-size:11px; }
</style>
<h2>${e(copy.heading)}</h2><p class="description">${e(copy.description)}</p>
<div class="field"><label for="fl-rules">${e(copy.rules)}</label><textarea id="fl-rules" spellcheck="false" autocomplete="off"></textarea>
  <div class="fl-row"><button type="button" class="secondary" id="fl-save">${e(copy.save)}</button><span class="fl-msg" id="fl-rules-msg" role="status"></span></div>
  <span class="hint">${e(copy.syntax)}</span></div>
<div class="field"><label for="fl-url">${e(copy.lists)}</label>
  <div id="fl-lists"></div>
  <div class="fl-row"><input id="fl-url" type="text" maxlength="${MAX_URL}" placeholder="https://" aria-label="${e(copy.url)}" spellcheck="false" autocomplete="off"><input id="fl-name" type="text" maxlength="${MAX_NAME}" placeholder="${e(copy.name)}" aria-label="${e(copy.name)}" autocomplete="off"><button type="button" class="secondary" id="fl-add">${e(copy.add)}</button></div>
  <div class="fl-row"><button type="button" class="secondary" id="fl-update">${e(copy.update)}</button><span class="fl-msg" id="fl-lists-msg" role="status"></span></div></div>
</section>
<script>
(() => {
  const copy = ${json};
  const api = window.browserApi.feature;
  const el = (id) => document.getElementById(id);
  const errors = { url: copy.eUrl, duplicate: copy.eDuplicate, limit: copy.eLimit, size: copy.eSize, save: copy.eSave };
  const listErrors = { network: copy.eNetwork, http: copy.eHttp, insecure: copy.eInsecure, size: copy.eTooBig, format: copy.eFormat };
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  let dirty = false;
  const render = (state) => {
    const area = el('fl-rules');
    if (!dirty && document.activeElement !== area) area.value = state.userRules;
    el('fl-rules-msg').textContent = state.invalid ? copy.invalid.replace('{n}', state.invalid) : '';
    const list = el('fl-lists');
    list.replaceChildren();
    if (!state.lists.length) list.append(make('p', 'hint', copy.empty));
    for (const item of state.lists) {
      const row = make('div', 'fl-list');
      const meta = [item.updatedAt ? copy.updated.replace('{date}', new Date(item.updatedAt).toLocaleString()) : copy.never];
      if (item.error) meta.push(listErrors[item.error] || copy.eNetwork);
      const actions = make('div', 'fl-row');
      const label = make('label', 'checkbox-row');
      const box = make('input'); box.type = 'checkbox'; box.checked = item.enabled;
      box.addEventListener('change', () => run(() => api.invoke('filters:toggle-list', item.id, box.checked)));
      label.append(box, document.createTextNode(copy.enabled));
      const remove = make('button', 'secondary', copy.remove); remove.type = 'button';
      remove.addEventListener('click', () => run(() => api.invoke('filters:remove-list', item.id)));
      actions.append(label, remove);
      row.append(make('div', 'fl-name', item.name), make('div', 'fl-meta', item.url), make('div', 'fl-meta', meta.join(' · ')), actions);
      list.append(row);
    }
  };
  const run = async (task, message) => {
    const note = el('fl-lists-msg');
    note.textContent = copy.working;
    try {
      const result = await task();
      render(result.state);
      note.textContent = result.error ? errors[result.error] || copy.eSave : (message || '');
      return !result.error;
    } catch { note.textContent = copy.eSave; return false; }
  };
  el('fl-rules').addEventListener('input', () => { dirty = true; });
  el('fl-save').addEventListener('click', async () => {
    try {
      const result = await api.invoke('filters:save-rules', el('fl-rules').value);
      if (!result.error) dirty = false;
      render(result.state);
      const note = el('fl-rules-msg');
      note.textContent = result.error ? errors[result.error] || copy.eSave : [copy.saved, note.textContent].filter(Boolean).join(' ');
    } catch { el('fl-rules-msg').textContent = copy.eSave; }
  });
  el('fl-add').addEventListener('click', async () => {
    if (await run(() => api.invoke('filters:add-list', el('fl-url').value, el('fl-name').value))) { el('fl-url').value = ''; el('fl-name').value = ''; }
  });
  el('fl-update').addEventListener('click', () => run(() => api.invoke('filters:update-now')));
  api.on('filters:changed', render);
  api.invoke('filters:get').then(render).catch(() => { el('fl-lists-msg').textContent = copy.eSave; });
})();
</script>`;
};
