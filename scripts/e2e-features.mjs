// Testy e2e modułów funkcji (pasek adresu, prywatność, biblioteka, narzędzia strony) w odizolowanym Xvfb.
// `npm run test:e2e:features` uruchamia trzy niezależne części równolegle; jedna część: `node scripts/e2e-features.mjs <część>`.
// Te same zasady co w e2e-smoke.mjs: bez D-Bus i Wayland, bez natywnych dialogów, własny profil. Bez sieci poza 127.0.0.1.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(self), "..");
const PARTS = ["address", "library", "page"];
const part = process.argv[2];

if (!part) {
  let failed = false;
  for (const name of PARTS) {
    const code = await new Promise((resolve) => {
      const child = spawn("xvfb-run", ["-a", "-s", "-screen 0 1400x900x24", process.execPath, self, name], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("close", (exitCode) => { console.log(`== ${name}\n${out.trimEnd()}`); resolve(exitCode); });
    });
    if (code !== 0) failed = true;
  }
  process.exit(failed ? 1 : 0);
}
if (!PARTS.includes(part) || !process.env.DISPLAY) {
  console.error(`Uruchom: npm run test:e2e:features albo xvfb-run -a node scripts/e2e-features.mjs ${PARTS.join("|")}`);
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const check = (name, ok, info = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${info ? `  - ${String(info).slice(0, 300)}` : ""}`);
};
/** Waits for a truthy value; returns the last one after the timeout. */
const until = async (read, timeout = 8000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(read).catch(() => undefined);
    if (value || Date.now() > end) return value;
    await sleep(120);
  }
};

const LOREM = "This paragraph is long enough to count as part of an article, because it has quite a few words in it. ".repeat(3);
const requests = [];
const server = http.createServer((req, res) => {
  requests.push(`${req.headers.host}${req.url}`);
  const { pathname } = new URL(req.url, "http://x");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  if (pathname === "/article") {
    return res.end(`<!doctype html><title>Artykuł testowy</title><body><nav>menu</nav><div id="promo-box" class="promo">Reklama do usunięcia</div><article><h1>Nagłówek</h1><p id="first">Pierwszy akapit z ważnym zdaniem. ${LOREM}</p><p>${LOREM}</p><p>${LOREM}</p></article>`);
  }
  res.end(`<!doctype html><title>Page ${pathname}</title><body>PAGE ${pathname} <a id="dirty" href="/clicked?utm_source=mail&id=7">link</a>`);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const H = `http://127.0.0.1:${port}`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), `monobrowser-e2e-${part}-`));
const userData = path.join(work, "profile");
fs.mkdirSync(userData);
const file = (name) => path.join(userData, name);
const readJson = (name) => JSON.parse(fs.readFileSync(path.isAbsolute(name) ? name : file(name), "utf8"));
const writeJson = (target, value) => fs.writeFileSync(target, JSON.stringify(value));

const debugPort = 9340 + PARTS.indexOf(part);
const launch = () => {
  const child = spawn(path.join(root, "node_modules", "electron", "dist", "electron"), [
    root, "--no-sandbox", "--ozone-platform=x11", `--user-data-dir=${userData}`, `--remote-debugging-port=${debugPort}`,
    `--host-resolver-rules=MAP *.mono-e2e.com:80 127.0.0.1:${port},MAP *.mono-e2e.com:443 127.0.0.1:1,MAP * ~NOTFOUND,EXCLUDE 127.0.0.1`,
  ], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"],
    env: (() => { const env = { ...process.env, MB_NO_ANIM: "1", MB_SKIP_ONBOARDING: "1", DBUS_SESSION_BUS_ADDRESS: "disabled:", GTK_USE_PORTAL: "0", WAYLAND_DISPLAY: "", XDG_SESSION_TYPE: "x11" }; delete env.ELECTRON_RUN_AS_NODE; return env; })(),
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const closed = new Promise((resolve) => child.on("close", resolve));
  return { child, closed, log: () => log };
};
const targets = async () => (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
const connect = async (target) => {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("CDP")); setTimeout(() => reject(new Error("CDP timeout")), 4000); });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const data = JSON.parse(m.data); if (data.id) pending.get(data.id)?.(data); };
  const send = (method, params = {}) => new Promise((resolve) => {
    pending.set(++id, resolve);
    setTimeout(() => resolve({ error: { message: "timeout" } }), 10000).unref?.();
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expression) => {
    const reply = (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true })).result;
    if (reply?.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply?.result?.value;
  };
  const mouse = async (x, y, button = "left") => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: 1 });
  };
  const key = async (name, code) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: name, code: name, windowsVirtualKeyCode: code, ...(name === "Enter" ? { text: "\r" } : {}) });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code: name, windowsVirtualKeyCode: code });
  };
  return { ev, send, mouse, key, close: () => ws.close() };
};
/** Connects to the first target whose url (decoded) passes the test. */
const pageWhere = async (test, timeout = 8000) => {
  const target = await until(async () => (await targets()).find((t) => { try { return test(decodeURIComponent(t.url)); } catch { return test(t.url); } }), timeout);
  if (!target) throw new Error(`no target for ${test}`);
  return connect(target);
};
const menu = async (contains, timeout = 8000) => {
  const popup = await until(async () => {
    for (const target of (await targets()).filter((t) => t.url.startsWith("data:text/html") && t.url.includes("monobrowser-menu"))) {
      const c = await connect(target);
      const html = await c.ev("document.body.innerHTML");
      if (html.includes(contains)) return c;
      c.close();
    }
    return null;
  }, timeout);
  if (!popup) throw new Error(`no menu with ${contains}`);
  return { ...popup, pick: (href) => popup.ev(`(() => { const a = [...document.querySelectorAll('a')].find(a => a.getAttribute('href').startsWith('monobrowser-menu://${href}')); if (!a) return false; setTimeout(() => { location.href = a.href; }, 0); return true; })()`) };
};

