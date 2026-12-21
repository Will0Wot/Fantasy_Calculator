// The phone app's accounts (src/accounts.js) end to end, through the Worker: an in-memory KV, a fake ESPN whose
// team abbreviations the tests change the way an owner would, and a small league's snapshot. Every account is a
// username and password first, then connected to its ESPN team.
// Run with `npm test` (Node 20+, no packages needed).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import worker from "../src/worker.js";
import { codeHash, forget, levelOf, playAchievements } from "../src/accounts.js";
import { WORDS, makeCode, normCode } from "../src/words.js";

const catalog = JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url)));
const ach = new Map(catalog.achievements.map((a) => [a[0], a[3]]));

// ------------------------------------------------------------------------------------------ a small league
const W = (wk, coins, ...labels) => [wk, coins, labels.map((l) => [l, 0])];
function league({ season = "2026-27", espnSeason = 2027, over = false, ranks = [1, 2, 3], owners } = {}) {
  const teams = [{ id: 1, name: "Alpha" }, { id: 2, name: "Beta" }, { id: 3, name: "Gamma" }];
  const nWeeks = over ? 3 : 24;
  return {
    season, league: "Test", teams,
    weeks: Array.from({ length: nWeeks }, (_, i) => ({ number: i + 1 })),
    results: { 1: [], 2: [], 3: [] },
    standings: teams.map((t, i) => ({ team_id: t.id, rank: ranks[i], record: "2-1" })),
    app: {
      espn: { league_id: "999", season: espnSeason, first_day: "2026-10-20", tz: "America/New_York" },
      coins: {
        1: { total: 345, weeks: [W(1, 100, "Win", "Played"), W(2, 125, "Win", "Played", "Hot hand · 2 straight"),
                                  W(3, 120, "Win", "Played", "On fire · 3 straight")] },
        2: { total: 70, weeks: [W(1, 20, "Played"), W(2, 10, "Under a cloud"), W(3, 40, "Played")] },
        3: { total: 600, weeks: [W(1, 200, "Win", "Played", "Top score", "Upset"), W(2, 10, "Under a cloud"),
                                  W(3, 390, "Win", "Played")] },
      },
    },
    _owners: owners || { 1: "{M-1}", 2: "{M-2}", 3: "{M-3}" },
  };
}

// ------------------------------------------------------------------------------------------ the world around the Worker
function kv() {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, String(v)); } };
}
let snap = league();
const OTHER = [{ id: 1, name: "Splash Bros", abbrev: "SPL", owner: "{X-1}" }, { id: 2, name: "Board Men", abbrev: "BRD", owner: "{X-2}" },
               { id: 3, name: "Fast Breakers", abbrev: "FST", owner: "{X-3}" }, { id: 4, name: "Zone Defense", abbrev: "ZON", owner: "{X-4}" }];
function espnJson(teams, name) {                 // enough of ESPN's league views: teams with records and rosters, this week's games
  return {
    settings: { name, scoringSettings: { scoringType: "H2H_POINTS" }, tradeSettings: { deadlineDate: deadline } }, status: { currentMatchupPeriod: 3 },
    teams: teams.map((t, i) => ({
      id: t.id, name: t.name, abbrev: t.abbrev, primaryOwner: t.owner, owners: [t.owner], playoffSeed: i + 1,
      record: { overall: { wins: 3 - i, losses: i, ties: 0, pointsFor: 900 - i * 50, streakType: "WIN", streakLength: 1 } },
      roster: { entries: [
        { lineupSlotId: 0, injuryStatus: "ACTIVE", playerPoolEntry: { player: { fullName: "Guard " + t.id, proTeamId: 13, eligibleSlots: [0, 1, 5, 11, 12] } } },
        { lineupSlotId: 12, injuryStatus: "DAY_TO_DAY", playerPoolEntry: { player: { fullName: "Bench " + t.id, proTeamId: 9, eligibleSlots: [3, 4, 9] } } },
      ] },
    })),
    schedule: [
      { matchupPeriodId: 2, home: { teamId: teams[0].id, totalPoints: 1 }, away: { teamId: teams[1].id, totalPoints: 2 }, winner: "AWAY" },
      { matchupPeriodId: 3, home: { teamId: teams[0].id, totalPoints: 100, totalPointsLive: 101.5 }, away: { teamId: teams[1].id, totalPoints: 90, totalPointsLive: 95 }, winner: "UNDECIDED" },
      ...(teams[3] ? [{ matchupPeriodId: 3, home: { teamId: teams[2].id, totalPoints: 80 }, away: { teamId: teams[3].id, totalPoints: 85 }, winner: "UNDECIDED" }] : []),
    ],
  };
}
const abbrev = { 1: "ALP", 2: "BET", 3: "GAM" };
// Every player's team on ESPN right now (id 101: team 1's first, and so on; 0: a free agent), which the trade tests change
let onTeam = {}, tradeBusy = new Set(), deadline = null;
const resetPlayers = () => { onTeam = Object.fromEntries([1, 2, 3].flatMap((t) => [1, 2, 3, 4].map((k) => [t * 100 + k, t]))); tradeBusy = new Set(); deadline = null; };
resetPlayers();
const poolJson = (ids) => ({ players: ids.filter((id) => id in onTeam).map((id) => ({
  id, onTeamId: onTeam[id], status: onTeam[id] ? "ONTEAM" : "FREEAGENT", tradeLocked: tradeBusy.has(id),
  player: { id, fullName: "Player " + id, proTeamId: 13, eligibleSlots: [0, 1, 5, 11, 12] } })) });
