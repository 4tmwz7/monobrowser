import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  buildTabSummaries, classifyPairError, formatCountdown, formFieldLabels, groupRemoteTabs, hostOf, isShareableTab, mergeOrderIntoSlots,
  selectShareableTabs, sharedWorkspaceName,
} from "./handoff-tabs.js";

const tab = (id: number, url = "https://example.com/", extra: Record<string, unknown> = {}) =>
  ({ id, url, title: `T${id}`, isPrivate: false, internalKind: undefined as string | undefined, workspaceId: "main", ...extra });

test("private, internal and non-http tabs are never shareable", () => {
  assert.equal(isShareableTab(tab(1)), true);
  assert.equal(isShareableTab(tab(1, "http://localhost:3000/")), true);
  assert.equal(isShareableTab(tab(1, "https://example.com/", { isPrivate: true })), false);
  assert.equal(isShareableTab(tab(1, "https://example.com/", { internalKind: "settings" })), false);
  for (const url of ["monobrowser://new-tab", "about:blank", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "chrome://gpu", ""]) {
    assert.equal(isShareableTab(tab(1, url)), false, url);
  }
});

test("selectShareableTabs keeps the order and drops the rest", () => {
  const list = [tab(1), tab(2, "https://a.test/", { isPrivate: true }), tab(3, "monobrowser://new-tab"), tab(4, "https://b.test/")];
  assert.deepEqual(selectShareableTabs(list).map((entry) => entry.id), [1, 4]);
});

test("mergeOrderIntoSlots permutes the wanted tabs among their own slots", () => {
  // Tabs 2, 4, 6 are the shared ones; 1, 3, 5 belong to something else and must not move.
  assert.deepEqual(mergeOrderIntoSlots([1, 2, 3, 4, 5, 6], [6, 2, 4]), [1, 6, 3, 2, 5, 4]);
  assert.deepEqual(mergeOrderIntoSlots([1, 2, 3], [3, 2, 1]), [3, 2, 1]);
  assert.deepEqual(mergeOrderIntoSlots([1, 2, 3], [1, 2, 3]), [1, 2, 3]);
});

test("mergeOrderIntoSlots ignores unknown and repeated ids and keeps unnamed tabs in place", () => {
  assert.deepEqual(mergeOrderIntoSlots([1, 2, 3, 4], [4, 99, 4, 2]), [1, 4, 3, 2]);
  assert.deepEqual(mergeOrderIntoSlots([1, 2, 3], []), [1, 2, 3]);
  const result = mergeOrderIntoSlots([5, 6, 7, 8], [8, 5]);
  assert.deepEqual([...result].sort(), [5, 6, 7, 8]);
});

test("buildTabSummaries lists only shareable tabs with the space name and the active flag", () => {
  const list = [tab(1), tab(2, "https://p.test/", { isPrivate: true }), tab(3, "https://c.test/", { workspaceId: "w2" })];
  const summaries = buildTabSummaries(list, (id) => (id === "w2" ? "Work" : "Main"), 3);
  assert.deepEqual(summaries, [
    { tid: "1", url: "https://example.com/", title: "T1", ws: "Main", active: false },
    { tid: "3", url: "https://c.test/", title: "T3", ws: "Work", active: true },
  ]);
});

test("groupRemoteTabs groups by space in first-seen order", () => {
  const entries = [
    { tid: "1", url: "https://a/", title: "a", ws: "Main", active: false },
    { tid: "2", url: "https://b/", title: "b", ws: "Work", active: false },
    { tid: "3", url: "https://c/", title: "c", ws: "Main", active: true },
  ];
  const groups = groupRemoteTabs(entries);
  assert.deepEqual(groups.map((group) => [group.ws, group.tabs.map((entry) => entry.tid)]), [["Main", ["1", "3"]], ["Work", ["2"]]]);
});

test("form field labels show names and never values", () => {
  const forms = [
    { i: 0, id: null, name: "email", type: "email", value: "secret@example.com" },
    { i: 1, id: "city", name: null, type: "text", value: "Warsaw" },
    { i: 2, id: null, name: null, type: "textarea", value: "private note" },
    { i: 3, id: null, name: "email", type: "email", value: "dup" },
  ];
  const { labels, more } = formFieldLabels(forms);
  assert.deepEqual(labels, ["email", "city", "#3 (textarea)"]);
  assert.equal(more, 0);
  assert.ok(!JSON.stringify(labels).includes("secret"));
  const many = Array.from({ length: 12 }, (_, index) => ({ i: index, id: `f${index}`, name: null, type: "text" }));
  const limited = formFieldLabels(many, 5);
  assert.equal(limited.labels.length, 5);
  assert.equal(limited.more, 7);
});

test("pairing errors are classified from the manager's messages", () => {
  assert.equal(classifyPairError("bad pairing code"), "badCode");
  assert.equal(classifyPairError("no device is showing a pairing code"), "notFound");
  assert.equal(classifyPairError("pairing was declined"), "declined");
  assert.equal(classifyPairError("pairing timed out"), "timeout");
  assert.equal(classifyPairError("handoff is not enabled"), "disabled");
  assert.equal(classifyPairError("connect ECONNREFUSED 10.0.0.1:1"), "unreachable");
  assert.equal(classifyPairError("no reachable address"), "unreachable");
  assert.equal(classifyPairError("something else"), "generic");
});

test("the shared space name fits the space-name limit and mentions the device", () => {
  assert.equal(sharedWorkspaceName("Praca", "Telefon"), "Praca · Telefon");
  const long = sharedWorkspaceName("x".repeat(80), "y".repeat(80));
  assert.ok(long.length <= 40);
  assert.ok(long.includes(" · "));
  assert.equal(sharedWorkspaceName("", "Tel"), "Space · Tel");
});

test("hostOf and formatCountdown", () => {
  assert.equal(hostOf("https://example.com:8080/a?b"), "example.com:8080");
  assert.equal(hostOf("not a url"), "not a url");
  assert.equal(formatCountdown(300_000), "5:00");
  assert.equal(formatCountdown(61_001), "1:02");
  assert.equal(formatCountdown(-5), "0:00");
});