let app = launch();
let shell;
const attach = async () => {
  shell = await pageWhere((url) => url.includes("index.html"), 20000);
  await until(() => shell.ev(`document.querySelectorAll('.tab-btn').length > 0`));
};
const state = async () => shell.ev(`window.browserApi.getTabsState().then((s) => JSON.parse(JSON.stringify(s)))`);
const active = async () => { const s = await state(); return s.tabs.find((t) => t.id === s.activeTabId); };
const invoke = (channel, ...args) => shell.ev(`window.browserApi.feature.invoke(${[channel, ...args].map((a) => JSON.stringify(a)).join(",")})`);
const go = (url) => shell.ev(`window.browserApi.navigate(${JSON.stringify(url)})`);
const open = async (url) => { await shell.ev(`window.browserApi.createTab(${JSON.stringify(url)})`); await until(async () => { const t = await active(); return t.url === url && !t.isLoading; }); };
const palette = (id) => shell.ev(`window.browserApi.executePaletteCommand(${JSON.stringify(id)})`);
const quit = async () => {
  app.child.kill("SIGTERM");
  return Promise.race([app.closed.then(() => true), sleep(12000).then(() => false)]);
};

const address = async () => {
  writeJson(file("bookmarks.json"), []);
  await attach();
  await open(`${H}/alpha`);
  await open(`${H}/beta`);
  const type = async (text) => {
    await shell.ev(`(() => { const i = document.getElementById('address-input') || document.querySelector('form input'); i.focus(); i.select(); })()`);
    await shell.send("Input.insertText", { text });
  };
  await type("alpha");
  const list = await pageWhere((url) => url.endsWith("suggest.html"));
  const rows = await until(() => list.ev(`[...document.querySelectorAll('.row')].map((r) => r.innerText)`).then((r) => r.length > 1 && r));
  check("podpowiedzi pokazują się pod paskiem adresu", rows?.length > 1, rows);
  check("fokus zostaje w polu adresu", await shell.ev(`document.activeElement.tagName === 'INPUT' && document.activeElement.value === 'alpha'`));
  const tabRow = (rows ?? []).findIndex((r) => r.includes("⇥"));
  check("jest wiersz „przełącz na kartę”", tabRow > 0);
  for (let i = 0; i < tabRow; i++) await shell.key("ArrowDown", 40);
  await shell.key("Enter", 13);
  if (tabRow > 0) await shell.key("ArrowDown", 40).catch(() => undefined);
  await until(async () => (await active()).url.endsWith("/alpha"), 3000);
  // ArrowDown moves from the typed text (-1) to row 0 first, so the tab row needs one more step when it was not picked.
  if (!(await active()).url.endsWith("/alpha")) { await type("alpha"); await sleep(400); for (let i = 0; i <= tabRow; i++) await shell.key("ArrowDown", 40); await shell.key("Enter", 13); }
  check("Enter na wierszu karty przełącza kartę", await until(async () => (await active()).url.endsWith("/alpha")), (await active()).url);
  const count = (await state()).tabs.length;
  check("przełączenie nie otwiera nowej karty", count === 3, count);

  await go("w kot domowy");
  check("skrót wyszukiwania „w” otwiera Wikipedię", await until(async () => /wikipedia\.org.*kot/.test((await active()).url)), (await active()).url);
  await go("kot domowy !yt");
  check("!bang na końcu działa", await until(async () => /youtube\.com.*kot/.test((await active()).url)), (await active()).url);

  await go("http://site.mono-e2e.com/p?utm_source=x&id=1");
  check("wpisany adres traci parametry śledzące", await until(() => requests.includes("site.mono-e2e.com/p?id=1")), requests.slice(-3));
  const page = await pageWhere((url) => url.includes("site.mono-e2e.com/p"));
  await page.ev(`document.getElementById('dirty').click()`);
  check("kliknięty link traci parametry śledzące", await until(() => requests.includes("site.mono-e2e.com/clicked?id=7")), requests.slice(-3));
  check("żadne żądanie nie wyszło z utm_", !requests.some((r) => r.includes("utm_")));

  await invoke("privacy:set", { httpsOnly: true });
  void go("http://plain.mono-e2e.com/x").catch(() => undefined);
  const error = await pageWhere((url) => url.startsWith("data:text/html") && url.includes("MBERR") && url.includes('id="http"'));
  check("tryb tylko HTTPS: strona błędu proponuje HTTP", true);
  check("bez zgody nic nie wyszło po HTTP", !requests.some((r) => r.startsWith("plain.")));
  await until(() => error.ev(`document.readyState === 'complete' && !!document.getElementById('http')`));
  await error.ev(`setTimeout(() => document.getElementById('http').click(), 0)`);
  check("„Kontynuuj przez HTTP” wczytuje stronę", await until(() => requests.includes("plain.mono-e2e.com/x")), requests.slice(-2));
  await open(`${H}/local`);
  check("adres lokalny nie jest zmieniany na HTTPS", (await active()).url === `${H}/local`);

  const local = await pageWhere((url) => url.endsWith("/local"));
  void local.ev(`Notification.requestPermission().then((r) => { window.answer = r; })`).catch(() => undefined);
  const prompt = await pageWhere((url) => url.endsWith("prompt.html"));
  const text = await until(() => prompt.ev(`document.body.innerText`).then((t) => /zapamiętana/.test(t) && t));
  check("monit mówi, że decyzja będzie zapamiętana", text);
  await sleep(700);
  await prompt.ev(`setTimeout(() => [...document.querySelectorAll('button')].find((b) => /zezw/i.test(b.textContent)).click(), 0)`);
  check("strona dostaje zgodę", await until(() => local.ev("window.answer").then((v) => v === "granted")));
  check("zgoda trafia na dysk", await until(() => readJson("site-permissions.json")[H]?.notifications === "allow"));
  await shell.ev(`window.browserApi.openSiteInfoMenu({ x: 300, y: 60 })`);
  const site = await menu("site-permission");
  await site.pick("site-permission?p=notifications");
  check("panel „Ta strona” zmienia zgodę na blokadę", await until(() => readJson("site-permissions.json")[H]?.notifications === "block"));
  check("panel zostaje otwarty i pokazuje nowy stan", await until(() => site.ev(`document.getElementById('site-perm-notifications').textContent`).then((t) => t === "Zablokowano")));
  await site.pick("site-zoom?d=in");
  check("powiększenie z panelu", await until(() => site.ev(`document.getElementById('site-zoom').textContent`).then((t) => t !== "100%" && t)));
};

