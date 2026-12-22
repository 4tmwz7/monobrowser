// Electron side of the element picker: one session per tab, rules saved through addRule. Not in private tabs
// (a rule is written to disk).
import { randomBytes } from "node:crypto";
import type { WebContents } from "electron";
import { buildElementRule, ruleHost } from "./element-rules.js";
import { isSafeSelector, selectorCandidates, type NodeInfo } from "./element-selector.js";
import type { FeatureHost, HostTab } from "./feature-host.js";
import { parsePickerMessage, PICKER_MESSAGE_PREFIX, pickerFailCall, pickerStartCall, pickerStopCall, pickerTestCall, type PickerLabels, type PickerMessage } from "./picker-script.js";

export const PICKER_WORLD_ID = 1004;

const COPY: Record<"pl" | "en", PickerLabels & { private: string; unavailable: string; removed: string; saveFailed: string }> = {
  pl: {
    wider: "Szerzej", narrower: "Węziej", preview: "Podgląd", restore: "Przywróć", remove: "Usuń", cancel: "Anuluj",
    hint: "Kliknij element, który chcesz usunąć. Esc anuluje.", failed: "Nie można wskazać tego elementu",
    private: "Usuwanie elementów nie działa w kartach prywatnych", unavailable: "Nie można usuwać elementów na tej stronie",
    removed: "Element usunięty. Regułę znajdziesz w ustawieniach filtrów.", saveFailed: "Nie udało się zapisać reguły",
  },
  en: {
    wider: "Wider", narrower: "Narrower", preview: "Preview", restore: "Restore", remove: "Remove", cancel: "Cancel",
    hint: "Click the element you want to remove. Esc cancels.", failed: "This element cannot be targeted",
    private: "Removing elements is not available in private tabs", unavailable: "Cannot remove elements on this page",
    removed: "Element removed. The rule is in the filter settings.", saveFailed: "Could not save the rule",
  },
};

type Session = {
  nonce: string;
  host: string;
  chain: NodeInfo[];
  rooted: boolean;
  level: number;
  selector: string | null;
  queue: Promise<void>;
  cleanup: () => void;
};

const hostOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? ruleHost(parsed.hostname) : null;
  } catch { return null; }
};

export const createPickerRuntime = (host: FeatureHost, deps: { addRule(rule: string): Promise<void> }) => {
  const sessions = new Map<WebContents, Session>();
  const copy = () => COPY[host.language()];

  const run = (contents: WebContents, code: string): Promise<unknown> =>
    contents.isDestroyed() ? Promise.resolve(null) : contents.executeJavaScriptInIsolatedWorld(PICKER_WORLD_ID, [{ code }]);

  const stop = (contents: WebContents): void => {
    const session = sessions.get(contents);
    if (!session) return;
    sessions.delete(contents);
    session.cleanup();
    void run(contents, pickerStopCall).catch(() => undefined);
  };

  const start = async (tab: HostTab): Promise<void> => {
    if (tab.isPrivate) { host.toast(copy().private); return; }
    const contents = tab.contents;
    const pageHost = contents && !contents.isDestroyed() ? hostOf(contents.getURL()) : null;
    if (!contents || !pageHost) { host.toast(copy().unavailable); return; }
    stop(contents);
    const end = () => stop(contents);
    contents.once("did-navigate", end);
    contents.once("destroyed", end);
    const session: Session = {
      nonce: randomBytes(16).toString("hex"), host: pageHost, chain: [], rooted: true, level: 0, selector: null, queue: Promise.resolve(),
      cleanup: () => { contents.removeListener("did-navigate", end); contents.removeListener("destroyed", end); },
    };
    sessions.set(contents, session);
    try {
      contents.focus();
      await run(contents, pickerStartCall(session.nonce, copy()));
    } catch {
      stop(contents);
      host.toast(copy().unavailable);
    }
  };

  /** Moves to chain[level] (or the next level in the same direction that can be targeted). */
  const target = async (contents: WebContents, session: Session, level: number, direction: 1 | -1): Promise<void> => {
    for (let l = level; l >= 0 && l < session.chain.length; l += direction) {
      const candidates = selectorCandidates(session.chain, l, session.rooted);
      if (!candidates.length) continue;
      const index = await run(contents, pickerTestCall(l, candidates));
      if (sessions.get(contents) !== session) return;
      if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < candidates.length) {
        session.level = l;
        session.selector = candidates[index];
        return;
      }
    }
    if (session.selector === null) await run(contents, pickerFailCall);
    else await run(contents, pickerTestCall(session.level, [session.selector]));
  };

  const handle = async (contents: WebContents, session: Session, message: PickerMessage): Promise<void> => {
    if (sessions.get(contents) !== session) return;
    if (message.type === "sel") {
      session.chain = message.chain;
      session.rooted = message.rooted;
      session.selector = null;
      await target(contents, session, 0, 1);
    } else if (message.type === "cancel") {
      stop(contents);
    } else if (message.type === "wider" || message.type === "narrower") {
      const direction = message.type === "wider" ? 1 : -1;
      if (session.selector !== null) await target(contents, session, session.level + direction, direction);
    } else {
      const selector = session.selector;
      const rule = selector && isSafeSelector(selector) && hostOf(contents.getURL()) === session.host ? buildElementRule(session.host, selector) : null;
      if (!rule) return;
      stop(contents);
      try {
        await deps.addRule(rule);
        // Hidden at once in this document; later loads are handled by the blocker.
        if (!contents.isDestroyed()) await contents.insertCSS(`${selector}{display:none !important}`);
        host.toast(copy().removed);
      } catch (error) {
        console.error("picker: saving the rule failed", error);
        host.toast(copy().saveFailed);
      }
    }
  };

  /** True when the console message belongs to the picker (main.ts then ignores it). */
  const handleConsoleMessage = (contents: WebContents, message: string): boolean => {
    if (typeof message !== "string" || !message.startsWith(PICKER_MESSAGE_PREFIX)) return false;
    const session = sessions.get(contents);
    const parsed = session ? parsePickerMessage(message, session.nonce) : null;
    if (session && parsed) session.queue = session.queue.then(() => handle(contents, session, parsed)).catch((error) => console.warn("picker:", error));
    return true;
  };

  return { start, stop, handleConsoleMessage, isActive: (contents: WebContents): boolean => sessions.has(contents) };
};