let espnCalls = 0;
globalThis.fetch = async (u, init) => {
  u = String(u);
  if (u.includes("/catalog.json")) return Response.json(catalog);
  if (u.includes("/snapshot.json")) return Response.json(snap);
  if (u.startsWith("https://espn.test/")) {
    espnCalls++;
    const id = (u.match(/leagues\/(\d+)/) || [])[1];
    if (u.includes("kona_player_info")) return Response.json(poolJson(JSON.parse(init.headers["x-fantasy-filter"]).players.filterIds.value));
    if (id === "666") return new Response("private", { status: 401 });               // a private league
    if (id === "777") return Response.json(espnJson(OTHER, "Hoops Crew"));           // someone else's league
    return Response.json(espnJson(snap.teams.map((t) => ({ id: t.id, name: t.name, abbrev: abbrev[t.id], owner: snap._owners[t.id] })), "Test"));
  }
  return new Response("nope", { status: 404 });
};
let n = 0;
const env = (store = kv()) => ({ ACCOUNTS: store, SNAPSHOT_URL: `https://data.test/${++n}/snapshot.json`, ESPN_BASE: "https://espn.test" });

async function call(e, path, body, token) {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0." + (n % 200) };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await worker.fetch(new Request("https://bot.test" + path, { method: body === undefined ? "GET" : "POST", headers,
                                                                        body: body === undefined ? undefined : JSON.stringify(body) }), e);
  return { status: r.status, json: r.status === 204 ? null : await r.json(), headers: r.headers };
}

const keyOf = (pw) => createHash("sha256").update(pw).digest("hex");   // what a phone sends (it stretches the password)

