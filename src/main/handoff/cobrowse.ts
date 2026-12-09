// Co-browsing shared tab list: a small state-based CRDT (last-writer-wins registers per tab). Pure and
// deterministic; the Kotlin twin is handoff/CobrowseState.kt and both pass the merge vectors in docs/handoff-test-vectors.json.
//
// A shared tab is a TabRecord with three independent registers, each carrying a stamp {ts, by}:
//   nav  (url + title), pos (fractional order key), del (tombstone, only ever false -> true).
// Stamps are compared by ts, then by device id, so every device picks the same winner (convergence).
import type { Stamp, TabRecord } from "./protocol.js";

export const compareStamp = (a: Stamp, b: Stamp): number => (a.ts !== b.ts ? (a.ts < b.ts ? -1 : 1) : a.by === b.by ? 0 : a.by < b.by ? -1 : 1);

/** Per-register max. Pure; `a` wins exact ties (identical stamps carry identical values by construction). */
export const mergeRecords = (a: TabRecord, b: TabRecord): TabRecord => {
  const nav = compareStamp(b.nav, a.nav) > 0 ? b : a;
  const pos = compareStamp(b.posStamp, a.posStamp) > 0 ? b : a;
  const del = compareStamp(b.delStamp, a.delStamp) > 0 ? b : a;
  return { gid: a.gid, url: nav.url, title: nav.title, nav: nav.nav, pos: pos.pos, posStamp: pos.posStamp, del: del.del, delStamp: del.delStamp };
};

export const sameRecord = (a: TabRecord, b: TabRecord): boolean =>
  a.url === b.url && a.title === b.title && a.pos === b.pos && a.del === b.del
  && compareStamp(a.nav, b.nav) === 0 && compareStamp(a.posStamp, b.posStamp) === 0 && compareStamp(a.delStamp, b.delStamp) === 0;

export type RemoteChange =
  | { kind: "open"; record: TabRecord }
  | { kind: "navigate"; record: TabRecord }
  | { kind: "retitle"; record: TabRecord }
  | { kind: "close"; record: TabRecord }
  | { kind: "reorder" };

const GAP_LIMIT = 1e-9;

export class CobrowseState {
  private readonly records = new Map<string, TabRecord>();
  private last = 0;

  constructor(private readonly deviceId: string, private readonly now: () => number = Date.now, private readonly newGid: () => string = () => "") {}

  private tick(): Stamp {
    this.last = Math.max(this.now(), this.last + 1);
    return { ts: this.last, by: this.deviceId };
  }

  private observe(stamp: Stamp): void {
    if (stamp.ts > this.last) this.last = stamp.ts;
  }

  get(gid: string): TabRecord | undefined {
    return this.records.get(gid);
  }

  /** Live (not deleted) tabs in display order. */
  ordered(): TabRecord[] {
    return [...this.records.values()].filter((record) => !record.del).sort((x, y) => x.pos - y.pos || (x.gid < y.gid ? -1 : 1));
  }

  /** Every record including tombstones (sent as the full state on connect). */
  snapshot(): TabRecord[] {
    return [...this.records.values()];
  }

  /** Merges peer records and reports what changed, so the host can open/navigate/close/reorder real tabs. */
  applyRemote(incoming: readonly TabRecord[]): RemoteChange[] {
    const changes: RemoteChange[] = [];
    let reordered = false;
    for (const remote of incoming) {
      this.observe(remote.nav);
      this.observe(remote.posStamp);
      this.observe(remote.delStamp);
      const before = this.records.get(remote.gid);
      if (!before) {
        this.records.set(remote.gid, { ...remote });
        if (!remote.del) changes.push({ kind: "open", record: { ...remote } });
        continue;
      }
      const after = mergeRecords(before, remote);
      if (sameRecord(before, after)) continue;
      this.records.set(remote.gid, after);
      if (after.del && !before.del) {
        changes.push({ kind: "close", record: after });
        continue;
      }
      if (after.del) continue;
      if (after.url !== before.url) changes.push({ kind: "navigate", record: after });
      else if (after.title !== before.title) changes.push({ kind: "retitle", record: after });
      if (after.pos !== before.pos) reordered = true;
    }
    if (reordered) changes.push({ kind: "reorder" });
    return changes;
  }

  localOpen(url: string, title: string, gid: string = this.newGid()): TabRecord {
    const stamp = this.tick();
    const live = this.ordered();
    const pos = live.length === 0 ? 1 : live[live.length - 1].pos + 1;
    const record: TabRecord = { gid, url, title, nav: stamp, pos, posStamp: stamp, del: false, delStamp: stamp };
    this.records.set(gid, record);
    return { ...record };
  }

  /** Returns the record to broadcast, or null when nothing changed. */
  localNavigate(gid: string, url: string, title: string): TabRecord | null {
    const record = this.records.get(gid);
    if (!record || record.del || (record.url === url && record.title === title)) return null;
    const updated = { ...record, url, title, nav: this.tick() };
    this.records.set(gid, updated);
    return { ...updated };
  }

  localClose(gid: string): TabRecord | null {
    const record = this.records.get(gid);
    if (!record || record.del) return null;
    const updated = { ...record, del: true, delStamp: this.tick() };
    this.records.set(gid, updated);
    return { ...updated };
  }

  /** Moves a live tab to `toIndex` of the live order. Returns every record that changed (several when positions get renumbered). */
  localMove(gid: string, toIndex: number): TabRecord[] {
    const live = this.ordered();
    const from = live.findIndex((record) => record.gid === gid);
    if (from < 0) return [];
    const others = live.filter((record) => record.gid !== gid);
    const index = Math.max(0, Math.min(others.length, toIndex));
    if (index === from) return [];
    const before = others[index - 1]?.pos;
    const after = others[index]?.pos;
    let pos: number;
    if (before === undefined) pos = after === undefined ? 1 : after - 1;
    else if (after === undefined) pos = before + 1;
    else pos = (before + after) / 2;
    const tooTight = before !== undefined && after !== undefined && after - before < GAP_LIMIT * 4;
    if (!tooTight) {
      const updated = { ...this.records.get(gid)!, pos, posStamp: this.tick() };
      this.records.set(gid, updated);
      return [{ ...updated }];
    }
    // Positions are too close for a midpoint: renumber the whole list with fresh stamps.
    const reordered = [...others.slice(0, index), live[from], ...others.slice(index)];
    const out: TabRecord[] = [];
    reordered.forEach((record, i) => {
      const next = i + 1;
      if (record.pos === next && record.gid !== gid) return;
      const updated = { ...record, pos: next, posStamp: this.tick() };
      this.records.set(record.gid, updated);
      out.push({ ...updated });
    });
    return out;
  }
}
