// Co-browsing session controller: mirrors the tab list of one workspace with a peer using the CobrowseState CRDT.
// Pure with respect to Electron: all tab access goes through CobrowseHost, so it is unit-tested with a fake host.
import { CobrowseState, type RemoteChange } from "./cobrowse.js";
import type { Message, TabRecord } from "./protocol.js";

export type LocalTab = { tabId: number; url: string; title: string; loading: boolean };

export interface CobrowseHost {
  /** Shareable tabs of the shared workspace in display order: no private, internal or non-http(s) tabs. */
  localTabs(): LocalTab[];
  openTab(url: string, title: string): number | null;
  navigateTab(tabId: number, url: string): void;
  closeTab(tabId: number): void;
  /** Puts the listed tabs (all in the shared workspace) in this order. */
  applyOrder(tabIds: number[]): void;
  activeTabId(): number | null;
  setActiveTab(tabId: number): void;
  scrollFraction(tabId: number): Promise<number | null>;
  scrollTo(tabId: number, fraction: number): void;
}

export type SessionMessage = Extract<Message, { t: "cobrowse.sync" | "cobrowse.follow" | "cobrowse.view" }>;

const PENDING_NAV_TTL_MS = 20_000;

export class CobrowseSession {
  readonly state: CobrowseState;
  private readonly tabToGid = new Map<number, string>();
  private readonly gidToTab = new Map<string, number>();
  private readonly pendingNav = new Map<string, { url: string; until: number }>();
  private peerFollowsMe = false;
  private iFollowPeer = false;
  private lastSentView: { gid: string; fraction: number } | null = null;
  private lastViewFromPeer: { gid: string; fraction: number } | null = null;
  private stopped = false;

  constructor(
    readonly sid: string,
    deviceId: string,
    private readonly host: CobrowseHost,
    private readonly send: (message: SessionMessage) => void,
    private readonly now: () => number = Date.now,
    newGid: () => string,
  ) {
    this.state = new CobrowseState(deviceId, now, newGid);
  }

  get active(): boolean { return !this.stopped; }
  get following(): boolean { return this.iFollowPeer; }
  get followedByPeer(): boolean { return this.peerFollowsMe; }
  tabIds(): number[] { return [...this.tabToGid.keys()]; }

  stop(): void { this.stopped = true; }

  /** Inviter side: take the current tabs as the initial shared state and send everything. */
  startAsInviter(): void {
    this.syncLocal(true);
    this.send({ t: "cobrowse.sync", sid: this.sid, tabs: this.state.snapshot() });
  }

  /** Acceptor side: nothing shared yet; tell the inviter our (empty) state is ready by sending a sync. */
  startAsAcceptor(): void {
    this.send({ t: "cobrowse.sync", sid: this.sid, tabs: this.state.snapshot() });
  }

  setFollowing(on: boolean): void {
    if (this.stopped) return;
    this.iFollowPeer = on;
    this.send({ t: "cobrowse.follow", sid: this.sid, on });
    if (on && this.lastViewFromPeer) this.applyView(this.lastViewFromPeer.gid, this.lastViewFromPeer.fraction);
  }

  /** Call whenever the local tab list/urls/titles/order may have changed (debounced by the caller). */
  onLocalChange(): void {
    if (this.stopped) return;
    this.syncLocal(false);
  }

  private broadcast(records: TabRecord[]): void {
    if (records.length > 0) this.send({ t: "cobrowse.sync", sid: this.sid, tabs: records });
  }

  private syncLocal(initial: boolean): void {
    const out: TabRecord[] = [];
    const current = this.host.localTabs();
    const currentIds = new Set(current.map((tab) => tab.tabId));
    for (const [tabId, gid] of [...this.tabToGid]) {
      if (currentIds.has(tabId)) continue;
      this.unmap(tabId, gid);
      const closed = this.state.localClose(gid);
      if (closed) out.push(closed);
    }
    for (const tab of current) {
      const gid = this.tabToGid.get(tab.tabId);
      if (!gid) {
        const record = this.state.localOpen(tab.url, tab.title);
        this.map(tab.tabId, record.gid);
        out.push(record);
        continue;
      }
      const record = this.state.get(gid);
      if (!record) continue;
      const pending = this.pendingNav.get(gid);
      if (pending) {
        const expired = this.now() > pending.until;
        if (tab.url === pending.url || (!tab.loading && tab.url !== pending.url) || expired) this.pendingNav.delete(gid);
        else continue; // still loading the page a peer asked for: do not report the old URL back
      }
      const updated = this.state.localNavigate(gid, tab.url, tab.title);
      if (updated) out.push(updated);
    }
    // Order: compare the sequence of tabs known on both sides.
    const localOrder = current.map((tab) => this.tabToGid.get(tab.tabId)).filter((gid): gid is string => gid !== undefined);
    for (let guard = 0; guard < localOrder.length + 1; guard += 1) {
      const known = new Set(localOrder);
      const recordOrder = this.state.ordered().map((record) => record.gid).filter((gid) => known.has(gid));
      const index = localOrder.findIndex((gid, i) => recordOrder[i] !== gid);
      if (index < 0) break;
      const gid = localOrder[index];
      const full = this.state.ordered().map((record) => record.gid).filter((other) => other !== gid);
      const previous = index > 0 ? localOrder[index - 1] : null;
      const target = previous === null ? 0 : full.indexOf(previous) + 1;
      out.push(...this.state.localMove(gid, target));
    }
    if (!initial) this.broadcast(dedupe(out));
  }

