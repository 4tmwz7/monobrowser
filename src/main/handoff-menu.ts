// HTML fragments of the handoff entries in MonoBrowser's popup menus (hamburger, tab menu, page context menu, the
// "continue from" list). Pure: main.ts wraps them in the shared popup document. Every dynamic string is escaped; actions
// are monobrowser-menu://handoff-* links handled by the menu callbacks.
import { fmt, type HandoffCopy } from "./handoff-i18n.js";
import { groupRemoteTabs } from "./handoff-tabs.js";
import type { TabSummary } from "./handoff/protocol.js";

export type MenuDevice = { id: string; name: string };
export type DevicesMenuState = { enabled: boolean; online: MenuDevice[]; cobrowseActive: boolean };

export const escapeMenuHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const link = (href: string, label: string, title = label): string =>
  `<a class="menu-item" href="monobrowser-menu://${href}" title="${escapeMenuHtml(title)}"><span class="menu-label">${escapeMenuHtml(label)}</span></a>`;

const query = (params: Record<string, string | number | null | undefined>): string =>
  Object.entries(params).filter(([, value]) => value !== null && value !== undefined).map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`).join("&");

/**
 * One action offered for every online device: a single device gives one direct row ("<verb>: <device>"), several
 * devices give a submenu with one row per device name.
 */
export const renderPerDevice = (
  summary: string,
  rowLabel: (device: MenuDevice) => string,
  devices: readonly MenuDevice[],
  href: (device: MenuDevice) => string,
): string => {
  if (devices.length === 0) return "";
  if (devices.length === 1) return link(href(devices[0]), rowLabel(devices[0]));
  return `<details><summary>${escapeMenuHtml(summary)}</summary><div class="submenu">${devices.map((device) => link(href(device), device.name)).join("")}</div></details>`;
};

/** "Send tab to" rows for the tab menu (tabId set) or the page context menu. Empty when nothing can be sent. */
export const renderSendRows = (copy: HandoffCopy, devices: readonly MenuDevice[], kind: "tab" | "page", tabId: number): string =>
  renderPerDevice(
    kind === "tab" ? copy.menuSendTab : copy.menuSendPage,
    (device) => fmt(kind === "tab" ? copy.menuSendTabTo : copy.menuSendPageTo, { device: device.name }),
    devices,
    (device) => `handoff-send?${query({ d: device.id, t: tabId })}`,
  );

/** The "Devices" submenu of the hamburger menu. `canSend`: the active tab may be sent (http(s), not private/internal). */
export const renderDevicesSubmenu = (copy: HandoffCopy, state: DevicesMenuState, canSend: boolean, activeTabId: number | null): string => {
  const rows: string[] = [];
  if (!state.enabled) {
    rows.push(link("handoff-enable", copy.menuEnable));
  } else {
    if (state.online.length === 0) rows.push(`<span class="menu-item disabled" aria-disabled="true"><span class="menu-label">${escapeMenuHtml(copy.menuNoneOnline)}</span></span>`);
    if (canSend && activeTabId !== null) rows.push(renderSendRows(copy, state.online, "tab", activeTabId));
    rows.push(renderPerDevice(copy.menuContinue, (device) => fmt(copy.paletteContinue, { device: device.name }), state.online, (device) => `handoff-continue?${query({ d: device.id })}`));
    rows.push(state.cobrowseActive
      ? link("handoff-stop", copy.menuStopShare)
      : renderPerDevice(copy.menuShare, (device) => fmt(copy.paletteShare, { device: device.name }), state.online, (device) => `handoff-share?${query({ d: device.id })}`));
    rows.push(link("handoff-pair", copy.menuPair));
  }
  return `<details><summary>${escapeMenuHtml(copy.menuDevices)}</summary><div class="submenu">${rows.join("")}</div></details>`;
};

/** Body of the "continue from" popup: the peer's tabs grouped by space; each row pulls that tab. */
export const renderRemoteTabsBody = (copy: HandoffCopy, device: MenuDevice, tabs: readonly TabSummary[]): string => {
  const title = `<h1 class="popup-title">${escapeMenuHtml(fmt(copy.remoteTitle, { device: device.name }))}</h1>`;
  if (tabs.length === 0) return `${title}<span class="menu-item disabled" aria-disabled="true"><span class="menu-label">${escapeMenuHtml(copy.remoteEmpty)}</span></span>`;
  const groups = groupRemoteTabs(tabs).map((group) => {
    const heading = `<div class="menu-heading" role="presentation">${escapeMenuHtml(group.ws || copy.remoteNoSpace)}</div>`;
    const rows = group.tabs.map((tab) => link(`handoff-pull?${query({ d: device.id, t: tab.tid })}`, tab.title || tab.url, `${tab.title}\n${tab.url}`)).join("");
    return heading + rows;
  });
  return title + groups.join("");
};
