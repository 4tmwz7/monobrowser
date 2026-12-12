// Electron glue of the handoff feature: persistent settings/identity/paired devices, the HandoffManager, IPC, incoming
// offers and invitations (prompts), sending/pulling tabs and the co-browsing session. All browser internals (tabs,
// spaces, prompts, toasts) are reached through HandoffBridge, so main.ts only wires things together.
// Nothing here listens on the network unless the user enabled the feature.
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app, safeStorage } from "electron";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { fmt, handoffCopy, type HandoffCopy } from "./handoff-i18n.js";
import type { DevicesMenuState, MenuDevice } from "./handoff-menu.js";
import {
  decodeIdentityFile, defaultHandoffSettings, encodeIdentityFile, identityFileIsPlain, normalizeDevices, normalizeHandoffSettings,
  type HandoffSettings, type SecretCipher,
} from "./handoff-settings.js";
import {
  buildTabSummaries, classifyPairError, formFieldLabels, hostOf, isShareableTab, sharedWorkspaceName, type PairErrorKind,
} from "./handoff-tabs.js";
import type { PromptRequest, PromptResult } from "./prompt-overlay.js";
import { BonjourDiscovery } from "./handoff/discovery.js";
import { createIdentity } from "./handoff/identity.js";
import type { Identity } from "./handoff/channel.js";
import { CobrowseSession, type CobrowseHost } from "./handoff/cobrowse-session.js";
import { HandoffManager, type PairedDevice, type PairRequest } from "./handoff/manager.js";
import { encodePairingUri, formatPairCode, parsePairingUri, sanitizeName } from "./handoff/pairing.js";
import { buildCaptureScript, buildRestoreScript, buildScrollToScript, RESTORE_DELAYS_MS, SCROLL_FRACTION_SCRIPT } from "./handoff/page-scripts.js";
import { isOpenableUrl, parseHandoffTab, type HandoffTab, type Message, type TabSummary } from "./handoff/protocol.js";
import { renderQrSvg } from "./qr-svg.js";

export type BridgeTab = { id: number; title: string; url: string; isPrivate: boolean; internalKind?: string; workspaceId: string; isLoading: boolean; isSleeping: boolean };

/** Everything the runtime needs from the browser (implemented in main.ts). */
export interface HandoffBridge {
  language(): "pl" | "en";
  writeJson(filePath: string, value: unknown): Promise<void>;
  /** All tabs in global order. */
  allTabs(): BridgeTab[];
  /** Tabs of one space in display order. */
  workspaceTabs(workspaceId: string): BridgeTab[];
  activeTab(): BridgeTab | null;
  workspaceName(workspaceId: string): string;
  workspaceExists(workspaceId: string): boolean;
  /** Live web contents of a tab (null for sleeping/unknown tabs). */
  contentsOf(tabId: number): WebContents | null;
  /** New non-private tab; workspaceId null = current space. */
  openTab(url: string, workspaceId: string | null, makeActive: boolean): number | null;
  navigateTab(tabId: number, url: string): void;
  closeTab(tabId: number): void;
  /** Permutes the listed tabs among the slots they occupy in the global tab order. */
  reorderTabs(desired: number[]): void;
  activateTab(tabId: number): void;
  /** Creates a space and switches to it; returns its id. */
  createWorkspace(name: string): string | null;
  prompt(request: PromptRequest, signal?: AbortSignal): Promise<PromptResult>;
  toast(message: string): void;
  pushSettings(topic: string, data: unknown): void;
  pushShell(channel: string, data: unknown): void;
}

type HandleTrusted = (channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) => void;

type Waiter = { peerId: string; match: (message: Message) => boolean; resolve: (message: Message | null) => void; timer: NodeJS.Timeout };
type Cobrowse = { session: CobrowseSession; peerId: string; peerName: string; workspaceId: string; poll: NodeJS.Timeout | null; debounce: NodeJS.Timeout | null };
type OutgoingInvite = { sid: string; peerId: string; workspaceId: string; timer: NodeJS.Timeout };

export type HandoffUiState = {
  enabled: boolean;
  deviceName: string;
  error: boolean;
  plainKey: boolean;
  devices: Array<{ id: string; name: string; platform: "desktop" | "android" | null; state: string; lastSeen: number | null }>;
  pairing: { codeText: string; svg: string; expiresAt: number } | null;
  pairSas: string | null;
  pairBusy: boolean;
  cobrowse: { peerName: string; workspaceName: string; following: boolean; followedByPeer: boolean } | null;
  autoPair: boolean;
};

