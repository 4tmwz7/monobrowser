// "Devices" panel of monobrowser://settings: enable switch, device name, pairing (QR + code), paired device list.
// Pure: returns HTML plus an inline script that talks to the main process through window.browserApi.handoff*.
// Reuses the settings page classes (.card, .description, .field, .checkbox-row, button.secondary, .hint) and --mb-* vars.
import { handoffCopy, type HandoffCopy } from "./handoff-i18n.js";

const escapeHtml = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Subset of the copy used by the page script (kept small: it is embedded in the page). */
const SCRIPT_KEYS = [
  "pairExpires", "pairExpired", "pairBusy", "pairSas", "pairOk", "pairErrorBadCode", "pairErrorNotFound", "pairErrorDeclined",
  "pairErrorTimeout", "pairErrorUnreachable", "pairErrorDisabled", "pairErrorGeneric", "noDevices", "statusOnline", "statusConnecting",
  "statusFound", "statusOffline", "platformDesktop", "platformAndroid", "platformUnknown", "rename", "renameSave", "renameCancel",
  "forget", "forgetConfirm", "cobrowseActive", "cobrowseStop", "loadFailed", "listenFailed", "nameSaved",
] as const satisfies readonly (keyof HandoffCopy)[];

export const pickScriptCopy = (copy: HandoffCopy): Record<(typeof SCRIPT_KEYS)[number], string> =>
  Object.fromEntries(SCRIPT_KEYS.map((key) => [key, copy[key]])) as Record<(typeof SCRIPT_KEYS)[number], string>;

