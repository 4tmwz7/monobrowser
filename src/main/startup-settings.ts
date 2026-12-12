export type StartupMode = "restore" | "newtab";

export type StartupSettings = {
  startupMode: StartupMode;
  /** Closing the window only hides it; the process keeps running so the next launch is instant. Opt-in. */
  backgroundMode: boolean;
};

export const DEFAULT_STARTUP_SETTINGS: StartupSettings = { startupMode: "restore", backgroundMode: false };

export const normalizeStartupSettings = (value: unknown): StartupSettings => {
  if (typeof value !== "object" || value === null) return { ...DEFAULT_STARTUP_SETTINGS };
  const record = value as Record<string, unknown>;
  const mode = record.startupMode;
  return {
    startupMode: mode === "restore" || mode === "newtab" ? mode : DEFAULT_STARTUP_SETTINGS.startupMode,
    backgroundMode: record.backgroundMode === true,
  };
};
