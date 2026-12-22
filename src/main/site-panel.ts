// "This site" part of the page information popup (pure): zoom, permissions, removed elements and the privacy settings in
// force. The links keep the popup open (keep=1); main.ts runs the action and then the matching update script.
import type { RemovedElement } from "./element-rules.js";
import { escapeMenuHtml } from "./handoff-menu.js";
import { SITE_PERMISSIONS, type SitePermission } from "./site-permissions.js";

export type PermissionState = "allow" | "block" | "ask";
type Lang = "pl" | "en";

const COPY = {
  pl: {
    zoom: "Powiększenie", zoomIn: "Powiększ", zoomOut: "Pomniejsz", zoomReset: "Przywróć 100%",
    permissions: "Uprawnienia witryny", session: "Karta prywatna: decyzje znikają po zamknięciu kart prywatnych.",
    allow: "Zezwolono", block: "Zablokowano", ask: "Pytaj", change: "Zmień",
    removed: "Usunięte elementy", restore: "Przywróć element", pick: "Usuń element ze strony",
    httpsOnly: "Tylko HTTPS", tracking: "Czyszczenie linków ze śledzenia", on: "Włączone", off: "Wyłączone",
    names: { media: "Kamera i mikrofon", geolocation: "Lokalizacja", notifications: "Powiadomienia", "clipboard-read": "Odczyt schowka", "idle-detection": "Wykrywanie bezczynności" },
  },
  en: {
    zoom: "Zoom", zoomIn: "Zoom in", zoomOut: "Zoom out", zoomReset: "Reset to 100%",
    permissions: "Site permissions", session: "Private tab: the choices are gone once the private tabs are closed.",
    allow: "Allowed", block: "Blocked", ask: "Ask", change: "Change",
    removed: "Removed elements", restore: "Restore the element", pick: "Remove an element from the page",
    httpsOnly: "HTTPS only", tracking: "Tracking parameters removed from links", on: "On", off: "Off",
    names: { media: "Camera and microphone", geolocation: "Location", notifications: "Notifications", "clipboard-read": "Read the clipboard", "idle-detection": "Idle detection" },
  },
} satisfies Record<Lang, Record<string, unknown> & { names: Record<SitePermission, string> }>;

export const SITE_PANEL_CSS = `
  .site-popup details { border:2px solid var(--black); }
  .site-popup summary { min-height:33px; padding:0 8px; border-bottom:0; }
  .site-popup .submenu { border-top:1px solid var(--black); border-bottom:0; padding:0; }
  .site-line { min-height:32px; padding:0 8px; display:flex; align-items:center; gap:8px; border-bottom:1px solid var(--black); font-size:12px; }
  .site-line:last-child { border-bottom:0; }
  .site-line > span { flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--grey); }
  .site-line[hidden] { display:none; }
  .site-btn { flex:0 0 auto; min-width:28px; padding:4px 8px; border:1px solid var(--black); background:var(--white); color:var(--black); font-weight:700; text-align:center; }
  .site-btn:hover { background:var(--ctl-hover-bg); }
  .site-btn:active { background:var(--ctl-press-bg); }
  .site-btn:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .site-btn.block { background:var(--black); color:var(--white); }
`;

/** Ask -> Allow -> Block -> Ask. */
export const nextPermissionState = (state: PermissionState): PermissionState => (state === "ask" ? "allow" : state === "allow" ? "block" : "ask");

export const renderSitePanel = (options: {
  language: string;
  zoomPercent: number;
  /** Null when the address cannot have permissions (not a web origin). */
  permissions: Record<SitePermission, PermissionState> | null;
  isPrivate: boolean;
  removed: RemovedElement[];
  canPick: boolean;
  httpsOnly: boolean;
  stripTracking: boolean;
}): string => {
  const copy = COPY[options.language === "pl" ? "pl" : "en"];
  const e = escapeMenuHtml;
  const button = (href: string, label: string, title: string, id = "", className = ""): string =>
    `<a class="site-btn${className && ` ${className}`}"${id && ` id="${id}"`} href="monobrowser-menu://${href}" title="${e(title)}" aria-label="${e(`${title}: ${label}`)}">${e(label)}</a>`;
  const line = (content: string, id = ""): string => `<div class="site-line"${id && ` id="${id}"`}>${content}</div>`;
  const zoom = `<div class="info-grid">${line(`<span>${e(copy.zoom)}</span>${button("site-zoom?d=out&amp;keep=1", "−", copy.zoomOut)}${button("site-zoom?d=reset&amp;keep=1", `${options.zoomPercent}%`, copy.zoomReset, "site-zoom")}${button("site-zoom?d=in&amp;keep=1", "+", copy.zoomIn)}`)}
    ${line(`<span>${e(copy.httpsOnly)}</span><strong>${e(options.httpsOnly ? copy.on : copy.off)}</strong>`)}
    ${line(`<span>${e(copy.tracking)}</span><strong>${e(options.stripTracking ? copy.on : copy.off)}</strong>`)}</div>`;
  const states = options.permissions;
  const permissions = !states ? "" : `<details><summary>${e(copy.permissions)}</summary><div class="submenu">${
    SITE_PERMISSIONS.map((name) => line(`<span>${e(copy.names[name])}</span>${button(`site-permission?p=${name}&amp;keep=1`, copy[states[name]], copy.change, `site-perm-${name}`, states[name])}`)).join("")
  }${options.isPrivate ? `<div class="notice" style="border:0">${e(copy.session)}</div>` : ""}</div></details>`;
  const removed = !options.removed.length ? "" : `<details><summary>${e(copy.removed)}<span class="summary-count" id="site-rule-count">${options.removed.length}</span></summary><div class="submenu">${
    options.removed.map((rule, i) => line(`<span title="${e(rule.selector)}">${e(rule.selector)}</span>${button(`site-rule-restore?i=${i}&amp;keep=1`, "×", copy.restore)}`, `site-rule-${i}`)).join("")
  }</div></details>`;
  const pick = options.canPick ? `<a class="info-action" href="monobrowser-menu://site-pick">${e(copy.pick)}</a>` : "";
  return `${zoom}${permissions}${removed}${pick}`;
};

const setText = (id: string, text: string): string => `{ const el = document.getElementById(${JSON.stringify(id)}); if (el) el.textContent = ${JSON.stringify(text)}; }`;

export const zoomUpdateScript = (percent: number): string => setText("site-zoom", `${percent}%`);

export const permissionUpdateScript = (language: string, name: SitePermission, state: PermissionState): string => {
  const label = COPY[language === "pl" ? "pl" : "en"][state];
  return `{ const el = document.getElementById(${JSON.stringify(`site-perm-${name}`)}); if (el) { el.textContent = ${JSON.stringify(label)}; el.className = ${JSON.stringify(`site-btn ${state}`)}; } }`;
};

export const ruleRestoredScript = (index: number, left: number): string =>
  `{ const el = document.getElementById(${JSON.stringify(`site-rule-${index}`)}); if (el) el.hidden = true; } ${setText("site-rule-count", String(left))}`;
