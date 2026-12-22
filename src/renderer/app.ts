import { displayUrl } from "../main/url-utils.js";
import { createSwipeNavigationDetector } from "../main/swipe-navigation.js";
import { TITLEBAR_HEIGHT, shellViewport, windowControlsReserve } from "../main/titlebar.js";
import { nearestTabDrop, planTabMove, rectContainsPoint, trustedDragEndPoint } from "../main/tab-drop.js";
import { EMPTY_TOOLBAR_INFO, normalizeToolbarInfo, pinnedActionsCss, type ExtensionToolbarInfo } from "../main/extension-toolbar.js";
import { installTabHover } from "./tab-hover.js";
type TabState = {
  id: number;
  title: string;
  url: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isPinned: boolean;
  isMuted: boolean;
  keepAwake?: boolean;
  isSleeping: boolean;
  isPrivate: boolean;
  isAudible: boolean;
  zoom: number;
  favicon: string | null;
  splitGroupId?: number | null;
  splitSide?: "left" | "right" | null;
};

type WorkspaceInfo = { id: string; name: string; icon: string; color: string | null; colorCss: string | null; count: number };

type TabsStatePayload = {
  tabs: TabState[];
  activeTabId: number | null;
  workspaces?: WorkspaceInfo[];
  currentWorkspaceId?: string;
};

type AppLanguage = "pl" | "en";
type SearchEngine = "google" | "duckduckgo" | "custom";
type SearchSettings = { engine: SearchEngine; customUrl: string };
type SearchSettingsResult = { ok: boolean; message: string; settings: SearchSettings };
type AdblockerStatus = {
  enabled: boolean;
  ready: boolean;
  blockedTotal: number;
  activeTabBlocked: number;
  activeTabPaused: boolean;
  error: string | null;
};
type TabBarLayout = "horizontal" | "vertical";
type LayoutSettings = {
  tabBarLayout: TabBarLayout;
  verticalTabBarWidth: number;
  verticalTabBarCollapsed: boolean;
  verticalTabBarSide: "left" | "right";
  compactMode: boolean;
  hideWindowControls: boolean;
};
type AddressSuggestion = { kind: string; title: string; url?: string };
type BrowserApi = {
  feature: {
    invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
    send: (channel: string, ...args: unknown[]) => void;
    on: (channel: string, callback: (data: unknown) => void) => () => void;
  };
  createTab: (initialUrl?: string) => Promise<number>;
  closeTab: (tabId: number) => Promise<boolean>;
  switchTab: (tabId: number) => Promise<boolean>;
  moveTab: (tabId: number, beforeTabId: number | null) => Promise<boolean>;
  getTabsState: () => Promise<TabsStatePayload>;
  getShellInit: () => Promise<unknown>;
  switchWorkspace: (id: string) => Promise<boolean>;
  createWorkspace: (anchor?: PopupAnchorArg) => Promise<string | null>;
  moveTabToWorkspace: (tabId: number, workspaceId: string) => Promise<boolean>;
  openWorkspaceSwitcher: (anchor: PopupAnchorArg) => Promise<boolean>;
  openWorkspaceMenu: (id: string, anchor: PopupAnchorArg) => Promise<boolean>;
  openTabContextMenu: (tabId: number, position: { x: number; y: number }) => Promise<boolean>;
  showFindWindow: () => Promise<boolean>;
  navigate: (input: string) => Promise<boolean>;
  back: () => Promise<boolean>;
  forward: () => Promise<boolean>;
  reload: () => Promise<boolean>;
  openNavigationMenu: (position: PopupAnchorArg) => Promise<boolean>;
  openSiteInfoMenu: (position: PopupAnchorArg) => Promise<boolean>;
  getLanguage: () => Promise<AppLanguage>;
  setLanguage: (language: AppLanguage) => Promise<boolean>;
  getSearchSettings: () => Promise<SearchSettings>;
  setSearchSettings: (settings: SearchSettings) => Promise<SearchSettingsResult>;
  openSettingsWindow: () => Promise<boolean>;
  getExtensionActionsInfo: () => Promise<unknown>;
  openExtensionsMenu: (anchor: PopupAnchorArg) => Promise<boolean>;
  onExtensionToolbarChanged: (callback: (info: unknown) => void) => () => void;
  onExtensionActivate: (callback: (payload: { id: string }) => void) => () => void;
  platform: string;
  onWindowFullscreen: (callback: (fullscreen: boolean) => void) => () => void;
  isWindowFullscreen: () => Promise<boolean>;
  reportWindowControlsWidth: (width: number) => void;
  getAdblockStatus: () => Promise<AdblockerStatus>;
  toggleAdblock: () => Promise<AdblockerStatus>;
  toggleAdblockTabPause: () => Promise<AdblockerStatus>;
  onLanguageChanged: (callback: (language: AppLanguage) => void) => () => void;
  onFocusAddress: (callback: () => void) => () => void;
  onBlurAddress: (callback: () => void) => () => void;
  setViewport: (rect: { x: number; y: number; right?: number }) => Promise<boolean>;
  setSidebarDragging: (dragging: boolean) => Promise<boolean>;
  setCompactKeep: (flags: { address: boolean }) => void;
  setCompactPointer: (inside: boolean) => void;
  notifyTabDrag: (tabId: number | null) => void;
  onOverlayOpen: (callback: (open: boolean) => void) => () => void;
  getToolbarPins: () => Promise<unknown>;
  runToolbarAction: (id: string) => Promise<boolean>;
  setToolbarPinned: (id: string, pinned: boolean) => Promise<unknown>;
  onToolbarPinsChanged: (callback: (payload: unknown) => void) => () => void;
  getLayoutSettings: () => Promise<LayoutSettings>;
  setLayoutSettings: (patch: Partial<LayoutSettings>) => Promise<LayoutSettings>;
  onLayoutChanged: (callback: (layout: LayoutSettings) => void) => () => void;
  onTabsState: (callback: (payload: TabsStatePayload) => void) => () => void;
  triggerNewTabShortcut: (initialUrl?: string) => void;
  triggerCloseTabShortcut: () => void;
  triggerReloadShortcut: (hard?: boolean) => void;
  toggleTabMute: (tabId: number) => Promise<boolean>;
  resetZoom: () => Promise<boolean>;
  getPathForFile: (file: File) => string;
  openDropped: (payload: { uriList: string; text: string; filePaths: string[] }) => Promise<number>;
  triggerPaletteShortcut: () => void;
  handoffGetShellState: () => Promise<unknown>;
  handoffCobrowseStop: () => Promise<unknown>;
  handoffCobrowseFollow: (on: boolean) => Promise<unknown>;
  onHandoffShellState: (callback: (state: ShareState) => void) => () => void;
};

type ShareState = { enabled: boolean; cobrowse: { peerName: string; following: boolean } | null };

declare global {
  interface Window {
    browserApi: BrowserApi;
    /** Bridge of <browser-action-list> (electron-chrome-extensions), exposed by the shell preload. */
    browserAction?: {
      getState: (partition: string) => Promise<{ activeTabId?: number }>;
      activate: (partition: string, details: Record<string, unknown>) => Promise<unknown>;
    };
  }
}

const DEFAULT_URL = "monobrowser://new-tab";
// Compact mode shows the chrome in a second shell instance hosted in an overlay view.
const isChromeOverlay = new URLSearchParams(window.location.search).get("chrome") === "overlay";
if (isChromeOverlay) document.documentElement.classList.add("chrome-overlay");

// Windows: the tab strip is the title bar and the native window controls are drawn over its right end (titlebar.ts).
// The CSS (platform-win32) makes the empty strip a drag area and keeps --wco-right of room free for the controls.
const isWindows = window.browserApi.platform === "win32";
let windowFullscreen = false;
let lastReportedControlsWidth = -1;
if (isWindows) {
  document.documentElement.classList.add("platform-win32");
  type ControlsOverlay = { visible: boolean; getTitlebarAreaRect: () => DOMRect; addEventListener: (type: "geometrychange", listener: () => void) => void };
  const updateControlsReserve = (): void => {
    const overlay = (navigator as Navigator & { windowControlsOverlay?: ControlsOverlay }).windowControlsOverlay;
    let titlebarArea: { x: number; width: number } | null = null;
    if (overlay?.visible) {
      const rect = overlay.getTitlebarAreaRect();
      titlebarArea = { x: rect.x, width: rect.width };
    }
    const reserve = windowControlsReserve({ fullscreen: windowFullscreen, titlebarArea, viewportWidth: window.innerWidth });
    document.documentElement.style.setProperty("--wco-right", `${reserve}px`);
    document.documentElement.classList.toggle("window-fullscreen", windowFullscreen);
    // The main process outlines the controls in the vertical layout (they float over the page there): give it the
    // real width, also while fullscreen hides them (then it is simply the last known one).
    if (!isChromeOverlay && !windowFullscreen) {
      const width = windowControlsReserve({ fullscreen: false, titlebarArea, viewportWidth: window.innerWidth });
      if (width !== lastReportedControlsWidth) {
        lastReportedControlsWidth = width;
        window.browserApi.reportWindowControlsWidth(width);
      }
    }
  };
  updateControlsReserve();
  window.addEventListener("resize", updateControlsReserve);
  (navigator as Navigator & { windowControlsOverlay?: ControlsOverlay }).windowControlsOverlay?.addEventListener("geometrychange", updateControlsReserve);
  window.browserApi.onWindowFullscreen((fullscreen) => { windowFullscreen = fullscreen; updateControlsReserve(); });
  void window.browserApi.isWindowFullscreen().then((fullscreen) => { windowFullscreen = fullscreen; updateControlsReserve(); }).catch(() => undefined);
}

const translations = {
  pl: {
    tabs: "Karty", newTab: "Nowa karta", closeTab: "Zamknij kartę (Ctrl+W)",
    back: "Wstecz", forward: "Dalej", reload: "Odśwież", menu: "Menu",
    siteInfo: "Informacje o stronie", addressPlaceholder: "Szukaj lub wpisz adres", go: "Przejdź", history: "Historia",
    downloads: "Pobieranie", siteData: "Dane witryn", language: "Język",
    sleeping: "Karta uśpiona — kliknij, aby wybudzić",
    privateTab: "Karta prywatna",
    palette: "Paleta komend (Ctrl+K)",
    emptyHint: "lub wpisz adres powyżej",
    settings: "Ustawienia", collapseSidebar: "Zwiń panel boczny", expandSidebar: "Rozwiń panel boczny",
    resizeSidebar: "Zmień szerokość panelu bocznego",
    muteTab: "Wycisz kartę", unmuteTab: "Włącz dźwięk karty",
    zoomReset: "Powiększenie strony — kliknij, aby przywrócić 100% (Ctrl+0)",
    workspaces: "Przestrzenie", workspace: "Przestrzeń", newWorkspace: "Nowa przestrzeń",
    extensions: "Rozszerzenia",
    shareWith: "Wspólna przestrzeń z {name}", shareFollow: "Śledź", shareFollowTitle: "Śledź widok urządzenia {name}", shareStop: "Zatrzymaj", shareStopTitle: "Zatrzymaj wspólną przestrzeń",
  },
  en: {
    tabs: "Tabs", newTab: "New tab", closeTab: "Close tab (Ctrl+W)",
    back: "Back", forward: "Forward", reload: "Reload", menu: "Menu",
    siteInfo: "Page information", addressPlaceholder: "Search or enter address", go: "Go", history: "History",
    downloads: "Downloads", siteData: "Site data", language: "Language",
    sleeping: "Tab sleeping — click to wake it up",
    privateTab: "Private tab",
    palette: "Command palette (Ctrl+K)",
    emptyHint: "or type an address above",
    settings: "Settings", collapseSidebar: "Collapse sidebar", expandSidebar: "Expand sidebar",
    resizeSidebar: "Resize sidebar",
    muteTab: "Mute tab", unmuteTab: "Unmute tab",
    zoomReset: "Page zoom — click to reset to 100% (Ctrl+0)",
    workspaces: "Spaces", workspace: "Space", newWorkspace: "New space",
    extensions: "Extensions",
    shareWith: "Shared space with {name}", shareFollow: "Follow", shareFollowTitle: "Follow the view of {name}", shareStop: "Stop", shareStopTitle: "Stop the shared space",
  },
} as const;

