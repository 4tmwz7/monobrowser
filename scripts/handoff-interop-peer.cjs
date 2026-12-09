// Test peer for the cross-implementation test (Android JVM tests spawn this with `node`): runs the REAL TypeScript
// SecureChannel from dist/main/handoff against the Kotlin implementation. No Electron, no GUI, loopback only.
// Usage: node handoff-interop-peer.cjs --role listen|dial --mode pair|session --priv <hex> --peer-pub <hex> [--code X] [--host 127.0.0.1 --port N]
// Prints one JSON object per line: {"event":"listening","port":N} | {"event":"open","mode":..,"remoteId":..} | {"event":"message","message":{...}} | {"event":"closed"}
const net = require("node:net");
const path = require("node:path");
const dist = path.join(__dirname, "..", "dist", "main", "handoff");
const { SecureChannel } = require(path.join(dist, "channel.js"));
const { identityFromPrivateKey } = require(path.join(dist, "identity.js"));
const { deviceIdFromKey } = require(path.join(dist, "pairing.js"));

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, item, i, all) => (item.startsWith("--") ? [...acc, [item.slice(2), all[i + 1]]] : acc), []));
const identity = identityFromPrivateKey(Buffer.from(args.priv, "hex"));
const peerPub = Buffer.from(args["peer-pub"], "hex");
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const helloMessage = { t: "hello", v: 1, name: "Node peer", platform: "desktop", app: "interop", caps: ["tabs", "handoff", "cobrowse"] };

const wire = (channel) => {
  out({ event: "open", mode: channel.info.mode, remoteId: channel.info.remoteId, sas: channel.info.handshakeHash.readUInt32BE(0) % 1000000, initiator: channel.info.initiator });
  channel.on("close", () => { out({ event: "closed" }); if (args.role !== "listen") setTimeout(() => process.exit(0), 50); });
  channel.on("message", (message) => {
    out({ event: "message", message });
    if (message.t === "hello") {
      if (channel.info.mode === "pair") channel.send({ t: "pair.confirm", ok: true });
    } else if (message.t === "tabs.get") {
      channel.send({ t: "tabs", rid: message.rid, tabs: [{ tid: "1", url: "https://example.org/a", title: "Node tab", ws: "Main", active: true }] });
    } else if (message.t === "cobrowse.sync") {
      channel.send({ t: "cobrowse.sync", sid: message.sid, tabs: message.tabs });
    } else if (message.t === "handoff.offer") {
      channel.send({ t: "handoff.result", rid: message.rid, status: "opened" });
    }
  });
  channel.send(helloMessage);
};

if (args.role === "listen") {
  const server = net.createServer((socket) => {
    SecureChannel.accept(socket, {
      identity,
      pairingCode: () => args.code || null,
      isPaired: (key) => key.equals(peerPub),
    }).then(wire, (error) => out({ event: "rejected", reason: String(error.message) }));
  });
  server.listen(0, "127.0.0.1", () => out({ event: "listening", port: server.address().port, id: identity.id, pub: identity.publicKey.toString("hex") }));
} else {
  SecureChannel.dial({
    host: args.host, port: Number(args.port), identity, mode: args.mode, code: args.code,
    verifyRemote: (key) => key.equals(peerPub),
  }).then(wire, (error) => { out({ event: "failed", reason: String(error.message) }); process.exit(0); });
}
setTimeout(() => process.exit(0), 60000).unref();
