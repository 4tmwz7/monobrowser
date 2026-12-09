import assert from "node:assert/strict";
import test from "node:test";
import { CobrowseSession, type CobrowseHost, type LocalTab, type SessionMessage } from "./cobrowse-session.js";

const A = "a".repeat(32);
const B = "b".repeat(32);

class FakeHost implements CobrowseHost {
  tabs: LocalTab[] = [];
  active: number | null = null;
  scroll = new Map<number, number>();
  nextId = 1;
  constructor(readonly name: string) {}
  localTabs(): LocalTab[] { return this.tabs.map((tab) => ({ ...tab })); }
  openTab(url: string, title: string): number { const tabId = this.nextId++; this.tabs.push({ tabId, url, title, loading: false }); return tabId; }
  navigateTab(tabId: number, url: string): void { const tab = this.tabs.find((t) => t.tabId === tabId)!; tab.url = url; }
  closeTab(tabId: number): void { this.tabs = this.tabs.filter((tab) => tab.tabId !== tabId); }
  applyOrder(order: number[]): void { this.tabs = [...order.map((id) => this.tabs.find((t) => t.tabId === id)!), ...this.tabs.filter((t) => !order.includes(t.tabId))]; }
  activeTabId(): number | null { return this.active; }
  setActiveTab(tabId: number): void { this.active = tabId; }
  async scrollFraction(tabId: number): Promise<number | null> { return this.scroll.get(tabId) ?? 0; }
  scrollTo(tabId: number, fraction: number): void { this.scroll.set(tabId, fraction); }
  urls(): string[] { return this.tabs.map((tab) => tab.url); }
}

const setup = () => {
  let gidCounter = 0;
  const gid = (prefix: string) => () => `${prefix}${(++gidCounter).toString(16).padStart(15, "0")}`;
  let clock = 1000;
  const now = () => clock;
  const hostA = new FakeHost("A"); const hostB = new FakeHost("B");
  const toA: SessionMessage[] = []; const toB: SessionMessage[] = [];
  const a = new CobrowseSession("1".repeat(16), A, hostA, (m) => toB.push(m), now, gid("a"));
  const b = new CobrowseSession("1".repeat(16), B, hostB, (m) => toA.push(m), now, gid("b"));
  const flush = () => {
    while (toA.length || toB.length) {
      for (const m of toA.splice(0)) a.onMessage(m);
      for (const m of toB.splice(0)) b.onMessage(m);
      a.onLocalChange(); b.onLocalChange(); // hosts report their (possibly changed) tabs after applying
    }
  };
  return { a, b, hostA, hostB, flush, tick: (ms = 1) => { clock += ms; }, toA, toB };
};

test("inviter's tabs appear on the acceptor, in order", () => {
  const t = setup();
  t.hostA.openTab("https://one.test/", "One"); t.hostA.openTab("https://two.test/", "Two");
  t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
  assert.deepEqual(t.hostB.urls(), ["https://one.test/", "https://two.test/"]);
});

test("open, navigate, close and reorder are mirrored both ways", () => {
  const t = setup();
  t.hostA.openTab("https://one.test/", "One");
  t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
  t.hostB.openTab("https://b-new.test/", "BN"); t.tick(); t.b.onLocalChange(); t.flush();
  assert.deepEqual(t.hostA.urls(), ["https://one.test/", "https://b-new.test/"]);
  t.hostA.navigateTab(t.hostA.tabs[0].tabId, "https://one.test/next"); t.tick(); t.a.onLocalChange(); t.flush();
  assert.deepEqual(t.hostB.urls(), ["https://one.test/next", "https://b-new.test/"]);
  t.hostB.tabs.reverse(); t.tick(); t.b.onLocalChange(); t.flush();
  assert.deepEqual(t.hostA.urls(), ["https://b-new.test/", "https://one.test/next"]);
  t.hostA.closeTab(t.hostA.tabs[0].tabId); t.tick(); t.a.onLocalChange(); t.flush();
  assert.deepEqual(t.hostB.urls(), ["https://one.test/next"]);
});

test("concurrent navigations of the same tab converge on the later writer", () => {
  const t = setup();
  t.hostA.openTab("https://start.test/", "S");
  t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
  t.hostA.navigateTab(t.hostA.tabs[0].tabId, "https://from-a.test/"); t.tick(1); t.a.onLocalChange();
  t.hostB.navigateTab(t.hostB.tabs[0].tabId, "https://from-b.test/"); t.tick(5); t.b.onLocalChange();
  t.flush();
  assert.deepEqual(t.hostA.urls(), ["https://from-b.test/"]);
  assert.deepEqual(t.hostB.urls(), ["https://from-b.test/"]);
});