const state: {
  tabs: TabState[];
  activeTabId: number | null;
  language: AppLanguage;
  workspaces: WorkspaceInfo[];
  currentWorkspaceId: string;
} = {
  tabs: [],
  activeTabId: null,
  language: "pl",
  workspaces: [],
  currentWorkspaceId: "main",
};

const COLLAPSED_SIDEBAR_WIDTH = 52;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 400;

const layout: LayoutSettings = {
  tabBarLayout: "horizontal",
  verticalTabBarWidth: 240,
  verticalTabBarCollapsed: false,
  verticalTabBarSide: "left",
  compactMode: false,
  hideWindowControls: true,
};

const tabsContainer = document.getElementById("tab-list") as HTMLDivElement;
const pinnedContainer = document.getElementById("pinned-list") as HTMLDivElement;
const tabScroll = document.getElementById("tab-scroll") as HTMLDivElement;
const newTabLabel = document.getElementById("new-tab-label") as HTMLSpanElement;
const sidebarToggle = document.getElementById("sidebar-toggle") as HTMLButtonElement;
const settingsButton = document.getElementById("settings-button") as HTMLButtonElement;
const sidebarResizer = document.getElementById("sidebar-resizer") as HTMLDivElement;
const addressForm = document.getElementById("address-form") as HTMLFormElement;
const addressInput = document.getElementById("address") as HTMLInputElement;
const backButton = document.getElementById("back") as HTMLButtonElement;
const forwardButton = document.getElementById("forward") as HTMLButtonElement;
const reloadButton = document.getElementById("reload") as HTMLButtonElement;
const siteInfoButton = document.getElementById("site-info-button") as HTMLButtonElement;
const menuButton = document.getElementById("menu-button") as HTMLButtonElement;
const zoomPill = document.getElementById("zoom-pill") as HTMLButtonElement;
const shareBar = document.getElementById("share-bar") as HTMLDivElement;
const shareLabel = document.getElementById("share-label") as HTMLSpanElement;
const shareFollow = document.getElementById("share-follow") as HTMLButtonElement;
const shareStop = document.getElementById("share-stop") as HTMLButtonElement;
const shareStopText = document.getElementById("share-stop-text") as HTMLSpanElement;
let shareState: ShareState | null = null;

// Co-browsing indicator: shown while a shared space with another device is active (also in the compact-mode chrome overlay).
const renderShare = (): void => {
  const cobrowse = shareState?.cobrowse ?? null;
  shareBar.hidden = !cobrowse;
  if (!cobrowse) return;
  const copy = translations[state.language];
  const label = copy.shareWith.replace("{name}", cobrowse.peerName);
  shareLabel.textContent = label;
  shareBar.title = label;
  shareBar.setAttribute("aria-label", label);
  shareFollow.textContent = copy.shareFollow;
  shareFollow.title = copy.shareFollowTitle.replace("{name}", cobrowse.peerName);
  shareFollow.setAttribute("aria-label", shareFollow.title);
  shareFollow.setAttribute("aria-pressed", String(cobrowse.following));
  shareStopText.textContent = copy.shareStop;
  shareStop.title = copy.shareStopTitle;
  shareStop.setAttribute("aria-label", copy.shareStopTitle);
};
const newTabButton = document.getElementById("new-tab") as HTMLButtonElement;
const chromeBar = document.getElementById("chrome") as HTMLDivElement;
const wsSwitch = document.getElementById("ws-switch") as HTMLButtonElement;
const wsSwitchIcon = document.getElementById("ws-switch-icon") as HTMLSpanElement;
const wsList = document.getElementById("ws-list") as HTMLDivElement;
const wsAdd = document.getElementById("ws-add") as HTMLButtonElement;
const placeholder = document.getElementById("placeholder") as HTMLDivElement;
const placeholderNew = document.getElementById("placeholder-new") as HTMLButtonElement;
const placeholderHint = document.getElementById("placeholder-hint") as HTMLDivElement;
let renderFrame: number | null = null;
// True while the user has typed into the address bar and not yet committed/cancelled.
let addressDirty = false;
let resizingSidebar = false;
let sidebarSyncFrame: number | null = null;

// The label is visible in the expanded sidebar, so the tooltip would only overlap it.
const updateNewTabTitle = (): void => {
  const labelVisible = layout.tabBarLayout === "vertical" && !layout.verticalTabBarCollapsed;
  if (labelVisible) newTabButton.removeAttribute("title");
  else newTabButton.title = `${translations[state.language].newTab} (Ctrl+T)`;
};

const applyLanguage = (language: AppLanguage): void => {
  state.language = language;
  const copy = translations[language];
  document.documentElement.lang = language;
  document.getElementById("tabs")?.setAttribute("aria-label", copy.tabs);
  updateNewTabTitle();
  newTabButton.setAttribute("aria-label", copy.newTab);
  newTabLabel.textContent = copy.newTab;
  settingsButton.title = copy.settings;
  settingsButton.setAttribute("aria-label", copy.settings);
  sidebarResizer.title = copy.resizeSidebar;
  backButton.title = `${copy.back} (Alt+←)`;
  backButton.setAttribute("aria-label", copy.back);
  forwardButton.title = `${copy.forward} (Alt+→)`;
  forwardButton.setAttribute("aria-label", copy.forward);
  reloadButton.title = `${copy.reload} (Ctrl+R)`;
  reloadButton.setAttribute("aria-label", copy.reload);
  siteInfoButton.title = copy.siteInfo;
  siteInfoButton.setAttribute("aria-label", copy.siteInfo);
  addressInput.placeholder = copy.addressPlaceholder;
  placeholderNew.textContent = copy.newTab;
  placeholderHint.textContent = copy.emptyHint;
  renderShare();
  menuButton.title = copy.menu;
  menuButton.setAttribute("aria-label", copy.menu);
  extensionsButton.title = copy.extensions;
  extensionsButton.setAttribute("aria-label", copy.extensions);
  wsAdd.title = `${copy.newWorkspace}`;
  wsAdd.setAttribute("aria-label", copy.newWorkspace);
  renderSidebarToggle();
  render();
};

const isVertical = (): boolean => layout.tabBarLayout === "vertical";
const isSidebarRight = (): boolean => isVertical() && layout.verticalTabBarSide === "right";
const isCollapsed = (): boolean => isVertical() && layout.verticalTabBarCollapsed;
const currentSidebarWidth = (): number => (isCollapsed() ? COLLAPSED_SIDEBAR_WIDTH : layout.verticalTabBarWidth);

const renderSidebarToggle = (): void => {
  const copy = translations[state.language];
  const label = layout.verticalTabBarCollapsed ? copy.expandSidebar : copy.collapseSidebar;
  sidebarToggle.title = label;
  sidebarToggle.setAttribute("aria-label", label);
};

// Tells the main process where web content starts (below the toolbar or right of the sidebar).
const syncViewport = async (): Promise<void> => {
  const rect = shellViewport({ vertical: isVertical(), sidebarRight: isSidebarRight(), sidebarWidth: currentSidebarWidth() });
  placeholder.style.top = `${rect.y}px`;
  placeholder.style.left = `${rect.x}px`;
  placeholder.style.right = `${rect.right}px`;
  // Only the window's own shell positions the page area; the overlay instance is just a copy of the chrome.
  if (isChromeOverlay) return;
  await window.browserApi.setViewport(rect);
};

let lastViewportX = 0;
/** Cancels the pending page-bounds update of a shrinking sidebar (see applyLayout). */
let cancelDeferredViewportSync: (() => void) | null = null;
const applyLayout = (): void => {
  document.body.classList.toggle("vertical", isVertical());
  document.body.classList.toggle("sidebar-right", isSidebarRight());
  document.body.classList.toggle("collapsed", isCollapsed());
  // Windows: the page starts at y=0 in the vertical layout and the native controls float over its top-right corner;
  // with the sidebar on the right the sidebar keeps that corner free (wco-top). In compact mode the window's own shell
  // only shows a thin drag strip (the revealed chrome is the overlay instance).
  document.body.classList.toggle("wco-top", isWindows && isSidebarRight() && !layout.compactMode);
  document.body.classList.toggle("compact", isWindows && layout.compactMode && !isChromeOverlay);
  document.documentElement.style.setProperty("--sidebar-width", `${currentSidebarWidth()}px`);
  renderSidebarToggle();
  updateNewTabTitle();
  render();
  syncExtensionActions();
  // A shrinking sidebar keeps the old page bounds until its width animation ends (the page view sits above the shell,
  // so growing it earlier would hide the animation); a growing one claims its room at once. The update follows the
  // width transition's own end event, with a timer only as a fallback (e.g. the transition is interrupted).
  const nextX = isVertical() ? currentSidebarWidth() : 0; // inset of the page from its window edge
  cancelDeferredViewportSync?.();
  cancelDeferredViewportSync = null;
  if (isVertical() && animationsOn() && nextX < lastViewportX) {
    let timer = 0;
    const finish = (): void => {
      window.clearTimeout(timer);
      chromeBar.removeEventListener("transitionend", onEnd);
      chromeBar.removeEventListener("transitioncancel", finish);
      cancelDeferredViewportSync = null;
      void syncViewport();
    };
    const onEnd = (event: TransitionEvent): void => {
      if (event.target === chromeBar && event.propertyName === "width") finish();
    };
    chromeBar.addEventListener("transitionend", onEnd);
    chromeBar.addEventListener("transitioncancel", finish);
    timer = window.setTimeout(finish, animDurations().slow + 120);
    cancelDeferredViewportSync = () => {
      window.clearTimeout(timer);
      chromeBar.removeEventListener("transitionend", onEnd);
      chromeBar.removeEventListener("transitioncancel", finish);
    };
  } else {
    void syncViewport();
  }
  lastViewportX = nextX;
};

