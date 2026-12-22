// Privacy switches (privacy-settings.json), the navigation rewrite and the guarded JSON loader. No Electron imports.
import fs from "node:fs";
import { upgradeUrl } from "./https-only.js";
import { cleanTrackingParams } from "./tracking-params.js";

export type PrivacySettings = { stripTrackingParams: boolean; httpsOnly: boolean };

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = { stripTrackingParams: true, httpsOnly: false };

export const normalizePrivacySettings = (value: unknown): PrivacySettings => {
  const v = (value ?? {}) as Partial<Record<keyof PrivacySettings, unknown>>;
  return {
    stripTrackingParams: typeof v.stripTrackingParams === "boolean" ? v.stripTrackingParams : DEFAULT_PRIVACY_SETTINGS.stripTrackingParams,
    httpsOnly: typeof v.httpsOnly === "boolean" ? v.httpsOnly : DEFAULT_PRIVACY_SETTINGS.httpsOnly,
  };
};

/** For GET main-frame navigations: the URL to load instead, or null. Applying it twice changes nothing. */
export const rewriteMainFrameUrl = (url: string, method: string, settings: PrivacySettings, allowedHttpHosts: ReadonlySet<string>): string | null => {
  if (method !== "GET") return null;
  let next = settings.stripTrackingParams ? cleanTrackingParams(url) : url;
  if (settings.httpsOnly) next = upgradeUrl(next, allowedHttpHosts) ?? next;
  return next === url ? null : next;
};

/**
 * Reads a JSON object file. A missing file gives null; a damaged one is renamed to `<name>.damaged-<timestamp>`.
 * `writable` is false when the file could neither be read nor moved aside, so it must not be overwritten.
 */
export const readJsonFile = (filePath: string): { value: Record<string, unknown> | null; writable: boolean } => {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    return { value: null, writable: (error as NodeJS.ErrnoException).code === "ENOENT" };
  }
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return { value: value as Record<string, unknown>, writable: true };
  } catch { /* damaged */ }
  try {
    fs.renameSync(filePath, `${filePath}.damaged-${Date.now()}`);
    return { value: null, writable: true };
  } catch {
    return { value: null, writable: false };
  }
};
