// monobrowser://reader, plus the page shell shared with the reading list and notes pages. Pure module: article data
// reaches the page over IPC and is shown with textContent only.
import { LEGACY_ALIAS_CSS } from "./theme.js";
import { UI_BASE_END_CSS, UI_BASE_START_CSS } from "./ui-base-css.js";

export type PageOptions = { language: "pl" | "en"; fontDataUrl?: string };

export const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

export const renderPageShell = (options: PageOptions, page: { title: string; css: string; body: string; script: string }): string => {
  const fontFace = options.fontDataUrl ? `@font-face { font-family:"Bebas Neue"; src:url("${options.fontDataUrl}") format("truetype"); font-weight:400; font-display:block; }` : "";
  return `<!doctype html>
<html lang="${options.language}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; img-src data:">
<title>${page.title}</title>
<style>
  ${fontFace}
  :root { ${LEGACY_ALIAS_CSS} font-family:ui-monospace,"Cascadia Mono","Courier New",monospace; }
  ${UI_BASE_START_CSS}
  * { box-sizing:border-box; }
  [hidden] { display:none !important; }
  html, body { margin:0; height:100%; }
  body { display:flex; flex-direction:column; background:var(--white); color:var(--black); overflow:hidden; }
  header { flex:0 0 auto; display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px 18px; border-bottom:2px solid var(--black); font-size:13px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; }
  header h1 { margin:0 auto 0 0; font:inherit; }
  button { border:2px solid var(--black); background:var(--black); color:var(--white); border-radius:0; padding:8px 11px; font:inherit; font-size:11px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; cursor:pointer; }
  button.secondary, header button.secondary { background:transparent; color:var(--black); }
  button.secondary:hover { background:var(--ctl-hover-bg); }
  button[aria-pressed="true"], header button[aria-pressed="true"] { background:var(--black); color:var(--white); }
  .toast { position:fixed; left:12px; right:12px; bottom:12px; max-width:520px; margin:0 auto; display:flex; gap:12px; align-items:center; justify-content:space-between; padding:10px 12px; border:2px solid var(--black); background:var(--mb-surface,var(--white)); font-size:12px; }
  ${page.css}
  ${UI_BASE_END_CSS}
</style>
</head>
<body>
${page.body}
<script>
(() => {
${page.script}
})();
</script>
</body>
</html>`;
};

export const readerPageCopy = (language: "pl" | "en") => language === "pl" ? {
  title: "MonoBrowser — Czytnik", heading: "Czytnik", serif: "Szeryfowa", sans: "Bezszeryfowa", smaller: "Mniejszy tekst", larger: "Większy tekst",
  narrow: "Wąsko", medium: "Średnio", wide: "Szeroko", save: "Zapisz na później", remove: "Usuń z listy", original: "Otwórz oryginał", print: "Drukuj",
  empty: "Brak artykułu. Otwórz czytnik na stronie z artykułem albo z listy do przeczytania.", minutes: "min czytania", privateNote: "Karta prywatna: artykuł nie jest zapisywany.",
} : {
  title: "MonoBrowser — Reader", heading: "Reader", serif: "Serif", sans: "Sans", smaller: "Smaller text", larger: "Larger text",
  narrow: "Narrow", medium: "Medium", wide: "Wide", save: "Save for later", remove: "Remove", original: "Open original", print: "Print",
  empty: "No article. Open the reader on a page with an article, or from the reading list.", minutes: "min read", privateNote: "Private tab: the article is not saved.",
};