const updateLayout = (patch: Partial<LayoutSettings>): void => {
  Object.assign(layout, patch);
  applyLayout();
  void window.browserApi.setLayoutSettings(patch);
};

const getActiveTab = (): TabState | undefined => {
  return state.tabs.find((tab) => tab.id === state.activeTabId);
};

// ── Extension actions (<browser-action-list>) ──────────────────────────────
// One list at a time: normal tabs show the default session's extensions, private tabs the private partition's (only
// when private extensions are enabled). Internal pages have no extensions. The element comes from the shell preload.
const extActionsHost = document.getElementById("ext-actions") as HTMLDivElement;
const extensionsButton = document.getElementById("extensions-button") as HTMLButtonElement;
let extActionsKey = "";
let extActionsObserver: MutationObserver | null = null;
let extPinnedStyle: HTMLStyleElement | null = null;
let extPrivatePartition: string | null | undefined; // undefined = not asked yet
let extRefreshFlip = false;
let extInfo: ExtensionToolbarInfo = EMPTY_TOOLBAR_INFO;

// Popups open away from the window edge: above the button in the sidebar layouts (the actions sit at its bottom).
const extAlignment = (): string => (isVertical() ? (isSidebarRight() ? "top left" : "top right") : "bottom left");

// Only pinned extensions keep a button in the toolbar (the list element has no filter, so the unpinned buttons are
// hidden through a stylesheet inside its shadow root); the others are reachable from the Extensions menu.
const applyExtensionPins = (): void => {
  extensionsButton.hidden = !(extInfo.hasActions && !!customElements.get("browser-action-list"));
  const list = extActionsHost.firstElementChild;
  const shadow = list?.shadowRoot;
  if (!list || !shadow) return;
  if (!extPinnedStyle || extPinnedStyle.getRootNode() !== shadow) {
    extPinnedStyle = document.createElement("style");
    shadow.appendChild(extPinnedStyle);
  }
  extPinnedStyle.textContent = pinnedActionsCss(extInfo.pinnedIds);
  extActionsHost.hidden = !Array.from(shadow.querySelectorAll(".action")).some((node) => extInfo.pinnedIds.includes(node.id));
};

const setExtensionInfo = (value: unknown): void => {
  extInfo = normalizeToolbarInfo(value);
  extPrivatePartition = extInfo.privatePartition;
  syncExtensionActions();
  applyExtensionPins();
};

const syncExtensionActions = (): void => {
  const tab = getActiveTab();
  const internal = !!tab && tab.url.startsWith("monobrowser://") && !tab.url.startsWith(DEFAULT_URL);
  let partition: string | null = null;
  let show = !!tab && !internal && !!customElements.get("browser-action-list");
  if (show && tab!.isPrivate) {
    if (extPrivatePartition === undefined) {
      show = false;
      void window.browserApi.getExtensionActionsInfo().then(setExtensionInfo).catch(() => { extPrivatePartition = null; });
    } else if (extPrivatePartition === null) {
      show = false;
    } else {
      partition = extPrivatePartition;
    }
  } else {
    extPrivatePartition = undefined; // re-check next time a private tab becomes active
  }
  const alignment = extAlignment();
  const key = show ? `${partition ?? "_self"}|${alignment}` : "";
  if (key === extActionsKey) return;
  extActionsKey = key;
  extActionsObserver?.disconnect();
  extActionsObserver = null;
  extPinnedStyle = null;
  extActionsHost.replaceChildren();
  extActionsHost.hidden = true;
  applyExtensionPins();
  if (!show) return;
  const list = document.createElement("browser-action-list");
  if (partition) list.setAttribute("partition", partition);
  list.setAttribute("alignment", alignment);
  extActionsHost.appendChild(list);
  const shadow = list.shadowRoot;
  if (!shadow) return;
  extActionsObserver = new MutationObserver(applyExtensionPins);
  extActionsObserver.observe(shadow, { childList: true });
  applyExtensionPins();
};

// The library resolves "the active tab" from the last focused window: refetch its state when this window regains focus
// (changing an observed attribute makes the element reload its state without recreating the buttons).
window.addEventListener("focus", () => {
  const list = extActionsHost.firstElementChild;
  const alignment = list?.getAttribute("alignment");
  if (!list || alignment === null || alignment === undefined) return;
  extRefreshFlip = !extRefreshFlip;
  list.setAttribute("alignment", extRefreshFlip ? `${alignment.trim()} ` : alignment.trim());
});

const renderControls = (): void => {
  const activeTab = getActiveTab();
  syncExtensionActions();

  backButton.disabled = !activeTab || !activeTab.canGoBack;
  forwardButton.disabled = !activeTab || !activeTab.canGoForward;
  reloadButton.disabled = !activeTab;

  const zoom = activeTab && !activeTab.isSleeping ? activeTab.zoom : 1;
  const zoomed = Math.abs(zoom - 1) > 0.005;
  zoomPill.hidden = !zoomed;
  if (zoomed) {
    zoomPill.textContent = `${Math.round(zoom * 100)}%`;
    zoomPill.title = translations[state.language].zoomReset;
    zoomPill.setAttribute("aria-label", zoomPill.title);
  }

  const editing = addressDirty && document.hasFocus() && document.activeElement === addressInput;
  if (!editing) {
    addressDirty = false;
    addressInput.value = displayUrl(activeTab?.url ?? "");
  }
};

let draggedTabId: number | null = null;
let renderDeferredByDrag = false;

// Tab reordering drop handling is delegated (not per tab button): the pointer rarely lands exactly on a
// button (gaps between rows, the blank part of the sidebar), so the nearest tab of the same group is the target.
const tabDropButtons = (pinned: boolean): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>(".tab-btn[data-tab-id]"))
    .filter((el) => !el.classList.contains("tab-ghost") && state.tabs.find((tab) => tab.id === Number(el.dataset.tabId))?.isPinned === pinned);
const clearTabDropMarks = (): void => {
  document.querySelectorAll(".tab-btn.drop-before, .tab-btn.drop-after").forEach((el) => el.classList.remove("drop-before", "drop-after"));
};
type TabDropTarget = { button: HTMLElement; tabId: number; before: boolean };
type DragPoint = { x: number; y: number; target: Element | null };
const dragPointOf = (event: DragEvent): DragPoint => ({ x: event.clientX, y: event.clientY, target: event.target instanceof Element ? event.target : null });
/** Nearest tab of the dragged tab's group to the pointer (see tab-drop.ts), as a drop target with its button. */
const nearestTabDropTarget = (point: { x: number; y: number }, dragged: TabState): TabDropTarget | null => {
  const buttons = tabDropButtons(dragged.isPinned);
  const drop = nearestTabDrop(
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return { id: Number(button.dataset.tabId), rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } };
    }),
    point,
    isVertical() && !dragged.isPinned,
  );
  const button = drop ? buttons.find((candidate) => Number(candidate.dataset.tabId) === drop.tabId) : undefined;
  return drop && button ? { button, tabId: drop.tabId, before: drop.before } : null;
};
const resolveTabDropTarget = (point: DragPoint): TabDropTarget | null => {
  const dragged = state.tabs.find((entry) => entry.id === draggedTabId);
  if (!dragged) return null;
  const target = point.target;
  // Workspace icons and the address / navigation controls have their own meaning for a dragged tab.
  if (target?.closest(".ws-btn, #address-form, #nav-buttons, #ws-switch")) return null;
  const inTabsArea = Boolean(target?.closest("#tabs"));
  if (!inTabsArea && !(isVertical() && target?.closest("#chrome"))) return null;
  return nearestTabDropTarget(point, dragged);
};
/** Where a drag ended, judged by the pointer position alone (the OS did not deliver a `drop` over the strip). */
const resolveTabDropAt = (point: { x: number; y: number }): TabDropTarget | null => {
  const dragged = state.tabs.find((entry) => entry.id === draggedTabId);
  const area = document.getElementById(isVertical() ? "chrome" : "tabs");
  if (!dragged || !area) return null;
  const rect = area.getBoundingClientRect();
  // Horizontal: anywhere along the strip's row (the tab area), vertical: inside the sidebar.
  const bounds = isVertical()
    ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    : { left: rect.left, top: 0, right: rect.right, bottom: Math.max(rect.bottom, TITLEBAR_HEIGHT) };
  if (!rectContainsPoint(bounds, point)) return null;
  const element = document.elementFromPoint(point.x, point.y);
  if (element?.closest(".ws-btn, #address-form, #nav-buttons, #ws-switch")) return null;
  return nearestTabDropTarget(point, dragged);
};
// The last drop target seen during the drag and whether a drop already moved the tab: a drag whose `drop`
// event never arrives (dragover fired once or was not cancelled in time) is still completed from `dragend`.
let lastTabDropTarget: TabDropTarget | null = null;
let tabDropDone = false;
const commitTabDrop = (drop: TabDropTarget | null): boolean => {
  const dragged = state.tabs.find((entry) => entry.id === draggedTabId);
  if (!drop || !dragged) return false;
  const plan = planTabMove(state.tabs.filter((entry) => entry.isPinned === dragged.isPinned).map((entry) => entry.id), dragged.id, drop);
  if (!plan) return false;
  void window.browserApi.moveTab(dragged.id, plan.beforeId);
  return true;
};
const initTabDragDrop = (): void => {
  document.addEventListener("dragenter", (event) => {
    if (draggedTabId !== null && resolveTabDropTarget(dragPointOf(event))) event.preventDefault();
  });
  document.addEventListener("dragover", (event) => {
    if (draggedTabId === null) return;
    const drop = resolveTabDropTarget(dragPointOf(event));
    clearTabDropMarks();
    lastTabDropTarget = drop;
    // Cancel the event over the whole tab area (also over the dragged tab itself) so the browser always delivers `drop`.
    if (!drop) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    if (drop.tabId !== draggedTabId) drop.button.classList.add(drop.before ? "drop-before" : "drop-after");
  });
  document.addEventListener("dragleave", (event) => {
    // Leaving the window altogether clears the indicator.
    if (draggedTabId !== null && event.relatedTarget === null) {
      clearTabDropMarks();
      lastTabDropTarget = null;
    }
  });
  // Safety net for body.tab-dragging (it turns the window drag regions off for the duration of a tab drag): a drop, a
  // later pointer release or the window losing focus always ends it, even if `dragend` never arrived (source removed).
  const clearTabDraggingClass = (): void => document.body.classList.remove("tab-dragging");
  window.addEventListener("pointerup", clearTabDraggingClass);
  window.addEventListener("blur", clearTabDraggingClass);
  document.addEventListener("drop", (event) => {
    clearTabDraggingClass();
    if (draggedTabId === null) return;
    // Another control (a workspace icon) already took this drop.
    if (event.defaultPrevented) { tabDropDone = true; clearTabDropMarks(); return; }
    // The target comes from the pointer position at drop time, not from the last dragover.
    const drop = resolveTabDropTarget(dragPointOf(event)) ?? lastTabDropTarget;
    clearTabDropMarks();
    if (!drop) return;
    event.preventDefault();
    tabDropDone = true;
    commitTabDrop(drop);
  });
};

