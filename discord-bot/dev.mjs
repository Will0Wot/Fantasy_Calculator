// The accounts on this computer, to try the phone app's sign-in, profile, shop and trade offers without Cloudflare or
// ESPN: the Worker under Node with an in-memory store, the snapshot and catalog from this checkout, and a pretend ESPN
// (dev-espn.mjs) with invented players. Owners' doings on ESPN are pretended too: a team's abbreviation changes with
// POST /dev/abbrev {team, abbrev}, and POST /dev/move makes a pickup, claim, drop or trade (see move() there).
//
//   node discord-bot/dev.mjs [--snapshot mobile/dist/snapshot.json] [--port 8787]
//
// Build the phone app against it with `python -m tradecalc.mobile --api http://127.0.0.1:8787 --espn http://127.0.0.1:8787/espn`
// (without --espn the app reads the real league, whose players this server doesn't know).
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { pretendLeague } from "./dev-espn.mjs";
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
const outside = {};                                // league -> team id -> what ESPN shows, for teams in other leagues

// The pretend ESPN's leagues, made when they're first asked for: this one, with its teams, standings and pairs from the
// snapshot, and anyone else's (eight teams, made up)
const leagues = new Map();
function homeTeams(snap) {
  const today = new Date().toISOString().slice(0, 10), weeks = snap.weeks || [];
  const week = (weeks.find((w) => w.start <= today && today <= w.end) || weeks.filter((w) => w.start <= today).pop() || weeks[0] || { number: 1 }).number;
  const st = new Map((snap.standings || []).map((r) => [r.team_id, r])), order = ((snap.schedule || {})[String(week)] || []).flat().filter((x) => x !== null && x !== undefined);
  const teams = snap.teams.slice().sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99)).map((t) => {
    const r = st.get(t.id) || {}, [w, l] = String(r.record || "0-0").split("-").map(Number);
    return { id: t.id, name: t.name, owner: `{DEV-${t.id}}`, w, l, pf: r.points_for || 0, seed: r.rank, get abbrev() { return abbrev[t.id]; } };
  });
  return { teams, week };
}
function league(id) {
  if (!leagues.has(id)) {
    const snap = snapshot(), E = (snap.app || {}).espn || {}, base = { id, season: E.season, firstDay: E.first_day || "2026-10-20" };
    if (id === String(E.league_id)) {
      const { teams, week } = homeTeams(snap);
      leagues.set(id, pretendLeague({ ...base, name: snap.league, teams, period: week }));
    } else {
      const names = ["Splash Bros", "Board Men", "Fast Breakers", "Zone Defense", "Rim Runners", "Dime Droppers", "Glass Cleaners", "Sixth Men"];
      const teams = names.map((n, i) => ({ id: i + 1, name: n, owner: `{OUT-${id}-${i + 1}}`, w: 8 - i, l: i, pf: 7600 - i * 120, seed: i + 1,
                                           get abbrev() { return (outside[id] || {})[i + 1] || n.replace(/[^A-Z]/g, "").padEnd(3, "X").slice(0, 3); } }));
      leagues.set(id, pretendLeague({ ...base, name: "Hoops Crew", teams, period: 9 }));
    }
  }
  return leagues.get(id);
}
for (const t of snapshot().teams) abbrev[t.id] = t.name.replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase() || "T" + t.id;

const env = {
  ACCOUNTS: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); } },
  SNAPSHOT_URL: base + "/dev/snapshot.json", CATALOG_URL: base + "/dev/catalog.json", ESPN_BASE: base + "/espn",
  COMMISSIONER_TEAM: "1", APP_URL: arg("--app", "http://localhost:8642/"),   // where a shared card's link goes on to
};
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Fantasy-Filter",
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
    if (/^\/(dev|espn)\//.test(url.pathname) && req.method === "OPTIONS") return send(res, 204, "");
    if (url.pathname === "/dev/snapshot.json") return send(res, 200, readFileSync(snapFile));
    if (url.pathname === "/dev/catalog.json") return send(res, 200, readFileSync(catalogFile));
    if (url.pathname === "/dev/abbrev") {          // { team, abbrev } for this league; { league, team, abbrev } for another
      if (req.method === "POST") {
        const { team, abbrev: a, league } = JSON.parse(body.toString() || "{}");
        if (league) (outside[league] = outside[league] || {})[team] = String(a); else abbrev[team] = String(a);
      }
      return send(res, 200, { abbrev, outside });
    }
    if (url.pathname === "/dev/move") {            // what an owner does on ESPN: { league?, ...move() }; answers the league's state
      const m = JSON.parse(body.toString() || "{}"), L = league(String(m.league || ((snapshot().app || {}).espn || {}).league_id));
      if (req.method === "POST") L.move(m);
      return send(res, 200, L.state());
    }
    if (url.pathname.startsWith("/espn/")) {
      const id = (url.pathname.match(/leagues\/(\d+)/) || [])[1];
      if (id === "403403") return send(res, 401, { messages: ["private"] });
      const answer = league(id).view(url, JSON.parse(req.headers["x-fantasy-filter"] || "null"));
      return answer ? send(res, 200, answer) : send(res, 400, { messages: ["Invalid filter"] });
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