export const renderReaderPageHtml = (options: PageOptions): string => {
  const copy = readerPageCopy(options.language);
  return renderPageShell(options, {
    title: copy.title,
    css: `
  main { flex:1 1 auto; overflow:auto; padding:24px 18px 60px; }
  article { margin:0 auto; max-width:68ch; line-height:1.65; overflow-wrap:anywhere; }
  article.narrow { max-width:52ch; } article.wide { max-width:96ch; }
  article.serif { font-family:Georgia,"Times New Roman",serif; } article.sans { font-family:system-ui,"Segoe UI",sans-serif; }
  article h1 { font-size:1.7em; line-height:1.25; margin:0 0 .4em; } article h2 { font-size:1.25em; line-height:1.3; margin:1.6em 0 .5em; }
  article p { margin:0 0 1em; } article ul { margin:0 0 1em; padding-left:1.4em; }
  article blockquote { margin:0 0 1em; padding:2px 0 2px 1em; border-left:4px solid var(--black); }
  article pre { margin:0 0 1em; padding:12px; border:2px solid var(--black); overflow-x:auto; font:.82em/1.5 ui-monospace,"Cascadia Mono","Courier New",monospace; white-space:pre; }
  .meta { font-size:.8em; color:var(--grey); margin:0 0 1.6em; padding-bottom:1em; border-bottom:2px solid var(--black); }
  .empty { max-width:68ch; margin:0 auto; }
  @media print {
    html, body { height:auto; overflow:visible; display:block; background:#fff; color:#000; }
    header { display:none; }
    main { overflow:visible; padding:0; }
    article, article.narrow, article.wide { max-width:none; }
    article pre { white-space:pre-wrap; }
  }`,
    body: `<header><h1>${copy.heading}</h1>
  <button type="button" class="secondary" data-font="serif">${copy.serif}</button>
  <button type="button" class="secondary" data-font="sans">${copy.sans}</button>
  <button type="button" class="secondary" id="smaller" title="${copy.smaller}" aria-label="${copy.smaller}">A−</button>
  <button type="button" class="secondary" id="larger" title="${copy.larger}" aria-label="${copy.larger}">A+</button>
  <button type="button" class="secondary" data-width="narrow">${copy.narrow}</button>
  <button type="button" class="secondary" data-width="medium">${copy.medium}</button>
  <button type="button" class="secondary" data-width="wide">${copy.wide}</button>
  <button type="button" id="save" hidden></button>
  <button type="button" class="secondary" id="original" hidden>${copy.original}</button>
  <button type="button" class="secondary" id="print" hidden>${copy.print}</button>
</header>
<main><article id="article"></article><p class="empty" id="empty" hidden>${copy.empty}</p></main>`,
    script: `const L = ${scriptJson(copy)};
  const api = window.browserApi.feature;
  const byId = (id) => document.getElementById(id);
  const root = byId('article');
  let settings = { font: 'serif', size: 18, width: 'medium' };
  let article = null;
  let shown = '';
  const make = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };
  const applySettings = () => {
    root.className = settings.font + ' ' + settings.width;
    root.style.fontSize = settings.size + 'px';
    for (const b of document.querySelectorAll('[data-font]')) b.setAttribute('aria-pressed', String(b.dataset.font === settings.font));
    for (const b of document.querySelectorAll('[data-width]')) b.setAttribute('aria-pressed', String(b.dataset.width === settings.width));
  };
  const change = (patch) => { settings = Object.assign({}, settings, patch); applySettings(); void api.invoke('reader:settings', settings).then((next) => { settings = next; applySettings(); }); };
  const renderArticle = () => {
    root.replaceChildren();
    if (!article) return;
    if (article.language) root.lang = article.language; else root.removeAttribute('lang');
    root.appendChild(make('h1', '', article.title || article.url));
    const meta = [article.site, article.byline, article.minutes + ' ' + L.minutes];
    if (article.isPrivate) meta.push(L.privateNote);
    root.appendChild(make('div', 'meta', meta.filter(Boolean).join(' · ')));
    let list = null;
    for (const block of article.blocks) {
      if (block.kind === 'LIST_ITEM') {
        if (!list) { list = make('ul'); root.appendChild(list); }
        list.appendChild(make('li', '', block.text));
        continue;
      }
      list = null;
      const tag = block.kind === 'HEADING' ? 'h2' : block.kind === 'QUOTE' ? 'blockquote' : block.kind === 'CODE' ? 'pre' : 'p';
      root.appendChild(make(tag, '', block.text));
    }
  };
  const refresh = async () => {
    const data = await api.invoke('reader:get');
    settings = data.settings;
    article = data.article;
    byId('empty').hidden = !!article;
    for (const id of ['original', 'print']) byId(id).hidden = !article;
    byId('save').hidden = !article || article.isPrivate;
    if (article) byId('save').textContent = article.saved ? L.remove : L.save;
    // A private title stays out of the tab title (which may be written to disk).
    document.title = article && !article.isPrivate && article.title ? article.title : L.title;
    applySettings();
    const key = article ? JSON.stringify([article.url, article.title, article.isPrivate, article.blocks]) : '';
    if (key !== shown) { shown = key; renderArticle(); document.querySelector('main').scrollTop = 0; }
  };
  for (const b of document.querySelectorAll('[data-font]')) b.addEventListener('click', () => change({ font: b.dataset.font }));
  for (const b of document.querySelectorAll('[data-width]')) b.addEventListener('click', () => change({ width: b.dataset.width }));
  byId('smaller').addEventListener('click', () => change({ size: settings.size - 1 }));
  byId('larger').addEventListener('click', () => change({ size: settings.size + 1 }));
  byId('save').addEventListener('click', () => { if (article) void api.invoke(article.saved ? 'reader:remove' : 'reader:save', article.url).then(refresh); });
  byId('original').addEventListener('click', () => { if (article) void api.invoke('reader:open-original', article.url); });
  byId('print').addEventListener('click', () => window.print());
  api.on('reader:changed', () => { void refresh(); });
  api.on('reading:changed', () => { void refresh(); });
  void refresh();`,
  });
};