// Strony wewnętrzne dostają od procesu głównego znacznik "mb-icon:<rodzaj>" zamiast favicony;
// powłoka rysuje monochromatyczną ikonę w kolorze karty (stroke: currentColor).
type PopupAnchorArg = { x: number; y: number; rect?: { x: number; y: number; width: number; height: number }; placement?: "below" | "above" | "right" | "left" };
const rectOf = (rect: DOMRect): { x: number; y: number; width: number; height: number } => ({
  x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height),
});

const INTERNAL_ICON_PREFIX = "mb-icon:";
const INTERNAL_ICON_PATHS: Record<string, string> = {
  settings: "M2 4h12M2 8h12M2 12h12M5 2.5v3M10 6.5v3M6 10.5v3",
  history: "M2.5 2.5h11v11h-11ZM8 5v3.5l2.5 1.5",
  downloads: "M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10",
  "site-data": "M2.5 2.5h11v3h-11ZM2.5 6.5h11v3h-11ZM2.5 10.5h11v3h-11Z",
  stats: "M3.5 13V8M8 13V3M12.5 13V6M2 13.5h12",
  onboarding: "M8 2v12M2 8h12M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4",
  // Blank page with a folded corner, so the start-page tab differs from the "+" new-tab button.
  "new-tab": "M4 2.5h5.5L12 5v8.5H4ZM9.5 2.5V5H12",
  // Puzzle piece.
  extensions: "M6 2.5h4v2.5a1.5 1.5 0 1 1 0 3V11H6.8a1.5 1.5 0 1 0-3 0H2.5V6.5H5a1.5 1.5 0 1 0 1-4ZM2.5 11v2.5H11V11",
  bookmarks: "M4 2.5h8v11l-4-3-4 3Z",
  "reading-list": "M2.5 3.5h5.5v9H2.5ZM8 3.5h5.5v9H8M4 6h2.5M4 8.5h2.5M9.5 6H12M9.5 8.5H12",
  notes: "M3 2.5h10v11H3ZM5.5 5.5h5M5.5 8h5M5.5 10.5h3",
  archive: "M2.5 3h11v3h-11ZM3.5 6v7h9V6M6.5 8.5h3",
  reader: "M3 3.5h10M3 6.5h10M3 9.5h10M3 12.5h6",
  about: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM8 7.2v3.6M8 4.9v.1",
};
const createInternalTabIcon = (kind: string): SVGElement | null => {
  const pathData = INTERNAL_ICON_PATHS[kind];
  if (!pathData) return null;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", "tab-favicon tab-favicon-internal");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
};

// First letter of the site's host (without "www."), else of the tab title.
const tileLetterFor = (url: string, fallbackTitle: string): string => {
  if (url === DEFAULT_URL) return "M";
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const letter = parsed.hostname.replace(/^www\./i, "").charAt(0);
      if (letter) return letter.toUpperCase();
    }
  } catch {
    // not a URL: fall back to the title
  }
  return fallbackTitle.trim().charAt(0).toUpperCase() || "?";
};

// ── Tab animations ──────────────────────────────────────────────────────────
// The tab strip is rebuilt on every state change, so enter/leave/active transitions are replayed
// from small bookkeeping maps (negative delay keeps a running animation continuous across rebuilds).
const EASE = "cubic-bezier(.22,1,.36,1)";
type AnimDurations = { dur: number; slow: number; fast: number; shift: number; spring: string };
// getComputedStyle is read once per theme / animation-settings change instead of on every render: the main process
// applies both by rewriting the #mb-theme <style> element or toggling a class on <html>.
let animDurationsCache: AnimDurations | null = null;
const invalidateAnimDurations = (): void => { animDurationsCache = null; };
new MutationObserver(invalidateAnimDurations).observe(document.head, { childList: true, subtree: true, characterData: true });
new MutationObserver(invalidateAnimDurations).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", invalidateAnimDurations);
const animDurations = (): AnimDurations => {
  if (animDurationsCache) return animDurationsCache;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string): number => parseFloat(style.getPropertyValue(name)) || 0;
  // --mb-spring is the entering curve (a little overshoot in "full", plain ease-out in "subtle").
  animDurationsCache = { dur: read("--mb-dur"), slow: read("--mb-dur-slow"), fast: read("--mb-dur-fast"), shift: read("--mb-shift"), spring: style.getPropertyValue("--mb-spring").trim() || EASE };
  return animDurationsCache;
};
const animationsOn = (): boolean => animDurations().dur > 0;

let tabsRenderedOnce = false;
/** Scrolls the tab strip (#tab-scroll: horizontal or vertical) so the whole active tab is visible, with a small margin. */
const revealActiveTab = (smooth: boolean): void => {
  const button = tabsContainer.querySelector<HTMLElement>(".tab-btn.active") ?? tabsContainer.querySelector<HTMLElement>(`.tab-btn[data-tab-id="${state.activeTabId}"]`);
  if (!button) return;
  const margin = 8;
  const box = tabScroll.getBoundingClientRect();
  const rect = button.getBoundingClientRect();
  const axis = isVertical() ? "top" : "left";
  const start = axis === "top" ? rect.top - box.top : rect.left - box.left;
  const end = axis === "top" ? rect.bottom - box.bottom : rect.right - box.right;
  let delta = 0;
  if (start < margin) delta = start - margin;
  else if (end > -margin) delta = end + margin;
  if (Math.abs(delta) < 1) return;
  tabScroll.scrollBy({ [axis]: delta, behavior: smooth && animationsOn() ? "smooth" : "auto" } as ScrollToOptions);
};

// Fade mask on the edges of the tab strip that still has hidden tabs (instead of a hard clip).
const updateTabFade = (): void => {
  const vertical = isVertical();
  const position = vertical ? tabScroll.scrollTop : tabScroll.scrollLeft;
  const total = vertical ? tabScroll.scrollHeight : tabScroll.scrollWidth;
  const visible = vertical ? tabScroll.clientHeight : tabScroll.clientWidth;
  const hiddenBefore = position > 1;
  const hiddenAfter = total - visible - position > 1;
  tabScroll.style.setProperty("--fade-start", hiddenBefore ? "28px" : "0px");
  tabScroll.style.setProperty("--fade-end", hiddenAfter ? "28px" : "0px");
};

/** Persistent tab buttons by tab id: the strip is reconciled in place (never rebuilt), so running animations and CSS transitions survive every state broadcast. */
const tabButtons = new Map<number, HTMLElement>();
/** Content signature of each button's children; the children are rebuilt only when it changes. */
const tabSignatures = new Map<number, string>();
/** Displayed title of each button, so a title change updates the text in place without rebuilding the children. */
const tabTitles = new Map<number, string>();
/** Running FLIP (`translate`) animations of reordered tabs; replaced by the next reorder. */
const flipAnimations = new Map<number, Animation[]>();
/** Pending cleanup of the inline `--ind-origin` of the two tabs of the last active-tab change. */
const indicatorTimers = new Map<number, number>();
const tabGhosts = new Set<HTMLElement>();
let lastRenderedWorkspaceId: string | null = null;
let lastTabOrderKey = "";
let lastRenderVertical = false;
let lastActiveIndex = -1;

/**
 * A closed tab keeps its element but leaves the flow at once (absolute, at its old box), so the neighbours glide into the
 * gap with FLIP while the ghost fades and shrinks out. Only transform and opacity animate; its fade is stacked on a still
 * running enter animation, so it continues from wherever that was.
 */
