// Bookmark import/export through the native file dialogs and the "clear all" question (used by the menu and the bookmarks page).
import { promises as fs } from "node:fs";
import path from "node:path";
import type { BookmarksRuntime } from "./bookmarks-runtime.js";
import type { FeatureHost } from "./feature-host.js";

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export const createBookmarksFiles = (host: FeatureHost, bookmarks: BookmarksRuntime) => {
  const pl = (): boolean => host.language() === "pl";
  const reason = (error: unknown): string => (error instanceof Error ? error.message : pl() ? "nieznany błąd" : "unknown error");

  const importFromFile = async (): Promise<void> => {
    const window = host.window();
    if (!window) return;
    const { dialog } = require("electron") as typeof import("electron");
    const title = pl() ? "Importuj zakładki" : "Import bookmarks";
    const selection = await dialog.showOpenDialog(window, {
      title,
      properties: ["openFile"],
      filters: [{ name: pl() ? "Zakładki (HTML, JSON)" : "Bookmarks (HTML, JSON)", extensions: ["html", "htm", "json"] }],
    });
    if (selection.canceled || !selection.filePaths[0]) return;
    let message: string;
    try {
      if ((await fs.stat(selection.filePaths[0])).size > MAX_IMPORT_BYTES) throw new Error(pl() ? "Plik jest zbyt duży." : "The file is too large.");
      const { added, total } = await bookmarks.importText(await fs.readFile(selection.filePaths[0], "utf8"));
      message = pl() ? `Zaimportowano ${added} z ${total} zakładek.` : `Imported ${added} of ${total} bookmarks.`;
    } catch (error) {
      message = pl() ? `Nie udało się zaimportować zakładek: ${reason(error)}` : `Could not import bookmarks: ${reason(error)}`;
    }
    await host.confirm(title, message);
  };

  const exportToFile = async (): Promise<void> => {
    const window = host.window();
    if (!window) return;
    const title = pl() ? "Eksportuj zakładki" : "Export bookmarks";
    const count = bookmarks.list().length;
    if (count === 0) {
      await host.confirm(title, pl() ? "Brak zakładek do wyeksportowania." : "There are no bookmarks to export.");
      return;
    }
    const { app, dialog } = require("electron") as typeof import("electron");
    const target = await dialog.showSaveDialog(window, {
      title,
      defaultPath: path.join(app.getPath("documents"), "monobrowser-bookmarks.html"),
      filters: [{ name: "HTML", extensions: ["html"] }, { name: "JSON", extensions: ["json"] }],
    });
    if (target.canceled || !target.filePath) return;
    let message: string;
    try {
      await fs.writeFile(target.filePath, bookmarks.exportText(target.filePath.toLowerCase().endsWith(".json") ? "json" : "html"), "utf8");
      message = pl() ? `Wyeksportowano ${count} zakładek.` : `Exported ${count} bookmarks.`;
    } catch (error) {
      message = pl() ? `Nie udało się zapisać pliku: ${reason(error)}` : `Could not write the file: ${reason(error)}`;
    }
    await host.confirm(title, message);
  };

  const clearAll = async (): Promise<void> => {
    if (!bookmarks.list().length && !bookmarks.data().folders.length) return;
    await host.confirm(
      pl() ? "Wyczyść zakładki" : "Clear bookmarks",
      pl() ? "Czy na pewno usunąć wszystkie zakładki i foldery?" : "Are you sure you want to remove all bookmarks and folders?",
      pl() ? "Usuń wszystkie" : "Remove all",
      () => bookmarks.clear(),
    );
  };

  host.handle("bookmarks:import-file", () => importFromFile());
  host.handle("bookmarks:export-file", () => exportToFile());

  return { importFromFile, exportToFile, clearAll };
};