const library = async () => {
  // Written before the app reads its profile (see the seed step at the bottom).
  await attach();
  const data = await invoke("bookmarks:get");
  check("stare zakładki przeszły do nowego formatu", data.version === 2 && data.bookmarks.some((b) => b.title === "Stara"));
  check("kopia starego pliku", fs.existsSync(file("bookmarks.v1-backup.json")));
  const notes = await invoke("notebook:list", "", null);
  check("stara notatka jest w notatniku", notes.notes.some((n) => /Dawna notatka/.test(n.title)), notes.notes.map((n) => n.title));

  const synced = await until(async () => { const d = await invoke("bookmarks:get"); return d.bookmarks.some((b) => b.title === "Z telefonu") && d; }, 12000);
  check("synchronizacja pobiera zakładkę z folderem", synced?.folders.some((f) => f.name === "Telefon"));
  const syncFile = path.join(work, "monobrowser-sync.json");
  const collections = () => readJson(syncFile).collections;
  check("lokalna zakładka trafia do pliku", await until(() => JSON.stringify(collections().bookmarks).includes("Stara")));
  check("nieznana kolekcja zostaje nietknięta", collections().pinned?.["https://pin.test/"]?.v === "Pin");
  check("notatka trafia do pliku", await until(() => JSON.stringify(collections().notes ?? {}).includes("Dawna notatka")));

  await palette("open-bookmarks");
  const page = await pageWhere((url) => url.includes("bookmarks:add-folder"));
  check("strona zakładek pokazuje folder i wpis", await until(() => page.ev(`document.body.innerText.includes('Telefon') && document.body.innerText.includes('Stara')`)));
  await shell.ev(`window.browserApi.openNavigationMenu({ x: 1300, y: 40 })`);
  const nav = await menu("bookmarks-page");
  check("menu ma foldery zakładek", await nav.ev(`[...document.querySelectorAll('summary')].some((s) => s.textContent === 'Telefon')`));
  await nav.pick("reading-list");
  check("menu otwiera listę do przeczytania", await until(async () => (await active()).url === "monobrowser://reading-list"));

  await open(`${H}/article`);
  await palette("read-later");
  check("artykuł zapisany na później", await until(async () => (await invoke("reading:list")).some((e) => e.title === "Artykuł testowy")), JSON.stringify(await invoke("reading:list")));
  await palette("reader-view");
  const reader = await pageWhere((url) => url.includes("reader:open-original"));
  check("widok czytnika pokazuje treść bez reklamy", await until(() => reader.ev(`(() => { const t = document.getElementById('article').innerText; return t.includes('ważnym zdaniem') && !t.includes('Reklama'); })()`)));

  await palette("toggle-notes");
  const panel = await pageWhere((url) => url.endsWith("notes.html"));
  await until(() => panel.ev(`document.getElementById('notes-editor').value.includes('Dawna')`));
  await panel.ev(`document.getElementById('notes-new').click()`);
  await sleep(300);
  await panel.ev(`(() => { const e = document.getElementById('notes-editor'); e.value = '# Z panelu\\n\\n#test treść'; e.dispatchEvent(new Event('input')); })()`);
  await palette("toggle-notes");
  check("tekst z panelu notatek zapisany po jego zamknięciu", await until(async () => (await invoke("notebook:list", "", "test")).notes.some((n) => n.title === "Z panelu"), 4000));

  // Private tab: nothing of it may reach the disk.
  await palette("new-private-tab");
  await go(`${H}/article?private-visit=1`);
  await until(async () => (await active()).url.includes("private-visit"));
  await palette("read-later");
  await sleep(600);
  check("karta prywatna nie trafia na listę", !(await invoke("reading:list")).some((e) => e.url.includes("private-visit")));

  // Quit right after an edit: the sync file must still get it.
  await invoke("bookmarks:add-folder", "Tuż przed zamknięciem", null);
  check("aplikacja zamyka się", await quit());
  check("ostatnia zmiana jest w pliku synchronizacji", JSON.stringify(collections().bookmarks).includes("Tuż przed zamknięciem"));
  const leak = fs.readdirSync(userData, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(json|md|txt)$/.test(e.name) && fs.readFileSync(path.join(e.parentPath, e.name), "utf8").includes("private-visit")).map((e) => e.name);
  check("brak śladu karty prywatnej w plikach", leak.length === 0, leak);
};

