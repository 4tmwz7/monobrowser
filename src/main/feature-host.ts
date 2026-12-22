// What a feature module (bookmarks, sync, reader, notes, highlights, filters...) may ask of the browser. main.ts implements it
// once; features stay in their own files and never import main.ts. Types only, so tests can pass a fake.
import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from "electron";

export type HostLanguage = "pl" | "en";

/** A tab showing a web page (never an internal page). `contents` is null while the tab sleeps. */
export type HostTab = {
  id: number;
  url: string;
  title: string;
  isPrivate: boolean;
  isPinned: boolean;
  keepAwake: boolean;
  isAudible: boolean;
  isSleeping: boolean;
  lastActiveAt: number;
  workspaceId: string;
  contents: WebContents | null;
};

export interface FeatureHost {
  language(): HostLanguage;
  /** Absolute path of a file or folder in the profile folder (userData). */
  dataPath(name: string): string;
  /** Atomic write (temporary file + rename), queued per file. */
  writeJson(filePath: string, value: unknown): Promise<void>;
  /** ipcMain.handle / ipcMain.on that reject web pages; only MonoBrowser's own pages reach the listener. */
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void;
  on(channel: string, listener: (event: IpcMainEvent, ...args: any[]) => void): void;
  /** Sends to the open internal pages of this kind (window.browserApi.feature.on). */
  pushToPage(kind: string, channel: string, data: unknown): void;
  openInternalPage(kind: string): Promise<void>;
  toast(message: string): void;
  /** Message box in the window; onConfirm absent = information only. */
  confirm(title: string, message: string, confirmLabel?: string, onConfirm?: () => Promise<void> | void): Promise<void>;
  openUrl(url: string, options?: { isPrivate?: boolean; background?: boolean }): void;
  activeTab(): HostTab | null;
  allTabs(): HostTab[];
  tabOf(contents: WebContents): HostTab | null;
  activateTab(tabId: number): void;
  closeTab(tabId: number): void;
  window(): BrowserWindow | null;
}