async function account(e, user, pw = "password-" + user) {   // signed up, or signed in when the name is taken by this test
  let r = await call(e, "/api/signup", { user, key: keyOf(pw) });
  if (r.status === 409) r = await call(e, "/api/signin", { user, key: keyOf(pw) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

async function linkEspn(e, token, team) {        // the dance: ask for a code, "set" it on ESPN, check
  const start = await call(e, "/api/link/start", { team }, token);
  assert.equal(start.status, 200);
  const was = abbrev[team];
  abbrev[team] = start.json.code.toLowerCase();  // ESPN keeps whatever case the owner typed
  const done = await call(e, "/api/link/check", { challenge: start.json.challenge }, token);
  abbrev[team] = was;
  assert.equal(done.status, 200, JSON.stringify(done.json));
  return done.json;
}

async function signIn(e, team) {                 // team's owner: their account (named after the team), connected to it
  const user = snap.teams.find((t) => t.id === team).name;
  const a = await account(e, user);
  return a.me.team === team ? a : { token: a.token, me: await linkEspn(e, a.token, team) };
}

// ------------------------------------------------------------------------------------------ the tests
test("levels follow 40·n·(n-1) and the weekly labels become achievements", () => {
  assert.deepEqual([0, 79, 80, 239, 240, 3599, 3600, 15200].map((x) => levelOf(x)), [1, 1, 2, 2, 3, 9, 10, 20]);
  const got = playAchievements(league().app.coins[3].weeks);
  assert.deepEqual([...got].sort(), ["first-w", "giant-killer", "tipoff", "top-dog", "bounce-back"].sort());
  assert.ok(playAchievements([W(1, 0, "Win", "On fire · 5 straight")]).has("unstoppable"));
});

test("CORS: any page may ask, and the answers say so", async () => {
  const e = env();
  const pre = await worker.fetch(new Request("https://bot.test/api/me", { method: "OPTIONS" }), e);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  const looks = await call(e, "/api/looks");
  assert.equal(looks.status, 200);
  assert.equal(looks.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(looks.json.teams, {});
});

test("accounts: a username and a password, which only the right key opens", async () => {
  const e = env();
  const up = await call(e, "/api/signup", { user: "Dunk.Master", key: keyOf("hunter22") });
  assert.equal(up.status, 200);
  assert.equal(up.json.me.user, "Dunk.Master");
  assert.equal(up.json.me.linked, false);
  assert.equal(up.json.me.team, null);
  assert.equal(up.json.me.tag, "Dunk.Master");
  assert.equal((await call(e, "/api/signup", { user: "dunk.master", key: keyOf("x") })).status, 409);   // names ignore case
  assert.equal((await call(e, "/api/signup", { user: "a b", key: keyOf("x") })).status, 400);
  assert.equal((await call(e, "/api/signup", { user: "Swish", key: "hunter22" })).status, 400);   // never a raw password
  assert.equal((await call(e, "/api/signin", { user: "Dunk.Master", key: keyOf("hunter23") })).status, 403);
  assert.equal((await call(e, "/api/signin", { user: "Nobody", key: keyOf("hunter22") })).status, 403);
  const back = await call(e, "/api/signin", { user: "DUNK.MASTER", key: keyOf("hunter22") });
  assert.equal(back.status, 200);
  assert.equal((await call(e, "/api/me", undefined, back.json.token)).json.user, "Dunk.Master");
  const stored = [...e.ACCOUNTS.m.values()].join(" ");
  assert.ok(!stored.includes("hunter22") && !stored.includes(keyOf("hunter22")));        // not the password, not the key
});

test("connecting to ESPN: the code has to show on ESPN, in any case, and only for the one who asked", async () => {
  const e = env();
  const mine = await account(e, "Owner1"), theirs = await account(e, "Sneaky");
  const start = await call(e, "/api/link/start", { team: 1 }, mine.token);
  assert.match(start.json.code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(start.json.abbrev, "ALP");
  const early = await call(e, "/api/link/check", { challenge: start.json.challenge }, mine.token);
  assert.equal(early.status, 409);
  assert.equal(early.json.abbrev, "ALP");

  const other = await call(e, "/api/link/start", { team: 1 }, theirs.token);   // someone else asks for team 1 too
  assert.notEqual(other.json.code, start.json.code);
  abbrev[1] = start.json.code.toLowerCase();                                   // the owner sets their code
  assert.equal((await call(e, "/api/link/check", { challenge: other.json.challenge }, theirs.token)).status, 409);
  const ok = await call(e, "/api/link/check", { challenge: start.json.challenge }, mine.token);
  abbrev[1] = "ALP";
  assert.equal(ok.status, 200);
  assert.equal(ok.json.team, 1);
  assert.equal(ok.json.linked, true);
  assert.equal(ok.json.user, "Owner1");

  const forged = start.json.challenge.replace(/^./, (c) => (c === "e" ? "f" : "e"));
  assert.equal((await call(e, "/api/link/check", { challenge: forged }, mine.token)).status, 400);
  assert.equal((await call(e, "/api/link/start", { team: 42 }, mine.token)).status, 404);
  assert.equal((await call(e, "/api/link/start", { team: 1 })).status, 401);                     // signed in first
});

test("one account per ESPN team: a second account can't take a connected team", async () => {
  const store = kv(), e = env(store);
  await giveCode(store, 1, "lemon-otter-swish");
  const first = await account(e, "First");
  assert.equal((await call(e, "/api/link/code", { team: 1, code: "lemon-otter-swish" }, first.token)).status, 200);
  const second = await account(e, "Second");
  const r = await call(e, "/api/link/code", { team: 1, code: "lemon-otter-swish" }, second.token);
  assert.equal(r.status, 409);
  assert.match(r.json.error, /another account/);
});

test("a forgotten password: the team's code sets a new one and signs every other phone out", async () => {
  const store = kv(), e = env(store);
  await giveCode(store, 2, "rocket-maple-tiger");
  const a = await account(e, "Forgetful", "old-password");
  await call(e, "/api/link/code", { team: 2, code: "rocket-maple-tiger" }, a.token);
  assert.equal((await call(e, "/api/reset", { team: 2, code: "rocket-maple-lion" })).status, 403);
  const who = await call(e, "/api/reset", { team: 2, code: "Rocket Maple Tiger" });            // 1: the code gives the username
  assert.equal(who.status, 200);
  assert.equal(who.json.user, "Forgetful");
  assert.equal((await call(e, "/api/reset", { ticket: who.json.ticket + "x", key: keyOf("new-password") })).status, 410);
  const r = await call(e, "/api/reset", { ticket: who.json.ticket, key: keyOf("new-password") });  // 2: the new password
  assert.equal(r.status, 200);
  assert.equal(r.json.me.user, "Forgetful");
  assert.equal((await call(e, "/api/me", undefined, a.token)).status, 401);                     // the old session ended
  assert.equal((await call(e, "/api/signin", { user: "Forgetful", key: keyOf("old-password") })).status, 403);
  assert.equal((await call(e, "/api/signin", { user: "Forgetful", key: keyOf("new-password") })).status, 200);
  await giveCode(store, 3, "lime-crab-dunk");
  assert.equal((await call(e, "/api/reset", { team: 3, code: "lime-crab-dunk" })).status, 404);   // nobody's yet
});

test("one outfit per team on the public list, whatever was there before", async () => {
  const store = kv(), e = env(store);
  await store.put("looks:999", JSON.stringify({ "{M-1}": { team: 1, season: "2026-27", on: {}, num: null, tag: "Old", lvl: 1 } }));
  await signIn(e, 1);
  const L = JSON.parse(await store.get("looks:999"));
  assert.equal(Object.values(L).filter((x) => x.team === 1).length, 1);
  assert.equal((await call(e, "/api/looks")).json.teams[1].tag, "Alpha");
});

test("an old code expires", async () => {
  const e = env();
  const a = await account(e, "Slowpoke");
  const start = await call(e, "/api/link/start", { team: 2 }, a.token);
  const now = Date.now;
  Date.now = () => now() + 16 * 60e3;
  try {
    assert.equal((await call(e, "/api/link/check", { challenge: start.json.challenge }, a.token)).status, 410);
  } finally {
    Date.now = now;
  }
});

test("XP is every coin earned plus achievements; levels pay coins and give their items, once", async () => {
  const e = env();
  const { token, me } = await signIn(e, 1);
  const want = ["tipoff", "first-w", "hot-hand", "on-fire"];
  for (const a of want) assert.ok(me.ach[a], a);
  const xp = 345 + want.reduce((s, a) => s + ach.get(a), 0) + ach.get("legendary") * 0;
  assert.equal(me.xp >= xp, true);
  assert.equal(me.level, levelOf(me.xp));
  assert.ok(me.xpFrom <= me.xp && me.xp < me.xpTo);
  const rewards = catalog.rewards.filter(([lvl]) => lvl <= me.level).map(([, id]) => id);
  for (const id of rewards) assert.ok(me.own.includes(id), id);
  assert.equal(me.coins.earned, 345 + catalog.levels.coins * ((me.level * (me.level + 1)) / 2 - 1));
  assert.equal(me.wallet, me.coins.earned);
  assert.equal(me.title, catalog.titles.filter(([lvl]) => lvl <= me.level).pop()[1]);

  const again = (await call(e, "/api/me", undefined, token)).json;           // nothing doubles up on a second look
  assert.deepEqual(again.ach, me.ach);
  assert.equal(new Set(again.own).size, again.own.length);
  assert.deepEqual(again.fresh, { ach: [], items: [] });
});

test("sessions: a bad or missing token is refused, and signing out everywhere ends them all", async () => {
  const e = env();
  const { token } = await signIn(e, 2);
  assert.equal((await call(e, "/api/me")).status, 401);
  assert.equal((await call(e, "/api/me", undefined, token.slice(0, -2) + "xx")).status, 401);
  assert.equal((await call(e, "/api/me", undefined, token)).status, 200);
  const second = (await signIn(e, 2)).token;
  assert.equal((await call(e, "/api/signout-all", {}, token)).status, 200);
  assert.equal((await call(e, "/api/me", undefined, token)).status, 401);
  assert.equal((await call(e, "/api/me", undefined, second)).status, 401);
  assert.equal((await call(e, "/api/me", undefined, (await signIn(e, 2)).token)).status, 200);
});

test("buying: the shop's rules hold, and a purchase is worn and shown to everyone", async () => {
  const e = env();
  const { token, me } = await signIn(e, 3);                                    // 600 coins, a few levels up
  const buy = (item) => call(e, "/api/buy", { item }, token);
  assert.equal((await buy("nope.nothing")).status, 404);
  assert.equal((await buy("hat.crown")).status, 403);                         // a level reward
  assert.equal((await buy("gear.champchain")).status, 403);                   // an achievement's prize
  const locked = catalog.items.find((it) => !it.reward && !it.ach && it.level > me.level);
  assert.equal((await buy(locked.id)).status, 403);
  const pricey = catalog.items.filter((it) => !it.reward && !it.ach && it.level <= me.level && it.price > me.wallet)[0];
  if (pricey) assert.equal((await buy(pricey.id)).status, 402);
  const cap = catalog.items.find((it) => it.id === "hat.snapback");
  const r = await buy(cap.id);
  assert.equal(r.status, 200);
  assert.ok(r.json.own.includes(cap.id));
  assert.equal(r.json.on.hat, cap.id);
  assert.equal(r.json.coins.spent, cap.price);
  assert.equal(r.json.wallet, r.json.coins.earned - cap.price);              // (the first buy is an achievement: maybe a level, and its coins)
  assert.ok(r.json.ach["fresh-fit"]);
  assert.equal((await buy(cap.id)).status, 409);
  const looks = (await call(e, "/api/looks")).json.teams;
  assert.equal(looks[3].on.hat, cap.id);
  assert.equal(looks[3].tag, "Gamma");
  assert.equal(looks[3].lvl, r.json.level);
});

test("wearing only what you own; who the player is only from the Locker's choices", async () => {
  const e = env();
  const { token, me } = await signIn(e, 1);
  const wear = (on, body) => call(e, "/api/wear", body === undefined ? { on } : { on, body }, token);
  assert.equal((await wear({ hat: "hat.wizard" })).status, 400);
  assert.equal((await wear({ face: "hat.party" })).status, 400);              // an item in the wrong slot
  const reward = me.own.find((id) => id === "hat.party");
  const ok = await wear({ hat: reward });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.on.hat, "hat.party");
  assert.equal(ok.json.body, null);                                          // the team's own look, so far
  assert.ok(!ok.json.ach["fresh-face"]);

  const body = { skin: 9, hair: "locs", hc: 7, beard: "beard", num: "23" };
  const made = await wear({ hat: reward }, body);
  assert.equal(made.status, 200);
  assert.deepEqual(made.json.body, body);
  assert.equal(made.json.num, "23");
  assert.ok(made.json.ach["fresh-face"]);
  const pub = (await call(e, "/api/looks")).json.teams[1];
  assert.deepEqual(pub.body, body);
  assert.equal(pub.on.hat, "hat.party");
  for (const bad of [{ skin: 99 }, { skin: "2" }, { hair: "megafro" }, { hair: "<b>" }, { hc: 3 }, { beard: "santa" },
                     { num: "123" }, { num: "x" }, [1, 2]]) {
    assert.equal((await wear({}, bad)).status, 400, JSON.stringify(bad));    // a premium style is an item, not a body
  }
  const older = await call(e, "/api/wear", { on: {}, num: "7" }, token);    // an app from before the Locker
  assert.equal(older.status, 200);
  assert.deepEqual(older.json.body, { ...body, num: "7" });
  assert.equal((await wear({}, null)).json.body, null);                      // back to the team's own look
});

test("the locker keeps outfits: what you own, in its six slots", async () => {
  const e = env();
  const { token } = await signIn(e, 1);
  const fit = (slot, f) => call(e, "/api/fit", { slot, fit: f }, token);
  const r = await fit(0, { on: { hat: "hat.party" }, body: { hair: "afro", skin: 4 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.fits.length, catalog.fits);
  assert.deepEqual([r.json.fits[0].on, r.json.fits[0].body], [{ hat: "hat.party" }, { hair: "afro", skin: 4 }]);
  assert.ok(r.json.fits.slice(1).every((f) => f === null));
  assert.ok(r.json.ach["fit-check"]);
  assert.equal((await fit(catalog.fits, { on: {} })).status, 400);
  assert.equal((await fit(-1, { on: {} })).status, 400);
  assert.equal((await fit(1, { on: { hat: "hat.wizard" } })).status, 400);  // not yours
  assert.equal((await fit(1, { on: {}, body: { hair: "nope" } })).status, 400);
  const cleared = await fit(0, null);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.fits[0], null);
  assert.ok(cleared.json.ach["fit-check"]);                                  // achievements stay earned
});

test("items now free in the Locker: their coins come back and the look they gave stays", async () => {
  const store = kv(), e = env(store);
  const { me } = await signIn(e, 1);
  const key = "acct:999:" + me.id, doc = JSON.parse(store.m.get(key));
  Object.assign(doc, { own: [...doc.own, "hair.afro", "hair.band", "gear.number"], spent: (doc.spent || 0) + 370, num: "8",
                       on: { ...doc.on, hair: "hair.afro", number: "gear.number" } });
  store.m.set(key, JSON.stringify(doc));
  const now = (await call(e, "/api/me", undefined, (await account(e, "Alpha")).token)).json;
  assert.ok(!now.own.some((id) => id.startsWith("hair.") || id === "gear.number"));
  assert.equal(now.coins.spent, me.coins.spent);                             // 120 + 150 + 100 back
  assert.deepEqual(now.body, { hair: "afro", num: "8" });                    // the afro it wore and its number
  assert.equal(now.on.hair, undefined);
  assert.equal(now.on.number, undefined);
  assert.equal(JSON.parse(store.m.get(key)).num, undefined);

  // an app from before the Locker whose first call after the change is a wear (with the old items on): the same
  const token = (await account(e, "Alpha")).token;                           // (signed in before the change)
  const old = JSON.parse(store.m.get(key));
  Object.assign(old, { own: [...old.own, "hair.hitop"], on: { hair: "hair.hitop" }, num: "12", body: null });
  store.m.set(key, JSON.stringify(old));
  const worn = (await call(e, "/api/wear", { on: { hair: "hair.hitop" }, num: "12" }, token)).json;
  assert.deepEqual(worn.body, { hair: "hitop", num: "12" });
  assert.ok(!worn.own.includes("hair.hitop"));
  const kept = JSON.parse(store.m.get(key));
  assert.deepEqual(kept.body, { hair: "hitop", num: "12" });
  assert.ok(!kept.own.includes("hair.hitop") && !("num" in kept));
});

test("gamer tags: sensible and nobody else's", async () => {
  const e = env();
  const a = await signIn(e, 1);
  await signIn(e, 2);
  const tag = (t) => call(e, "/api/tag", { tag: t }, a.token);
  assert.equal((await tag("x")).status, 400);
  assert.equal((await tag("<script>")).status, 400);
  assert.equal((await tag("beta")).status, 409);
  const ok = await tag("Air Ball  King");
  assert.equal(ok.status, 200);
  assert.equal(ok.json.tag, "Air Ball King");
  assert.equal((await call(e, "/api/looks")).json.teams[1].tag, "Air Ball King");
});

test("the end of a season: the champion's chain for first, the plunger for last", async () => {
  snap = league({ over: true, ranks: [1, 3, 2] });
  try {
    const e = env();
    const first = (await signIn(e, 1)).me, last = (await signIn(e, 2)).me;
    assert.ok(first.ach.champion && first.ach.podium && first.ach["iron-man"]);
    assert.ok(first.own.includes("gear.champchain"));
    assert.equal(first.titles, 1);
    assert.ok(last.ach["rock-bottom"] && !last.ach.champion);
    assert.ok(last.own.includes("back.plunger"));
  } finally {
    snap = league();
  }
});

test("a new season: the same member on a new team keeps everything and adds to it", async () => {
  const store = kv();
  const e = env(store);
  const before = (await signIn(e, 1)).me;
  const token = (await signIn(e, 1)).token;
  snap = league({ season: "2027-28", espnSeason: 2028, owners: { 1: "{M-3}", 2: "{M-2}", 3: "{M-1}" } });   // M-1 now has team 3
  try {
    const now = (await call(env(store), "/api/me", undefined, token)).json;
    assert.equal(now.team, 3);
    assert.equal(now.season, "2027-28");
    assert.deepEqual(now.seasons.map((s) => s.season), ["2027-28", "2026-27"]);
    assert.equal(now.coins.career, 345 + 600);
    assert.ok(now.ach.veteran);
    assert.ok(now.xp > before.xp);
    for (const id of before.own) assert.ok(now.own.includes(id));
  } finally {
    snap = league();
  }
});

test("without a KV store, the API says accounts aren't on yet", async () => {
  const r = await worker.fetch(new Request("https://bot.test/api/looks"), { SNAPSHOT_URL: "https://data.test/x/snapshot.json" });
  assert.equal(r.status, 503);
  assert.ok(espnCalls > 0);
});

// ------------------------------------------------------------------------------------------ team codes
async function giveCode(store, team, code) {     // what codes.mjs does: the hash, into KV
  const doc = JSON.parse((await store.get("codes:999")) || "{}");
  doc[team] = { hash: await codeHash("999", team, code), at: "2026-12-17" };
  await store.put("codes:999", JSON.stringify(doc));
}

test("codes: three of 512 words, read however they're typed", () => {
  assert.equal(WORDS.length, 512);
  assert.equal(new Set(WORDS).size, 512);
  assert.ok(WORDS.every((w) => /^[a-z]{3,7}$/.test(w)));
  assert.match(makeCode(), /^[a-z]+-[a-z]+-[a-z]+$/);
  assert.equal(normCode("  Rocket MAPLE  tiger "), "rocket-maple-tiger");
  assert.equal(normCode("rocket_maple-tiger!"), "rocket-maple-tiger");
});

test("connecting with a team code: the right one, typed any way, and nothing else", async () => {
  const store = kv(), e = env(store);
  await giveCode(store, 2, "rocket-maple-tiger");
  const a = await account(e, "Beta Owner".replace(" ", "_"));
  const link = (team, code) => call(e, "/api/link/code", { team, code }, a.token);
  assert.equal((await link(2, "rocket-maple-lion")).status, 403);
  assert.equal((await link(3, "rocket-maple-tiger")).status, 404);                      // that team has no code yet
  assert.equal((await link(2, "rocket")).status, 400);
  const ok = await link(2, " Rocket Maple TIGER ");
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.team, 2);
  assert.equal(ok.json.linked, true);
  assert.ok(!(await store.get("codes:999")).includes("rocket"));                        // only the hash is kept
});

test("wrong guesses are limited", async () => {
  const store = kv(), e = env(store);
  await giveCode(store, 1, "lemon-otter-swish");
  const a = await account(e, "Guesser");
  let last;
  for (let i = 0; i < 12; i++) last = await call(e, "/api/link/code", { team: 1, code: "lemon-otter-" + WORDS[i] }, a.token);
  assert.equal(last.status, 429);
});

test("the commissioner's tools: every team's code status, a new code that replaces the old", async () => {
  const store = kv(), e = { ...env(store), COMMISSIONER_TEAM: "1" };
  const boss = await signIn(e, 1);
  assert.equal(boss.me.commissioner, true);
  const list = await call(e, "/api/admin/codes", undefined, boss.token);
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.teams.map((t) => [t.id, t.at]), [[1, null], [2, null], [3, null]]);
  const first = (await call(e, "/api/admin/code", { team: 2 }, boss.token)).json.code;
  const second = (await call(e, "/api/admin/code", { team: 2 }, boss.token)).json.code;
  assert.match(second, /^[a-z]+-[a-z]+-[a-z]+$/);
  assert.notEqual(first, second);
  const owner = await account(e, "TeamTwo");
  assert.equal((await call(e, "/api/link/code", { team: 2, code: first }, owner.token)).status, 403);  // the old one stopped working
  const two = await call(e, "/api/link/code", { team: 2, code: second }, owner.token);
  assert.equal(two.status, 200);
  assert.equal(two.json.commissioner, undefined);
  assert.equal((await call(e, "/api/admin/codes", undefined, owner.token)).status, 403);             // owners aren't commissioners
  assert.equal((await call(e, "/api/admin/code", { team: 1 }, owner.token)).status, 403);
  assert.ok((await call(e, "/api/admin/codes", undefined, boss.token)).json.teams.find((t) => t.id === 2).at);
});

test("shared cards: a link that unfurls into the picture, made by connected accounts only", async () => {
  const store = kv(), e = env(store);
  const png = (w, h, salt = 0) => {              // enough of a PNG for the server's check: its signature and size
    const b = new Uint8Array(64), v = new DataView(b.buffer);
    b.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    v.setUint32(8, 13);
    b.set([73, 72, 68, 82], 12);
    v.setUint32(16, w);
    v.setUint32(20, h);
    b[24] = 8; b[25] = 6; b[40] = salt;
    return Buffer.from(b).toString("base64");
  };
  const loner = await account(e, "loner");       // signed up, never connected to a team
  assert.equal((await call(e, "/api/share", { png: png(1080, 1080) }, loner.token)).status, 403);
  assert.equal((await call(e, "/api/share", { png: png(1080, 1080) })).status, 401);
  const { token } = await signIn(e, 1);
  const card = png(1080, 1080);
  const r = await call(e, "/api/share", { png: card, title: "Week 8 recap: <script>alert(1)</script>", text: "Make fantasy more fun.", go: "recap-8-1" }, token);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.url, /^https:\/\/bot\.test\/s\/[A-Za-z0-9_-]{12}$/);
  assert.equal((await call(e, "/api/share", { png: card, title: "again" }, token)).json.id, r.json.id);   // the same card, the same link
  assert.equal((await call(e, "/api/share", { png: png(100, 100) }, token)).status, 400);                 // not one of the app's cards
  assert.equal((await call(e, "/api/share", { png: Buffer.from("not a png at all, really").toString("base64") }, token)).status, 400);

  const page = await worker.fetch(new Request(r.json.url), e), html = await page.text();
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html/);
  assert.match(page.headers.get("content-security-policy"), /default-src 'none'/);
  assert.ok(html.includes('<meta property="og:image" content="' + r.json.url + '.png">'));
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'));
  assert.ok(html.includes('content="3; url=https://will0wot.github.io/Fantasy_Calculator/#recap-8-1"'));
  assert.ok(!html.includes("<script>") && html.includes("&lt;script&gt;"));
  const pic = await worker.fetch(new Request(r.json.url + ".png"), e);
  assert.equal(pic.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await pic.arrayBuffer()), Buffer.from(card, "base64"));

  const odd = await call(e, "/api/share", { png: png(1080, 1080, 7), title: "x", go: "javascript:alert(1)" }, token);   // somewhere else: the app
  assert.ok((await (await worker.fetch(new Request(odd.json.url), e)).text()).includes('content="3; url=https://will0wot.github.io/Fantasy_Calculator/"'));
  const gone = await worker.fetch(new Request("https://bot.test/s/AAAAAAAAAAAA"), e);
  assert.equal(gone.status, 302);
  assert.equal(gone.headers.get("location"), "https://will0wot.github.io/Fantasy_Calculator/");
  assert.equal((await worker.fetch(new Request("https://bot.test/s/AAAAAAAAAAAA.png"), e)).status, 404);
});