const retireTabButton = (button: HTMLElement, dur: number): void => {
  const vertical = isVertical() && !button.classList.contains("pinned");
  // The layout box (offset*) ignores running transforms; the lists are positioned, so these are relative to them.
  const box = { left: button.offsetLeft, top: button.offsetTop, width: button.offsetWidth, height: button.offsetHeight };
  button.classList.add("tab-ghost");
  button.classList.remove("active");
  button.removeAttribute("data-tab-id");
  button.setAttribute("aria-hidden", "true");
  button.style.cssText = `pointer-events:none;transition:none;position:absolute;margin:0;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;z-index:0`;
  button.tabIndex = -1;
  button.draggable = false;
  if (document.activeElement && button.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  tabGhosts.add(button);
  const done = (): void => { button.remove(); tabGhosts.delete(button); };
  const out = vertical ? `translateX(${isSidebarRight() ? "" : "-"}${animDurations().shift}px)` : "scale(.96)";
  button.animate([{ opacity: 0, transform: out }], { duration: dur, easing: EASE, fill: "forwards" }).addEventListener("finish", done);
};

const createTabButton = (id: number): HTMLElement => {
  const button = document.createElement("button");
  button.className = "tab-btn";
  button.dataset.tabId = String(id);
  button.type = "button";
  button.draggable = true;
  button.addEventListener("click", async () => {
    await window.browserApi.switchTab(id);
  });
  button.addEventListener("mousedown", (event) => {
    if (event.button === 1) event.preventDefault();
  });
  button.addEventListener("auxclick", async (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    await window.browserApi.closeTab(id);
  });
  button.addEventListener("dragstart", (event) => {
    draggedTabId = id;
    lastTabDropTarget = null;
    tabDropDone = false;
    window.browserApi.notifyTabDrag(id);
    event.dataTransfer?.setData("text/plain", String(id));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    requestAnimationFrame(() => {
      // A very short drag can end before this frame: then dragend has already run and the class must not stick.
      if (draggedTabId !== id || tabDropDone) return;
      button.classList.add("dragging");
      document.body.classList.add("tab-dragging");
    });
  });
  button.addEventListener("dragend", (event) => {
    // No `drop` arrived (e.g. the pointer ended over a window drag region, or only one dragover fired): finish the
    // move from where the drag ended, else from the last drop target seen.
    if (!tabDropDone && draggedTabId === id) {
      const endPoint = trustedDragEndPoint(event);
      commitTabDrop((endPoint ? resolveTabDropAt(endPoint) : null) ?? lastTabDropTarget);
    }
    document.body.classList.remove("tab-dragging");
    lastTabDropTarget = null;
    tabDropDone = false;
    draggedTabId = null;
    clearTabDropMarks();
    window.browserApi.notifyTabDrag(null);
    if (renderDeferredByDrag) {
      renderDeferredByDrag = false;
      scheduleRender();
    }
    button.classList.remove("dragging");
  });
  button.addEventListener("contextmenu", async (event) => {
    event.preventDefault();
    await window.browserApi.openTabContextMenu(id, {
      x: Math.round(event.clientX),
      y: Math.round(event.clientY),
    });
  });
  return button;
};

/** Text shown in a tab: the page title, or the localized "New Tab" for empty / default titles. */
const tabDisplayTitle = (tab: TabState, copy: (typeof translations)[AppLanguage]): string =>
  !tab.title || tab.title === "New Tab" || tab.title === "Nowa karta" ? copy.newTab : tab.title;

/** Everything inside a tab button except its state classes (spinner, icon, letter, status icons, audio badge, title, close). */
const fillTabButton = (button: HTMLElement, tab: TabState, copy: (typeof translations)[AppLanguage], now: number): void => {
  // The spinner starts at the global phase, so a rebuilt one continues instead of restarting.
  const spinner = document.createElement("span");
  spinner.className = "tab-loading";
  spinner.style.animationDelay = `-${Math.round(now % 700)}ms`;

  const status = document.createElement("span");
  status.className = "tab-status";
  if (tab.isPrivate) {
    status.innerHTML += `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 7h14v1.5H1V7Zm2.5-3.5L5 2h6l1.5 1.5L13 7H3l.5-3.5ZM4.5 14a2 2 0 1 1 0-4 2 2 0 0 1 2 2c0 .5.5.75 1.5.75s1.5-.25 1.5-.75a2 2 0 1 1 2 2 2 2 0 0 1-2-1.5 5 5 0 0 0-3 0A2 2 0 0 1 4.5 14Z"/></svg>`;
  }
  if (tab.isSleeping) {
    status.innerHTML += `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>`;
  }
  if (tab.keepAwake) {
    // "Never sleep": a small lightning bolt.
    status.innerHTML += `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 1.5 3.5 9h4l-1 5.5 6-7.5h-4l1-5.5Z"/></svg>`;
  }
  if (tab.isPinned) {
    status.innerHTML += `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5h6l-1 3 2 2v1H8.75v4.75L8 14l-.75-.75V8.5H4v-1l2-2-1-3Z"/></svg>`;
  }
  // Speaker icon: audio playing or tab muted; a click toggles mute.
  let audio: HTMLSpanElement | null = null;
  if (tab.isAudible || tab.isMuted) {
    audio = document.createElement("span");
    audio.className = "tab-audio";
    audio.setAttribute("role", "button");
    audio.title = tab.isMuted ? copy.unmuteTab : copy.muteTab;
    audio.setAttribute("aria-label", audio.title);
    audio.innerHTML = tab.isMuted
      ? `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h2l3-2.5v9L4 10H2V6Zm7.2-.8 1.3 1.3 1.3-1.3 1 1-1.3 1.3 1.3 1.3-1 1-1.3-1.3L9.2 9l-1-1 1.3-1.3-1.3-1.3 1-1Z"/></svg>`
      : `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h2l3-2.5v9L4 10H2V6Zm8.1-.4a3.4 3.4 0 0 1 0 4.8l-.9-.9a2.1 2.1 0 0 0 0-3l.9-.9Zm2-2a6.2 6.2 0 0 1 0 8.8l-.9-.9a4.9 4.9 0 0 0 0-7l.9-.9Z"/></svg>`;
    const toggleMute = (event: Event): void => {
      event.stopPropagation();
      event.preventDefault();
      void window.browserApi.toggleTabMute(tab.id);
    };
    audio.addEventListener("click", toggleMute);
    audio.addEventListener("mousedown", (event) => event.stopPropagation());
    audio.addEventListener("dblclick", (event) => event.stopPropagation());
  }

  let favicon: HTMLImageElement | SVGElement | null = null;
  let noIcon = false;
  const internalIcon = tab.favicon?.startsWith(INTERNAL_ICON_PREFIX)
    ? createInternalTabIcon(tab.favicon.slice(INTERNAL_ICON_PREFIX.length))
    : (!tab.favicon && tab.url === DEFAULT_URL ? createInternalTabIcon("new-tab") : null);
  if (internalIcon) {
    favicon = internalIcon;
  } else if (tab.favicon && !tab.favicon.startsWith(INTERNAL_ICON_PREFIX)) {
    const image = document.createElement("img");
    image.className = "tab-favicon";
    image.alt = "";
    image.draggable = false;
    image.src = tab.favicon;
    image.addEventListener("error", () => {
      image.remove();
      button.classList.add("no-icon");
    });
    favicon = image;
  } else {
    noIcon = true;
  }
  button.classList.toggle("no-icon", noIcon);

  const title = document.createElement("span");
  title.className = "tab-title";
  title.textContent = tabDisplayTitle(tab, copy);

  // Icon-only modes (pinned, collapsed sidebar) show the first letter when there is no favicon.
  const letter = document.createElement("span");
  letter.className = "tab-letter";
  letter.textContent = tileLetterFor(tab.url, title.textContent || "");

  const close = document.createElement("button");
  close.className = "close-tab";
  close.type = "button";
  close.title = copy.closeTab;
  close.innerHTML = `<svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.75.75 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.75.75 0 1 1-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg>`;
  close.addEventListener("click", async (event) => {
    event.stopPropagation();
    await window.browserApi.closeTab(tab.id);
  });

  button.replaceChildren(spinner, ...(favicon ? [favicon] : []), letter, status, ...(audio ? [audio] : []), title, close);
};

/** Moves `wanted` into `container` in order, touching only the elements that are out of place (closing tabs stay where they are). */
const placeTabButtons = (container: HTMLElement, wanted: HTMLElement[]): void => {
  let ref: ChildNode | null = container.firstChild;
  for (const element of wanted) {
    while (ref && !(ref instanceof HTMLElement && ref.classList.contains("tab-btn") && !ref.classList.contains("tab-ghost"))) ref = ref.nextSibling;
    if (ref === element) { ref = ref.nextSibling; continue; }
    container.insertBefore(element, ref);
  }
};

/**
 * The strip is reconciled, not rebuilt: a button lives as long as its tab, so enter/close animations, the FLIP glide,
 * the active-tab indicator transition, the spinner and the loading sweep all keep running across state broadcasts.
 */
const renderTabs = (): void => {
  if (draggedTabId !== null) {
    renderDeferredByDrag = true;
    return;
  }
  const { dur, slow, shift, spring } = animDurations();
  const vertical = isVertical();
  // A Space switch swaps the whole strip at once: no enter/leave animations for that render.
  const workspaceSwitched = lastRenderedWorkspaceId !== null && lastRenderedWorkspaceId !== state.currentWorkspaceId;
  lastRenderedWorkspaceId = state.currentWorkspaceId;
  const animate = dur > 0 && !workspaceSwitched && tabsRenderedOnce;
  const now = performance.now();
  const copy = translations[state.language];
  if (!tabsRenderedOnce) { tabsContainer.textContent = ""; pinnedContainer.textContent = ""; }

  // Reorder / pin / unpin: the same tabs in a new order or group. The old positions are read first, the new ones after
  // all changes (one layout each), and every moved tab glides from the former to the latter (FLIP). This also works
  // while other tabs enter or leave: both reads include the running animations.
  const orderKey = state.tabs.map((tab) => `${tab.id}${tab.isPinned ? "p" : ""}`).join(",");
  // Opening or closing a tab shifts its neighbours the same way, so a changed set of tabs is animated like a reorder.
  const setChanged = state.tabs.length !== tabButtons.size || state.tabs.some((tab) => !tabButtons.has(tab.id));
  let flipFrom: Map<number, DOMRect> | null = null;
  if (animate && (setChanged || orderKey !== lastTabOrderKey) && vertical === lastRenderVertical) {
    flipFrom = new Map();
    for (const [id, button] of tabButtons) flipFrom.set(id, button.getBoundingClientRect());
    for (const anims of flipAnimations.values()) anims.forEach((anim) => anim.cancel());
    flipAnimations.clear();
  }
  lastTabOrderKey = orderKey;
  lastRenderVertical = vertical;
  const activeIndex = state.tabs.findIndex((tab) => tab.id === state.activeTabId);
  const forward = activeIndex >= lastActiveIndex;
  lastActiveIndex = activeIndex;

  // Closed tabs: collapse in place (or vanish at once without animations / on a Space switch).
  const present = new Set(state.tabs.map((tab) => tab.id));
  for (const [id, button] of [...tabButtons]) {
    if (present.has(id)) continue;
    tabButtons.delete(id);
    tabSignatures.delete(id);
    tabTitles.delete(id);
    window.clearTimeout(indicatorTimers.get(id));
    indicatorTimers.delete(id);
    flipAnimations.get(id)?.forEach((anim) => anim.cancel());
    flipAnimations.delete(id);
    if (animate) retireTabButton(button, dur);
    else button.remove();
  }
  if (workspaceSwitched) {
    for (const ghost of tabGhosts) { ghost.getAnimations().forEach((anim) => anim.cancel()); ghost.remove(); }
    tabGhosts.clear();
  }
  document.body.classList.toggle("has-pinned", vertical && state.tabs.some((tab) => tab.isPinned));

  const wanted = { list: [] as HTMLElement[], pinned: [] as HTMLElement[] };
  const entering: { button: HTMLElement; sideways: boolean }[] = [];
  const resized: { button: HTMLElement; width: number }[] = [];
  state.tabs.forEach((tab, tabIndex) => {
    const isActive = tab.id === state.activeTabId;
    let button = tabButtons.get(tab.id);
    const isNew = !button;
    if (!button) {
      button = createTabButton(tab.id);
      tabButtons.set(tab.id, button);
      if (animate) entering.push({ button, sideways: vertical && !tab.isPinned });
    }
    const classes = button.classList;
    // Split view: members are marked; the pair is joined when the tabs are adjacent in the bar.
    const inSplit = tab.splitGroupId !== undefined && tab.splitGroupId !== null;
    const joinsNext = inSplit && state.tabs[tabIndex + 1]?.splitGroupId === tab.splitGroupId;
    const joinsPrev = inSplit && state.tabs[tabIndex - 1]?.splitGroupId === tab.splitGroupId;
    const wasActive = classes.contains("active");
    const wasLoading = classes.contains("loading");
    const pinChanged = !isNew && classes.contains("pinned") !== Boolean(tab.isPinned);
    if (animate && !isNew && wasActive !== isActive) {
      // The active indicator (a CSS transition on the persistent button) grows/shrinks towards the side of the tab it is travelling to or from.
      const fromStart = forward === isActive; // growing: enters from the start side when moving forward; shrinking: leaves towards the end
      const origin = vertical && !tab.isPinned ? (fromStart ? "center top" : "center bottom") : (fromStart ? "left center" : "right center");
      button.style.setProperty("--ind-origin", origin);
      window.clearTimeout(indicatorTimers.get(tab.id));
      const target = button;
      indicatorTimers.set(tab.id, window.setTimeout(() => { target.style.removeProperty("--ind-origin"); indicatorTimers.delete(tab.id); }, dur + 60));
    }
    classes.toggle("split-member", inSplit);
    classes.toggle("split-join-next", joinsNext);
    classes.toggle("split-join-prev", joinsPrev);
    classes.toggle("active", isActive);
    classes.toggle("loading", Boolean(tab.isLoading));
    classes.toggle("pinned", Boolean(tab.isPinned));
    classes.toggle("muted", Boolean(tab.isMuted));
    classes.toggle("sleeping", Boolean(tab.isSleeping));
    classes.toggle("private", Boolean(tab.isPrivate));
    // The loading sweep starts at the global phase, so it stays in step with the spinners.
    if (tab.isLoading && !wasLoading) button.style.setProperty("--pw", `-${Math.round(now % 1200)}ms`);
    if (pinChanged && !vertical && flipFrom) resized.push({ button, width: flipFrom.get(tab.id)?.width ?? 0 });
    const title = tab.isSleeping ? `${tab.title || tab.url} — ${copy.sleeping}` : (tab.title || tab.url);
    const fullTitle = tab.isPrivate ? `${title} — ${copy.privateTab}` : title;
    if (button.title !== fullTitle) button.title = fullTitle;
    // The title is not part of the signature: a title change only updates the text nodes in place (below).
    const signature = [state.language, tab.url, tab.favicon ?? "", tab.isPrivate, tab.isSleeping, tab.keepAwake, tab.isPinned, tab.isAudible, tab.isMuted].join("\u0001");
    if (tabSignatures.get(tab.id) !== signature) {
      tabSignatures.set(tab.id, signature);
      fillTabButton(button, tab, copy, now);
      tabTitles.set(tab.id, tabDisplayTitle(tab, copy));
    } else {
      const displayTitle = tabDisplayTitle(tab, copy);
      if (tabTitles.get(tab.id) !== displayTitle) {
        tabTitles.set(tab.id, displayTitle);
        const titleElement = button.querySelector(".tab-title");
        const letterElement = button.querySelector(".tab-letter");
        if (titleElement) titleElement.textContent = displayTitle;
        if (letterElement) letterElement.textContent = tileLetterFor(tab.url, displayTitle);
      }
    }
    (vertical && tab.isPinned ? wanted.pinned : wanted.list).push(button);
  });
  placeTabButtons(pinnedContainer, wanted.pinned);
  placeTabButtons(tabsContainer, wanted.list);

  // A new tab takes its slot at once (the neighbours glide aside with FLIP below) while it fades/slides in.
  for (const { button, sideways } of entering) {
    const from = sideways ? `translateX(${isSidebarRight() ? shift : -shift}px)` : "translateY(-4px) scale(.96)";
    button.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }], { duration: dur, easing: spring, fill: "backwards" });
  }
  // Pinning / unpinning in the strip: the tile animates its width from the old size (neighbours follow through the layout).
  for (const { button, width } of resized) {
    if (width <= 0) continue;
    button.animate([{ width: `${width}px`, minWidth: `${width}px`, flexBasis: `${width}px`, offset: 0 }], { duration: slow, easing: EASE });
  }

  // Reordered tabs glide from their old slot to the new one. All reads first, then all writes.
  if (flipFrom) {
    const moves: { id: number; button: HTMLElement; dx: number; dy: number }[] = [];
    for (const [id, button] of tabButtons) {
      const before = flipFrom.get(id);
      if (!before) continue;
      const after = button.getBoundingClientRect();
      const dx = before.left - after.left;
      const dy = before.top - after.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moves.push({ id, button, dx, dy });
    }
    for (const { id, button, dx, dy } of moves) {
      const anim = button.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], { duration: slow, easing: EASE });
      flipAnimations.set(id, [anim]);
      anim.addEventListener("finish", () => { if (flipAnimations.get(id)?.[0] === anim) flipAnimations.delete(id); });
    }
  }
  tabsRenderedOnce = true;
};

