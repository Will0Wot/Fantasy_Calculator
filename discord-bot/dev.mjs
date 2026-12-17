// The accounts on this computer, to try the phone app's sign-in, profile and shop without Cloudflare or ESPN:
// the Worker under Node with an in-memory store, the snapshot and catalog from this checkout, and a pretend ESPN
// whose team abbreviations change the way an owner changes them on ESPN (POST /dev/abbrev {team, abbrev}).
//
//   node discord-bot/dev.mjs [--snapshot mobile/dist/snapshot.json] [--port 8787]
//
// Build the phone app against it with `python -m tradecalc.mobile --api http://127.0.0.1:8787`.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import worker from "./src/worker.js";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg("--port", 8787));
const root = fileURLToPath(new URL("..", import.meta.url));
const snapFile = resolve(root, arg("--snapshot", "mobile/dist/snapshot.json"));
const catalogFile = resolve(root, "discord-bot/data/catalog.json");
const base = `http://127.0.0.1:${port}`;
const store = new Map();
const abbrev = {};                                 // team id -> what ESPN shows

const snapshot = () => JSON.parse(readFileSync(snapFile, "utf8"));
for (const t of snapshot().teams) abbrev[t.id] = t.name.replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase() || "T" + t.id;

const env = {
  ACCOUNTS: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); } },
  SNAPSHOT_URL: base + "/dev/snapshot.json", CATALOG_URL: base + "/dev/catalog.json", ESPN_BASE: base + "/espn",
  COMMISSIONER_TEAM: "1",
};
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization",
               "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, ...CORS });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, base);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (url.pathname.startsWith("/dev/") && req.method === "OPTIONS") return send(res, 204, "");
    if (url.pathname === "/dev/snapshot.json") return send(res, 200, readFileSync(snapFile));
    if (url.pathname === "/dev/catalog.json") return send(res, 200, readFileSync(catalogFile));
    if (url.pathname === "/dev/abbrev") {
      if (req.method === "POST") { const { team, abbrev: a } = JSON.parse(body.toString() || "{}"); abbrev[team] = String(a); }
      return send(res, 200, abbrev);
    }
    if (url.pathname.startsWith("/espn/")) {     // ESPN's mTeam view, enough of it: every team with an owner
      return send(res, 200, { teams: snapshot().teams.map((t) => ({ id: t.id, name: t.name, abbrev: abbrev[t.id],
                                                                   primaryOwner: `{DEV-${t.id}}`, owners: [`{DEV-${t.id}}`] })) });
    }
    const request = new Request(url, { method: req.method, headers: req.headers,
                                       body: ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : body });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    send(res, 500, { error: String(e && e.stack || e) });
  }
}).listen(port, "127.0.0.1", () => console.log(`Accounts (pretend ESPN) on ${base}; snapshot ${snapFile}`));
