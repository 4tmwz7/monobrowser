// "Tabs" card of monobrowser://settings: tab archive and tab previews. Pure HTML plus an inline script.
import { ARCHIVE_DAYS } from "./tab-archive.js";

const COPY = {
  pl: {
    heading: "Karty", days: "Archiwizuj karty nieotwierane od", off: "Wyłączone", dayUnit: "{n} dni",
    hint: "Zarchiwizowana karta znika z paska i można ją przywrócić z archiwum.", open: "Otwórz archiwum",
    previews: "Podgląd karty po najechaniu myszą", failed: "Nie udało się zapisać ustawienia.",
  },
  en: {
    heading: "Tabs", days: "Archive tabs not opened for", off: "Off", dayUnit: "{n} days",
    hint: "An archived tab leaves the tab bar and can be reopened from the archive.", open: "Open the archive",
    previews: "Preview a tab on mouse hover", failed: "Could not save the setting.",
  },
} as const;

export const renderArchiveSettingsCard = (language: string): string => {
  const copy = COPY[language === "pl" ? "pl" : "en"];
  const options = ARCHIVE_DAYS.map((n) => `<option value="${n}">${n === 0 ? copy.off : copy.dayUnit.replace("{n}", String(n))}</option>`).join("");
  return `<section class="card" id="tabs-card">
<h2>${copy.heading}</h2>
<div class="field"><label for="tc-days">${copy.days}</label><select id="tc-days">${options}</select><span class="hint">${copy.hint}</span></div>
<div class="field"><button type="button" class="secondary" id="tc-open">${copy.open}</button></div>
<div class="field"><label class="checkbox-row" for="tc-previews"><input id="tc-previews" type="checkbox">${copy.previews}</label></div>
<span class="hint" id="tc-msg" role="status"></span>
</section>
<script>
(() => {
  const api = window.browserApi.feature;
  const el = (id) => document.getElementById(id);
  const fail = () => { el('tc-msg').textContent = ${JSON.stringify(copy.failed)}; };
  const days = (state) => { el('tc-days').value = String(state.days); };
  const previews = (state) => { el('tc-previews').checked = state.enabled; };
  el('tc-days').addEventListener('change', () => api.invoke('archive:set-days', Number(el('tc-days').value)).then(days).catch(fail));
  el('tc-previews').addEventListener('change', () => api.invoke('previews:set', el('tc-previews').checked).then(previews).catch(fail));
  el('tc-open').addEventListener('click', () => api.invoke('archive:open').catch(fail));
  api.on('archive:changed', days);
  api.invoke('archive:get').then(days).catch(fail);
  api.invoke('previews:get').then(previews).catch(fail);
})();
</script>`;
};
