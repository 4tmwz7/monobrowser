import { contextBridge, ipcRenderer, webUtils } from "electron";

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

type WorkspacesPayload = {
  workspaces: WorkspaceInfo[];
  currentWorkspaceId: string;
};

type TabsStatePayload = {
  tabs: TabState[];
  activeTabId: number | null;
} & Partial<WorkspacesPayload>;

type HistoryEntry = {
  id: string;
  url: string;
  title: string;
  visitedAt: string;
};

type DownloadStatus = "in-progress" | "completed" | "cancelled" | "interrupted" | "failed";
type DownloadRecord = {
  id: string;
  fileName: string;
  sourceUrl: string;
  sourceOrigin: string;
  savePath: string;
  startedAt: string;
  finishedAt: string | null;
  receivedBytes: number;
  totalBytes: number;
  status: DownloadStatus;
  error?: string;
  kind?: "update";
};
type SiteDataType = "cookies" | "localStorage" | "indexedDB" | "cache" | "serviceWorkers";
type SiteDataEntry = { origin: string; lastSeenAt: string | null; cookieCount: number };
type ClearResult = { ok: boolean; message: string };
type AppLanguage = "pl" | "en";
type LayoutSettings = {
  tabBarLayout: "horizontal" | "vertical";
  verticalTabBarWidth: number;
  verticalTabBarCollapsed: boolean;
  verticalTabBarSide: "left" | "right";
  compactMode: boolean;
  hideWindowControls: boolean;
};
type StartupSettings = { startupMode: "restore" | "newtab"; backgroundMode: boolean };
type TabSleepSettings = { afterMinutes: number; neverSleepSites: string[] };
type GlanceSettings = { enabled: boolean; trigger: "alt" | "ctrl" | "shift" | "longpress" };
type GlanceViewState = {
  title: string;
  url: string;
  loading: boolean;
  frame: { x: number; y: number; width: number; height: number };
  barHeight: number;
  labels: { close: string; expand: string; background: string; loading: string };
};
type SearchEngine = "google" | "duckduckgo" | "custom";
type SearchSettings = { engine: SearchEngine; customUrl: string };
type ThemeSettingsPayload = { id: string; custom?: Record<string, string> };
type ThemeStatePayload = { settings: ThemeSettingsPayload; tokens: Record<string, string>; systemDark: boolean };
type SearchSettingsResult = { ok: boolean; message: string; settings: SearchSettings };
type AdblockerStatus = {
  enabled: boolean;
  ready: boolean;
  blockedTotal: number;
  activeTabBlocked: number;
  activeTabPaused: boolean;
  error: string | null;
  pausedBy: string | null;
};
type FindResult = { requestId: number; activeMatchOrdinal: number; matches: number; finalUpdate: boolean };
type UserScriptRunAt = "document-start" | "document-idle";
type UserScript = {
  id: string;
  name: string;
  enabled: boolean;
  matches: string[];
  excludes: string[];
  runAt: UserScriptRunAt;
  code: string;
  createdAt: string;
  updatedAt: string;
};
type UserScriptDraft = {
  id: string | null;
  name: string;
  enabled: boolean;
  matches: string;
  excludes: string;
  runAt: UserScriptRunAt;
  code: string;
};
type UserScriptResult = { ok: boolean; message: string; script?: UserScript };
type UserScriptImportResult = { ok: boolean; message: string; draft: UserScriptDraft | null };
type PaletteItem = {
  id: string;
  kind: "command" | "tab";
  label: string;
  hint?: string;
  keywords?: string;
  tabId?: number;
};

// Favicons (large data URLs) are only sent when they change; "mb-favicon:same" stands for the last one received for that tab.
const FAVICON_SAME = "mb-favicon:same";
const knownFavicons = new Map<number, string>();
const resolveFavicons = (payload: TabsStatePayload): TabsStatePayload => {
  const seen = new Set<number>();
  for (const tab of payload.tabs) {
    seen.add(tab.id);
    if (tab.favicon === FAVICON_SAME) tab.favicon = knownFavicons.get(tab.id) ?? null;
    else if (typeof tab.favicon === "string") knownFavicons.set(tab.id, tab.favicon);
    else knownFavicons.delete(tab.id);
  }
  for (const id of knownFavicons.keys()) if (!seen.has(id)) knownFavicons.delete(id);
  return payload;
};