// Przestrzenie: przełącznik (układ poziomy) i rząd ikon (panel boczny). Klasy ws-* są gotowe pod animacje.
// Geometric preset icons are drawn as SVG (font independent, optically centered); other symbols stay text.
const WORKSPACE_GLYPH_SHAPES: Record<string, string> = {
  "◼": '<rect x="4" y="4" width="8" height="8"/>',
  "●": '<circle cx="8" cy="8" r="4.5"/>',
  "▲": '<path d="M8 3 13.5 12.5H2.5Z"/>',
  "◆": '<path d="M8 2 14 8 8 14 2 8Z"/>',
};
const setWorkspaceGlyph = (target: HTMLElement, icon: string): void => {
  const shape = WORKSPACE_GLYPH_SHAPES[icon];
  if (shape) target.innerHTML = `<svg class="ws-glyph" viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">${shape}</svg>`;
  else target.textContent = icon;
};

// Popups of the workspace controls are placed next to the control: right of the sidebar (vertical) or below it (horizontal),
// never over the sidebar itself; the main process clamps them inside the window.
const workspacePopupAnchor = (element: HTMLElement, event?: MouseEvent): PopupAnchorArg => {
  const rect = element.getBoundingClientRect();
  if (isVertical()) {
    const bar = chromeBar.getBoundingClientRect();
    const side = { x: Math.round(bar.left), y: Math.round(rect.top), width: Math.round(bar.width), height: Math.round(rect.height) };
    return isSidebarRight()
      ? { x: side.x, y: side.y, rect: side, placement: "left" }
      : { x: side.x + side.width, y: side.y, rect: side, placement: "right" };
  }
  return { x: Math.round(event?.clientX ?? rect.left), y: Math.round(rect.bottom), rect: rectOf(rect), placement: "below" };
};

let renderedWorkspaceId: string | null = null;
let renderedSwitchIcon: string | null = null;
let renderedWorkspaceListKey = "";
const renderWorkspaces = (): void => {
  const copy = translations[state.language];
  const current = state.workspaces.find((workspace) => workspace.id === state.currentWorkspaceId) ?? state.workspaces[0];
  if (!current) return;
  document.body.dataset.workspace = current.id;
  chromeBar.style.setProperty("--ws-accent", current.colorCss ?? "transparent");
  if (renderedSwitchIcon !== current.icon) {
    renderedSwitchIcon = current.icon;
    setWorkspaceGlyph(wsSwitchIcon, current.icon);
  }
  wsSwitch.title = `${copy.workspace}: ${current.name}`;
  wsSwitch.setAttribute("aria-label", wsSwitch.title);

  if (renderedWorkspaceId !== null && renderedWorkspaceId !== current.id) {
    const previousIndex = state.workspaces.findIndex((workspace) => workspace.id === renderedWorkspaceId);
    const currentIndex = state.workspaces.findIndex((workspace) => workspace.id === current.id);
    const shift = currentIndex >= previousIndex ? "8px" : "-8px";
    for (const list of [tabsContainer, pinnedContainer]) {
      list.style.setProperty("--ws-shift", shift);
      list.classList.remove("ws-enter");
      void list.offsetWidth; // restart the animation
      list.classList.add("ws-enter");
    }
  }
  renderedWorkspaceId = current.id;

  // The icon row is rebuilt only when what it shows changes (not on every tabs:state broadcast).
  const workspaceListKey = JSON.stringify([current.id, state.workspaces.map((workspace) => [workspace.id, workspace.icon, workspace.name, workspace.colorCss ?? null])]);
  if (workspaceListKey === renderedWorkspaceListKey) return;
  renderedWorkspaceListKey = workspaceListKey;
  wsList.replaceChildren(...state.workspaces.map((workspace, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `ws-btn${workspace.id === current.id ? " active" : ""}`;
    setWorkspaceGlyph(button, workspace.icon);
    button.title = `${workspace.name}${index < 9 ? ` (Ctrl+Alt+${index + 1})` : ""}`;
    button.setAttribute("aria-label", workspace.name);
    button.setAttribute("aria-pressed", String(workspace.id === current.id));
    button.dataset.workspaceId = workspace.id;
    if (workspace.colorCss) button.style.setProperty("--ws-color", workspace.colorCss);
    button.addEventListener("click", () => { void window.browserApi.switchWorkspace(workspace.id); });
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      void window.browserApi.openWorkspaceMenu(workspace.id, workspacePopupAnchor(button, event));
    });
    // Drop a dragged tab here to move it to this workspace.
    // dragenter is accepted as well as dragover: a drop right after entering the icon must still land.
    for (const eventName of ["dragenter", "dragover"] as const) {
      button.addEventListener(eventName, (event) => {
        if (draggedTabId === null || workspace.id === current.id) return;
        event.preventDefault();
        button.classList.add("drop-target");
      });
    }
    button.addEventListener("dragleave", () => button.classList.remove("drop-target"));
    button.addEventListener("drop", (event) => {
      button.classList.remove("drop-target");
      if (draggedTabId === null || workspace.id === current.id) return;
      event.preventDefault();
      void window.browserApi.moveTabToWorkspace(draggedTabId, workspace.id);
    });
    return button;
  }));
};

const render = (): void => {
  renderControls();
  renderTabs();
  if (draggedTabId === null) renderWorkspaces();

  const active = getActiveTab();
  placeholder.style.display = active || isChromeOverlay ? "none" : "flex";
};

const scheduleRender = (): void => {
  if (renderFrame !== null) {
    return;
  }

  renderFrame = window.requestAnimationFrame(() => {
    renderFrame = null;
    render();
  });
};

// Address suggestions: the rows are drawn by an overlay view (suggest.html), the keyboard is handled here.
let suggestItems: AddressSuggestion[] = [];
let suggestSelected = -1;
let suggestTyped = "";
let suggestSeq = 0;
let suggestTimer: number | undefined;
let suggestBlurTimer: number | undefined;

const closeSuggestions = (): void => {
  window.clearTimeout(suggestTimer);
  window.clearTimeout(suggestBlurTimer);
  // Replies still on the way are stale from now on.
  suggestSeq += 1;
  suggestItems = [];
  suggestSelected = -1;
  addressInput.setAttribute("aria-expanded", "false");
  window.browserApi.feature.send("suggest:hide");
};

const querySuggestions = (): void => {
  window.clearTimeout(suggestTimer);
  const text = addressInput.value;
  if (!text.trim()) {
    closeSuggestions();
    return;
  }
  const seq = ++suggestSeq;
  // The rows on screen belong to the previous text: Enter and the arrows must not use them.
  suggestItems = [];
  suggestSelected = -1;
  suggestTimer = window.setTimeout(async () => {
    const rect = addressForm.getBoundingClientRect();
    const reply = await window.browserApi.feature
      .invoke("suggest:query", text, { x: rect.left, y: rect.bottom, width: rect.width })
      .catch(() => null) as { items: AddressSuggestion[] } | null;
    if (seq !== suggestSeq || !reply) return;
    suggestItems = reply.items;
    suggestTyped = text;
    addressInput.setAttribute("aria-expanded", String(suggestItems.length > 0));
  }, 40);
};

const moveSuggestion = (step: number): void => {
  const count = suggestItems.length + 1;
  // -1 (the typed text) is part of the cycle.
  suggestSelected = ((suggestSelected + 1 + step + count) % count) - 1;
  const item = suggestItems[suggestSelected];
  addressInput.value = !item || suggestSelected === 0 ? suggestTyped : item.url && item.kind !== "shortcut" ? displayUrl(item.url) : suggestTyped;
  addressDirty = true;
  window.browserApi.feature.send("suggest:select", suggestSelected);
};

const pickSuggestion = async (index: number, background: boolean): Promise<void> => {
  // Hiding first would drop the rows in the main process; the pick hides them itself.
  const picked = window.browserApi.feature.invoke("suggest:pick", index, background);
  addressDirty = false;
  addressInput.blur();
  await picked;
};