test("friends: a code, a request, a yes, and each other's teams (from any public league)", async () => {
  const store = kv(), e = env(store);
  const a = await signIn(e, 1), b = await signIn(e, 2);
  const fa = (await call(e, "/api/friends", undefined, a.token)).json;
  assert.match(fa.code, /^[BCDFGHJKLMNPQRSTVWXZ]{8}$/);
  assert.equal((await call(e, "/api/friends", undefined, a.token)).json.code, fa.code);                 // made once
  assert.equal((await call(e, "/api/friends/add", { code: "BBBBBBBB" }, b.token)).status, 404);
  assert.equal((await call(e, "/api/friends/add", { code: fa.code }, a.token)).status, 400);              // your own
  const sent = (await call(e, "/api/friends/add", { code: fa.code.slice(0, 4).toLowerCase() + "-" + fa.code.slice(4) }, b.token)).json;
  assert.deepEqual(sent.out.map((x) => x.tag), [a.me.tag]);
  assert.equal((await call(e, "/api/me", undefined, a.token)).json.friendsIn, 1);
  assert.equal((await call(e, "/api/friends/team", { id: b.me.id }, a.token)).status, 403);              // not friends yet

  const yes = (await call(e, "/api/friends/answer", { id: b.me.id, yes: true }, a.token)).json;
  assert.equal(yes.inb.length, 0);
  const fb = yes.friends[0];
  assert.equal(fb.id, b.me.id);
  assert.deepEqual(fb.team, { league: "999", id: 2, home: true, name: "Beta", lname: "Test" });
  assert.equal(fb.rec, "2-1");
  assert.deepEqual(fb.game, { pts: 95, cats: null, opp: { id: 1, name: "Alpha", pts: 101.5, cats: null }, done: false, result: null });
  assert.ok(fb.look && fb.look.on);
  assert.equal((await call(e, "/api/friends", undefined, b.token)).json.friends[0].id, a.me.id);           // both ways

  const page = (await call(e, "/api/friends/team", { id: b.me.id }, a.token)).json;
  assert.equal(page.league.name, "Test");
  assert.deepEqual(page.team.roster.map((p) => [p.name, p.pos, p.nba, p.hurt, p.slot]),
                   [["Guard 2", "PG/SG", "LAL", "", "start"], ["Bench 2", "PF/C", "GS", "DTD", "bench"]]);
  assert.equal(page.team.rank, 2);

  // a friend from another league: an account that connects its team there, proved on ESPN the same way
  const c = await account(e, "outsider");
  assert.equal((await call(e, "/api/link/league", { league: "666" }, c.token)).status, 403);             // private
  assert.equal((await call(e, "/api/link/league", { league: "abc" }, c.token)).status, 400);
  const other = (await call(e, "/api/link/league", { league: "777" }, c.token)).json;
  assert.equal(other.name, "Hoops Crew");
  assert.deepEqual(other.teams.map((t) => t.name), ["Splash Bros", "Board Men", "Fast Breakers", "Zone Defense"]);
  const start = (await call(e, "/api/link/start", { team: 3, league: "777" }, c.token)).json;
  assert.equal(start.lname, "Hoops Crew");
  assert.equal((await call(e, "/api/link/check", { challenge: start.challenge }, c.token)).status, 409);  // ESPN still shows FST
  OTHER[2].abbrev = start.code;
  const me = (await call(e, "/api/link/check", { challenge: start.challenge }, c.token)).json;
  OTHER[2].abbrev = "FST";
  assert.equal(me.linked, false);
  assert.deepEqual(me.ext, { league: "777", team: 3, name: "Fast Breakers", lname: "Hoops Crew" });
  const fc = (await call(e, "/api/friends", undefined, c.token)).json.code;
  await call(e, "/api/friends/add", { code: fc }, a.token);
  const both = (await call(e, "/api/friends/add", { code: fa.code }, c.token)).json;                      // they asked first: friends
  assert.deepEqual(both.friends.map((x) => x.id), [a.me.id]);
  const card = (await call(e, "/api/friends", undefined, a.token)).json.friends.find((x) => x.id === me.id);
  assert.deepEqual(card.team, { league: "777", id: 3, home: false, name: "Fast Breakers", lname: "Hoops Crew" });
  assert.equal(card.look, undefined);
  assert.deepEqual([card.rec, card.rank, card.size, card.game.opp.name, card.game.pts], ["1-2", 3, 4, "Zone Defense", 80]);
  const theirs = (await call(e, "/api/friends/team", { id: me.id }, a.token)).json;
  assert.equal(theirs.league.name, "Hoops Crew");
  assert.equal(theirs.team.name, "Fast Breakers");

  const gone = (await call(e, "/api/friends/remove", { id: b.me.id }, a.token)).json;                      // no longer friends
  assert.deepEqual(gone.friends.map((x) => x.id), [me.id]);
  assert.equal((await call(e, "/api/friends", undefined, b.token)).json.friends.length, 0);
  assert.equal((await call(e, "/api/friends/team", { id: b.me.id }, a.token)).status, 403);
});