// Channels of the feature modules (see feature-host.ts): one generic bridge instead of a wrapper per call. The main process
// validates every sender and argument; the prefix list only keeps the bridge from reaching unrelated channels.
const FEATURE_CHANNEL = /^(?:suggest|shortcuts|privacy|permissions|bookmarks|sync|reader|reading|notebook|highlights|filters|picker|archive|previews):[a-z][a-z-]{0,40}$/;
const feature = {
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> =>
    FEATURE_CHANNEL.test(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error("Unknown channel")),
  send: (channel: string, ...args: unknown[]): void => { if (FEATURE_CHANNEL.test(channel)) ipcRenderer.send(channel, ...args); },
  on: (channel: string, callback: (data: unknown) => void): (() => void) => {
    if (!FEATURE_CHANNEL.test(channel)) return () => undefined;
    const listener = (_event: Electron.IpcRendererEvent, data: unknown) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
};

const browserApi = {
  feature,
  createTab: (initialUrl?: string): Promise<number> =>
    ipcRenderer.invoke("tabs:create", initialUrl),
  closeTab: (tabId: number): Promise<boolean> =>
    ipcRenderer.invoke("tabs:close", tabId),
  moveTab: (tabId: number, beforeTabId: number | null): Promise<boolean> =>
    ipcRenderer.invoke("tabs:move", tabId, beforeTabId),
  switchTab: (tabId: number): Promise<boolean> =>
    ipcRenderer.invoke("tabs:switch", tabId),
  getTabsState: (): Promise<TabsStatePayload> =>
    ipcRenderer.invoke("tabs:get-state").then(resolveFavicons),
  // Everything the shell needs at startup in one round trip (tabs, language, layout, extension toolbar, pins, share state).
  getShellInit: (): Promise<unknown> => ipcRenderer.invoke("shell:init").then((init: { tabs?: TabsStatePayload } | null) => {
    if (init?.tabs) resolveFavicons(init.tabs);
    return init;
  }),
  getWorkspaces: (): Promise<WorkspacesPayload> => ipcRenderer.invoke("workspaces:get"),
  switchWorkspace: (id: string): Promise<boolean> => ipcRenderer.invoke("workspaces:switch", id),
  createWorkspace: (anchor?: { x: number; y: number; rect?: { x: number; y: number; width: number; height: number }; placement?: "below" | "above" | "right" | "left" }): Promise<string | null> =>
    ipcRenderer.invoke("workspaces:create", anchor),
  updateWorkspace: (id: string, patch: { name?: string; icon?: string; color?: string | null }): Promise<boolean> =>
    ipcRenderer.invoke("workspaces:update", id, patch),
  moveWorkspace: (id: string, delta: number): Promise<boolean> => ipcRenderer.invoke("workspaces:move", id, delta),
  deleteWorkspace: (id: string): Promise<boolean> => ipcRenderer.invoke("workspaces:delete", id),
  moveTabToWorkspace: (tabId: number, workspaceId: string): Promise<boolean> =>
    ipcRenderer.invoke("workspaces:move-tab", tabId, workspaceId),
  openWorkspaceSwitcher: (anchor: { x: number; y: number; rect?: { x: number; y: number; width: number; height: number }; placement?: "below" | "above" | "right" | "left" }): Promise<boolean> =>
    ipcRenderer.invoke("workspaces:open-switcher", anchor),
  openWorkspaceMenu: (id: string, anchor: { x: number; y: number; rect?: { x: number; y: number; width: number; height: number }; placement?: "below" | "above" | "right" | "left" }): Promise<boolean> =>
    ipcRenderer.invoke("workspaces:open-menu", id, anchor),
  openTabContextMenu: (tabId: number, anchor: { x: number; y: number }): Promise<boolean> =>
    ipcRenderer.invoke("tabs:open-context-menu", tabId, anchor),
  findInPage: (query: string, options: { forward: boolean; findNext: boolean }): Promise<FindResult | null> =>
    ipcRenderer.invoke("find:start", query, options),
  stopFindInPage: (action: "clearSelection" | "keepSelection" | "activateSelection"): Promise<boolean> =>
    ipcRenderer.invoke("find:stop", action),
  showFindWindow: (): Promise<boolean> => ipcRenderer.invoke("find:show-window"),
  hideFindWindow: (): Promise<boolean> => ipcRenderer.invoke("find:hide-window"),
  navigate: (input: string): Promise<boolean> =>
    ipcRenderer.invoke("nav:go", input),
  back: (): Promise<boolean> => ipcRenderer.invoke("nav:back"),
  forward: (): Promise<boolean> => ipcRenderer.invoke("nav:forward"),
  reload: (): Promise<boolean> => ipcRenderer.invoke("nav:reload"),
  getHistory: (): Promise<HistoryEntry[]> => ipcRenderer.invoke("history:get"),
  getDownloads: (): Promise<DownloadRecord[]> => ipcRenderer.invoke("downloads:get"),
  cancelDownload: (id: string): Promise<boolean> => ipcRenderer.invoke("downloads:cancel", id),
  clearDownloadsHistory: (): Promise<boolean> => ipcRenderer.invoke("downloads:clear-history"),
  openDownloadedFile: (id: string): Promise<boolean> => ipcRenderer.invoke("downloads:open-file", id),
  showDownloadInFolder: (id: string): Promise<boolean> => ipcRenderer.invoke("downloads:show-in-folder", id),
  listSiteData: (): Promise<SiteDataEntry[]> => ipcRenderer.invoke("site-data:list"),
  clearSiteData: (origin: string, dataTypes: SiteDataType[]): Promise<ClearResult> =>
    ipcRenderer.invoke("site-data:clear", origin, dataTypes),
  clearGlobalSiteData: (dataTypes: SiteDataType[]): Promise<ClearResult> =>
    ipcRenderer.invoke("site-data:clear-global", dataTypes),
  clearGlobalHistory: (): Promise<ClearResult> => ipcRenderer.invoke("site-data:clear-history"),
  getLanguage: (): Promise<AppLanguage> => ipcRenderer.invoke("language:get"),
  setLanguage: (language: AppLanguage): Promise<boolean> => ipcRenderer.invoke("language:set", language),
  getSearchSettings: (): Promise<SearchSettings> => ipcRenderer.invoke("settings:get-search"),
  setSearchSettings: (settings: SearchSettings): Promise<SearchSettingsResult> =>
    ipcRenderer.invoke("settings:set-search", settings),
  getTheme: (): Promise<ThemeStatePayload> => ipcRenderer.invoke("theme:get"),
  setTheme: (settings: ThemeSettingsPayload): Promise<ThemeStatePayload> => ipcRenderer.invoke("theme:set", settings),
  onThemeChanged: (callback: (state: ThemeStatePayload) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: ThemeStatePayload) => callback(state);
    ipcRenderer.on("theme:changed", listener);
    return () => ipcRenderer.removeListener("theme:changed", listener);
  },
  onSettingsDataChanged: (callback: (topic: string, data: unknown) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, topic: string, data: unknown) => callback(topic, data);
    ipcRenderer.on("settings:data-changed", listener);
    return () => ipcRenderer.removeListener("settings:data-changed", listener);
  },
  openSettingsWindow: (): Promise<boolean> => ipcRenderer.invoke("settings:open-window"),
  getAdblockStatus: (): Promise<AdblockerStatus> => ipcRenderer.invoke("adblock:status"),
  toggleAdblock: (): Promise<AdblockerStatus> => ipcRenderer.invoke("adblock:toggle"),
  listAdblockExceptions: (): Promise<string[]> => ipcRenderer.invoke("adblock:exceptions-list"),
  addAdblockException: (host: string): Promise<{ ok: boolean; hosts: string[] }> => ipcRenderer.invoke("adblock:exceptions-add", host),
  removeAdblockException: (host: string): Promise<{ ok: boolean; hosts: string[] }> => ipcRenderer.invoke("adblock:exceptions-remove", host),
  toggleAdblockTabPause: (): Promise<AdblockerStatus> =>
    ipcRenderer.invoke("adblock:toggle-tab-pause"),
  listUserScripts: (): Promise<UserScript[]> => ipcRenderer.invoke("userscripts:list"),
  saveUserScript: (draft: UserScriptDraft): Promise<UserScriptResult> =>
    ipcRenderer.invoke("userscripts:save", draft),
  toggleUserScript: (id: string, enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke("userscripts:toggle", id, enabled),
  removeUserScript: (id: string): Promise<boolean> => ipcRenderer.invoke("userscripts:remove", id),
  importUserScriptFromFile: (): Promise<UserScriptImportResult> =>
    ipcRenderer.invoke("userscripts:import-file"),
  openNavigationMenu: (anchor: { x: number; y: number; rect?: { x: number; y: number; width: number; height: number }; placement?: "below" | "above" | "right" | "left" }): Promise<boolean> =>
    ipcRenderer.invoke("navigation-menu:open", anchor),
  openSiteInfoMenu: (anchor: { x: number; y: number; rect?: { x: number; y: number; width: number; height: number }; placement?: "below" | "above" | "right" | "left" }): Promise<boolean> =>
    ipcRenderer.invoke("site-info-menu:open", anchor),
  setViewport: (rect: { x: number; y: number; right?: number }): Promise<boolean> =>
    ipcRenderer.invoke("layout:set-viewport", rect),
  setSidebarDragging: (dragging: boolean): Promise<boolean> =>
    ipcRenderer.invoke("layout:sidebar-dragging", dragging),
  // Compact mode (chrome overlay): what keeps the revealed chrome open.
  setCompactKeep: (flags: { address: boolean }): void => ipcRenderer.send("compact:keep", flags),
  setCompactPointer: (inside: boolean): void => ipcRenderer.send("compact:pointer", inside),
  // Split view: a tab drag started/ended (page area turns into left/right drop zones).
  notifyTabDrag: (tabId: number | null): void => ipcRenderer.send("split:tab-drag", tabId),
  // An overlay view (menu popup, prompt, palette, notes, find, glance, extension popup) opened/closed above the window.
  onOverlayOpen: (callback: (open: boolean) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean) => callback(Boolean(open));
    ipcRenderer.on("overlay:open", listener);
    return () => ipcRenderer.removeListener("overlay:open", listener);
  },
  // Toolbar pins: menu functions pinned as icon buttons (see toolbar-pins.ts).
  getToolbarPins: (): Promise<unknown> => ipcRenderer.invoke("toolbar:get"),
  runToolbarAction: (id: string): Promise<boolean> => ipcRenderer.invoke("toolbar:run", id),
  setToolbarPinned: (id: string, pinned: boolean): Promise<unknown> => ipcRenderer.invoke("toolbar:set-pinned", id, pinned),
  onToolbarPinsChanged: (callback: (payload: unknown) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on("toolbar:changed", listener);
    return () => ipcRenderer.removeListener("toolbar:changed", listener);
  },
  getLayoutSettings: (): Promise<LayoutSettings> => ipcRenderer.invoke("layout:get"),
  setLayoutSettings: (patch: Partial<LayoutSettings>): Promise<LayoutSettings> =>
    ipcRenderer.invoke("layout:set", patch),
  onLayoutChanged: (callback: (layout: LayoutSettings) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, layout: LayoutSettings) => callback(layout);
    ipcRenderer.on("layout:changed", listener);
    return () => ipcRenderer.removeListener("layout:changed", listener);
  },
  getExperimentalSettings: (): Promise<unknown> => ipcRenderer.invoke("experimental:get"),
  setExperimentalSettings: (patch: Record<string, unknown>): Promise<unknown> =>
    ipcRenderer.invoke("experimental:set", patch),
  getTabSleepSettings: (): Promise<TabSleepSettings> => ipcRenderer.invoke("tab-sleep:get"),
  setTabSleepSettings: (patch: Partial<TabSleepSettings>): Promise<TabSleepSettings> => ipcRenderer.invoke("tab-sleep:set", patch),
  addTabSleepSite: (site: string): Promise<{ ok: boolean; reason?: "invalid" | "limit"; settings: TabSleepSettings }> => ipcRenderer.invoke("tab-sleep:site-add", site),
  removeTabSleepSite: (site: string): Promise<{ ok: boolean; settings: TabSleepSettings }> => ipcRenderer.invoke("tab-sleep:site-remove", site),
  getGlanceSettings: (): Promise<GlanceSettings> => ipcRenderer.invoke("glance:get"),
  setGlanceSettings: (patch: Partial<GlanceSettings>): Promise<GlanceSettings> =>
    ipcRenderer.invoke("glance:set", patch),
  onGlanceSettingsChanged: (callback: (settings: GlanceSettings) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, settings: GlanceSettings) => callback(settings);
    ipcRenderer.on("glance:changed", listener);
    return () => ipcRenderer.removeListener("glance:changed", listener);
  },
  getGlanceState: (): Promise<GlanceViewState | null> => ipcRenderer.invoke("glance:get-state"),
  onGlanceState: (callback: (state: GlanceViewState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: GlanceViewState) => callback(state);
    ipcRenderer.on("glance:state", listener);
    return () => ipcRenderer.removeListener("glance:state", listener);
  },
  closeGlance: (): Promise<boolean> => ipcRenderer.invoke("glance:close"),
  expandGlance: (): Promise<boolean> => ipcRenderer.invoke("glance:expand"),
  openGlanceInBackground: (): Promise<boolean> => ipcRenderer.invoke("glance:background"),
  showPaletteWindow: (): Promise<boolean> => ipcRenderer.invoke("palette:show"),
  hidePaletteWindow: (): Promise<boolean> => ipcRenderer.invoke("palette:hide"),
  getPaletteItems: (): Promise<PaletteItem[]> =>
    ipcRenderer.invoke("palette:get-items"),
  executePaletteCommand: (id: string): Promise<boolean> =>
    ipcRenderer.invoke("palette:execute", id),
  reportPaletteHeight: (height: number): void =>
    ipcRenderer.send("palette:report-height", height),
  triggerPaletteShortcut: (): void => {
    ipcRenderer.send("palette:toggle-shortcut");
  },
  showNotesWindow: (): Promise<boolean> => ipcRenderer.invoke("notes:show"),
  hideNotesWindow: (): Promise<boolean> => ipcRenderer.invoke("notes:hide"),
  toggleNotesWindow: (): Promise<boolean> => ipcRenderer.invoke("notes:toggle"),
  onTabsState: (
    callback: (payload: TabsStatePayload) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: TabsStatePayload,
    ) => callback(resolveFavicons(payload));
    ipcRenderer.on("tabs:state", listener);
    return () => ipcRenderer.removeListener("tabs:state", listener);
  },
  onHistoryUpdated: (
    callback: (entries: HistoryEntry[]) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      entries: HistoryEntry[],
    ) => callback(entries);
    ipcRenderer.on("history:updated", listener);
    return () => ipcRenderer.removeListener("history:updated", listener);
  },
  onDownloadsUpdated: (
    callback: (payload: { downloads: DownloadRecord[] }) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { downloads: DownloadRecord[] },
    ) => callback(payload);
    ipcRenderer.on("downloads:updated", listener);
    return () => ipcRenderer.removeListener("downloads:updated", listener);
  },
  onLanguageChanged: (callback: (language: AppLanguage) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, language: AppLanguage) => callback(language);
    ipcRenderer.on("language:changed", listener);
    return () => ipcRenderer.removeListener("language:changed", listener);
  },
  onFocusAddress: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("address:focus", listener);
    return () => ipcRenderer.removeListener("address:focus", listener);
  },
  onBlurAddress: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("address:blur", listener);
    return () => ipcRenderer.removeListener("address:blur", listener);
  },
  triggerNewTabShortcut: (initialUrl?: string): void => {
    ipcRenderer.send("tabs:create-shortcut", initialUrl);
  },
  triggerCloseTabShortcut: (): void => {
    ipcRenderer.send("tabs:close-shortcut");
  },
  triggerReloadShortcut: (hard = false): void => {
    ipcRenderer.send("nav:reload-shortcut", hard);
  },
  toggleTabMute: (tabId: number): Promise<boolean> => ipcRenderer.invoke("tabs:toggle-mute", tabId),
  resetZoom: (): Promise<boolean> => ipcRenderer.invoke("tabs:reset-zoom"),
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  openDropped: (payload: { uriList: string; text: string; filePaths: string[] }): Promise<number> =>
    ipcRenderer.invoke("tabs:open-dropped", payload),
  getUpdateStatus: (): Promise<{ status: { state: string; releaseUrl?: string | null }; text: string }> => ipcRenderer.invoke("about:get-update-status"),
  checkForUpdates: (): Promise<{ status: { state: string; releaseUrl?: string | null }; text: string }> => ipcRenderer.invoke("about:check-updates"),
  openAboutLink: (url: string): Promise<boolean> => ipcRenderer.invoke("about:open-link", url),
  getLicenses: (): Promise<string> => ipcRenderer.invoke("about:get-licenses"),
  setOnboardingStep: (index: number): Promise<boolean> => ipcRenderer.invoke("onboarding:set-step", index),
  finishOnboarding: (): Promise<boolean> => ipcRenderer.invoke("onboarding:finish"),
  getAnimationSettings: (): Promise<{ enabled: boolean; level: "subtle" | "full" }> => ipcRenderer.invoke("animations:get"),
  setAnimationSettings: (patch: { enabled?: boolean; level?: "subtle" | "full" }): Promise<{ enabled: boolean; level: "subtle" | "full" }> => ipcRenderer.invoke("animations:set", patch),
  getStartupSettings: (): Promise<StartupSettings> => ipcRenderer.invoke("startup:get"),
  rememberSettingsTab: (tab: string): void => ipcRenderer.send("settings:remember-tab", tab),
  setStartupSettings: (patch: Partial<StartupSettings>): Promise<StartupSettings> =>
    ipcRenderer.invoke("startup:set", patch),
  openExtensionsPage: (): Promise<boolean> => ipcRenderer.invoke("extensions:open-page"),
  getExtensions: (): Promise<unknown> => ipcRenderer.invoke("extensions:list"),
  setExtensionEnabled: (key: string, enabled: boolean): Promise<unknown> => ipcRenderer.invoke("extensions:set-enabled", key, enabled),
  setExtensionPrivate: (key: string, allowed: boolean): Promise<unknown> => ipcRenderer.invoke("extensions:set-private", key, allowed),
  removeExtension: (key: string): Promise<unknown> => ipcRenderer.invoke("extensions:remove", key),
  openExtensionOptions: (key: string): Promise<boolean> => ipcRenderer.invoke("extensions:open-options", key),
  openExtensionsFolder: (): Promise<boolean> => ipcRenderer.invoke("extensions:open-folder"),
  loadUnpackedExtension: (): Promise<unknown> => ipcRenderer.invoke("extensions:load-unpacked"),
  openExtensionStore: (): Promise<boolean> => ipcRenderer.invoke("extensions:open-store"),
  setExtensionPinned: (key: string, pinned: boolean): Promise<unknown> => ipcRenderer.invoke("extensions:set-pinned", key, pinned),
  getExtensionActionsInfo: (): Promise<unknown> => ipcRenderer.invoke("extensions:actions-info"),
  openExtensionsMenu: (anchor: { x: number; y: number; rect?: { x: number; y: number; width: number; height: number }; placement?: "below" | "above" | "right" | "left" }): Promise<boolean> =>
    ipcRenderer.invoke("extensions-menu:open", anchor),
  onExtensionToolbarChanged: (callback: (info: unknown) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, info: unknown) => callback(info);
    ipcRenderer.on("extensions:toolbar-changed", listener);
    return () => ipcRenderer.removeListener("extensions:toolbar-changed", listener);
  },
  /** The Extensions menu chose an extension: the shell activates its action, anchored to the Extensions button. */
  onExtensionActivate: (callback: (payload: { id: string }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { id: string }) => callback(payload);
    ipcRenderer.on("extensions:activate", listener);
    return () => ipcRenderer.removeListener("extensions:activate", listener);
  },
  // Window chrome: "win32" gets native window controls overlaid on the tab strip (see titlebar.ts).
  platform: process.platform,
  onWindowFullscreen: (callback: (fullscreen: boolean) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, fullscreen: boolean) => callback(fullscreen === true);
    ipcRenderer.on("window:fullscreen", listener);
    return () => ipcRenderer.removeListener("window:fullscreen", listener);
  },
  isWindowFullscreen: (): Promise<boolean> => ipcRenderer.invoke("window:is-fullscreen"),
  // Windows: measured width of the native window controls, so the main process can outline them (titlebar.ts).
  reportWindowControlsWidth: (width: number): void => ipcRenderer.send("window:controls-width", width),
  onExtensionsChanged: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("extensions:changed", listener);
    return () => ipcRenderer.removeListener("extensions:changed", listener);
  },
  // Device handoff / co-browsing (handoff-runtime.ts). Settings -> Devices and the shell indicator use these.
  handoffGetState: (): Promise<unknown> => ipcRenderer.invoke("handoff:get-state"),
  handoffGetShellState: (): Promise<unknown> => ipcRenderer.invoke("handoff:shell-state"),
  handoffSetEnabled: (enabled: boolean): Promise<unknown> => ipcRenderer.invoke("handoff:set-enabled", enabled),
  handoffSetName: (name: string): Promise<unknown> => ipcRenderer.invoke("handoff:set-name", name),
  handoffStartPairing: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("handoff:start-pairing"),
  handoffCancelPairing: (): Promise<unknown> => ipcRenderer.invoke("handoff:cancel-pairing"),
  handoffPairByCode: (code: string): Promise<{ ok: boolean; name?: string; error?: string }> => ipcRenderer.invoke("handoff:pair-by-code", code),
  handoffPairByUri: (text: string): Promise<{ ok: boolean; name?: string; error?: string }> => ipcRenderer.invoke("handoff:pair-by-uri", text),
  handoffRename: (id: string, name: string): Promise<unknown> => ipcRenderer.invoke("handoff:rename", id, name),
  handoffForget: (id: string): Promise<unknown> => ipcRenderer.invoke("handoff:forget", id),
  handoffCobrowseStop: (): Promise<unknown> => ipcRenderer.invoke("handoff:cobrowse-stop"),
  handoffCobrowseFollow: (on: boolean): Promise<unknown> => ipcRenderer.invoke("handoff:cobrowse-follow", on),
  onHandoffShellState: (callback: (state: { enabled: boolean; cobrowse: { peerName: string; following: boolean } | null }) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: { enabled: boolean; cobrowse: { peerName: string; following: boolean } | null }) => callback(state);
    ipcRenderer.on("handoff:shell-changed", listener);
    return () => ipcRenderer.removeListener("handoff:shell-changed", listener);
  },
  getPortableState: (): Promise<unknown> => ipcRenderer.invoke("portable:get-state"),
  setPortableEncryption: (payload: { enabled: boolean; password?: string; confirm?: string }): Promise<unknown> =>
    ipcRenderer.invoke("portable:set-encryption", payload),
  syncPortableVault: (): Promise<unknown> => ipcRenderer.invoke("portable:sync-now"),
  resetPortableVault: (): Promise<unknown> => ipcRenderer.invoke("portable:reset-vault"),
  setPortableDownloads: (enabled: boolean): Promise<unknown> => ipcRenderer.invoke("portable:set-downloads", enabled),
};

contextBridge.exposeInMainWorld("browserApi", browserApi);
