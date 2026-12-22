// "Privacy" card of monobrowser://settings: two switches and the stored site permissions. Pure.
const COPY = {
  pl: {
    heading: "Prywatność", strip: "Usuwaj parametry śledzące z adresów", stripHint: "Np. utm_*, fbclid, gclid.",
    https: "Tylko HTTPS", httpsHint: "Adresy http:// są zmieniane na https://. Gdy to się nie uda, możesz świadomie przejść przez HTTP.",
    sites: "Uprawnienia witryn", empty: "Brak zapisanych uprawnień.", remove: "Usuń", allow: "Zezwolono", block: "Zablokowano",
    loadFailed: "Nie udało się wczytać ustawień prywatności.",
    media: "Kamera i mikrofon", geolocation: "Lokalizacja", notifications: "Powiadomienia", "clipboard-read": "Odczyt schowka", "idle-detection": "Wykrywanie bezczynności",
  },
  en: {
    heading: "Privacy", strip: "Remove tracking parameters from addresses", stripHint: "For example utm_*, fbclid, gclid.",
    https: "HTTPS only", httpsHint: "http:// addresses are changed to https://. If that fails, you can choose to continue over HTTP.",
    sites: "Site permissions", empty: "No stored permissions.", remove: "Remove", allow: "Allowed", block: "Blocked",
    loadFailed: "Could not load the privacy settings.",
    media: "Camera and microphone", geolocation: "Location", notifications: "Notifications", "clipboard-read": "Read clipboard", "idle-detection": "Idle detection",
  },
};

export const renderPrivacySettingsCard = (language: string): string => {
  const copy = COPY[language === "pl" ? "pl" : "en"];
  const json = JSON.stringify(copy).replace(/</g, "\\u003c");
  return `<section class="card" id="privacy-card">
<style>
  #privacy-card .pv-row { display:flex; gap:8px 12px; align-items:center; flex-wrap:wrap; padding:8px 0; border-bottom:2px solid var(--mb-border,#0a0a0a); }
  #privacy-card .pv-main { flex:1 1 180px; min-width:0; font-size:12px; font-weight:700; overflow-wrap:anywhere; }
  #privacy-card .pv-meta { display:block; font-weight:400; color:var(--mb-muted,#5c5b57); font-size:11px; }
  #pv-msg { min-height:18px; font-size:11px; font-weight:700; }
</style>
<h2></h2>
<div class="field"><label class="checkbox-row" for="pv-strip"><input id="pv-strip" type="checkbox" disabled><span></span></label><span class="hint"></span></div>
<div class="field"><label class="checkbox-row" for="pv-https"><input id="pv-https" type="checkbox" disabled><span></span></label><span class="hint"></span></div>
<h3></h3>
<div id="pv-list"></div>
<div id="pv-msg" role="status"></div>
<script>
(() => {
  const copy = ${json};
  const feature = window.browserApi.feature;
  const card = document.getElementById('privacy-card');
  const el = (id) => document.getElementById(id);
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  card.querySelector('h2').textContent = copy.heading;
  card.querySelector('h3').textContent = copy.sites;
  const boxes = [['pv-strip', 'stripTrackingParams', copy.strip, copy.stripHint], ['pv-https', 'httpsOnly', copy.https, copy.httpsHint]];
  for (const [id, key, label, hint] of boxes) {
    const field = el(id).closest('.field');
    field.querySelector('label span').textContent = label;
    field.querySelector('.hint').textContent = hint;
    el(id).addEventListener('change', async () => render(await feature.invoke('privacy:set', { [key]: el(id).checked })));
  }
  const render = (state) => {
    for (const [id, key] of boxes) { el(id).checked = state.settings[key]; el(id).disabled = false; }
    const list = el('pv-list');
    list.replaceChildren();
    if (!state.permissions.length) list.append(make('p', 'hint', copy.empty));
    for (const entry of state.permissions) {
      const row = make('div', 'pv-row');
      const main = make('span', 'pv-main', entry.origin);
      main.append(make('span', 'pv-meta', copy[entry.permission] + ' · ' + copy[entry.decision]));
      const remove = make('button', 'secondary', copy.remove);
      remove.type = 'button';
      remove.addEventListener('click', async () => { await feature.invoke('permissions:set', entry.origin, entry.permission, 'ask'); load(); });
      row.append(main, remove);
      list.append(row);
    }
  };
  const load = () => feature.invoke('privacy:get').then(render).catch(() => { el('pv-msg').textContent = copy.loadFailed; });
  feature.on('privacy:state', render);
  load();
})();
</script>
</section>`;
};
