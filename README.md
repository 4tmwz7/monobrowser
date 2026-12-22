# MonoBrowser

MonoBrowser is a small desktop browser for Windows and Linux, built with Electron, TypeScript, and esbuild. The latest stable release is [v0.8.0](https://github.com/4tmwz7/monobrowser/releases/tag/v0.8.0).

## Download

- [Windows x64 installer](https://github.com/4tmwz7/monobrowser/releases/download/v0.8.0/MonoBrowser-Setup-0.8.0.exe)
- [Linux x64 AppImage](https://github.com/4tmwz7/monobrowser/releases/download/v0.8.0/MonoBrowser-0.8.0-x86_64.AppImage)

## System requirements

MonoBrowser is built on Electron 45 (Chromium 156) and ships 64-bit builds only.

| | Minimum | Recommended |
| --- | --- | --- |
| Windows | Windows 10 x64 | Windows 11 x64 |
| Linux | 64-bit distribution with a recent glibc (e.g. Ubuntu 22.04 LTS+, Debian 12+, Fedora 40+), X11 or Wayland, `libfuse2` for the AppImage | Current release of a mainstream distribution, Wayland or X11 |
| RAM | 2 GB | 4 GB or more for heavier tab use |
| Disk space | ~400 MB after install (~110–130 MB download) | SSD |
| GPU | Any GPU with OpenGL 2.1+ support, or the built-in software rendering fallback | Hardware-accelerated GPU |

Notes:

- 32-bit Windows (ia32) and Linux ARM (armv7l) builds are not provided; Electron 45 publishes 64-bit binaries only.
- macOS is not supported and no macOS builds are published.
- On Wayland sessions the app runs as a native Wayland client; XWayland can be forced with `--ozone-platform=x11`.
- If the AppImage fails to start because FUSE is missing, run it with `--appimage-extract-and-run`.

## Startup and performance

- The window and the first tab load at the same time; extensions and the built-in ad blocker start after the window is shown when nothing needs them earlier.
- Find (`Ctrl+F`), the command palette (`Ctrl+K`) and notes (`Ctrl+Shift+M`) are kept ready after their first use, so they open instantly.
- Tab, loading-bar and compact-mode animations use GPU-friendly transforms only; animations can be reduced or turned off in settings.
- **Background mode** (off by default, Settings → Browsing → On startup → "Keep running in the background after closing the window"): closing the window only hides it, so launching MonoBrowser again shows it almost instantly. Quit completely with `Ctrl+Q`.
- On Linux, the extracted `tar.gz` build (`npm run dist:linux:tar`) starts faster than the AppImage, which has to mount itself on every launch.

## Extensions

- Install Chrome extensions straight from the Chrome Web Store ("Add to MonoBrowser"); installed extensions update automatically.
- Manage them on `monobrowser://extensions` (also in the menu, Settings → Browsing and the command palette): enable, disable, remove, open options, allow in private mode, or load unpacked extensions.
- Extensions that need APIs MonoBrowser doesn't support are marked "Limited compatibility"; keyboard shortcuts defined by extensions are not supported yet.
- When a working content blocker extension (uBlock Origin Lite, AdGuard, …) is installed, the built-in ad blocker steps aside until the extension is disabled or removed.

## Address bar, privacy and content blocking

- **Address bar suggestions:** typing shows matching bookmarks, history, open tabs ("Switch to tab"), and search shortcuts (`w`, `yt`, `g`, `ddg`, `gh`, `maps`, `a`, `tr`, plus `!bang` at the start or end). Custom shortcuts can be edited in Settings.
- **Tracking parameter stripping & HTTPS-only mode:** strips common tracking query parameters on navigation and optionally upgrades `http://` navigations to `https://` with an explicit per-host "Continue with HTTP" fallback (local/LAN hosts are left untouched).
- **Per-site permissions & "This site" panel:** camera/microphone, location, notifications, clipboard-read and idle-detection decisions are remembered per origin and can be changed any time from the "This site" panel or Settings.
- **Custom filters & element picker:** add custom filter list URLs or user rules in Settings, and hide annoying page elements directly with the visual element picker (command palette or "This site" panel).

## Bookmarks, reading, notes and sync

- **Bookmark folders & manager:** organize bookmarks in nested folders on `monobrowser://bookmarks` and in the navigation menu; import/export HTML (Netscape format) or JSON.
- **Reader view & reading list:** switch articles into a distraction-free reader view or save pages to `monobrowser://reading-list` for offline reading.
- **Highlights & Markdown notebook:** highlight text on web pages from the context menu (restored on reload and saved as quoted notes) and manage Markdown notes with `#tags` in the side panel or on `monobrowser://notes`.
- **File-based sync:** keep bookmarks, reading list and notes in sync across devices (including [MonoBrowser for Android](https://github.com/4tmwz7/monobrowser-mobile)) through a single `monobrowser-sync.json` file in any synced folder. Format and merge rules: [`docs/sync-format.md`](docs/sync-format.md).
- **Tabs, previews and archive:** drag tabs to reorder them; hover a tab to preview its title and thumbnail; archive idle or selected tabs to `monobrowser://archive` and reopen them later.
- The vertical tab sidebar can sit on the left or right edge of the window (Settings → Browsing → Tab bar side).
- "Never sleep this tab" in the tab menu excludes a tab from automatic sleeping and the RAM limiter.
- Links opened with a middle click open in a background tab.
- Inactive background tabs are put to sleep to free memory. In Settings → Browsing choose the idle time (never, 5 min … 4 h) and a list of sites that never sleep (a site covers its subdomains); the tab menu also has "Never sleep this site".

## Devices: send tabs and share a space

Optional, off by default (Settings → Devices). It lets you hand a tab over to another MonoBrowser device you own (for example the Android app) and mirror a space live.

- **Local network only (LAN).** There is no relay server and no account. Devices find each other with mDNS (`_monobrowser._tcp`, advertised only while the feature is on) and talk over a direct TCP connection.
- **Enable:** Settings → Devices → "Enable transfer between devices". While it is off, the browser neither listens nor announces anything on the network.
- **Pair:** on one device choose "Pair a device" (menu → Devices, the command palette or Settings → Devices). It shows a QR code and a code like `ABCD-EFGH-JKMN` valid for 5 minutes. On the other device scan the QR code, or type the code / paste the text of the QR code. Both screens show a 6-digit verification code; the device that shows the QR code must approve the pairing.
- **Send a tab:** tab menu or page menu → "Send tab to: <device>", menu → Devices, or the command palette. The receiver is asked before the tab opens (always as a normal, non-private tab in its current space) and scroll position, media time and visible form values are restored after loading. If the page has filled-in form fields you are asked first (field names are listed, never values) and can send "With fields", "Without fields" or cancel. Password, payment and one-time-code fields are never captured.
- **Continue from another device:** menu → Devices → "Continue from" lists the tabs open on the other device (grouped by space); a tab pulled this way is sent without form values.
- **Share a space live:** menu → Devices → "Share space live with". The other device is asked, then gets a new space "<space> · <device>" whose tabs mirror yours in both directions (open, close, navigate, reorder). "Follow" makes your window follow the other device's active tab and scroll position. While active, the toolbar shows "Shared space with <device>" with Follow and Stop buttons (in compact mode it is part of the revealed toolbar). Only one shared space at a time; either side can stop it, and losing the connection ends it.
- **What never leaves the device:** private tabs, MonoBrowser internal pages and anything that is not `http(s)`.

Protocol specification, message types and test vectors: [`docs/handoff-protocol.md`](docs/handoff-protocol.md), `docs/handoff-test-vectors.json` (`npm test` checks the implementation against the vectors; the Android repository runs the real TypeScript channel in its JVM tests).

### Security model

- Every device has a long-term X25519 key pair; the device id is the first 16 bytes of SHA-256 of its public key.
- Sessions use the Noise protocol (`Noise_XX_25519_AESGCM_SHA256`, and `XXpsk3` while pairing with the one-time code) with AES-256-GCM transport encryption; nothing reaches the application layer before the handshake authenticated the paired key. Unknown devices are dropped; pairing needs the one-time code (3 failed attempts close the pairing window) and the user's approval.
- Everything received from a peer is treated as untrusted: messages are strictly validated and only `http(s)` URLs are opened.
- The private key is stored in `userData/handoff/identity.json`, encrypted with Electron `safeStorage` (OS keyring) when available. Without a keyring (for example a bare Linux session) it is stored in plain text with file mode `0600`. Paired devices are in `userData/handoff/devices.json`, settings in `handoff-settings.json`. Forgetting a device removes its key; deleting `handoff/` resets the identity.
- The listener (random TCP port, remembered between runs) and the mDNS advertisement exist only while the feature is enabled.

### Dependencies added for this feature

| Package | License |
| --- | --- |
| `bonjour-service` (mDNS discovery) | MIT |
| `multicast-dns`, `dns-packet`, `thunky`, `fast-deep-equal`, `@leichtgewicht/ip-codec` (dependencies of `bonjour-service`) | MIT |
| `qrcode-generator` (pairing QR code) | MIT |

See `THIRD-PARTY-NOTICES.md` for the copyright notices.

## Security notes

- Windows installers are not code-signed, so SmartScreen may show a warning on first run.
- The Linux AppImage is not signed; verify downloads against the checksums in `latest-linux.yml`.
- Camera, microphone, location, notifications, clipboard-read, and idle-detection requests from sites are blocked unless you allow them; decisions are saved per origin and can be changed in the "This site" panel or Settings.
- Only one MonoBrowser instance runs at a time; launching it again focuses the existing window (or shows it again in background mode).

## Keyboard shortcuts

- `Ctrl+T` - open new tab
- `Ctrl+Shift+T` - reopen the last closed tab
- `Ctrl+Shift+N` - open a private tab (in-memory session, no history; cleared when the last private tab closes)
- `Ctrl+W` - close current tab
- `Ctrl+R` or `F5` - reload current tab
- `Ctrl+Shift+R` or `Shift+F5` - hard reload (bypass cache)
- `Ctrl+L` - focus and select the address bar
- `Ctrl+K` - open the command palette
- `Ctrl+D` - add or remove the current bookmark
- `Ctrl+F` - find text on the current page
- `Ctrl+P` / `Ctrl+S` / `Ctrl+U` - print, save page, view source
- `Ctrl+Shift+M` - toggle notes
- `Ctrl+Shift+C` - toggle compact mode
- `F12` or `Ctrl+Shift+I` - toggle DevTools for the current page
- `Ctrl+Tab` / `Ctrl+Shift+Tab` - switch between tabs
- `Ctrl+PageDown` / `Ctrl+PageUp` - switch between tabs
- `Ctrl+1`…`Ctrl+9` - select a tab (`9` selects the last tab)
- `Ctrl+Alt+1`…`Ctrl+Alt+9`, `Ctrl+Alt+PageUp` / `Ctrl+Alt+PageDown` - switch spaces
- `Alt+Left` / `Alt+Right` - navigate back or forward
- `Ctrl++` / `Ctrl+-` / `Ctrl+0` - control page zoom
- `F11` - toggle full screen
- `Ctrl+Q` - quit MonoBrowser (also when background mode is on)

## License

MIT
