// "Search shortcuts" card of monobrowser://settings. Pure: HTML plus an inline script using window.browserApi.feature.
const COPY = {
  pl: {
    heading: "Skróty wyszukiwania",
    description: "Wpisz w pasku adresu skrót i zapytanie, np. „yt koty” lub „!yt koty”. W adresie %s to zapytanie, a {lang} to język.",
    keyword: "Skrót", name: "Nazwa (opcjonalnie)", url: "Adres z %s", add: "Dodaj", save: "Zapisz", cancel: "Anuluj", edit: "Edytuj", remove: "Usuń",
    restore: "Przywróć domyślne", empty: "Brak skrótów.", loadFailed: "Nie udało się wczytać skrótów.",
    errKeyword: "Skrót: 1–20 liter, cyfr, „_” lub „-”, bez spacji i kropek.", errUrl: "Adres musi zaczynać się od http:// lub https://, zawierać %s i nie mieć spacji.",
    errTaken: "Ten skrót jest już używany.", errLimit: "Osiągnięto limit skrótów.",
  },
  en: {
    heading: "Search shortcuts",
    description: "Type a shortcut and a query in the address bar, e.g. “yt cats” or “!yt cats”. In the address, %s is the query and {lang} the language.",
    keyword: "Shortcut", name: "Name (optional)", url: "Address with %s", add: "Add", save: "Save", cancel: "Cancel", edit: "Edit", remove: "Remove",
    restore: "Restore defaults", empty: "No shortcuts.", loadFailed: "Could not load the shortcuts.",
    errKeyword: "Shortcut: 1–20 letters, digits, “_” or “-”, no spaces or dots.", errUrl: "The address must start with http:// or https://, contain %s and have no spaces.",
    errTaken: "This shortcut is already in use.", errLimit: "The shortcut limit is reached.",
  },
};

export const renderShortcutsSettingsCard = (language: string): string => {
  const copy = COPY[language === "pl" ? "pl" : "en"];
  const json = JSON.stringify(copy).replace(/</g, "\\u003c");
  return `<section class="card" id="shortcuts-card">
<style>
  #shortcuts-card .sc-row { display:flex; gap:8px 12px; align-items:center; flex-wrap:wrap; padding:8px 0; border-bottom:2px solid var(--mb-border,#0a0a0a); }
  #shortcuts-card .sc-key { min-width:52px; font-weight:700; overflow-wrap:anywhere; }
  #shortcuts-card .sc-main { flex:1 1 180px; min-width:0; font-size:12px; overflow-wrap:anywhere; }
  #shortcuts-card .sc-url { display:block; color:var(--mb-muted,#5c5b57); font-size:11px; }
  #shortcuts-card form { display:grid; gap:8px; margin-top:12px; }
  #shortcuts-card input { width:100%; min-width:0; box-sizing:border-box; padding:8px; border:2px solid var(--mb-border,#0a0a0a); border-radius:0; background:var(--mb-surface,#f0efe9); color:var(--mb-fg,#0a0a0a); font:12px ui-monospace,"Cascadia Mono","Courier New",monospace; }
  #shortcuts-card .sc-actions { display:flex; gap:8px; flex-wrap:wrap; }
  #shortcuts-card [hidden] { display:none !important; }
  #sc-msg { min-height:18px; font-size:11px; font-weight:700; }
</style>
<h2></h2><p class="description"></p>
<div id="sc-list"></div>
<form id="sc-form" novalidate>
  <input id="sc-keyword" maxlength="21" autocomplete="off" spellcheck="false">
  <input id="sc-name" maxlength="40" autocomplete="off">
  <input id="sc-url" maxlength="2048" autocomplete="off" spellcheck="false">
  <div class="sc-actions"><button type="submit" class="secondary" id="sc-save"></button><button type="button" class="secondary" id="sc-cancel" hidden></button><button type="button" class="secondary" id="sc-restore" hidden></button></div>
  <div id="sc-msg" role="status"></div>
</form>
<script>
(() => {
  const copy = ${json};
  const feature = window.browserApi.feature;
  const card = document.getElementById('shortcuts-card');
  const el = (id) => document.getElementById(id);
  let editing = null;
  card.querySelector('h2').textContent = copy.heading;
  card.querySelector('.description').textContent = copy.description;
  for (const [id, key] of [['sc-keyword', 'keyword'], ['sc-name', 'name'], ['sc-url', 'url']]) { el(id).placeholder = copy[key]; el(id).setAttribute('aria-label', copy[key]); }
  el('sc-cancel').textContent = copy.cancel;
  el('sc-restore').textContent = copy.restore;
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const button = (label, handler) => { const node = make('button', 'secondary', label); node.type = 'button'; node.addEventListener('click', handler); return node; };
  const fill = (entry) => {
    editing = entry ? entry.keyword : null;
    el('sc-keyword').value = entry ? entry.keyword : '';
    el('sc-name').value = entry ? entry.name : '';
    el('sc-url').value = entry ? entry.url : '';
    el('sc-save').textContent = entry ? copy.save : copy.add;
    el('sc-cancel').hidden = !entry;
    el('sc-msg').textContent = '';
  };
  const render = (state) => {
    const list = el('sc-list');
    list.replaceChildren();
    el('sc-restore').hidden = state.isDefault;
    if (!state.shortcuts.length) list.append(make('p', 'hint', copy.empty));
    for (const entry of state.shortcuts) {
      const row = make('div', 'sc-row');
      const main = make('span', 'sc-main', entry.name);
      main.append(make('span', 'sc-url', entry.url));
      row.append(make('span', 'sc-key', entry.keyword), main,
        button(copy.edit, () => { fill(entry); el('sc-keyword').focus(); }),
        button(copy.remove, async () => { render(await feature.invoke('shortcuts:remove', entry.keyword)); if (editing === entry.keyword) fill(null); }));
      list.append(row);
    }
  };
  el('sc-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await feature.invoke('shortcuts:save', editing, { keyword: el('sc-keyword').value, name: el('sc-name').value, url: el('sc-url').value });
    if (result.ok) { fill(null); render(result.state); }
    else el('sc-msg').textContent = copy['err' + result.error.charAt(0).toUpperCase() + result.error.slice(1)];
  });
  el('sc-cancel').addEventListener('click', () => fill(null));
  el('sc-restore').addEventListener('click', async () => { render(await feature.invoke('shortcuts:restore')); fill(null); });
  feature.on('shortcuts:state', render);
  fill(null);
  feature.invoke('shortcuts:list').then(render).catch(() => { el('sc-msg').textContent = copy.loadFailed; });
})();
</script>
</section>`;
};