/** Keys that act on the open list; true = handled. */
const handleSuggestionKey = (event: KeyboardEvent): boolean => {
  if (event.isComposing) return false;
  if (event.key === "Enter") {
    if (suggestItems.length && (suggestSelected >= 0 || event.altKey)) {
      event.preventDefault();
      void pickSuggestion(Math.max(0, suggestSelected), event.altKey);
      return true;
    }
    closeSuggestions();
    return false;
  }
  if (!suggestItems.length) {
    // Also cancels a query that is still waiting.
    if (event.key === "Escape") closeSuggestions();
    return false;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    moveSuggestion(event.key === "ArrowDown" ? 1 : -1);
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    addressInput.value = suggestTyped;
    closeSuggestions();
    return true;
  }
  return false;
};

const navigateFromAddress = async (): Promise<void> => {
  const input = addressInput.value.trim();
  if (!input) {
    return;
  }

  // Focus moves to the page view, but this document keeps the input as its
  // active element; renderControls would never update the address again.
  addressDirty = false;
  addressInput.blur();
  await window.browserApi.navigate(input);
};

const handleKeyboardShortcut = async (event: KeyboardEvent): Promise<void> => {
  const commandPressed = event.ctrlKey || event.metaKey;
  if (!commandPressed || event.altKey) {
    return;
  }

  const key = event.key.toLowerCase();

  if (key === "f") {
    event.preventDefault();
    await window.browserApi.showFindWindow();
    return;
  }

  if (key === "k") {
    event.preventDefault();
    window.browserApi.triggerPaletteShortcut();
    return;
  }

  if (key === "t") {
    event.preventDefault();
    window.browserApi.triggerNewTabShortcut(DEFAULT_URL);
    return;
  }

  if (key === "r") {
    event.preventDefault();
    window.browserApi.triggerReloadShortcut(event.shiftKey);
    return;
  }

  if (key === "w") {
    event.preventDefault();
    window.browserApi.triggerCloseTabShortcut();
  }
};

