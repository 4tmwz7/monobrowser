// Removes query parameters that only exist to track clicks. Port of the Android util/TrackingParams.kt.
// The list is deliberately short; host-specific names only go where they are known to be share trackers.
const ANYWHERE = new Set([
  "fbclid", "gclid", "dclid", "gbraid", "wbraid", "gclsrc", "msclkid", "yclid", "twclid", "ttclid", "li_fat_id",
  "igshid", "igsh", "mc_cid", "mc_eid", "_hsenc", "_hsmi", "mkt_tok", "oly_anon_id", "oly_enc_id", "vero_id",
  "__s", "_openstat", "wickedid", "srsltid",
]);
const PREFIXES = ["utm_"];
const BY_HOST: [string, string[]][] = [
  ["youtube.com", ["si", "feature", "pp"]],
  ["youtu.be", ["si", "feature"]],
  ["open.spotify.com", ["si"]],
  ["instagram.com", ["igshid", "igsh"]],
  ["x.com", ["s", "t"]],
  ["twitter.com", ["s", "t"]],
];

const isTracking = (name: string, host: string): boolean => {
  const key = name.toLowerCase();
  if (ANYWHERE.has(key) || PREFIXES.some((prefix) => key.startsWith(prefix))) return true;
  return BY_HOST.some(([h, params]) => (host === h || host.endsWith(`.${h}`)) && params.includes(key));
};

/** `url` without tracking parameters; the same string when there is nothing to remove. */
export const cleanTrackingParams = (url: string): string => {
  const queryStart = url.indexOf("?");
  if (queryStart < 0 || !/^https?:\/\//i.test(url)) return url;
  const hash = url.indexOf("#");
  // A "?" inside the fragment is not a query.
  if (hash >= 0 && hash < queryStart) return url;
  let host: string;
  try { host = new URL(url.slice(0, queryStart)).hostname.toLowerCase().replace(/^www\./, ""); } catch { return url; }
  const fragmentStart = hash < 0 ? url.length : hash;
  const parts = url.slice(queryStart + 1, fragmentStart).split("&").filter((part) => part !== "");
  const kept = parts.filter((part) => !isTracking(part.split("=")[0], host));
  if (kept.length === parts.length) return url;
  return url.slice(0, queryStart) + (kept.length ? `?${kept.join("&")}` : "") + url.slice(fragmentStart);
};