  private map(tabId: number, gid: string): void {
    this.tabToGid.set(tabId, gid);
    this.gidToTab.set(gid, tabId);
  }

  private unmap(tabId: number, gid: string): void {
    this.tabToGid.delete(tabId);
    this.gidToTab.delete(gid);
    this.pendingNav.delete(gid);
  }

  onMessage(message: Message): void {
    if (this.stopped) return;
    if (message.t === "cobrowse.sync") this.applyRemote(message.tabs);
    else if (message.t === "cobrowse.follow") this.peerFollowsMe = message.on;
    else if (message.t === "cobrowse.view") {
      this.lastViewFromPeer = { gid: message.gid, fraction: message.fraction };
      if (this.iFollowPeer) this.applyView(message.gid, message.fraction);
    }
  }

  private applyRemote(records: TabRecord[]): void {
    const changes: RemoteChange[] = this.state.applyRemote(records);
    let reorder = false;
    for (const change of changes) {
      if (change.kind === "reorder") { reorder = true; continue; }
      const { record } = change;
      if (change.kind === "open") {
        const tabId = this.host.openTab(record.url, record.title);
        if (tabId !== null) { this.map(tabId, record.gid); reorder = true; }
      } else if (change.kind === "navigate") {
        const tabId = this.gidToTab.get(record.gid);
        if (tabId !== undefined) {
          this.pendingNav.set(record.gid, { url: record.url, until: this.now() + PENDING_NAV_TTL_MS });
          this.host.navigateTab(tabId, record.url);
        } else {
          const opened = this.host.openTab(record.url, record.title);
          if (opened !== null) { this.map(opened, record.gid); reorder = true; }
        }
      } else if (change.kind === "close") {
        const tabId = this.gidToTab.get(record.gid);
        if (tabId !== undefined) {
          this.unmap(tabId, record.gid);
          this.host.closeTab(tabId);
        }
      }
    }
    if (reorder) {
      const order = this.state.ordered().map((record) => this.gidToTab.get(record.gid)).filter((id): id is number => id !== undefined);
      this.host.applyOrder(order);
    }
    if (this.lastViewFromPeer && this.iFollowPeer && this.gidToTab.has(this.lastViewFromPeer.gid)) this.applyView(this.lastViewFromPeer.gid, this.lastViewFromPeer.fraction);
  }

  private applyView(gid: string, fraction: number): void {
    const tabId = this.gidToTab.get(gid);
    if (tabId === undefined) return;
    if (this.host.activeTabId() !== tabId) this.host.setActiveTab(tabId);
    this.host.scrollTo(tabId, fraction);
  }

  /** Leader side, called by a timer while the peer follows us: reports the active shared tab and its scroll position. */
  async pollView(): Promise<void> {
    if (this.stopped || !this.peerFollowsMe) return;
    const active = this.host.activeTabId();
    const gid = active === null ? undefined : this.tabToGid.get(active);
    if (active === null || !gid) return;
    const fraction = await this.host.scrollFraction(active);
    if (fraction === null || this.stopped) return;
    const last = this.lastSentView;
    if (last && last.gid === gid && Math.abs(last.fraction - fraction) < 0.004) return;
    this.lastSentView = { gid, fraction };
    this.send({ t: "cobrowse.view", sid: this.sid, gid, fraction });
  }
}

const dedupe = (records: TabRecord[]): TabRecord[] => {
  const latest = new Map<string, TabRecord>();
  for (const record of records) latest.set(record.gid, record);
  return [...latest.values()];
};
