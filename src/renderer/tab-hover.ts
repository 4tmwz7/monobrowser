// Shell side of the tab previews: reports a tab hovered for 400 ms (`previews:hover`) and the end of it (`previews:leave`).
const DELAY_MS = 400;

type Feature = { send(channel: string, ...args: unknown[]): void };

export const installTabHover = (root: HTMLElement, getTabId: (el: Element) => number | null): void => {
  const api = (): Feature => (window as unknown as { browserApi: { feature: Feature } }).browserApi.feature;
  let current: Element | null = null;
  let timer = 0;
  let sent = false;
  /** After a click or a context menu: nothing for this tab until the pointer leaves it. */
  let muted: Element | null = null;

  const leave = (): void => {
    window.clearTimeout(timer);
    current = null;
    if (sent) api().send("previews:leave");
    sent = false;
  };
  const tabAt = (target: EventTarget | null): { el: Element; id: number } | null => {
    for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
      const id = getTabId(el);
      if (id !== null) return { el, id };
    }
    return null;
  };
  const busy = (): boolean => document.body.classList.contains("tab-dragging") || document.body.classList.contains("overlay-open");

  root.addEventListener("mouseover", (event) => {
    const hit = tabAt(event.target);
    if (!hit) { muted = null; leave(); return; }
    if (hit.el === current) return;
    leave();
    if (hit.el === muted || event.buttons !== 0 || busy()) return;
    muted = null;
    current = hit.el;
    timer = window.setTimeout(() => {
      if (current !== hit.el || !hit.el.isConnected || !hit.el.matches(":hover") || busy()) return;
      const { x, y, width, height } = hit.el.getBoundingClientRect();
      const classes = document.body.classList;
      const side = !classes.contains("vertical") ? "below" : classes.contains("sidebar-right") ? "left" : "right";
      sent = true;
      api().send("previews:hover", { tabId: hit.id, rect: { x, y, width, height }, side });
    }, DELAY_MS);
  });
  root.addEventListener("mouseleave", () => { muted = null; leave(); });
  const mute = (): void => { muted = current; leave(); };
  for (const type of ["mousedown", "dragstart", "contextmenu", "wheel"]) root.addEventListener(type, mute, { capture: true, passive: true });
  window.addEventListener("keydown", leave, true);
  window.addEventListener("blur", leave);
};
