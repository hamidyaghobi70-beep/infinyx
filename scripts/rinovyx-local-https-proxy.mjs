import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const listenPort = Number(process.env.RINOVYX_LOCAL_PROXY_PORT ?? "18444");
const upstreamHost = process.env.RINOVYX_LOCAL_UPSTREAM_HOST ?? "app";
const upstreamPort = Number(process.env.RINOVYX_LOCAL_UPSTREAM_PORT ?? "3000");
const pfxPath = process.env.RINOVYX_LOCAL_TLS_PFX ?? "/run/local-certs/localhost.pfx";
const pfxPassword = process.env.RINOVYX_LOCAL_TLS_PFX_PASSWORD;
const publicHost = "app.localhost:18444";

if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535 ||
    !Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535 ||
    typeof pfxPassword !== "string" || pfxPassword.length < 16) {
  throw new Error("Invalid local HTTPS proxy configuration.");
}

const server = https.createServer({
  pfx: readFileSync(pfxPath),
  passphrase: pfxPassword,
  minVersion: "TLSv1.2"
}, (incoming, outgoing) => {
  outgoing.setHeader("Cache-Control", "no-store");
  if (incoming.headers.host?.toLowerCase() !== publicHost) {
    outgoing.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
    outgoing.end("Misdirected Request");
    return;
  }

  let target;
  try {
    target = new URL(incoming.url ?? "/", "https://app.localhost:18444");
  } catch {
    outgoing.writeHead(400);
    outgoing.end();
    return;
  }
  if (target.origin !== "https://app.localhost:18444") {
    outgoing.writeHead(400);
    outgoing.end();
    return;
  }

  const headers = { ...incoming.headers };
  for (const name of ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"]) {
    delete headers[name];
  }
  headers.host = publicHost;
  headers["x-forwarded-for"] = "127.0.0.1";
  headers["x-forwarded-host"] = publicHost;
  headers["x-forwarded-proto"] = "https";

  const upstream = http.request({
    hostname: upstreamHost,
    port: upstreamPort,
    method: incoming.method,
    path: target.pathname + target.search,
    headers,
    timeout: 120000
  }, response => {
    outgoing.writeHead(response.statusCode ?? 502, response.headers);
    response.pipe(outgoing);
  });

  upstream.on("timeout", () => upstream.destroy(new Error("Local upstream timeout")));
  upstream.on("error", () => {
    if (!outgoing.headersSent) {
      outgoing.writeHead(502, {
        "cache-control": "no-store",
        "content-type": "text/plain; charset=utf-8"
      });
      outgoing.end("RINOVYX local application is unavailable.");
    } else {
      outgoing.destroy();
    }
  });

  incoming.pipe(upstream);
});

server.headersTimeout = 65000;
server.requestTimeout = 120000;
server.keepAliveTimeout = 5000;

server.listen(listenPort, "0.0.0.0", () => {
  process.stdout.write("RINOVYX loopback HTTPS proxy listening on port " + listenPort + ".\\n");
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
