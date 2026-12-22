// HTTPS-only rules. Port of the Android browser/HttpsOnly.kt. Pure.

/**
 * Multi-label public suffixes (no PSL dependency): an exception for one of these, or for a single-label TLD, never
 * widens to its subdomains. Not exhaustive on purpose.
 */
const PUBLIC_SUFFIXES = new Set(`co.uk org.uk ac.uk gov.uk ltd.uk plc.uk me.uk net.uk nhs.uk sch.uk
com.pl net.pl org.pl edu.pl gov.pl info.pl biz.pl waw.pl com.au net.au org.au edu.au gov.au co.jp ne.jp or.jp ac.jp go.jp
co.nz org.nz net.nz com.br net.br org.br gov.br co.in net.in org.in gov.in co.za org.za gov.za com.cn net.cn org.cn gov.cn
com.tw com.hk com.sg com.mx com.ar com.tr co.kr or.kr com.ua co.il co.id com.my com.ph com.vn co.th com.es com.co com.ru
co.at or.at gv.at github.io gitlab.io appspot.com herokuapp.com vercel.app netlify.app pages.dev workers.dev blogspot.com
web.app firebaseapp.com azurewebsites.net cloudfront.net amazonaws.com glitch.me repl.co surge.sh now.sh fly.dev
onrender.com wordpress.com tumblr.com neocities.org codeberg.page ngrok.io ngrok-free.app duckdns.org no-ip.org`.split(/\s+/));

const hostnameOf = (urlOrHost: string): string | null => {
  try {
    const host = new URL(urlOrHost.includes("://") ? urlOrHost : `http://${urlOrHost}`).hostname.replace(/\.$/, "");
    return host || null;
  } catch {
    return null;
  }
};

const isPublicSuffix = (host: string): boolean => !host.includes(".") || PUBLIC_SUFFIXES.has(host);

/** Exceptions are kept per host with "www." dropped, unless that would leave a TLD or a public suffix. */
export const exceptionKey = (urlOrHost: string): string | null => {
  const host = hostnameOf(urlOrHost);
  if (!host) return null;
  return host.startsWith("www.") && !isPublicSuffix(host.slice(4)) ? host.slice(4) : host;
};

/** Whether an exception for `key` also covers its subdomains (never for a TLD, a public suffix or an IP). */
export const widens = (key: string): boolean => {
  if (key.startsWith("[") || /^[\d.]+$/.test(key)) return false;
  return !isPublicSuffix(key);
};

export const isExcepted = (host: string, exceptions: ReadonlySet<string>): boolean => {
  if (!exceptions.size) return false;
  const key = exceptionKey(host) ?? host.toLowerCase();
  if (exceptions.has(key)) return true;
  return [...exceptions].some((entry) => widens(entry) && key.endsWith(`.${entry}`));
};

const isPrivateIpv4 = (a: number, b: number): boolean =>
  a === 0 || a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) ||
  (a === 100 && b >= 64 && b <= 127);

/** Never upgraded: loopback, private and link-local ranges, mDNS / intranet names, single-label hosts. */
export const isLocalTarget = (host: string): boolean => {
  const h = host.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (h.includes(":")) {
    const mapped = /^::ffff:([0-9a-f]{1,4}):[0-9a-f]{1,4}$/.exec(h);
    if (mapped) { const n = parseInt(mapped[1], 16); return isPrivateIpv4(n >> 8, n & 255); }
    return h === "::" || h === "::1" || /^(?:fe[89ab]|f[cd])/.test(h);
  }
  if (h === "localhost" || /\.(?:localhost|local|internal|lan)$/.test(h) || !h.includes(".")) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  return ip ? isPrivateIpv4(Number(ip[1]), Number(ip[2])) : false;
};

/** The https URL to load instead of `url`, or null when it stays as it is. */
export const upgradeUrl = (url: string, allowedHosts: ReadonlySet<string>): string | null => {
  const m = /^http:\/\/([^/?#\\]*)(.*)$/is.exec(url);
  if (!m) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  // URL.port is empty for the default port 80.
  if (parsed.port !== "") return null;
  const host = parsed.hostname;
  if (!host || isLocalTarget(host) || isExcepted(host, allowedHosts)) return null;
  return `https://${m[1].replace(/:0*80$|:$/, "")}${m[2]}`;
};

/** True for an http:// URL of the same site as the upgraded one: a server that sends https back to http. */
export const isDowngradeOf = (target: string, httpsUrl: string): boolean => {
  if (!/^http:\/\//i.test(target)) return false;
  const key = exceptionKey(target);
  return key !== null && key === exceptionKey(httpsUrl);
};

/** Whether a failed upgraded load may offer "Continue with HTTP" (never for certificate errors or a dead network). */
export const offersHttpFallback = (errorCode: number): boolean =>
  !(errorCode <= -200 && errorCode > -300) && ![0, -3, -20, -105, -106, -137].includes(errorCode);
