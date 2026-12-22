// Writes docs/sync-test-vectors.json: node scripts/gen-sync-vectors.mjs
// Every expected value below is written by hand from the Kotlin rules (SyncMerge.kt, BookmarkSync.kt); nothing here runs
// an implementation. Ordered data is arrays: collections [[key, value]], file entries [[key, value|null, t]].
import { writeFileSync } from "node:fs";

const NOW = 1_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const F = "f\u001e";
const B = "b\u001e";
const S = "\u001f";

const merge = [];
const add = (name, { base = [], local = [], remote = [], now = NOW, conflictKey = false }, out, outRemote, localChanged, remoteChanged, deletions = 0) =>
  merge.push({ name, now, conflictKey, base, local, remote, expected: { local: out, remote: outRemote, localChanged, remoteChanged, deletions } });

add("first sync unites both sides", { local: [["a", "A"], ["both", "local"]], remote: [["b", "B", 100], ["both", "remote", 100]] },
  [["a", "A"], ["both", "local"], ["b", "B"]], [["a", "A", NOW], ["both", "local", NOW], ["b", "B", 100]], true, true);
add("remote changes come in", { base: [["a", "A"], ["b", "B"]], local: [["a", "A"], ["b", "B"]], remote: [["a", "A2", 200], ["b", null, 200], ["c", "C", 100]] },
  [["a", "A2"], ["c", "C"]], [["a", "A2", 200], ["b", null, 200], ["c", "C", 100]], true, false);
add("local changes go out", { base: [["a", "A"], ["b", "B"]], local: [["a", "A edited"], ["c", "C"]], remote: [["a", "A", 100], ["b", "B", 100]] },
  [["a", "A edited"], ["c", "C"]], [["a", "A edited", NOW], ["c", "C", NOW], ["b", null, NOW]], false, true, 1);
add("deleted here stays deleted although the file has it", { base: [["x", "X"]], remote: [["x", "X", 100]] },
  [], [["x", null, NOW]], false, true, 1);
add("a reset file gets everything back", { base: [["a", "A"]], local: [["a", "A"]] },
  [["a", "A"]], [["a", "A", NOW]], false, true);
add("old tombstones expire", { now: 730 * DAY, remote: [["old", null, 0], ["new", null, 730 * DAY - 1000]] },
  [], [["new", null, 730 * DAY - 1000]], false, true);
add("a tombstone exactly 365 days old is kept", { now: 400 * DAY, remote: [["edge", null, 35 * DAY]] },
  [], [["edge", null, 35 * DAY]], false, false);
add("nothing to do", { base: [["a", "A"]], local: [["a", "A"]], remote: [["a", "A", 100]] },
  [["a", "A"]], [["a", "A", 100]], false, false);
add("the same edit on both sides is no conflict", { conflictKey: true, base: [["n", "old"]], local: [["n", "new"]], remote: [["n", "new", 100]] },
  [["n", "new"]], [["n", "new", 100]], false, false);
add("an edit elsewhere beats a deletion here", { base: [["n", "old"]], remote: [["n", "edited", 100]] },
  [["n", "edited"]], [["n", "edited", 100]], true, false);
add("edited on two devices: the other text is kept as a copy", { conflictKey: true, base: [["n", "old"]], local: [["n", "mine"]], remote: [["n", "theirs", 100]] },
  [["n", "mine"], ["copy-theirs", "theirs"]], [["n", "mine", NOW], ["copy-theirs", "theirs", NOW]], true, true);
add("no second copy when the copy key is already known", { conflictKey: true, base: [["n", "old"]], local: [["n", "mine"], ["copy-theirs", "theirs"]], remote: [["n", "theirs", 100], ["copy-theirs", "theirs", 100]] },
  [["n", "mine"], ["copy-theirs", "theirs"]], [["n", "mine", NOW], ["copy-theirs", "theirs", 100]], false, true);
add("edited on two devices without a conflict key: this device wins", { base: [["n", "old"]], local: [["n", "mine"]], remote: [["n", "theirs", 100]] },
  [["n", "mine"]], [["n", "mine", NOW]], false, true);
add("added differently on two devices is a conflict too", { conflictKey: true, local: [["n", "mine"]], remote: [["n", "theirs", 100]] },
  [["n", "mine"], ["copy-theirs", "theirs"]], [["n", "mine", NOW], ["copy-theirs", "theirs", NOW]], true, true);
