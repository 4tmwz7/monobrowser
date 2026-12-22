// monobrowser://archive: archived tabs grouped by day, search, reopen / remove / clear and the days setting. Pure HTML.
import { ARCHIVE_DAYS } from "./tab-archive.js";
import { LEGACY_ALIAS_CSS } from "./theme.js";
import { UI_BASE_END_CSS, UI_BASE_START_CSS } from "./ui-base-css.js";

export const archiveCopy = (language: "pl" | "en") => language === "pl" ? {
  title: "MonoBrowser — Archiwum kart", heading: "Archiwum kart", search: "Szukaj w archiwum", clear: "Wyczyść", confirm: "Potwierdź wyczyszczenie",
  remove: "Usuń", empty: "Archiwum jest puste.", noMatch: "Brak wyników.", days: "Archiwizuj karty nieotwierane od", off: "Wyłączone",
  dayUnit: "{n} dni", hint: "Karty przypięte, zawsze aktywne, odtwarzające dźwięk, prywatne i aktualnie otwarta nie są archiwizowane.",
  failed: "Nie udało się wczytać archiwum.", unknownDay: "Data nieznana",
} : {
  title: "MonoBrowser — Tab archive", heading: "Tab archive", search: "Search the archive", clear: "Clear", confirm: "Confirm clearing",
  remove: "Remove", empty: "The archive is empty.", noMatch: "No matches.", days: "Archive tabs not opened for", off: "Off",
  dayUnit: "{n} days", hint: "Pinned, always-awake, audible, private and the current tab are never archived.",
  failed: "Could not load the archive.", unknownDay: "Unknown date",
};

export const renderArchivePageHtml = (options: { language: "pl" | "en"; fontDataUrl?: string }): string => {
  const { language, fontDataUrl = "" } = options;
  const copy = archiveCopy(language);
  const fontFace = fontDataUrl ? `@font-face { font-family:"Bebas Neue"; src:url("${fontDataUrl}") format("truetype"); font-weight:400; font-display:block; }` : "";
  const json = JSON.stringify(copy).replace(/</g, "\\u003c");
  const dayOptions = ARCHIVE_DAYS.map((n) => `<option value="${n}">${n === 0 ? copy.off : copy.dayUnit.replace("{n}", String(n))}</option>`).join("");
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:">
<title>${copy.title}</title>
<style>
  ${fontFace}
  :root { ${LEGACY_ALIAS_CSS} font-family:ui-monospace,"Cascadia Mono","Courier New",monospace; }
  ${UI_BASE_START_CSS}
  * { box-sizing:border-box; }
  html, body { margin:0; height:100%; }
  body { display:flex; flex-direction:column; background:var(--white); color:var(--black); overflow:hidden; }
  header { flex:0 0 auto; padding:15px 18px; border-bottom:2px solid var(--black); font-size:13px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; }
  main { flex:1 1 auto; overflow:auto; padding:18px; display:grid; gap:16px; align-content:start; max-width:1100px; width:100%; margin:0 auto; }
  .bar { display:flex; gap:10px; flex-wrap:wrap; align-items:center; font-size:12px; }
  #search { flex:1 1 200px; }
  button { border:2px solid var(--black); background:transparent; color:var(--black); border-radius:0; padding:7px 10px; font:inherit; font-size:11px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; cursor:pointer; }
  button:hover:not(:disabled) { background:var(--ctl-hover-bg); }
  button:disabled { opacity:.45; cursor:not-allowed; }
  h2 { margin:8px 0 0; font-size:11px; font-weight:700; letter-spacing:.14em; text-transform:uppercase; }
  .row { display:flex; gap:10px; align-items:center; border:2px solid var(--black); padding:8px 10px; }
  .row .open { flex:1 1 auto; min-width:0; display:grid; gap:3px; text-align:left; border:0; padding:0; text-transform:none; letter-spacing:0; }
  .title { font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .url { font-size:11px; font-weight:400; color:var(--grey); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .hint { margin:0; font-size:12px; color:var(--grey); line-height:1.5; }
  ${UI_BASE_END_CSS}
</style>
</head>
<body>
<header>${copy.heading}</header>
<main>
  <div class="bar"><label for="days">${copy.days}</label><select id="days">${dayOptions}</select></div>
  <p class="hint">${copy.hint}</p>
  <div class="bar"><input id="search" type="search" placeholder="${copy.search}" aria-label="${copy.search}"><button type="button" id="clear">${copy.clear}</button></div>
  <div id="list" style="display:grid;gap:8px"></div>
</main>
<script>
(() => {
  const L = ${json};
  const api = window.browserApi.feature;
  const el = (id) => document.getElementById(id);
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  let state = { days: 0, entries: [] };
  let armed = null;
  const fold = (s) => s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').replace(/ł/gi, 'l').toLowerCase();
  const render = () => {
    el('days').value = String(state.days);
    const query = fold(el('search').value.trim());
    const found = state.entries.filter((e) => !query || fold(e.title + ' ' + e.url).includes(query)).sort((a, b) => b.archivedAt - a.archivedAt);
    el('clear').disabled = !state.entries.length;
    const list = el('list');
    list.replaceChildren();
    if (!found.length) { list.append(make('div', 'empty', state.entries.length ? L.noMatch : L.empty)); return; }
    let day = null;
    for (const entry of found) {
      const label = entry.archivedAt ? new Date(entry.archivedAt).toLocaleDateString(document.documentElement.lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : L.unknownDay;
      if (label !== day) { day = label; list.append(make('h2', '', label)); }
      const row = make('div', 'row');
      const open = make('button', 'open'); open.type = 'button';
      open.append(make('span', 'title', entry.title || entry.url), make('span', 'url', entry.url));
      open.addEventListener('click', () => update(api.invoke('archive:reopen', entry.url)));
      const remove = make('button', '', L.remove); remove.type = 'button';
      remove.addEventListener('click', () => update(api.invoke('archive:remove', entry.url)));
      row.append(open, remove);
      list.append(row);
    }
  };
  const update = (promise) => promise.then((next) => { state = next; render(); }).catch(() => { el('list').replaceChildren(make('div', 'empty', L.failed)); });
  el('search').addEventListener('input', render);
  el('days').addEventListener('change', () => update(api.invoke('archive:set-days', Number(el('days').value))));
  el('clear').addEventListener('click', () => {
    if (!armed) { el('clear').textContent = L.confirm; armed = setTimeout(() => { armed = null; el('clear').textContent = L.clear; }, 4000); return; }
    clearTimeout(armed); armed = null; el('clear').textContent = L.clear;
    update(api.invoke('archive:clear'));
  });
  api.on('archive:changed', (next) => { state = next; render(); });
  update(api.invoke('archive:get'));
})();
</script>
</body>
</html>`;
};
