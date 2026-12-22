# MonoBrowser sync file

One JSON file (default name `monobrowser-sync.json`) in any folder the user's cloud keeps in step. UTF-8, at most 50 MB
on desktop, **not encrypted**. Test cases: `sync-test-vectors.json` (`node scripts/gen-sync-vectors.mjs`).

## Envelope

```json
{"format":"monobrowser-sync","version":1,"updatedAt":0,"updatedBy":"device",
 "collections":{"bookmarks":{"<key>":{"v":"<value>","t":0}}}}
```

- A blank file is an empty sync. Missing fields take defaults; unknown fields are ignored; another `format` or a wrong
  type means "not a sync file": it is reported and never overwritten.
- `v: null` is a deletion (tombstone). `t` is the time of the last change in epoch ms.
- A writer keeps every collection it does not know.
- While writing, a device keeps its own copy of the text. If the file is later found blank or unreadable, the copy is used.

## Collections

| name | key | value |
| --- | --- | --- |
| `bookmarks` | `f\u001E<path>` (folder), `b\u001E<path>\u001F\u001F<url>` (bookmark) | `""` / title |
| `pinned` | URL (mobile only) | title |
| `reading` | first 12 bytes of sha256(trimmed URL), hex | stored article JSON |
| `notes` | note id | note text |

`<path>` is the folder names from the top level joined with `\u001F` (empty for the top level). Ids are local and never
synced, so renaming or moving is a delete plus an add. A folder a bookmark lives in is created even without its own key.
Folders sharing a name and parent share a key and become one.

## Merge (per collection)

`base` is the state agreed at the last sync (kept on the device), `local` the device now, `remote` the file. Keys are
visited in the order of local, then remote, then base. For each key:

1. local equals the file's `v` (both may be absent/null): keep the file's entry.
2. deleted here, and the file's value differs from base: the edit wins.
3. local differs from base: it goes out with `t = now` (a deletion as a tombstone). For notes, when the file's value
   also differs from base, it is kept under a conflict id made from its text, unless that key already exists.
4. the file knows the key: the file wins.
5. otherwise (new or reset file): keep it and write it back with `t = now`.

Tombstones older than 365 days are dropped. When a sync would delete at least 10 keys that are at least half of the
base, nothing is written and the user chooses: delete, or restore from the file. Data lost to a damaged local file is
removed from base first, so it comes back instead of being deleted.

After merging, only what changed between what was read and the result is applied; a key edited meanwhile keeps the edit
and its old base. A file that changed while merging is read again (up to 3 attempts).