add("deleted on both sides", { base: [["a", "A"]], remote: [["a", null, 100]] },
  [], [["a", null, 100]], false, false);
add("an edit here beats a deletion elsewhere", { conflictKey: true, base: [["a", "A"]], local: [["a", "A2"]], remote: [["a", null, 100]] },
  [["a", "A2"]], [["a", "A2", NOW]], false, true);
add("deleted elsewhere, unchanged here", { base: [["a", "A"]], local: [["a", "A"]], remote: [["a", null, 100]] },
  [], [["a", null, 100]], true, false);
add("data lost here comes back when its base is forgotten", { remote: [["a", "A", 100]] },
  [["a", "A"]], [["a", "A", 100]], true, false);
add("deleted here and missing from the file leaves a tombstone", { base: [["a", "A"]] },
  [], [["a", null, NOW]], false, true);
add("everything empty", {}, [], [], false, false);
add("keys that are special in JavaScript", { local: [["__proto__", "P"]], remote: [["constructor", "C", 100]] },
  [["__proto__", "P"], ["constructor", "C"]], [["__proto__", "P", NOW], ["constructor", "C", 100]], true, true);
add("key order: local, then the file, then the base", { base: [["gone", "G"]], local: [["z", "Z"], ["a", "A"]], remote: [["m", "M", 1], ["a", "A", 2]] },
  [["z", "Z"], ["a", "A"], ["m", "M"]], [["z", "Z", NOW], ["a", "A", 2], ["m", "M", 1], ["gone", null, NOW]], true, true);
add("an empty value is a value (folders)", { local: [["d", ""]], remote: [["d", "", 5]] },
  [["d", ""]], [["d", "", 5]], false, false);
add("a deleted empty value is a deletion", { base: [["d", ""]], remote: [["d", "", 5]] },
  [], [["d", null, NOW]], false, true, 1);

const massDeletion = [[12, 12, true], [9, 9, false], [12, 100, false], [10, 20, true], [10, 21, false]]
  .map(([deletions, synced, expected]) => ({ deletions, synced, expected }));

const rebase = [
  {
    name: "edits made while syncing stay",
    seen: [["a", "1"], ["b", "1"], ["gone", "1"], ["same", "1"]],
    merged: [["a", "2"], ["b", "2"], ["same", "1"], ["in", "new"]],
    current: [["a", "edited"], ["b", "1"], ["gone", "1"], ["same", "edited"], ["mine", "x"]],
    expected: { values: [["a", "edited"], ["b", "2"], ["same", "edited"], ["mine", "x"], ["in", "new"]], skipped: ["a"] },
  },
  {
    name: "nothing edited: the merged values as they are",
    seen: [["a", "1"]], merged: [["b", "2"], ["a", "1"]], current: [["a", "1"]],
    expected: { values: [["b", "2"], ["a", "1"]], skipped: [] },
  },
];

const file = JSON.stringify({ format: "monobrowser-sync", version: 1, updatedAt: 5, updatedBy: "Pixel", collections: { notes: { n: { v: "text", t: 100 }, d: { v: null, t: 100 } } } });
const newer = file.replace('"Pixel"', '"PC"');
const read = (updatedBy) => ({ updatedBy, collections: [["notes", [["n", "text", 100], ["d", null, 100]]]] });
const empty = { updatedBy: "", collections: [] };
const decode = [
  { name: "a new (blank) file is an empty sync", text: "  ", unfinished: null, expected: empty },
  { name: "missing fields take their defaults", text: "{}", unfinished: null, expected: empty },
  { name: "another format", text: '{"format":"something-else"}', unfinished: null, expected: null },
  { name: "not JSON", text: "not json", unfinished: null, expected: null },
  { name: "unknown fields are ignored", text: file.replace('"version":1', '"version":1,"extra":[1]'), unfinished: null, expected: read("Pixel") },
  { name: "an emptied file is read from the unfinished copy", text: "", unfinished: file, expected: read("Pixel") },
  { name: "a cut off file is read from the unfinished copy", text: file.slice(0, file.length >> 1), unfinished: file, expected: read("Pixel") },
  { name: "another device wrote since", text: newer, unfinished: file, expected: read("PC") },
];

