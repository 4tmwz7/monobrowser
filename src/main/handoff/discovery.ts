// mDNS / DNS-SD discovery (service type _monobrowser._tcp) through the MIT-licensed `bonjour-service` package.
// The Bonjour socket is created lazily and destroyed in stop(): nothing touches the network while handoff is disabled.
// TXT record: v=1, id=<32 hex device id>, pair=1 while a pairing window is open,
// cb=<16 hex callback tag> while this device waits for the other side to dial it back (see callbackTag). No device name is advertised.
import type { Bonjour } from "bonjour-service";
import { SERVICE_TYPE, isCallbackTag, isDeviceId, isUsableAddress } from "./pairing.js";
import type { DiscoveredService, Discovery } from "./manager.js";

export const serviceInstanceName = (id: string): string => `mb-${id.slice(0, 12)}`;

export const parseServiceTxt = (txt: unknown): { id: string; pairing: boolean; callback: string | null } | null => {
  if (typeof txt !== "object" || txt === null) return null;
  const record = txt as Record<string, unknown>;
  const text = (value: unknown): string => (Buffer.isBuffer(value) ? value.toString("utf8") : typeof value === "string" ? value : "");
  const id = text(record.id);
  if (text(record.v) !== "1" || !isDeviceId(id)) return null;
  const callback = text(record.cb);
  return { id, pairing: text(record.pair) === "1", callback: isCallbackTag(callback) ? callback : null };
};

export class BonjourDiscovery implements Discovery {
  private bonjour: Bonjour | null = null;
  private published: { stop: CallableFunction } | null = null;
  private publishedKey = "";
  private readonly browsers = new Set<{ stop: () => void }>();

  private instance(): Bonjour {
    // Loaded on first use only: bonjour-service (and its dependencies) stay off the app's startup path.
    if (!this.bonjour) this.bonjour = new (require("bonjour-service") as typeof import("bonjour-service")).Bonjour();
    return this.bonjour;
  }

  publish(info: { id: string; port: number; pairing: boolean; callback: string | null }): void {
    const key = `${info.id}:${info.port}:${info.pairing}:${info.callback ?? ""}`;
    if (key === this.publishedKey) return;
    this.unpublish();
    this.publishedKey = key;
    this.published = this.instance().publish({
      name: serviceInstanceName(info.id), type: SERVICE_TYPE, protocol: "tcp", port: info.port,
      txt: { v: "1", id: info.id, pair: info.pairing ? "1" : "0", ...(info.callback ? { cb: info.callback } : {}) },
    });
  }

  private unpublish(): void {
    this.published?.stop();
    this.published = null;
    this.publishedKey = "";
  }

  browse(onUp: (service: DiscoveredService) => void, onDown: (id: string) => void): () => void {
    const names = new Map<string, string>(); // fqdn -> device id
    const report = (service: { fqdn: string; txt?: unknown; addresses?: string[]; port: number }): void => {
      const txt = parseServiceTxt(service.txt);
      if (!txt) return;
      const addrs = (service.addresses ?? []).filter(isUsableAddress);
      if (addrs.length === 0 || !Number.isInteger(service.port)) return;
      names.set(service.fqdn, txt.id);
      onUp({ id: txt.id, addrs, port: service.port, pairing: txt.pairing, callback: txt.callback });
    };
    const browser = this.instance().find({ type: SERVICE_TYPE, protocol: "tcp" });
    browser.on("up", report);
    browser.on("txt-update", (service) => report(service));
    browser.on("srv-update", (service) => report(service));
    browser.on("down", (service) => {
      const id = names.get(service.fqdn);
      names.delete(service.fqdn);
      if (id) onDown(id);
    });
    const handle = { stop: () => { browser.stop(); this.browsers.delete(handle); } };
    this.browsers.add(handle);
    return handle.stop;
  }

  stop(): void {
    this.unpublish();
    for (const handle of [...this.browsers]) handle.stop();
    const bonjour = this.bonjour;
    this.bonjour = null;
    if (bonjour) {
      bonjour.unpublishAll(() => bonjour.destroy());
    }
  }
}