const PAIRING_WINDOW_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 6000;
const CONNECT_TIMEOUT_MS = 5000;
const CAPTURE_TIMEOUT_MS = 3000;
const PROMPT_TIMEOUT_MS = 5 * 60_000;
const INVITE_TIMEOUT_MS = 60_000;
const POLL_VIEW_MS = 600;
const LOCAL_CHANGE_DEBOUNCE_MS = 250;
const MAX_PENDING_PROMPTS = 4;

const newId = (): string => randomBytes(8).toString("hex");

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("timeout")), ms);
  promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
});

const localAddresses = (): string[] => {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const entry of list ?? []) if (entry.family === "IPv4" && !entry.internal) out.push(entry.address);
  }
  return out;
};

const makeCipher = (): SecretCipher | null => {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    // Linux without a keyring falls back to a hard-coded password: that is not protection, store plain with 0600 instead.
    if (process.platform === "linux" && typeof safeStorage.getSelectedStorageBackend === "function" && safeStorage.getSelectedStorageBackend() === "basic_text") return null;
    return { encrypt: (plain) => safeStorage.encryptString(plain), decrypt: (data) => safeStorage.decryptString(data) };
  } catch {
    return null;
  }
};

export type HandoffRuntime = {
  init(): Promise<void>;
  shutdown(): void;
  registerIpc(handleTrusted: HandleTrusted): void;
  /** What the shell indicator needs (same payload as the "handoff:shell-state" IPC). */
  shellState(): { enabled: boolean; cobrowse: { peerName: string; following: boolean } | null };
  /** Called whenever the browser broadcasts a tab-state change. */
  onTabsChanged(): void;
  menuState(): DevicesMenuState;
  onlineDevices(): MenuDevice[];
  isEnabled(): boolean;
  isCobrowseActive(): boolean;
  /** The next get-state of the settings page starts pairing (Settings -> Devices opened from "Pair a device"). */
  requestAutoPair(): void;
  sendTab(deviceId: string, tabId: number): Promise<{ ok: boolean; error?: string }>;
  listRemoteTabs(deviceId: string): Promise<{ ok: true; device: MenuDevice; tabs: TabSummary[] } | { ok: false }>;
  pullTab(deviceId: string, tid: string): Promise<boolean>;
  startCobrowse(deviceId: string): void;
  stopCobrowse(): void;
};