// Bookmarks. Ids are decimal strings (Kotlin: Long); createdAt is epoch ms.
const folder = (id, name, parentId = null) => ({ id, name, parentId });
const mark = (id, url, title, folderId = null) => ({ id, url, title, folderId, createdAt: 1 });
const tree = {
  folders: [folder("2", "Work"), folder("3", "Dev", "2")],
  bookmarks: [mark("1", "https://top.com/", "Top"), mark("4", "https://kotlinlang.org/", "Kotlin", "3"), mark("5", "https://jira.example/", "Jira", "2")],
};
const WORK = [F + "Work", ""];
const DEV = [F + "Work" + S + "Dev", ""];
const TOP = [B + S + S + "https://top.com/", "Top"];
const KOTLIN = [B + "Work" + S + "Dev" + S + S + "https://kotlinlang.org/", "Kotlin"];
const JIRA = [B + "Work" + S + S + "https://jira.example/", "Jira"];
const twins = {
  folders: [folder("1", "A"), folder("2", "A")],
  bookmarks: [mark("3", "https://one.example/", "One", "1"), mark("4", "https://two.example/", "Two", "2")],
};
const A1 = [B + "A" + S + S + "https://one.example/", "One"];
const A2 = [B + "A" + S + S + "https://two.example/", "Two"];

const toCollections = [
  { name: "tree to keys", current: tree, expected: [WORK, DEV, TOP, KOTLIN, JIRA] },
  { name: "two sibling folders of one name share a key", current: twins, expected: [[F + "A", ""], A1, A2] },
  { name: "empty", current: { folders: [], bookmarks: [] }, expected: [] },
];

// expected.folders: [path, keptId|null]; expected.bookmarks: [path, url, title, keptId|null]; null = a new local id.
// New bookmarks are stamped with now.
const top = [[], "https://top.com/", "Top", "1"];
const kotlin = [["Work", "Dev"], "https://kotlinlang.org/", "Kotlin", "4"];
const jira = [["Work"], "https://jira.example/", "Jira", "5"];
const fresh = (item) => [...item.slice(0, -1), null];
const fromCollections = [
  { name: "round trip keeps ids and order", current: tree, values: [WORK, DEV, TOP, KOTLIN, JIRA], expected: { folders: [[["Work"], "2"], [["Work", "Dev"], "3"]], bookmarks: [top, kotlin, jira] } },
  { name: "another device's tree is rebuilt", current: { folders: [], bookmarks: [] }, values: [WORK, DEV, TOP, KOTLIN, JIRA], expected: { folders: [[["Work"], null], [["Work", "Dev"], null]], bookmarks: [fresh(top), fresh(kotlin), fresh(jira)] } },
  { name: "removed bookmark and renamed title", current: tree, values: [WORK, DEV, TOP, [KOTLIN[0], "Kotlin docs"]], expected: { folders: [[["Work"], "2"], [["Work", "Dev"], "3"]], bookmarks: [top, [["Work", "Dev"], "https://kotlinlang.org/", "Kotlin docs", "4"]] } },
  { name: "a folder a bookmark lives in is created although not listed", current: { folders: [], bookmarks: [] }, values: [KOTLIN], expected: { folders: [[["Work"], null], [["Work", "Dev"], null]], bookmarks: [fresh(kotlin)] } },
  { name: "existing first in their order, new ones appended", current: tree, values: [[F + "New", ""], DEV, WORK, JIRA, [B + "New" + S + S + "https://new.example/", "N"], TOP, KOTLIN], expected: { folders: [[["Work"], "2"], [["Work", "Dev"], "3"], [["New"], null]], bookmarks: [top, kotlin, jira, [["New"], "https://new.example/", "N", null]] } },
  { name: "a removed folder takes its bookmarks", current: tree, values: [TOP], expected: { folders: [], bookmarks: [top] } },
  { name: "sibling folders of one name become one (the later id)", current: twins, values: [[F + "A", ""], A1, A2], expected: { folders: [[["A"], "2"]], bookmarks: [[["A"], "https://one.example/", "One", "3"], [["A"], "https://two.example/", "Two", "4"]] } },
];

const vectors = { version: 1, conflictKeyRule: "when conflictKey is true it returns \"copy-\" + value", merge, massDeletion, rebase, decode, bookmarks: { toCollections, fromCollections } };
writeFileSync(new URL("../docs/sync-test-vectors.json", import.meta.url), JSON.stringify(vectors, null, 1) + "\n");