// ------------------------------------------------------------------------------------------ trade offers
async function traders() {                       // Alpha and Beta with accounts (Gamma has none)
  resetPlayers();
  forget();                                      // the league's rules are kept for a minute
  snap = league();
  const e = env(), a = await signIn(e, 1), b = await signIn(e, 2);
  const as = (who) => ({ get: async () => (await call(e, "/api/trades", undefined, who.token)).json,
                         post: (path, body) => call(e, "/api/trades/" + path, body, who.token),
                         me: async () => (await call(e, "/api/me", undefined, who.token)).json });
  return { e, a: as(a), b: as(b) };
}
const only = (r) => { assert.equal(r.offers.length, 1, JSON.stringify(r)); return r.offers[0]; };

test("trade offers: sent, seen by the other team, accepted, then made on ESPN", async () => {
  const { a, b } = await traders();
  assert.deepEqual(await a.get(), { offers: [], teams: [1, 2] });
  assert.deepEqual((await b.me()).offers, { in: 0, ans: 0 });
  const sent = await a.post("send", { to: 2, give: [101, 102], get: [201], note: "  two for one,\n  you need depth  " });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const o = only(sent.json);
  assert.deepEqual([o.from, o.to, o.state, o.note], [1, 2, "open", "two for one, you need depth"]);
  assert.deepEqual(o.give, [101, 102].map((id) => ({ id, name: "Player " + id, pos: "PG/SG", nba: "LAL" })));      // names from ESPN, not the phone
  assert.deepEqual((await b.me()).offers, { in: 1, ans: 0 });
  assert.equal((await a.me()).offers.in, 0);
  assert.equal((await a.post("answer", { id: o.id, yes: true })).status, 404);                                      // not yours to answer
  assert.equal(only((await b.post("answer", { id: o.id, yes: true })).json).state, "accepted");
  const seen = (await a.me()).offers;
  assert.ok(seen.in === 0 && seen.ans > 0);
  assert.equal((await b.post("answer", { id: o.id, yes: false })).status, 409);                                     // answered already

  onTeam[101] = onTeam[102] = 2;                 // the trade goes through on ESPN
  onTeam[201] = 1;
  assert.equal(only(await a.get()).state, "done");
  onTeam[201] = 0;                               // and stays done when someone in it moves on
  assert.equal(only(await a.get()).state, "done");
  assert.equal(only(await b.get()).state, "done");
});

