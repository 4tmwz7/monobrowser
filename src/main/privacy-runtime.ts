// Electron-side glue of the privacy features: stored settings and permissions, session-only HTTP exceptions, IPC.
import type { FeatureHost } from "./feature-host.js";
import { exceptionKey, offersHttpFallback, upgradeUrl } from "./https-only.js";
import { normalizePrivacySettings, readJsonFile, rewriteMainFrameUrl, type PrivacySettings } from "./privacy-settings.js";
import {
  getPermission, isPersistableOrigin, isSitePermission, listPermissions, normalizeSitePermissions, removePermission,
  setPermissionDecision, type SitePermissions,
} from "./site-permissions.js";
import { cleanTrackingParams } from "./tracking-params.js";

export const createPrivacyRuntime = (host: FeatureHost) => {
  const settingsPath = host.dataPath("privacy-settings.json");
  const permissionsPath = host.dataPath("site-permissions.json");
  const settingsFile = readJsonFile(settingsPath);
  const permissionsFile = readJsonFile(permissionsPath);
  let settings: PrivacySettings = normalizePrivacySettings(settingsFile.value);
  let permissions: SitePermissions = normalizeSitePermissions(permissionsFile.value);

  // Memory only, private hosts separately: allowed http hosts, and the upgrades that have not loaded yet.
  const allowed = { normal: new Set<string>(), private: new Set<string>() };
  const pending = { normal: new Map<string, string>(), private: new Map<string, string>() };
  const scope = (isPrivate: boolean): "normal" | "private" => (isPrivate ? "private" : "normal");

  const remember = (httpUrl: string, isPrivate: boolean): void => {
    const key = exceptionKey(httpUrl);
    if (!key) return;
    const map = pending[scope(isPrivate)];
    map.delete(key);
    map.set(key, httpUrl);
    if (map.size > 64) map.delete(map.keys().next().value as string);
  };

  const state = () => ({ settings, permissions: listPermissions(permissions) });
  const push = () => host.pushToPage("settings", "privacy:state", state());
  const save = (writable: boolean, filePath: string, value: unknown): void => {
    if (writable) void host.writeJson(filePath, value).catch((error) => console.error("privacy: save failed", error));
  };
  const commitPermissions = (next: SitePermissions): void => {
    if (next === permissions) return;
    permissions = next;
    save(permissionsFile.writable, permissionsPath, permissions);
    push();
  };

  /** "ask" forgets the decision. Never call this for a private tab. */
  const setPermission = (origin: string, permission: string, decision: "allow" | "block" | "ask"): void => {
    commitPermissions(decision === "ask"
      ? removePermission(permissions, origin, permission)
      : setPermissionDecision(permissions, origin, permission, decision));
  };

  host.handle("privacy:get", () => state());
  host.handle("privacy:set", (_event, patch: unknown) => {
    if (patch && typeof patch === "object") {
      settings = normalizePrivacySettings({ ...settings, ...normalizePatch(patch as Record<string, unknown>) });
      save(settingsFile.writable, settingsPath, settings);
      push();
    }
    return state();
  });
  host.handle("permissions:list", () => listPermissions(permissions));
  host.handle("permissions:set", (_event, origin: unknown, permission: unknown, decision: unknown) => {
    if (isPersistableOrigin(origin) && isSitePermission(permission) && (decision === "allow" || decision === "block" || decision === "ask")) {
      setPermission(origin, permission, decision);
    }
    return listPermissions(permissions);
  });
  // No origin: every stored decision is forgotten.
  host.handle("permissions:reset", (_event, origin: unknown) => {
    if (origin === undefined || origin === null) commitPermissions({});
    else if (typeof origin === "string" && origin.length <= 512) commitPermissions(removePermission(permissions, origin));
    return listPermissions(permissions);
  });

  return {
    settings: (): PrivacySettings => settings,
    cleanUrl: (url: string): string => (settings.stripTrackingParams ? cleanTrackingParams(url) : url),
    upgrade: (url: string, isPrivate: boolean): string | null =>
      settings.httpsOnly ? upgradeUrl(url, allowed[scope(isPrivate)]) : null,
    /** For webRequest.onBeforeRequest, main frame only: the redirect target or null. Remembers upgrades. */
    rewrite: (url: string, method: string, isPrivate: boolean): string | null => {
      const next = rewriteMainFrameUrl(url, method, settings, allowed[scope(isPrivate)]);
      if (next && /^http:/i.test(url) && /^https:/i.test(next)) remember(url, isPrivate);
      return next;
    },
    /** The http URL to offer when an upgraded load failed, else null. */
    httpFallback: (failedUrl: string, errorCode: number, isPrivate: boolean): string | null => {
      const key = exceptionKey(failedUrl);
      return key && offersHttpFallback(errorCode) ? pending[scope(isPrivate)].get(key) ?? null : null;
    },
    /** Call on a committed https navigation: a later failure there is no longer the upgrade's fault. */
    loaded: (url: string, isPrivate: boolean): void => {
      const key = /^https:/i.test(url) ? exceptionKey(url) : null;
      if (key) pending[scope(isPrivate)].delete(key);
    },
    allowHttp: (hostName: string, isPrivate: boolean): void => {
      const key = exceptionKey(hostName);
      if (!key) return;
      allowed[scope(isPrivate)].add(key);
      pending[scope(isPrivate)].delete(key);
    },
    clearPrivate: (): void => {
      allowed.private.clear();
      pending.private.clear();
    },
    /** true = allow, false = block, undefined = ask. */
    permission: (origin: string, permission: string): boolean | undefined => {
      const decision = getPermission(permissions, origin, permission);
      return decision === undefined ? undefined : decision === "allow";
    },
    setPermission,
  };
};

const normalizePatch = (patch: Record<string, unknown>): Partial<PrivacySettings> => ({
  ...(typeof patch.stripTrackingParams === "boolean" ? { stripTrackingParams: patch.stripTrackingParams } : {}),
  ...(typeof patch.httpsOnly === "boolean" ? { httpsOnly: patch.httpsOnly } : {}),
});

export type PrivacyRuntime = ReturnType<typeof createPrivacyRuntime>;
