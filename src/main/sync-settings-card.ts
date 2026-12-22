// "Sync" card of monobrowser://settings. Pure: HTML plus an inline script that talks to sync-runtime.ts through
// window.browserApi.feature. Reuses the settings page classes (.card, .description, .hint, button.secondary).

export const syncSettingsCopy = (language: string) => language === "pl" ? {
  heading: "Synchronizacja",
  description: "Zakładki i pozostałe dane trafiają przez jeden plik w dowolnym folderze w chmurze (Dysk Google, Nextcloud, Syncthing) – bez konta. Plik NIE jest szyfrowany.",
  create: "Utwórz plik…", open: "Wybierz istniejący…", now: "Synchronizuj teraz", disconnect: "Odłącz",
  disconnectConfirm: "Na pewno odłączyć?", off: "Synchronizacja jest wyłączona.", file: "Plik: {path}",
  running: "Synchronizowanie…", never: "Jeszcze nie zsynchronizowano.", last: "Ostatnia synchronizacja: {time}",
  writer: "Ostatnio zapisał: {name}",
  missing: "Nie ma pliku synchronizacji (przeniesiony, usunięty albo folder w chmurze jest niedostępny). Przywróć go lub wybierz plik ponownie.",
  noAccess: "Brak dostępu do pliku synchronizacji. Sprawdź uprawnienia albo wybierz plik ponownie.",
  notSyncFile: "To nie jest plik synchronizacji MonoBrowser (albo jest uszkodzony). Nie został zmieniony.",
  tooLarge: "Plik synchronizacji przekracza 50 MB.",
  io: "Nie udało się zsynchronizować. Spróbujemy ponownie.",
  massDeletion: "Ta synchronizacja usunęłaby z pliku {count} elementów. Usunąć je także na innych urządzeniach, czy przywrócić na tym?",
  remove: "Usuń", restore: "Przywróć",
} : {
  heading: "Sync",
  description: "Bookmarks and other data travel through one file in any cloud folder (Google Drive, Nextcloud, Syncthing) – no account. The file is NOT encrypted.",
  create: "Create file…", open: "Choose existing…", now: "Sync now", disconnect: "Disconnect",
  disconnectConfirm: "Really disconnect?", off: "Sync is off.", file: "File: {path}",
  running: "Syncing…", never: "Not synced yet.", last: "Last sync: {time}",
  writer: "Last written by: {name}",
  missing: "The sync file is missing (moved, deleted, or the cloud folder is unavailable). Put it back or choose the file again.",
  noAccess: "No access to the sync file. Check its permissions or choose it again.",
  notSyncFile: "This is not a MonoBrowser sync file (or it is damaged). It was not changed.",
  tooLarge: "The sync file is larger than 50 MB.",
  io: "Sync failed. It will be tried again.",
  massDeletion: "This sync would delete {count} items from the file. Delete them on your other devices too, or restore them here?",
  remove: "Delete", restore: "Restore",
};

const escapeHtml = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const renderSyncSettingsCard = (language: string): string => {
  const copy = syncSettingsCopy(language);
  const e = escapeHtml;
  const json = JSON.stringify(copy).replace(/</g, "\\u003c");
  return `<section class="card" id="sync-card">
<style>
  #sync-card .sy-row { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
  #sync-card [hidden] { display:none !important; }
  #sync-card p { overflow-wrap:anywhere; }
  #sy-error { font-weight:700; border-left:4px solid var(--mb-border,#0a0a0a); padding-left:8px; }
  #sy-held { display:grid; gap:8px; border:2px solid var(--mb-border,#0a0a0a); padding:9px 11px; }
</style>
<h2>${e(copy.heading)}</h2><p class="description">${e(copy.description)}</p>
<p class="hint" id="sy-file"></p>
<p class="hint" id="sy-status" role="status"></p>
<p class="hint" id="sy-writer"></p>
<p class="description" id="sy-error" role="alert" hidden></p>
<div id="sy-held" hidden><span class="description" id="sy-held-text" style="margin:0"></span>
  <div class="sy-row"><button type="button" class="secondary" id="sy-delete">${e(copy.remove)}</button><button type="button" class="secondary" id="sy-restore">${e(copy.restore)}</button></div></div>
<div class="sy-row">
  <button type="button" class="secondary" id="sy-now" hidden>${e(copy.now)}</button>
  <button type="button" class="secondary" id="sy-create">${e(copy.create)}</button>
  <button type="button" class="secondary" id="sy-open">${e(copy.open)}</button>
  <button type="button" class="secondary" id="sy-disconnect" hidden>${e(copy.disconnect)}</button>
</div>
</section>
<script>
(() => {
  const copy = ${json};
  const api = window.browserApi.feature;
  const el = (id) => document.getElementById(id);
  const fmt = (template, values) => template.replace(/\\{(\\w+)\\}/g, (match, key) => (key in values ? values[key] : match));
  const errors = { 'missing': copy.missing, 'no-access': copy.noAccess, 'not-a-sync-file': copy.notSyncFile, 'too-large': copy.tooLarge, 'io': copy.io };
  let armed = false;
  const render = (state) => {
    if (!state || typeof state.enabled !== 'boolean') return;
    el('sy-file').textContent = state.enabled ? fmt(copy.file, { path: state.filePath }) : copy.off;
    el('sy-status').textContent = !state.enabled ? '' : state.running ? copy.running
      : state.lastSyncAt ? fmt(copy.last, { time: new Date(state.lastSyncAt).toLocaleString(document.documentElement.lang) }) : copy.never;
    el('sy-writer').textContent = state.enabled && state.lastWriter ? fmt(copy.writer, { name: state.lastWriter }) : '';
    el('sy-error').textContent = errors[state.error] || '';
    el('sy-error').hidden = !errors[state.error];
    el('sy-held').hidden = state.error !== 'mass-deletion';
    el('sy-held-text').textContent = fmt(copy.massDeletion, { count: state.heldDeletions });
    el('sy-now').hidden = !state.enabled;
    el('sy-now').disabled = state.running;
    el('sy-disconnect').hidden = !state.enabled;
    if (!state.enabled) { armed = false; el('sy-disconnect').textContent = copy.disconnect; }
  };
  const call = (channel, ...args) => api.invoke(channel, ...args).then(render).catch(() => { el('sy-error').textContent = copy.io; el('sy-error').hidden = false; });
  el('sy-now').addEventListener('click', () => call('sync:now'));
  el('sy-create').addEventListener('click', () => call('sync:choose-file', 'create'));
  el('sy-open').addEventListener('click', () => call('sync:choose-file', 'open'));
  el('sy-delete').addEventListener('click', () => call('sync:resolve-deletions', 'delete'));
  el('sy-restore').addEventListener('click', () => call('sync:resolve-deletions', 'restore'));
  el('sy-disconnect').addEventListener('click', () => {
    if (!armed) { armed = true; el('sy-disconnect').textContent = copy.disconnectConfirm; return; }
    armed = false; el('sy-disconnect').textContent = copy.disconnect; call('sync:disconnect');
  });
  api.on('sync:state', render);
  call('sync:get');
})();
</script>`;
};