test("trade offers: what can't be sent", async () => {
  const { e, a } = await traders(), send = async (body) => (await a.post("send", body)), no = async (body, status, words) => {
    const r = await send(body);
    assert.equal(r.status, status, JSON.stringify(r.json));
    assert.match(r.json.error, words);
  };
  await no({ to: 1, give: [101], get: [102] }, 400, /another team/);
  await no({ to: 9, give: [101], get: [901] }, 400, /another team/);
  await no({ to: 2, give: [], get: [201] }, 400, /at least one/);
  await no({ to: 2, give: ["x", -5, 1.5], get: [201] }, 400, /at least one/);
  await no({ to: 2, give: [1, 2, 3, 4, 5, 6, 7], get: [201] }, 400, /At most 6/);
  await no({ to: 3, give: [101], get: [301] }, 409, /Gamma has no account/);
  await no({ to: 2, give: [201], get: [202] }, 409, /Player 201 isn't on your team/);
  await no({ to: 2, give: [101], get: [301] }, 409, /Player 301 isn't on Beta/);
  await no({ to: 2, give: [101], get: [999] }, 409, /One of those players isn't on Beta/);
  tradeBusy.add(202);
  await no({ to: 2, give: [101], get: [202] }, 409, /Player 202 is in another trade/);
  assert.equal((await send({ to: 2, give: [101], get: [201] })).status, 200);
  await no({ to: 2, give: [101], get: [201] }, 409, /already offered/);
  const stranger = await account(e, "stranger");
  assert.equal((await call(e, "/api/trades", undefined, stranger.token)).status, 403);                              // no team here
  assert.equal((await call(e, "/api/me", undefined, stranger.token)).json.offers, null);
  assert.equal((await call(e, "/api/trades", undefined, "nonsense")).status, 401);
});

test("trade offers: a note stays short, and nobody sends after the deadline", async () => {
  const { a } = await traders();
  assert.equal(only((await a.post("send", { to: 2, give: [101], get: [201], note: "x".repeat(500) })).json).note.length, 140);
  const late = await traders();
  deadline = Date.now() - 1000;
  const r = await late.a.post("send", { to: 2, give: [101], get: [201] });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /deadline has passed/);
});

test("trade offers: a counter closes the one it answers", async () => {
  const { a, b } = await traders();
  const first = (await a.post("send", { to: 2, give: [101], get: [201] })).json.id;
  assert.equal((await a.post("send", { to: 2, give: [102], get: [201], re: first })).status, 409);                  // you can't counter your own
  const r = (await b.post("send", { to: 1, give: [202], get: [101], re: first })).json;
  assert.deepEqual(r.offers.map((o) => [o.from, o.state]), [[2, "open"], [1, "countered"]]);
  assert.deepEqual([r.offers[1].ctr, r.offers[0].re], [r.id, first]);
  assert.equal((await a.me()).offers.in, 1);
  assert.equal((await b.post("answer", { id: first, yes: true })).status, 409);
});

test("trade offers: turned down, taken back, called off, run out", async () => {
  const { e, a, b } = await traders(), state = async (id) => (await b.get()).offers.find((o) => o.id === id).state;
  const one = (await a.post("send", { to: 2, give: [101], get: [201] })).json.id;
  assert.equal((await b.post("cancel", { id: one })).status, 409);                                                 // nothing agreed yet
  await b.post("answer", { id: one, yes: false });
  assert.equal(await state(one), "declined");
  const two = (await a.post("send", { to: 2, give: [101], get: [202] })).json.id;
  await a.post("cancel", { id: two });
  assert.equal(await state(two), "cancelled");
  assert.equal((await a.get()).offers.find((o) => o.id === two).agreed, undefined);         // taken back before any answer
  assert.match((await b.post("answer", { id: two, yes: true })).json.error, /took that offer back/);
  const three = (await a.post("send", { to: 2, give: [101], get: [203] })).json.id;
  await b.post("answer", { id: three, yes: true });
  await b.post("cancel", { id: three });         // agreed, then thought better of it
  assert.equal(await state(three), "cancelled");
  assert.equal((await a.get()).offers.find((o) => o.id === three).agreed, true);
  const four = (await a.post("send", { to: 2, give: [101], get: [204] })).json.id;
  const key = [...e.ACCOUNTS.m.keys()].find((k) => k.startsWith("of:") && k.endsWith(":1")), doc = JSON.parse(e.ACCOUNTS.m.get(key));
  doc.sent.find((o) => o.id === four).at -= 8 * 86400e3;
  e.ACCOUNTS.m.set(key, JSON.stringify(doc));
  assert.equal(await state(four), "expired");
  assert.equal((await b.me()).offers.in, 0);
  assert.match((await b.post("answer", { id: four, yes: true })).json.error, /run out/);
});

test("trade offers: someone in it changes teams, so it can't happen (and stops waiting)", async () => {
  const { a, b } = await traders();
  const id = (await a.post("send", { to: 2, give: [101], get: [201] })).json.id;
  onTeam[101] = 0;                               // dropped
  const r = await b.post("answer", { id, yes: true });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /Player 101 has changed teams/);
  assert.deepEqual([only(await b.get()).state, only(await b.get()).gone], ["gone", "Player 101"]);
  assert.equal((await b.me()).offers.in, 0);
  assert.equal(only(await a.get()).state, "gone");
});

test("trade offers: two teams acting at once don't overwrite each other", async () => {
  const { e, a, b } = await traders();
  const [x, y] = await Promise.all([a.post("send", { to: 2, give: [101], get: [201] }), b.post("send", { to: 1, give: [202], get: [102] })]);
  assert.deepEqual([x.status, y.status], [200, 200]);
  assert.equal((await a.get()).offers.length, 2);
  assert.equal((await b.get()).offers.length, 2);
  assert.deepEqual([...e.ACCOUNTS.m.keys()].filter((k) => k.startsWith("of:")).sort(), ["of:999:2026-27:1", "of:999:2026-27:2"]);
});

test("reading a league: its rosters are never asked for all at once", async () => {
  const { e, a } = await traders(), asked = [], real = globalThis.fetch;
  globalThis.fetch = async (u, init) => { asked.push(String(u)); return real(u, init); };
  try {
    await a.post("send", { to: 2, give: [101], get: [201] });
    await call(e, "/api/friends", undefined, (await account(e, "Alpha")).token);
    await call(e, "/api/friends/team", {}, (await account(e, "Alpha")).token);
  } finally { globalThis.fetch = real; }
  const espn = asked.filter((u) => u.startsWith("https://espn.test/"));
  assert.ok(espn.length > 0 && espn.filter((u) => u.includes("mRoster")).every((u) => u.includes("rosterForTeamId=")), espn.join("\n"));
});