const pageTools = async () => {
  await attach();
  await open(`${H}/article`);
  let page = await pageWhere((url) => url.endsWith("/article"));
  const select = () => page.ev(`(() => { const t = document.getElementById('first').firstChild; const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 33); getSelection().removeAllRanges(); getSelection().addRange(r); return getSelection().toString().length; })()`);
  const pointOf = (id) => page.ev(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return [r.left + 40, r.top + 8]; })()`);
  const contextMenu = async (contains, before) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (before) await before();
      await page.mouse(...await pointOf("first"), "right");
      try { return await menu(contains, 3000); } catch (error) { if (attempt === 2) throw error; await sleep(400); }
    }
  };
  await until(() => page.ev(`document.getElementById('first')?.getBoundingClientRect().height > 0`));
  const context = await contextMenu("context-highlight", select);
  await context.pick("context-highlight");
  check("zakreślenie z menu zapisane", await until(() => JSON.stringify(readJson("highlights.json")).includes("ważnym zdaniem")));
  check("powstaje notatka z cytatem", await until(async () => (await invoke("notebook:list", "", null)).notes.length === 1));
  const painted = () => page.ev(`CSS.highlights.size > 0 || document.querySelectorAll('mono-highlight,mark').length > 0`);
  check("zakreślenie widać na stronie", await until(painted));
  await page.ev(`setTimeout(() => location.reload(), 0)`);
  await sleep(500);
  page = await pageWhere((url) => url.endsWith("/article"));
  check("zakreślenie wraca po przeładowaniu", await until(() => page.ev(`CSS.highlights.size > 0`)));
  await (await contextMenu("context-unhighlight")).pick("context-unhighlight");
  check("zakreślenie da się usunąć z menu", await until(() => !JSON.stringify(readJson("highlights.json")).includes("ważnym zdaniem")));

  await palette("pick-element");
  await until(() => page.ev(`!!document.querySelector('monobrowser-picker')`));
  await page.mouse(...await pointOf("promo-box"));
  await sleep(400);
  await page.send("DOM.enable");
  const { result } = await page.send("DOM.getDocument", { depth: -1, pierce: true });
  const find = (node) => {
    const a = node.attributes ?? [];
    if (node.nodeName === "BUTTON" && a[a.indexOf("data-a") + 1] === "remove") return node;
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) { const hit = find(child); if (hit) return hit; }
    return null;
  };
  const box = (await page.send("DOM.getBoxModel", { nodeId: find(result.root)?.nodeId })).result?.model?.content;
  if (box) await page.mouse((box[0] + box[2]) / 2, (box[1] + box[5]) / 2);
  const hidden = () => page.ev(`getComputedStyle(document.getElementById('promo-box')).display === 'none'`);
  check("wskazany element znika", await until(hidden));
  check("reguła zapisana dla hosta", await until(() => /127\.0\.0\.1##.*promo/.test(fs.readFileSync(file("user-rules.txt"), "utf8"))));

  // Another tab and back: the thumbnail is taken when the first one is left.
  await open(`${H}/other`);
  await sleep(1200);
  const tabs = (await state()).tabs;
  const articleTab = tabs.find((t) => t.url.endsWith("/article"));
  const [x, y] = await shell.ev(`(() => { const r = document.querySelector('.tab-btn[data-tab-id="${articleTab.id}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(200);
  await shell.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 1, y });
  const card = await pageWhere((url) => url.endsWith("tab-preview.html"));
  check("najechanie pokazuje kartę z tytułem", await until(() => card.ev(`document.body.innerText.includes('Artykuł testowy')`)));
  check("podgląd ma miniaturę", await until(() => card.ev(`[...document.images].some((i) => i.src.startsWith('data:image/jpeg') && i.naturalWidth > 50)`), 2000));

  await shell.ev(`window.browserApi.openTabContextMenu(${articleTab.id}, { x: 200, y: 60 })`);
  await (await menu("tab-archive")).pick("tab-archive");
  check("karta trafia do archiwum i znika", await until(async () => !(await state()).tabs.some((t) => t.id === articleTab.id)));
  check("archiwum ma wpis", (await invoke("archive:get")).entries.some((e) => e.url.endsWith("/article")));
  await invoke("archive:reopen", `${H}/article`);
  check("karta wraca z archiwum", await until(async () => (await active()).url.endsWith("/article")));

  await palette("open-settings");
  const settings = await pageWhere((url) => url.includes('id="filters-card"'));
  check("ustawienia mają wszystkie nowe karty", await until(() => settings.ev(`['filters-card','tabs-card'].every((id) => document.getElementById(id)) && document.getElementById('fl-rules').value.includes('promo')`)));
  for (const kind of ["open-bookmarks", "open-reading-list", "open-notes", "open-archive"]) await palette(kind);
  await sleep(600);
  check("strony wewnętrzne otwierają się raz", (await state()).tabs.filter((t) => t.url.startsWith("monobrowser://") && !t.url.endsWith("new-tab")).length === 5);
  const kinds = (await state()).tabs.filter((t) => !t.url.startsWith("http")).length;
  check("karty wewnętrzne mają ikony", (await shell.ev(`document.querySelectorAll('.tab-favicon-internal').length`)) >= kinds - 1);
};

