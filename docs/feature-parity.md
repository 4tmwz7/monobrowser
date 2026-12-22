# Mobile ↔ PC feature parity

Tracks features from `monobrowser-mobile` and their status on desktop (`monobrowser`). Every new mobile feature gets an entry: **yes**, **later**, or **no** (mobile-only).

| Feature | PC status | Notes |
| --- | --- | --- |
| Address bar suggestions & "Switch to tab" | yes | `src/main/address-suggest.ts`, `src/main/suggest-runtime.ts`, `src/renderer/suggest.ts` |
| Search shortcuts & `!bangs` | yes | `src/main/search-shortcuts.ts`, Settings card |
| Tracking parameter stripping | yes | `src/main/tracking-params.ts`, `src/main/privacy-runtime.ts` |
| HTTPS-only mode with HTTP fallback | yes | `src/main/https-only.ts`, `src/main/error-pages.ts` |
| Persistent per-site permissions & "This site" panel | yes | `src/main/site-permissions.ts`, `src/main/site-panel.ts` |
| Bookmark folders & manager (`monobrowser://bookmarks`) | yes | `src/main/bookmark-store.ts`, `src/main/bookmarks-page.ts`, `src/main/bookmarks-menu.ts` |
| File-based sync (`monobrowser-sync.json`) | yes | `src/main/sync-merge.ts`, `src/main/sync-runtime.ts`, `docs/sync-format.md`, `docs/sync-test-vectors.json` |
| Reader view & reading list (`monobrowser://reading-list`) | yes | `src/main/reader-article.ts`, `src/main/reader-script.ts`, `src/main/reading-list.ts` |
| Page highlights & Markdown notes with tags (`monobrowser://notes`) | yes | `src/main/highlights-runtime.ts`, `src/main/notes-store.ts`, `src/main/notes-page.ts` |
| Custom adblock lists, user rules & element picker | yes | `src/main/custom-filters.ts`, `src/main/element-rules.ts`, `src/main/picker-runtime.ts` |
| Tab archive (`monobrowser://archive`) | yes | `src/main/tab-archive.ts`, `src/main/archive-runtime.ts`, `src/main/archive-page.ts` |
| Tab hover previews | yes | `src/main/previews-runtime.ts`, `src/renderer/tab-hover.ts`, `src/renderer/tab-preview.ts` |
| Device handoff & live space sharing | yes | `docs/handoff-protocol.md`, `docs/handoff-test-vectors.json` |
| Gemini Nano on-device summaries | no | Android-only API |
| Home screen widgets & bar gestures | no | Mobile-only UI |
| Data saver & page cost meter | no | Mobile metered-network feature |
| Per-site identities / containers | later | Revisit if desktop demand appears |