export const renderHandoffSettingsCard = (language: string): string => {
  const copy = handoffCopy(language);
  const e = escapeHtml;
  const json = JSON.stringify(pickScriptCopy(copy)).replace(/</g, "\\u003c");
  return `<section class="card" id="handoff-card">
<style>
  #handoff-card .ho-row, #handoff-pair-card .ho-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  #handoff-card input[type=text], #handoff-pair-card input[type=text] { flex:1 1 220px; min-width:0; padding:10px; border:2px solid var(--mb-border,#0a0a0a); border-radius:0; outline:0; background:var(--mb-surface,#f0efe9); color:var(--mb-fg,#0a0a0a); font:12px ui-monospace,"Cascadia Mono","Courier New",monospace; }
  #handoff-pair-card input[type=text] { text-transform:none; }
  #handoff-card [hidden], #handoff-pair-card [hidden], #handoff-devices-card [hidden] { display:none !important; }
  #ho-lan { margin:0 0 14px; padding:9px 11px; border:2px solid var(--mb-border,#0a0a0a); font-size:11px; line-height:1.5; }
  .ho-msg { min-height:18px; margin-top:6px; font-size:11px; color:var(--mb-fg,#0a0a0a); } .ho-msg.error { color:var(--mb-danger,#8b2931); }
  .ho-qr { width:min(240px,100%); margin:0 0 12px; border:2px solid var(--mb-border,#0a0a0a); background:#fff; line-height:0; }
  .ho-qr svg { display:block; width:100%; height:auto; }
  #ho-code { display:block; margin:0 0 6px; font-size:20px; letter-spacing:.12em; font-weight:700; }
  #ho-timer { display:block; margin-bottom:10px; }
  .ho-device { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px 12px; align-items:center; padding:10px 0; border-bottom:2px solid var(--mb-border,#0a0a0a); }
  .ho-device:last-child { border-bottom:0; }
  .ho-device .ho-name { font-size:13px; font-weight:700; overflow-wrap:anywhere; }
  .ho-device .ho-meta { grid-column:1; color:var(--mb-muted,#5c5b57); font-size:11px; }
  .ho-device .ho-actions { grid-column:2; grid-row:1 / span 2; display:flex; gap:7px; flex-wrap:wrap; justify-content:flex-end; }
  .ho-device .ho-edit { grid-column:1 / -1; display:flex; gap:8px; flex-wrap:wrap; }
  .ho-dot { display:inline-block; width:8px; height:8px; margin-right:6px; border:1px solid currentColor; vertical-align:baseline; }
  .ho-dot.online { background:currentColor; } .ho-dot.found, .ho-dot.connecting { background:linear-gradient(90deg,currentColor 50%,transparent 50%); }
  #ho-cobrowse { display:flex; gap:10px; align-items:center; justify-content:space-between; flex-wrap:wrap; margin:0 0 12px; padding:9px 11px; border:2px solid var(--mb-border,#0a0a0a); font-size:12px; font-weight:700; }
</style>
<h2>${e(copy.heading)}</h2><p class="description">${e(copy.description)}</p>
<div class="field"><label class="checkbox-row" for="ho-enabled"><input id="ho-enabled" type="checkbox">${e(copy.enable)}</label><span class="hint">${e(copy.enableHint)}</span></div>
<div id="ho-body" hidden>
  <div class="field"><label for="ho-name">${e(copy.nameLabel)}</label>
    <div class="ho-row"><input id="ho-name" type="text" maxlength="48" spellcheck="false" autocomplete="off"><button type="button" class="secondary" id="ho-name-save">${e(copy.nameSave)}</button></div>
    <span class="ho-msg" id="ho-name-msg" role="status"></span></div>
</div>
<div class="ho-msg error" id="ho-error" role="status" hidden></div>
</section>
<section class="card" id="handoff-pair-card" hidden>
<h2>${e(copy.pairHeading)}</h2>
<div id="ho-pair-idle"><button type="button" class="secondary" id="ho-pair-start">${e(copy.pairStart)}</button></div>
<div id="ho-pair-show" hidden>
  <p class="description">${e(copy.pairShowing)}</p>
  <div class="ho-qr" id="ho-qr"></div>
  <span class="hint">${e(copy.pairCodeLabel)}</span><code id="ho-code"></code><span id="ho-timer" class="hint"></span>
  <button type="button" class="secondary" id="ho-pair-cancel">${e(copy.pairCancel)}</button>
</div>
<div class="field" style="margin-top:16px"><label for="ho-code-input">${e(copy.enterCodeLabel)}</label>
  <div class="ho-row"><input id="ho-code-input" type="text" maxlength="24" placeholder="XXXX-XXXX-XXXX" spellcheck="false" autocomplete="off"><button type="button" class="secondary" id="ho-code-go">${e(copy.enterCodeButton)}</button></div></div>
<div class="field"><label for="ho-uri-input">${e(copy.pasteLabel)}</label>
  <div class="ho-row"><input id="ho-uri-input" type="text" maxlength="1024" placeholder="monobrowser://pair?…" spellcheck="false" autocomplete="off"><button type="button" class="secondary" id="ho-uri-go">${e(copy.pasteButton)}</button></div></div>
<div class="ho-msg" id="ho-pair-msg" role="status"></div>
</section>
<section class="card" id="handoff-devices-card" hidden>
<h2>${e(copy.devicesHeading)}</h2>
<div id="ho-cobrowse" hidden><span id="ho-cobrowse-text"></span><button type="button" class="secondary" id="ho-cobrowse-stop">${e(copy.cobrowseStop)}</button></div>
<div id="ho-devices"></div>
</section>
<script>
(() => {
  const copy = ${json};
  const api = window.browserApi;
  const el = (id) => document.getElementById(id);
  const fmt = (template, values) => template.replace(/\\{(\\w+)\\}/g, (match, key) => (key in values ? values[key] : match));
  let state = null;
  let timer = null;
  let editingId = null;
  let busyMessage = null;
  const setMsg = (node, text, error) => { node.textContent = text || ''; node.classList.toggle('error', Boolean(error)); };
  const errorText = (kind) => copy['pairError' + kind.charAt(0).toUpperCase() + kind.slice(1)] || copy.pairErrorGeneric;
  const statusText = (device) => ({ online: copy.statusOnline, connecting: copy.statusConnecting, found: copy.statusFound }[device.state] || copy.statusOffline);
  const platformText = (device) => (device.platform === 'android' ? copy.platformAndroid : device.platform === 'desktop' ? copy.platformDesktop : copy.platformUnknown);
  const countdown = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  const renderTimer = () => {
    const pairing = state && state.pairing;
    if (!pairing) return;
    const left = pairing.expiresAt - Date.now();
    el('ho-timer').textContent = left > 0 ? fmt(copy.pairExpires, { time: countdown(left) }) : copy.pairExpired;
    if (left <= 0) { clearInterval(timer); timer = null; load(); }
  };

  const renderDevices = () => {
    const list = el('ho-devices');
    list.replaceChildren();
    const devices = state.devices || [];
    if (!devices.length) { const empty = document.createElement('p'); empty.className = 'hint'; empty.textContent = copy.noDevices; list.append(empty); return; }
    for (const device of devices) {
      const row = document.createElement('div'); row.className = 'ho-device';
      const name = document.createElement('span'); name.className = 'ho-name'; name.textContent = device.name;
      const meta = document.createElement('span'); meta.className = 'ho-meta';
      const dot = document.createElement('i'); dot.className = 'ho-dot ' + device.state; meta.append(dot, document.createTextNode(platformText(device) + ' · ' + statusText(device)));
      const actions = document.createElement('div'); actions.className = 'ho-actions';
      const rename = document.createElement('button'); rename.type = 'button'; rename.className = 'secondary'; rename.textContent = copy.rename;
      rename.addEventListener('click', () => { editingId = device.id; renderDevices(); });
      const forget = document.createElement('button'); forget.type = 'button'; forget.className = 'secondary'; forget.textContent = copy.forget;
      forget.addEventListener('click', async () => {
        if (!await window.mbConfirm(fmt(copy.forgetConfirm, { name: device.name }))) return;
        state = await api.handoffForget(device.id); render();
      });
      actions.append(rename, forget);
      row.append(name, meta, actions);
      if (editingId === device.id) {
        const edit = document.createElement('div'); edit.className = 'ho-edit';
        const input = document.createElement('input'); input.type = 'text'; input.maxLength = 48; input.value = device.name; input.setAttribute('aria-label', copy.rename);
        input.style.cssText = 'flex:1 1 200px;min-width:0;padding:8px;border:2px solid var(--mb-border,#0a0a0a);border-radius:0;background:var(--mb-surface,#f0efe9);color:var(--mb-fg,#0a0a0a);font:12px inherit';
        const save = document.createElement('button'); save.type = 'button'; save.className = 'secondary'; save.textContent = copy.renameSave;
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'secondary'; cancel.textContent = copy.renameCancel;
        const commit = async () => { editingId = null; if (input.value.trim() && input.value !== device.name) state = await api.handoffRename(device.id, input.value); render(); };
        save.addEventListener('click', commit);
        input.addEventListener('keydown', (event) => { if (event.key === 'Enter') commit(); else if (event.key === 'Escape') { editingId = null; renderDevices(); } });
        cancel.addEventListener('click', () => { editingId = null; renderDevices(); });
        edit.append(input, save, cancel); row.append(edit);
        queueMicrotask(() => input.focus());
      }
      list.append(row);
    }
  };

  const render = () => {
    if (!state) return;
    el('ho-enabled').checked = state.enabled;
    el('ho-body').hidden = !state.enabled;
    el('handoff-pair-card').hidden = !state.enabled;
    el('handoff-devices-card').hidden = !state.enabled;
    const nameInput = el('ho-name');
    if (document.activeElement !== nameInput) nameInput.value = state.deviceName;
    const error = el('ho-error');
    error.hidden = !state.error; error.textContent = state.error ? copy.listenFailed : '';
    const pairing = state.pairing;
    el('ho-pair-idle').hidden = Boolean(pairing);
    el('ho-pair-show').hidden = !pairing;
    if (pairing) {
      el('ho-qr').innerHTML = pairing.svg;
      el('ho-code').textContent = pairing.codeText;
      renderTimer();
      if (!timer) timer = setInterval(renderTimer, 1000);
    } else if (timer) { clearInterval(timer); timer = null; }
    const pairMsg = el('ho-pair-msg');
    if (state.pairSas) setMsg(pairMsg, fmt(copy.pairSas, { sas: state.pairSas }), false);
    else if (state.pairBusy) setMsg(pairMsg, copy.pairBusy, false);
    else if (busyMessage) setMsg(pairMsg, busyMessage.text, busyMessage.error);
    else setMsg(pairMsg, '', false);
    const cobrowse = el('ho-cobrowse');
    cobrowse.hidden = !state.cobrowse;
    if (state.cobrowse) el('ho-cobrowse-text').textContent = fmt(copy.cobrowseActive, { name: state.cobrowse.peerName });
    renderDevices();
  };

  const load = async () => {
    try { state = await api.handoffGetState(); render(); if (state.autoPair && state.enabled && !state.pairing) startPairing(); }
    catch (error) { setMsg(el('ho-error'), copy.loadFailed, true); el('ho-error').hidden = false; }
  };
  const startPairing = async () => { busyMessage = null; const result = await api.handoffStartPairing(); if (!result.ok) busyMessage = { text: errorText(result.error || 'generic'), error: true }; await load(); };
  const finishPairing = (result) => {
    busyMessage = result.ok ? { text: fmt(copy.pairOk, { name: result.name }), error: false } : { text: errorText(result.error || 'generic'), error: true };
    if (result.ok) { el('ho-code-input').value = ''; el('ho-uri-input').value = ''; }
    return load();
  };

  el('ho-enabled').addEventListener('change', async (event) => { busyMessage = null; state = await api.handoffSetEnabled(event.target.checked); render(); });
  el('ho-name-save').addEventListener('click', async () => { state = await api.handoffSetName(el('ho-name').value); render(); setMsg(el('ho-name-msg'), copy.nameSaved, false); });
  el('ho-name').addEventListener('keydown', (event) => { if (event.key === 'Enter') el('ho-name-save').click(); });
  el('ho-pair-start').addEventListener('click', startPairing);
  el('ho-pair-cancel').addEventListener('click', async () => { await api.handoffCancelPairing(); await load(); });
  el('ho-code-go').addEventListener('click', async () => { busyMessage = null; setMsg(el('ho-pair-msg'), copy.pairBusy, false); await finishPairing(await api.handoffPairByCode(el('ho-code-input').value)); });
  el('ho-code-input').addEventListener('keydown', (event) => { if (event.key === 'Enter') el('ho-code-go').click(); });
  el('ho-uri-go').addEventListener('click', async () => { busyMessage = null; setMsg(el('ho-pair-msg'), copy.pairBusy, false); await finishPairing(await api.handoffPairByUri(el('ho-uri-input').value)); });
  el('ho-uri-input').addEventListener('keydown', (event) => { if (event.key === 'Enter') el('ho-uri-go').click(); });
  el('ho-cobrowse-stop').addEventListener('click', async () => { state = await api.handoffCobrowseStop(); render(); });

  api.onSettingsDataChanged((topic, data) => {
    if (topic === 'handoff' && data) { state = data; render(); }
    else if (topic === 'handoff-open') {
      const tab = document.querySelector('.tab[data-tab=devices]');
      if (tab) tab.click();
      if (data && data.pair) load();
    }
  });
  load();
})();
</script>`;
};