const wireEvents = (): void => {
  addressForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    closeSuggestions();
    await navigateFromAddress();
  });

  backButton.addEventListener("click", async () => {
    await window.browserApi.back();
  });

  forwardButton.addEventListener("click", async () => {
    await window.browserApi.forward();
  });

  reloadButton.addEventListener("click", async () => {
    await window.browserApi.reload();
  });

  // Menu buttons open on mouse-down (like native menus): the press that
  // dismisses an open menu through focus loss then arrives together with the
  // toggle request instead of after a slow release. Keyboard activation
  // (click without a pointer, detail === 0) still works.
  const onPress = (button: HTMLElement, handler: () => Promise<unknown>): void => {
    button.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault(); // keep focus where it is; the popup takes it
      void handler().finally(() => {
        if (document.activeElement === button) button.blur();
      });
    });
    button.addEventListener("click", (event) => {
      if (event.detail === 0) void handler();
    });
  };

  onPress(siteInfoButton, async () => {
    const rect = siteInfoButton.getBoundingClientRect();
    await window.browserApi.openSiteInfoMenu({
      x: Math.round(rect.left),
      y: Math.round(rect.bottom),
      rect: rectOf(rect),
    });
  });

  onPress(menuButton, async () => {
    const rect = menuButton.getBoundingClientRect();
    // The sidebar menu button sits at the bottom, so the menu opens beside the sidebar instead.
    // The sidebar menu button sits at the bottom: the menu grows upward from it (auto-flips when there is no room).
    await window.browserApi.openNavigationMenu({ x: Math.round(rect.left), y: Math.round(rect.bottom), rect: rectOf(rect), placement: isVertical() ? "above" : "below" });
  });

  // Extensions menu: all extensions with a toolbar action (run, pin/unpin) and a link to their management page.
  onPress(extensionsButton, async () => {
    const rect = extensionsButton.getBoundingClientRect();
    await window.browserApi.openExtensionsMenu({ x: Math.round(rect.left), y: Math.round(rect.bottom), rect: rectOf(rect), placement: isVertical() ? "above" : "below" });
  });
  // The menu hands the chosen extension back: activate it through the same bridge <browser-action-list> uses, anchored
  // to the Extensions button (the popup opens under it, whether or not the extension is pinned).
  window.browserApi.onExtensionActivate(({ id }) => {
    const bridge = window.browserAction;
    if (!bridge || typeof id !== "string") return;
    const tab = getActiveTab();
    const partition = tab?.isPrivate && extPrivatePartition ? extPrivatePartition : "_self";
    void (async () => {
      let tabId = -1;
      try {
        const current = await bridge.getState(partition);
        if (typeof current.activeTabId === "number") tabId = current.activeTabId;
      } catch { /* the main process resolves the active tab itself when tabId is -1 */ }
      const rect = extensionsButton.getBoundingClientRect();
      await bridge.activate(partition, {
        eventType: "click",
        extensionId: id,
        tabId,
        alignment: extAlignment(),
        anchorRect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      });
    })().catch((error) => console.error("extension activation failed:", error));
  });
  window.browserApi.onExtensionToolbarChanged(setExtensionInfo);
  void shellInit.then((init) => init?.extensions ?? window.browserApi.getExtensionActionsInfo()).then(setExtensionInfo).catch(() => undefined);

  settingsButton.addEventListener("click", async () => {
    await window.browserApi.openSettingsWindow();
  });

  // Pinned menu functions (icon buttons left of the hamburger). Same action as the menu row, run in the main process.
  const TOOLBAR_PIN_ICONS: Record<string, { path: string; evenodd?: boolean }> = {
    notes: { evenodd: true, path: "M3.5 2h6.9l2.6 2.6V14h-9.5V2Zm1.5 1.5v9h6.5V5.5H9.5V3.5H5Zm1 4h4v1.2H6V7.5Zm0 2.4h4v1.2H6V9.9Z" },
    downloads: { path: "M7.25 2h1.5v6.19l2.22-2.22 1.06 1.06L8 11.06 3.97 7.03l1.06-1.06 2.22 2.22V2ZM2.5 12h11v1.5h-11V12Z" },
    history: { evenodd: true, path: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2Zm0 1.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm-.75 1.75h1.5v2.44l1.78 1.78-1.06 1.06-2.22-2.22V5.25Z" },
    bookmarks: { evenodd: true, path: "M4 2h8v12L8 11l-4 3V2Zm1.5 1.5v7.6L8 9.2l2.5 1.9V3.5h-5Z" },
    "new-private-tab": { path: "M5.2 2h5.6l1.2 4H4l1.2-4ZM2 7h12v1.3H2V7Zm1 2.8h3.6a.9.9 0 0 1 .9.9v.4a2.2 2.2 0 0 1-2.2 2.2h-1A2.2 2.2 0 0 1 2.1 11v-.3a.9.9 0 0 1 .9-.9Zm5.5 0h3.6a.9.9 0 0 1 .9.9v.3a2.2 2.2 0 0 1-2.2 2.2h-1a2.2 2.2 0 0 1-2.2-2.2v-.4a.9.9 0 0 1 .9-.9Z" },
    "dev-tools": { path: "M5.53 4.47 2 8l3.53 3.53 1.06-1.06L4.12 8l2.47-2.47-1.06-1.06Zm4.94 0-1.06 1.06L11.88 8l-2.47 2.47 1.06 1.06L14 8l-3.53-3.53Z" },
    "compact-toggle": { evenodd: true, path: "M2.5 3h11v10h-11V3Zm1.5 3.5v5h8v-5H4Z" },
  };
  const toolbarPinsHost = document.getElementById("toolbar-pins") as HTMLDivElement;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const renderToolbarPins = (payload: unknown): void => {
    const pinned = (payload as { pinned?: Array<{ id?: unknown; label?: unknown }> } | null)?.pinned;
    toolbarPinsHost.replaceChildren();
    if (!Array.isArray(pinned)) return;
    for (const entry of pinned) {
      const id = typeof entry?.id === "string" ? entry.id : "";
      const icon = TOOLBAR_PIN_ICONS[id];
      if (!icon) continue;
      const label = typeof entry.label === "string" ? entry.label : id;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nav-btn toolbar-pin";
      button.dataset.action = id;
      button.title = label;
      button.setAttribute("aria-label", label);
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("aria-hidden", "true");
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", icon.path);
      if (icon.evenodd) path.setAttribute("fill-rule", "evenodd");
      svg.appendChild(path);
      button.appendChild(svg);
      onPress(button, () => window.browserApi.runToolbarAction(id));
      toolbarPinsHost.appendChild(button);
    }
  };
  window.browserApi.onToolbarPinsChanged(renderToolbarPins);
  // Tooltips are localized in the main process: refetch when the language changes.
  window.browserApi.onLanguageChanged(() => { void window.browserApi.getToolbarPins().then(renderToolbarPins); });
  void shellInit.then((init) => init?.toolbarPins ?? window.browserApi.getToolbarPins()).then(renderToolbarPins);

  // Like Chrome: a click that focuses the address bar selects all of it; a
  // click into an already focused field just places the caret.
  let selectAddressOnMouseUp = false;
  addressInput.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    selectAddressOnMouseUp = !(document.hasFocus() && document.activeElement === addressInput);
  });
  addressInput.addEventListener("mouseup", (event) => {
    if (!selectAddressOnMouseUp) return;
    selectAddressOnMouseUp = false;
    // Only a plain click; a drag-selection the user made stays as it is.
    if (addressInput.selectionStart === addressInput.selectionEnd) {
      event.preventDefault();
      addressInput.select();
    }
  });
  addressInput.setAttribute("role", "combobox");
  addressInput.setAttribute("aria-autocomplete", "list");
  addressInput.setAttribute("aria-expanded", "false");
  addressInput.addEventListener("input", () => { addressDirty = true; querySuggestions(); });
  addressInput.addEventListener("focus", () => window.clearTimeout(suggestBlurTimer));
  // Compact mode: a focused address field keeps the revealed chrome open.
  if (isChromeOverlay) {
    // The main process hides the revealed chrome shortly after the pointer leaves it.
    let pointerInside = false;
    let lastInsideReport = 0;
    const reportPointer = (inside: boolean): void => {
      const now = Date.now();
      // "inside" is re-sent every 200ms while moving: the main process may have reset its state when it hid the chrome.
      if (inside === pointerInside && !(inside && now - lastInsideReport > 200)) return;
      pointerInside = inside;
      if (inside) lastInsideReport = now;
      window.browserApi.setCompactPointer(inside);
    };
    document.addEventListener("mouseenter", () => reportPointer(true));
    document.addEventListener("mousemove", () => reportPointer(true), { passive: true });
    document.addEventListener("mouseleave", () => reportPointer(false));
    document.documentElement.addEventListener("mouseleave", () => reportPointer(false));
    addressInput.addEventListener("focus", () => window.browserApi.setCompactKeep({ address: true }));
    addressInput.addEventListener("blur", () => window.browserApi.setCompactKeep({ address: false }));
    window.addEventListener("blur", () => window.browserApi.setCompactKeep({ address: false }));
  }
  addressInput.addEventListener("blur", () => {
    addressDirty = false;
    addressInput.setSelectionRange(0, 0);
    window.clearTimeout(suggestTimer);
    suggestSeq += 1;
    // Delayed: a click on a row may take the focus before its pick arrives.
    suggestBlurTimer = window.setTimeout(closeSuggestions, 150);
    scheduleRender();
  });
  addressInput.addEventListener("keydown", (event) => {
    if (handleSuggestionKey(event)) return;
    if (event.key === "Escape") {
      addressDirty = false;
      addressInput.value = displayUrl(getActiveTab()?.url ?? "");
      addressInput.select();
    }
  });

  shareFollow.addEventListener("click", () => {
    void window.browserApi.handoffCobrowseFollow(shareFollow.getAttribute("aria-pressed") !== "true");
  });
  shareStop.addEventListener("click", () => { void window.browserApi.handoffCobrowseStop(); });
  window.browserApi.onHandoffShellState((next) => { shareState = next; renderShare(); });
  void shellInit.then((init) => init?.share ?? window.browserApi.handoffGetShellState()).then((next) => { shareState = next as ShareState; renderShare(); }).catch(() => undefined);

  zoomPill.addEventListener("click", () => {
    void window.browserApi.resetZoom();
  });

  // Drop a link / URL text / file onto the shell or tab bar: opens it in a new tab.
  // (Tab reordering uses its own drag state, so those drags are left alone.)
  initTabDragDrop();
  const isExternalDrag = (event: DragEvent): boolean => {
    if (draggedTabId !== null) return false;
    if (event.target instanceof Element && event.target.closest("input")) return false;
    const types = Array.from(event.dataTransfer?.types ?? []);
    return types.includes("Files") || types.includes("text/uri-list") || types.includes("text/plain");
  };
  let dragDepth = 0;
  document.addEventListener("dragenter", (event) => {
    if (!isExternalDrag(event)) return;
    dragDepth += 1;
    document.body.classList.add("dropping");
  });
  document.addEventListener("dragleave", (event) => {
    if (!isExternalDrag(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove("dropping");
  });
  document.addEventListener("dragover", (event) => {
    if (!isExternalDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  document.addEventListener("drop", (event) => {
    dragDepth = 0;
    document.body.classList.remove("dropping");
    if (!isExternalDrag(event) || !event.dataTransfer) return;
    event.preventDefault();
    const filePaths = Array.from(event.dataTransfer.files)
      .map((file) => window.browserApi.getPathForFile(file))
      .filter((filePath) => filePath.length > 0);
    void window.browserApi.openDropped({
      uriList: event.dataTransfer.getData("text/uri-list"),
      text: event.dataTransfer.getData("text/plain"),
      filePaths,
    });
  });

  placeholderNew.addEventListener("click", async () => {
    await window.browserApi.createTab(DEFAULT_URL);
  });
  placeholder.addEventListener("dblclick", async (event) => {
    if (event.target === placeholder) await window.browserApi.createTab(DEFAULT_URL);
  });
  sidebarToggle.addEventListener("click", () => {
    updateLayout({ verticalTabBarCollapsed: !layout.verticalTabBarCollapsed });
  });

  // While dragging, main keeps the page view's left edge a little past the
  // sidebar edge so the shell keeps receiving pointer events.
  const releaseDrag = (): void => {
    if (!resizingSidebar) return;
    resizingSidebar = false;
    sidebarResizer.classList.remove("dragging");
    void window.browserApi.setSidebarDragging(false);
    void syncViewport();
    void window.browserApi.setLayoutSettings({ verticalTabBarWidth: layout.verticalTabBarWidth });
  };
  sidebarResizer.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    try { sidebarResizer.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
    sidebarResizer.classList.add("dragging");
    resizingSidebar = true;
    void window.browserApi.setSidebarDragging(true);
  });
  sidebarResizer.addEventListener("pointermove", (event) => {
    if (!resizingSidebar) return;
    if (event.buttons === 0) { releaseDrag(); return; }
    layout.verticalTabBarWidth = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(isSidebarRight() ? window.innerWidth - event.clientX : event.clientX)));
    document.documentElement.style.setProperty("--sidebar-width", `${layout.verticalTabBarWidth}px`);
    if (sidebarSyncFrame === null) {
      sidebarSyncFrame = window.requestAnimationFrame(() => {
        sidebarSyncFrame = null;
        void syncViewport();
      });
    }
  });
  sidebarResizer.addEventListener("pointerup", releaseDrag);
  sidebarResizer.addEventListener("pointercancel", releaseDrag);
  sidebarResizer.addEventListener("lostpointercapture", releaseDrag);
  window.addEventListener("blur", releaseDrag);

  newTabButton.addEventListener("click", async () => {
    await window.browserApi.createTab(DEFAULT_URL);
  });

  onPress(wsSwitch, async () => {
    const rect = wsSwitch.getBoundingClientRect();
    await window.browserApi.openWorkspaceSwitcher({ x: Math.round(rect.left), y: Math.round(rect.bottom), rect: rectOf(rect), placement: isVertical() ? "above" : "below" });
  });
  wsSwitch.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    void window.browserApi.openWorkspaceMenu(state.currentWorkspaceId, workspacePopupAnchor(wsSwitch, event));
  });
  // "+" creates the space and the main process opens its editor right away, next to this button.
  wsAdd.addEventListener("click", () => { void window.browserApi.createWorkspace(workspacePopupAnchor(wsAdd)); });

  // Horizontal two-finger swipe over the sidebar switches to the next/previous workspace, once per gesture.
  const workspaceSwipe = createSwipeNavigationDetector({
    threshold: 180,
    onSwipe: (direction) => {
      const index = state.workspaces.findIndex((workspace) => workspace.id === state.currentWorkspaceId);
      const next = state.workspaces[(index + (direction === "forward" ? 1 : -1) + state.workspaces.length) % state.workspaces.length];
      if (next && next.id !== state.currentWorkspaceId) void window.browserApi.switchWorkspace(next.id);
    },
  });
  chromeBar.addEventListener("wheel", (event) => {
    if (!isVertical() || event.ctrlKey || event.deltaMode !== 0) return;
    workspaceSwipe.handleWheel(event.deltaX, event.deltaY);
  }, { passive: true });

  tabScroll.addEventListener("scroll", updateTabFade, { passive: true });
  // Size changes during a tab animation fire every frame: coalesce them to one fade update per frame.
  let tabFadeFrame = 0;
  const scheduleTabFade = (): void => {
    if (tabFadeFrame) return;
    tabFadeFrame = requestAnimationFrame(() => { tabFadeFrame = 0; updateTabFade(); });
  };
  new ResizeObserver(scheduleTabFade).observe(tabScroll);
  new ResizeObserver(scheduleTabFade).observe(tabsContainer);
  tabScroll.addEventListener("wheel", (event) => {
    if (!isVertical() && event.deltaY !== 0 && !event.shiftKey) {
      tabScroll.scrollLeft += event.deltaY * 1.5;
    }
  }, { passive: true });

  window.addEventListener("keydown", (event) => {
    void handleKeyboardShortcut(event);
  });

  let resizeTimeout: number | undefined;
  window.addEventListener("resize", () => {
    if (resizeTimeout) {
      window.clearTimeout(resizeTimeout);
    }

    resizeTimeout = window.setTimeout(() => {
      void syncViewport();
    }, 100);
  });

  window.browserApi.onTabsState((payload) => {
    const isNewTab = payload.tabs.length > state.tabs.length;
    const previousActive = state.activeTabId;
    const workspaceChanged = !!payload.currentWorkspaceId && payload.currentWorkspaceId !== state.currentWorkspaceId;
    
    state.tabs = payload.tabs;
    state.activeTabId = payload.activeTabId;
    if (payload.workspaces) state.workspaces = payload.workspaces;
    if (payload.currentWorkspaceId) state.currentWorkspaceId = payload.currentWorkspaceId;
    if (previousActive !== payload.activeTabId) closeSuggestions();
    if (previousActive !== null && payload.activeTabId === null && payload.tabs.length === 0) {
      addressDirty = false;
      addressInput.value = "";
      addressInput.focus();
    }

    scheduleRender();

    // Auto-scroll to newly created or newly focused tabs (also after the enter animation has settled the layout).
    if (isNewTab || (state.activeTabId && state.activeTabId !== previousActive)) {
      const smooth = !workspaceChanged;
      requestAnimationFrame(() => requestAnimationFrame(() => revealActiveTab(smooth)));
      window.setTimeout(() => revealActiveTab(smooth), animDurations().dur + 60);
    }
  });

  window.browserApi.onLanguageChanged((language) => {
    applyLanguage(language);
  });

  window.browserApi.onLayoutChanged((next) => {
    if (resizingSidebar) return;
    Object.assign(layout, next);
    applyLayout();
  });

  // Focus moved into a page (WebContentsView): the field gets no blur of its own, so drop focus and selection here.
  // An overlay view (menu, prompt, palette, notes...) is open above the window: the shell stops being a window drag region
  // (Windows reports drag regions as the title bar even under child views; see body.overlay-open in index.html).
  window.browserApi.onOverlayOpen((open) => document.body.classList.toggle("overlay-open", open));
  window.browserApi.onBlurAddress(() => {
    if (document.activeElement === addressInput) addressInput.blur();
    addressInput.setSelectionRange(0, 0);
    window.getSelection()?.removeAllRanges();
    selectAddressOnMouseUp = false;
  });

  window.browserApi.onFocusAddress(() => {
    if (isCollapsed()) {
      // The address field is hidden in the icon-only sidebar; expand it first.
      updateLayout({ verticalTabBarCollapsed: false });
    }
    addressInput.focus();
    addressInput.select();
  });

};

type ShellInit = {
  tabs: TabsStatePayload;
  language: AppLanguage;
  layout: LayoutSettings;
  extensions: unknown;
  toolbarPins: unknown;
  share: unknown;
};
// Started before wireEvents(): the startup state (tabs, language, layout, toolbar bits) arrives in a single IPC round trip.
let shellInit: Promise<ShellInit | null> = Promise.resolve(null);

const bootstrap = async (): Promise<void> => {
  shellInit = window.browserApi.getShellInit().then((init) => init as ShellInit).catch(() => null);
  wireEvents();
  installTabHover(document.body, (el) => (el.matches(".tab-btn[data-tab-id]:not(.tab-ghost)") ? Number((el as HTMLElement).dataset.tabId) : null));

  const init = await shellInit;
  const [tabsState, language, layoutSettings] = init
    ? [init.tabs, init.language, init.layout] as const
    : await Promise.all([
      window.browserApi.getTabsState(),
      window.browserApi.getLanguage(),
      window.browserApi.getLayoutSettings(),
    ]);

  state.tabs = tabsState.tabs;
  state.activeTabId = tabsState.activeTabId;
  if (tabsState.workspaces) state.workspaces = tabsState.workspaces;
  if (tabsState.currentWorkspaceId) state.currentWorkspaceId = tabsState.currentWorkspaceId;
  Object.assign(layout, layoutSettings);
  applyLayout();
  applyLanguage(language);

  await syncViewport();
};

void bootstrap();