export const createHandoffRuntime = (bridge: HandoffBridge): HandoffRuntime => {
  const copy = (): HandoffCopy => handoffCopy(bridge.language());
  const dir = (): string => path.join(app.getPath("userData"), "handoff");
  const settingsFile = (): string => path.join(app.getPath("userData"), "handoff-settings.json");
  const devicesFile = (): string => path.join(dir(), "devices.json");
  const identityFile = (): string => path.join(dir(), "identity.json");

  let settings: HandoffSettings = defaultHandoffSettings(os.hostname());
  let devices: PairedDevice[] = [];
  let manager: HandoffManager | null = null;
  let listenError = false;
  let plainKey = false;
  let pairingOffer: { codeText: string; svg: string; expiresAt: number } | null = null;
  let pairSas: string | null = null;
  let pairBusy = false;
  let autoPair = false;
  let cobrowse: Cobrowse | null = null;
  let outgoing: OutgoingInvite | null = null;
  let pendingPrompts = 0;
  let pushTimer: NodeJS.Timeout | null = null;
  const waiters = new Set<Waiter>();
  const sentOffers = new Map<string, { peerId: string; timer: NodeJS.Timeout }>();

  // ---- persistence ----

  const saveSettings = async (): Promise<void> => { await bridge.writeJson(settingsFile(), settings); };

  const writePrivateFile = async (target: string, text: string): Promise<void> => {
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, text, { encoding: "utf8", mode: 0o600 });
    try {
      await fs.rename(tmp, target);
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  const loadOrCreateIdentity = async (): Promise<Identity> => {
    const cipher = makeCipher();
    let existing: string | null = null;
    try { existing = await fs.readFile(identityFile(), "utf8"); } catch { /* first run */ }
    if (existing !== null) {
      const identity = decodeIdentityFile(existing, cipher);
      if (identity) { plainKey = identityFileIsPlain(existing); return identity; }
      // Unreadable (keyring gone, corrupt file): the old private key is lost, so the pairings are useless.
      await fs.rename(identityFile(), `${identityFile()}.bak`).catch(() => undefined);
      devices = [];
      await bridge.writeJson(devicesFile(), devices);
      bridge.toast(copy().toastIdentityReset);
    }
    const identity = createIdentity();
    await writePrivateFile(identityFile(), encodeIdentityFile(identity, cipher));
    plainKey = cipher === null;
    return identity;
  };

  const loadStored = async (): Promise<void> => {
    try { settings = normalizeHandoffSettings(JSON.parse(await fs.readFile(settingsFile(), "utf8")), os.hostname()); } catch { settings = defaultHandoffSettings(os.hostname()); }
    try { devices = normalizeDevices(JSON.parse(await fs.readFile(devicesFile(), "utf8"))); } catch { devices = []; }
  };

  // ---- state pushed to the settings page and the shell ----

  const peerName = (id: string): string => manager?.pairedDevices().find((device) => device.id === id)?.name ?? "Device";

  const buildState = (): HandoffUiState => {
    const session = cobrowse;
    return {
      enabled: settings.enabled,
      deviceName: settings.deviceName,
      error: listenError,
      plainKey,
      devices: manager ? manager.peers().map((peer) => ({ id: peer.id, name: peer.name, platform: peer.platform, state: peer.state, lastSeen: peer.lastSeen })) : [],
      pairing: manager?.pairingOpen ? pairingOffer : null,
      pairSas,
      pairBusy,
      cobrowse: session ? { peerName: session.peerName, workspaceName: bridge.workspaceName(session.workspaceId), following: session.session.following, followedByPeer: session.session.followedByPeer } : null,
      autoPair: false,
    };
  };

  const pushNow = (): void => {
    pushTimer = null;
    const state = buildState();
    bridge.pushSettings("handoff", state);
    bridge.pushShell("handoff:shell-changed", shellState(state));
  };
  const schedulePush = (): void => { if (!pushTimer) pushTimer = setTimeout(pushNow, 80); };

  const shellState = (state: HandoffUiState): { enabled: boolean; cobrowse: { peerName: string; following: boolean } | null } =>
    ({ enabled: state.enabled, cobrowse: state.cobrowse ? { peerName: state.cobrowse.peerName, following: state.cobrowse.following } : null });

  // ---- request/response with a peer ----

  const handleWaiters = (peerId: string, message: Message): boolean => {
    for (const waiter of waiters) {
      if (waiter.peerId !== peerId || !waiter.match(message)) continue;
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
      return true;
    }
    return false;
  };

  const request = (peerId: string, message: Message, match: (reply: Message) => boolean, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Message | null> => new Promise((resolve) => {
    if (!manager?.send(peerId, message)) { resolve(null); return; }
    const waiter: Waiter = { peerId, match, resolve, timer: setTimeout(() => { waiters.delete(waiter); resolve(null); }, timeoutMs) };
    waiters.add(waiter);
  });

  const dropWaitersOf = (peerId: string): void => {
    for (const waiter of [...waiters]) {
      if (waiter.peerId !== peerId) continue;
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(null);
    }
  };

  /** Makes sure the paired device is connected (dialing if it was only found on the network). */
  const ensureOnline = async (deviceId: string): Promise<boolean> => {
    if (!manager?.enabled) return false;
    if (manager.isOnline(deviceId)) return true;
    try { await withTimeout(manager.connect(deviceId), CONNECT_TIMEOUT_MS); } catch { return false; }
    return manager.isOnline(deviceId);
  };

  const timedPrompt = async (req: PromptRequest): Promise<PromptResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROMPT_TIMEOUT_MS);
    pendingPrompts += 1;
    try { return await bridge.prompt(req, controller.signal); } finally { clearTimeout(timer); pendingPrompts -= 1; }
  };

  // ---- capture / open ----

  const captureTab = async (tab: BridgeTab, withForms: boolean): Promise<HandoffTab | null> => {
    const contents = bridge.contentsOf(tab.id);
    const live = contents && !contents.isDestroyed() && !tab.isSleeping ? contents : null;
    const current = live?.getURL() ?? "";
    const url = isOpenableUrl(current) ? current : tab.url;
    if (!isOpenableUrl(url)) return null;
    let captured: { scroll?: unknown; forms?: unknown; media?: unknown } = {};
    if (live) {
      try {
        const raw = await withTimeout(live.executeJavaScript(buildCaptureScript(withForms)), CAPTURE_TIMEOUT_MS);
        const parsed: unknown = JSON.parse(String(raw));
        if (typeof parsed === "object" && parsed !== null) captured = parsed as typeof captured;
      } catch { /* a page that does not answer is sent without position */ }
    }
    return parseHandoffTab({ url, title: tab.title, scroll: captured.scroll, forms: withForms ? captured.forms : undefined, media: captured.media });
  };

  const scheduleRestore = (tabId: number, tab: HandoffTab): void => {
    if (!tab.scroll && !tab.forms?.length && !tab.media?.length) return;
    const contents = bridge.contentsOf(tabId);
    if (!contents || contents.isDestroyed()) return;
    const script = buildRestoreScript(tab);
    const timers: NodeJS.Timeout[] = [];
    let ran = false;
    const cleanup = (): void => {
      for (const timer of timers) clearTimeout(timer);
      timers.length = 0;
      if (!contents.isDestroyed()) { contents.removeListener("did-finish-load", onLoad); contents.removeListener("did-start-navigation", onNavigation); }
    };
    const onLoad = (): void => {
      if (ran) return;
      ran = true;
      clearTimeout(giveUp);
      for (const delay of RESTORE_DELAYS_MS) {
        timers.push(setTimeout(() => { if (!contents.isDestroyed()) void contents.executeJavaScript(script).catch(() => undefined); }, delay));
      }
    };
    // A later main-frame navigation (the user moved on, a redirect) cancels the remaining restore attempts.
    const onNavigation = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => { if (ran && details.isMainFrame && !details.isSameDocument) cleanup(); };
    const giveUp = setTimeout(cleanup, 60_000);
    contents.on("did-finish-load", onLoad);
    contents.on("did-start-navigation", onNavigation);
    contents.once("destroyed", () => { clearTimeout(giveUp); for (const timer of timers) clearTimeout(timer); });
    setTimeout(cleanup, 60_000 + RESTORE_DELAYS_MS[RESTORE_DELAYS_MS.length - 1]).unref?.();
  };

  const openReceived = (tab: HandoffTab): "opened" | "error" => {
    const id = bridge.openTab(tab.url, null, true);
    if (id === null) return "error";
    scheduleRestore(id, tab);
    return "opened";
  };

  // ---- incoming messages ----

  const handleOffer = async (peerId: string, message: Extract<Message, { t: "handoff.offer" }>): Promise<void> => {
    const reply = (status: "opened" | "dismissed" | "error"): void => { manager?.send(peerId, { t: "handoff.result", rid: message.rid, status }); };
    if (pendingPrompts >= MAX_PENDING_PROMPTS) { reply("dismissed"); return; }
    const text = copy();
    const device = peerName(peerId);
    const host = hostOf(message.tab.url);
    const result = await timedPrompt({
      kind: "confirm",
      tabId: null,
      title: text.offerTitle,
      lines: [
        { text: fmt(text.offerLine, { device, title: message.tab.title || host }), style: "strong" },
        { text: message.tab.url.length > 160 ? `${message.tab.url.slice(0, 159)}…` : message.tab.url, style: "muted" },
      ],
      primary: text.offerOpen,
      secondary: text.offerDismiss,
    });
    reply(result.action === "primary" ? openReceived(message.tab) : "dismissed");
  };

  const handlePull = async (peerId: string, message: Extract<Message, { t: "handoff.pull" }>): Promise<void> => {
    const tab = bridge.allTabs().find((candidate) => String(candidate.id) === message.tid);
    // Pulled tabs never carry form values: there is nobody here to confirm them.
    const captured = tab && isShareableTab(tab) ? await captureTab(tab, false) : null;
    manager?.send(peerId, { t: "handoff.tab", rid: message.rid, tab: captured });
  };

  const handleTabsGet = (peerId: string, message: Extract<Message, { t: "tabs.get" }>): void => {
    const active = bridge.activeTab();
    manager?.send(peerId, { t: "tabs", rid: message.rid, tabs: buildTabSummaries(bridge.allTabs(), (id) => bridge.workspaceName(id), active?.id ?? null) });
  };

  const handleResult = (peerId: string, message: Extract<Message, { t: "handoff.result" }>): void => {
    const entry = sentOffers.get(message.rid);
    if (!entry || entry.peerId !== peerId) return;
    clearTimeout(entry.timer);
    sentOffers.delete(message.rid);
    const text = copy();
    const device = peerName(peerId);
    bridge.toast(fmt(message.status === "opened" ? text.toastOpened : message.status === "dismissed" ? text.toastDismissed : text.toastError, { device }));
  };

  const handleMessage = (peerId: string, message: Message): void => {
    if (handleWaiters(peerId, message)) return;
    switch (message.t) {
      case "tabs.get": handleTabsGet(peerId, message); break;
      case "handoff.offer": void handleOffer(peerId, message); break;
      case "handoff.pull": void handlePull(peerId, message); break;
      case "handoff.result": handleResult(peerId, message); break;
      case "cobrowse.invite": void handleInvite(peerId, message); break;
      case "cobrowse.accept": handleAccept(peerId, message); break;
      case "cobrowse.decline": handleDecline(peerId, message); break;
      case "cobrowse.stop":
        if (cobrowse && cobrowse.peerId === peerId && cobrowse.session.sid === message.sid) endCobrowse(false);
        break;
      case "cobrowse.sync":
      case "cobrowse.follow":
      case "cobrowse.view":
        if (cobrowse && cobrowse.peerId === peerId && cobrowse.session.sid === message.sid) {
          cobrowse.session.onMessage(message);
          if (message.t === "cobrowse.follow") { updatePoll(); schedulePush(); }
        }
        break;
      default: break;
    }
  };

  // ---- co-browsing ----

  const makeHost = (workspaceId: string): CobrowseHost => ({
    localTabs: () => bridge.workspaceTabs(workspaceId).filter(isShareableTab).map((tab) => ({ tabId: tab.id, url: tab.url, title: tab.title, loading: tab.isLoading })),
    openTab: (url) => bridge.openTab(url, workspaceId, false),
    navigateTab: (tabId, url) => bridge.navigateTab(tabId, url),
    closeTab: (tabId) => bridge.closeTab(tabId),
    applyOrder: (tabIds) => bridge.reorderTabs(tabIds),
    activeTabId: () => {
      const active = bridge.activeTab();
      return active && active.workspaceId === workspaceId && isShareableTab(active) ? active.id : null;
    },
    setActiveTab: (tabId) => bridge.activateTab(tabId),
    scrollFraction: async (tabId) => {
      const contents = bridge.contentsOf(tabId);
      if (!contents || contents.isDestroyed()) return null;
      try {
        const value: unknown = await withTimeout(contents.executeJavaScript(SCROLL_FRACTION_SCRIPT), CAPTURE_TIMEOUT_MS);
        return typeof value === "number" && Number.isFinite(value) ? value : null;
      } catch { return null; }
    },
    scrollTo: (tabId, fraction) => {
      const contents = bridge.contentsOf(tabId);
      if (contents && !contents.isDestroyed()) void contents.executeJavaScript(buildScrollToScript(fraction)).catch(() => undefined);
    },
  });

  const beginCobrowse = (peerId: string, sid: string, workspaceId: string): CobrowseSession | null => {
    if (!manager) return null;
    const mgr = manager;
    const session = new CobrowseSession(sid, mgr.identity.id, makeHost(workspaceId), (message) => { mgr.send(peerId, message); }, Date.now, newId);
    cobrowse = { session, peerId, peerName: peerName(peerId), workspaceId, poll: null, debounce: null };
    schedulePush();
    return session;
  };

  const updatePoll = (): void => {
    const current = cobrowse;
    if (!current) return;
    if (current.session.followedByPeer && !current.poll) current.poll = setInterval(() => { void current.session.pollView(); }, POLL_VIEW_MS);
    else if (!current.session.followedByPeer && current.poll) { clearInterval(current.poll); current.poll = null; }
  };

  function endCobrowse(notifyPeer: boolean, quiet = false): void {
    const current = cobrowse;
    if (!current) return;
    cobrowse = null;
    current.session.stop();
    if (current.poll) clearInterval(current.poll);
    if (current.debounce) clearTimeout(current.debounce);
    if (notifyPeer) manager?.send(current.peerId, { t: "cobrowse.stop", sid: current.session.sid });
    if (!quiet) bridge.toast(copy().toastCobrowseStopped);
    schedulePush();
  }

  const clearOutgoing = (): void => {
    if (outgoing) clearTimeout(outgoing.timer);
    outgoing = null;
  };

  const handleInvite = async (peerId: string, message: Extract<Message, { t: "cobrowse.invite" }>): Promise<void> => {
    const decline = (): void => { manager?.send(peerId, { t: "cobrowse.decline", sid: message.sid }); };
    if (cobrowse || outgoing || pendingPrompts >= MAX_PENDING_PROMPTS) { decline(); return; }
    const text = copy();
    const device = peerName(peerId);
    const wsName = sharedWorkspaceName(message.ws || text.remoteNoSpace, device);
    const result = await timedPrompt({
      kind: "confirm",
      tabId: null,
      title: text.inviteTitle,
      lines: [
        { text: fmt(text.inviteLine, { device, ws: message.ws || text.remoteNoSpace }), style: "strong" },
        { text: fmt(text.inviteHint, { name: wsName }), style: "muted" },
      ],
      primary: text.inviteAccept,
      secondary: text.inviteDecline,
    });
    if (result.action !== "primary" || cobrowse || !manager?.isOnline(peerId)) { decline(); return; }
    const workspaceId = bridge.createWorkspace(wsName);
    if (!workspaceId) { decline(); return; }
    const session = beginCobrowse(peerId, message.sid, workspaceId);
    if (!session) { decline(); return; }
    manager.send(peerId, { t: "cobrowse.accept", sid: message.sid });
    session.startAsAcceptor();
    bridge.toast(fmt(text.toastCobrowseStarted, { device }));
  };

  const handleAccept = (peerId: string, message: Extract<Message, { t: "cobrowse.accept" }>): void => {
    const invite = outgoing;
    if (!invite || invite.peerId !== peerId || invite.sid !== message.sid) return;
    clearOutgoing();
    if (cobrowse || !bridge.workspaceExists(invite.workspaceId)) { manager?.send(peerId, { t: "cobrowse.stop", sid: message.sid }); return; }
    const session = beginCobrowse(peerId, invite.sid, invite.workspaceId);
    session?.startAsInviter();
    bridge.toast(fmt(copy().toastCobrowseStarted, { device: peerName(peerId) }));
  };

  const handleDecline = (peerId: string, message: Extract<Message, { t: "cobrowse.decline" }>): void => {
    const invite = outgoing;
    if (!invite || invite.peerId !== peerId || invite.sid !== message.sid) return;
    clearOutgoing();
    bridge.toast(fmt(copy().toastCobrowseDeclined, { device: peerName(peerId) }));
  };

  const startCobrowse = (deviceId: string): void => {
    const text = copy();
    if (cobrowse || outgoing) { bridge.toast(text.toastCobrowseBusy); return; }
    void (async () => {
      if (!await ensureOnline(deviceId)) { bridge.toast(fmt(text.toastOffline, { device: peerName(deviceId) })); return; }
      const active = bridge.activeTab();
      if (!active || cobrowse || outgoing) return;
      const sid = newId();
      const timer = setTimeout(() => {
        if (outgoing?.sid !== sid) return;
        outgoing = null;
        bridge.toast(fmt(text.toastCobrowseNoAnswer, { device: peerName(deviceId) }));
      }, INVITE_TIMEOUT_MS);
      outgoing = { sid, peerId: deviceId, workspaceId: active.workspaceId, timer };
      if (!manager?.send(deviceId, { t: "cobrowse.invite", sid, ws: bridge.workspaceName(active.workspaceId) })) {
        clearOutgoing();
        bridge.toast(fmt(text.toastOffline, { device: peerName(deviceId) }));
      }
    })();
  };

  const onTabsChanged = (): void => {
    const current = cobrowse;
    if (!current || current.debounce) return;
    current.debounce = setTimeout(() => {
      current.debounce = null;
      if (cobrowse !== current) return;
      // Deleting the shared space ends the session instead of "closing" every tab on the other device.
      if (!bridge.workspaceExists(current.workspaceId)) { endCobrowse(true); return; }
      current.session.onLocalChange();
    }, LOCAL_CHANGE_DEBOUNCE_MS);
  };

  // ---- sending / pulling ----

  const sendTab = async (deviceId: string, tabId: number): Promise<{ ok: boolean; error?: string }> => {
    const text = copy();
    const tab = bridge.allTabs().find((candidate) => candidate.id === tabId);
    if (!tab || !isShareableTab(tab)) { bridge.toast(text.toastNotShareable); return { ok: false, error: "notShareable" }; }
    const device = peerName(deviceId);
    if (!await ensureOnline(deviceId)) { bridge.toast(fmt(text.toastOffline, { device })); return { ok: false, error: "offline" }; }
    const captured = await captureTab(tab, true);
    if (!captured) { bridge.toast(text.toastNotShareable); return { ok: false, error: "notShareable" }; }
    if (captured.forms?.length) {
      const { labels, more } = formFieldLabels(captured.forms);
      const answer = await timedPrompt({
        kind: "confirm",
        tabId: null,
        title: fmt(text.formsTitle, { n: captured.forms.length }),
        lines: [
          { text: fmt(text.formsLine, { device }), style: "muted" },
          ...labels.map((label) => ({ text: `· ${label}` })),
          ...(more > 0 ? [{ text: fmt(text.formsMore, { n: more }), style: "muted" as const }] : []),
        ],
        primary: text.formsWith,
        secondary: text.formsWithout,
        tertiary: text.formsCancel,
      });
      if (answer.action === "secondary") delete captured.forms;
      else if (answer.action !== "primary") return { ok: false, error: "cancelled" };
    }
    const rid = newId();
    if (!manager?.send(deviceId, { t: "handoff.offer", rid, tab: captured })) { bridge.toast(fmt(text.toastOffline, { device })); return { ok: false, error: "offline" }; }
    const timer = setTimeout(() => sentOffers.delete(rid), PROMPT_TIMEOUT_MS + 10_000);
    timer.unref?.();
    sentOffers.set(rid, { peerId: deviceId, timer });
    bridge.toast(fmt(text.toastSent, { device }));
    return { ok: true };
  };

  const listRemoteTabs = async (deviceId: string): Promise<{ ok: true; device: MenuDevice; tabs: TabSummary[] } | { ok: false }> => {
    const text = copy();
    const device = peerName(deviceId);
    if (!await ensureOnline(deviceId)) { bridge.toast(fmt(text.toastOffline, { device })); return { ok: false }; }
    const rid = newId();
    const reply = await request(deviceId, { t: "tabs.get", rid }, (message) => message.t === "tabs" && message.rid === rid);
    if (!reply || reply.t !== "tabs") { bridge.toast(fmt(text.toastPullFailed, { device })); return { ok: false }; }
    return { ok: true, device: { id: deviceId, name: device }, tabs: reply.tabs };
  };

  const pullTab = async (deviceId: string, tid: string): Promise<boolean> => {
    const text = copy();
    const device = peerName(deviceId);
    if (!await ensureOnline(deviceId)) { bridge.toast(fmt(text.toastOffline, { device })); return false; }
    const rid = newId();
    const reply = await request(deviceId, { t: "handoff.pull", rid, tid }, (message) => message.t === "handoff.tab" && message.rid === rid, 10_000);
    if (!reply || reply.t !== "handoff.tab" || !reply.tab) { bridge.toast(fmt(text.toastPullFailed, { device })); return false; }
    return openReceived(reply.tab) === "opened";
  };

  // ---- pairing ----

  const handlePairRequest = async (req: PairRequest, decide: (ok: boolean) => void): Promise<void> => {
    const text = copy();
    const platform = req.platform === "android" ? text.platformAndroid : text.platformDesktop;
    const result = await timedPrompt({
      kind: "confirm",
      tabId: null,
      title: text.pairTitle,
      lines: [
        { text: fmt(text.pairRequestLine, { name: req.name, platform }), style: "strong" },
        { text: fmt(text.pairSasLine, { sas: req.sas }), style: "strong" },
        { text: text.pairHint, style: "muted" },
      ],
      primary: text.pairApprove,
      secondary: text.pairReject,
    });
    decide(result.action === "primary");
  };

  const startPairing = (): { ok: boolean; error?: PairErrorKind } => {
    if (!manager?.enabled) return { ok: false, error: "disabled" };
    try {
      const offer = manager.startPairing();
      const uri = encodePairingUri(offer);
      pairingOffer = { codeText: formatPairCode(offer.code), svg: renderQrSvg(uri, copy().pairHeading), expiresAt: Date.now() + PAIRING_WINDOW_MS };
      schedulePush();
      return { ok: true };
    } catch {
      return { ok: false, error: "generic" };
    }
  };

  const runPairing = async (action: () => Promise<PairedDevice>): Promise<{ ok: boolean; name?: string; error?: PairErrorKind }> => {
    if (!manager?.enabled) return { ok: false, error: "disabled" };
    pairBusy = true;
    pairSas = null;
    schedulePush();
    try {
      const device = await action();
      return { ok: true, name: device.name };
    } catch (error) {
      return { ok: false, error: classifyPairError(error instanceof Error ? error.message : String(error)) };
    } finally {
      pairBusy = false;
      pairSas = null;
      schedulePush();
    }
  };

  // ---- lifecycle ----

  const ensureManager = async (): Promise<HandoffManager> => {
    if (manager) return manager;
    const identity = await loadOrCreateIdentity();
    const created = new HandoffManager({
      identity,
      platform: "desktop",
      appVersion: app.getVersion(),
      deviceName: () => settings.deviceName,
      devices,
      onDevicesChanged: (list) => { devices = list; void bridge.writeJson(devicesFile(), list).catch(() => undefined); },
      discovery: new BonjourDiscovery(),
      localAddresses,
      port: settings.port,
      onPortChosen: (port) => { if (port !== settings.port) { settings = { ...settings, port }; void saveSettings().catch(() => undefined); } },
    });
    created.on("peers", schedulePush);
    created.on("state", () => { if (!created.pairingOpen) pairingOffer = null; schedulePush(); });
    created.on("message", handleMessage);
    created.on("peer-disconnected", (peerId: string) => {
      dropWaitersOf(peerId);
      if (cobrowse?.peerId === peerId) endCobrowse(false);
      if (outgoing?.peerId === peerId) clearOutgoing();
    });
    created.on("pair-request", (req: PairRequest, decide: (ok: boolean) => void) => { void handlePairRequest(req, decide); });
    created.on("pair-sas", (sas: string) => { pairSas = sas; schedulePush(); });
    created.on("pair-done", (ok: boolean, name: string) => {
      pairingOffer = null;
      bridge.toast(ok ? fmt(copy().toastPaired, { device: name }) : copy().toastPairRejected);
      schedulePush();
    });
    manager = created;
    return created;
  };

  const enable = async (): Promise<void> => {
    listenError = false;
    try {
      const mgr = await ensureManager();
      await mgr.enable();
    } catch (error) {
      console.warn("Handoff could not start:", error);
      listenError = true;
      settings = { ...settings, enabled: false };
      await saveSettings().catch(() => undefined);
    }
  };

  const disable = (): void => {
    endCobrowse(true, true);
    clearOutgoing();
    manager?.disable();
    pairingOffer = null;
    pairSas = null;
    for (const entry of sentOffers.values()) clearTimeout(entry.timer);
    sentOffers.clear();
    for (const peerId of new Set([...waiters].map((waiter) => waiter.peerId))) dropWaitersOf(peerId);
  };

  const setEnabled = async (on: boolean): Promise<HandoffUiState> => {
    settings = { ...settings, enabled: on };
    await saveSettings().catch(() => undefined);
    if (on) await enable();
    else { listenError = false; disable(); }
    schedulePush();
    return buildState();
  };

  const registerIpc = (handleTrusted: HandleTrusted): void => {
    handleTrusted("handoff:get-state", () => { const state = buildState(); state.autoPair = autoPair; autoPair = false; return state; });
    handleTrusted("handoff:shell-state", () => shellState(buildState()));
    handleTrusted("handoff:set-enabled", (_event, on: unknown) => setEnabled(on === true));
    handleTrusted("handoff:set-name", async (_event, name: unknown) => {
      settings = { ...settings, deviceName: sanitizeName(name, settings.deviceName) };
      await saveSettings().catch(() => undefined);
      return buildState();
    });
    handleTrusted("handoff:start-pairing", () => startPairing());
    handleTrusted("handoff:cancel-pairing", () => { manager?.cancelPairing(); pairingOffer = null; return buildState(); });
    handleTrusted("handoff:pair-by-code", (_event, code: unknown) =>
      typeof code === "string" && code.length <= 64 ? runPairing(() => manager!.pairWithCode(code)) : { ok: false, error: "badCode" });
    handleTrusted("handoff:pair-by-uri", (_event, text: unknown) => {
      const offer = typeof text === "string" && text.length <= 2048 ? parsePairingUri(text) : null;
      return offer ? runPairing(() => manager!.pairWithOffer(offer)) : { ok: false, error: "badCode" };
    });
    handleTrusted("handoff:rename", (_event, id: unknown, name: unknown) => {
      if (typeof id === "string" && typeof name === "string") manager?.renameDevice(id, name);
      return buildState();
    });
    handleTrusted("handoff:forget", (_event, id: unknown) => {
      if (typeof id === "string") {
        if (cobrowse?.peerId === id) endCobrowse(true);
        manager?.forgetDevice(id);
      }
      return buildState();
    });
    handleTrusted("handoff:send-tab", (_event, deviceId: unknown, tabId: unknown) =>
      typeof deviceId === "string" && Number.isInteger(tabId) ? sendTab(deviceId, tabId as number) : { ok: false, error: "badArguments" });
    handleTrusted("handoff:list-remote-tabs", (_event, deviceId: unknown) => (typeof deviceId === "string" ? listRemoteTabs(deviceId) : { ok: false }));
    handleTrusted("handoff:pull-tab", (_event, deviceId: unknown, tid: unknown) =>
      typeof deviceId === "string" && typeof tid === "string" && tid.length <= 32 ? pullTab(deviceId, tid) : false);
    handleTrusted("handoff:cobrowse-start", (_event, deviceId: unknown) => { if (typeof deviceId === "string") startCobrowse(deviceId); return true; });
    handleTrusted("handoff:cobrowse-stop", () => { endCobrowse(true); return buildState(); });
    handleTrusted("handoff:cobrowse-follow", (_event, on: unknown) => {
      cobrowse?.session.setFollowing(on === true);
      schedulePush();
      return buildState();
    });
  };

  return {
    async init() {
      await loadStored();
      // The manager (and the identity file) only exist once the feature was used.
      if (devices.length > 0 || settings.enabled) await ensureManager();
      if (settings.enabled) await enable();
      schedulePush();
    },
    shutdown() {
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = null;
      disable();
    },
    registerIpc,
    shellState: () => shellState(buildState()),
    onTabsChanged,
    menuState: () => ({
      enabled: settings.enabled && manager?.enabled === true,
      online: manager ? manager.peers().filter((peer) => peer.state === "online").map((peer) => ({ id: peer.id, name: peer.name })) : [],
      cobrowseActive: cobrowse !== null,
    }),
    onlineDevices: () => (manager ? manager.peers().filter((peer) => peer.state === "online").map((peer) => ({ id: peer.id, name: peer.name })) : []),
    isEnabled: () => settings.enabled,
    isCobrowseActive: () => cobrowse !== null,
    requestAutoPair: () => { autoPair = true; },
    sendTab,
    listRemoteTabs,
    pullTab,
    startCobrowse,
    stopCobrowse: () => endCobrowse(true),
  };
};