setTimeout(() => { console.error("watchdog: timeout"); app.child.kill("SIGKILL"); process.exit(1); }, 100_000).unref();
try {
  if (part === "library") {
    // The profile must exist before the first start: restart on the seeded one.
    app.child.kill("SIGKILL");
    await app.closed;
    fs.rmSync(userData, { recursive: true, force: true });
    fs.mkdirSync(userData);
    const syncFile = path.join(work, "monobrowser-sync.json");
    writeJson(syncFile, { format: "monobrowser-sync", version: 1, updatedAt: 1, updatedBy: "telefon", collections: {
      bookmarks: { "f\u001eTelefon": { v: "", t: 1 }, "b\u001eTelefon\u001f\u001fhttps://phone.test/": { v: "Z telefonu", t: 1 } },
      pinned: { "https://pin.test/": { v: "Pin", t: 1 } },
    } });
    writeJson(file("bookmarks.json"), [{ id: "1", url: "https://old.test/", title: "Stara", createdAt: "2025-01-01T00:00:00.000Z" }]);
    fs.writeFileSync(file("notes.md"), "Dawna notatka\n\ntreść");
    writeJson(file("sync-settings.json"), { filePath: syncFile });
    app = launch();
  }
  await { address, library, page: pageTools }[part]();
} catch (error) {
  check("scenariusz bez wyjątku", false, error.stack);
}
const problems = app.log().split("\n").filter((line) => /Uncaught|UnhandledPromise|TypeError|ReferenceError/.test(line));
check("brak wyjątków w procesie głównym", problems.length === 0, problems.join(" | "));
if (results.includes(false)) console.log(app.log().split("\n").slice(-25).join("\n"));
app.child.kill("SIGKILL");
await Promise.race([app.closed, sleep(3000)]);
fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.includes(false) ? 1 : 0);