test("a page still loading a peer's URL is not reported back as a navigation", () => {
  const t = setup();
  t.hostA.openTab("https://start.test/", "S");
  t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
  // B's WebView reports the old URL while loading the new one: B must not echo it back.
  const originalNavigate = t.hostB.navigateTab.bind(t.hostB);
  t.hostB.navigateTab = (tabId: number) => { t.hostB.tabs.find((x) => x.tabId === tabId)!.loading = true; void originalNavigate; };
  t.hostA.navigateTab(t.hostA.tabs[0].tabId, "https://new.test/"); t.tick(); t.a.onLocalChange(); t.flush();
  assert.deepEqual(t.hostA.urls(), ["https://new.test/"]);
  assert.deepEqual(t.hostB.urls(), ["https://start.test/"]); // still old, loading
  t.hostB.tabs[0].url = "https://new.test/"; t.hostB.tabs[0].loading = false; t.tick(); t.b.onLocalChange(); t.flush();
  assert.deepEqual(t.hostA.urls(), ["https://new.test/"]);
});

test("a redirect result is propagated once the load finished", () => {
  const t = setup();
  t.hostA.openTab("https://start.test/", "S");
  t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
  t.hostB.navigateTab = (tabId: number) => { const tab = t.hostB.tabs.find((x) => x.tabId === tabId)!; tab.loading = true; };
  t.hostA.navigateTab(t.hostA.tabs[0].tabId, "https://short.test/"); t.tick(); t.a.onLocalChange(); t.flush();
  t.hostB.tabs[0].url = "https://final.test/"; t.hostB.tabs[0].loading = false; t.tick(); t.b.onLocalChange(); t.flush();
  assert.deepEqual(t.hostA.urls(), ["https://final.test/"]);
});

test("follow mode: leader's active tab and scroll are applied on the follower", async () => {
  const t = setup();
  t.hostA.openTab("https://one.test/", "One"); t.hostA.openTab("https://two.test/", "Two");
  t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
  t.b.setFollowing(true); t.flush();
  assert.equal(t.a.followedByPeer, true);
  t.hostA.active = t.hostA.tabs[1].tabId; t.hostA.scroll.set(t.hostA.tabs[1].tabId, 0.5);
  await t.a.pollView(); t.flush();
  assert.equal(t.hostB.active, t.hostB.tabs[1].tabId);
  assert.equal(t.hostB.scroll.get(t.hostB.tabs[1].tabId), 0.5);
  // Unchanged position: nothing is sent again.
  await t.a.pollView();
  assert.equal(t.toB.length, 0);
});

test("a stopped session ignores everything", () => {
  const t = setup();
  t.hostA.openTab("https://one.test/", "One");
  t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
  t.b.stop();
  t.hostA.openTab("https://two.test/", "Two"); t.a.onLocalChange(); t.flush();
  assert.deepEqual(t.hostB.urls(), ["https://one.test/"]);
});

test("random concurrent edits converge to identical tab lists", () => {
  let seed = 12345;
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let round = 0; round < 40; round += 1) {
    const t = setup();
    t.hostA.openTab("https://seed.test/0", "s"); t.hostA.openTab("https://seed.test/1", "s");
    t.a.startAsInviter(); t.b.startAsAcceptor(); t.flush();
    for (let step = 0; step < 25; step += 1) {
      const side = rand(2) === 0 ? { host: t.hostA, session: t.a } : { host: t.hostB, session: t.b };
      const op = rand(5);
      const tabs = side.host.tabs;
      if (op === 0 || tabs.length === 0) side.host.openTab(`https://n.test/${round}-${step}`, "n");
      else if (op === 1) side.host.navigateTab(tabs[rand(tabs.length)].tabId, `https://nav.test/${round}-${step}`);
      else if (op === 2 && tabs.length > 1) side.host.closeTab(tabs[rand(tabs.length)].tabId);
      else if (op === 3 && tabs.length > 1) { const [moved] = tabs.splice(rand(tabs.length), 1); tabs.splice(rand(tabs.length + 1), 0, moved); }
      t.tick(rand(3));
      side.session.onLocalChange();
      if (rand(3) === 0) t.flush(); // sometimes let messages cross, sometimes keep them concurrent
    }
    t.flush(); t.tick(); t.flush();
    assert.deepEqual(t.hostA.urls(), t.hostB.urls(), `round ${round}`);
  }
});
