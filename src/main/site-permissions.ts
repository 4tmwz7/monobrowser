// Persistent site permission decisions per origin (site-permissions.json). Pure.
import { isLoopbackHost } from "./url-utils.js";

export const SITE_PERMISSIONS = ["media", "geolocation", "notifications", "clipboard-read", "idle-detection"] as const;
export type SitePermission = (typeof SITE_PERMISSIONS)[number];
export type PermissionDecision = "allow" | "block";
export type SitePermissions = Record<string, Partial<Record<SitePermission, PermissionDecision>>>;
export type PermissionEntry = { origin: string; permission: SitePermission; decision: PermissionDecision };

export const MAX_ORIGINS = 500;

export const isSitePermission = (value: unknown): value is SitePermission => (SITE_PERMISSIONS as readonly unknown[]).includes(value);

/** A canonical origin whose decisions may be stored: https, or http on loopback only. */
export const isPersistableOrigin = (origin: unknown): origin is string => {
  if (typeof origin !== "string" || origin.length > 512) return false;
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    return url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname));
  } catch {
    return false;
  }
};

export const normalizeSitePermissions = (value: unknown): SitePermissions => {
  const out: SitePermissions = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [origin, entry] of Object.entries(value).filter(([key]) => isPersistableOrigin(key))) {
    const clean: SitePermissions[string] = {};
    for (const permission of SITE_PERMISSIONS) {
      const decision = (entry as SitePermissions[string] | null)?.[permission];
      if (decision === "allow" || decision === "block") clean[permission] = decision;
    }
    if (Object.keys(clean).length) out[origin] = clean;
    if (Object.keys(out).length === MAX_ORIGINS) break;
  }
  return out;
};

export const getPermission = (all: SitePermissions, origin: string, permission: string): PermissionDecision | undefined =>
  isSitePermission(permission) && Object.hasOwn(all, origin) ? all[origin][permission] : undefined;

/** A new object with the decision stored; the oldest origin goes when the limit is reached. */
export const setPermissionDecision = (all: SitePermissions, origin: string, permission: string, decision: PermissionDecision): SitePermissions => {
  if (!isPersistableOrigin(origin) || !isSitePermission(permission)) return all;
  const next = { ...all, [origin]: { ...(Object.hasOwn(all, origin) ? all[origin] : {}), [permission]: decision } };
  const origins = Object.keys(next);
  for (const old of origins.slice(0, Math.max(0, origins.length - MAX_ORIGINS))) delete next[old];
  return next;
};

/** Without `permission` the whole origin is forgotten. */
export const removePermission = (all: SitePermissions, origin: string, permission?: string): SitePermissions => {
  if (!Object.hasOwn(all, origin)) return all;
  const next = { ...all };
  const entry = { ...next[origin] };
  if (permission !== undefined) delete entry[permission as SitePermission];
  if (permission === undefined || !Object.keys(entry).length) delete next[origin];
  else next[origin] = entry;
  return next;
};

export const listPermissions = (all: SitePermissions): PermissionEntry[] =>
  Object.keys(all).sort().flatMap((origin) => SITE_PERMISSIONS.flatMap((permission) => {
    const decision = all[origin][permission];
    return decision ? [{ origin, permission, decision }] : [];
  }));
