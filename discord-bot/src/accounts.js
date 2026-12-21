// The phone app's accounts (mobile/app.js calls these under /api/; see docs/design.md, "Accounts").
//
// Everyone has their own account on this service: a username and a password (signup, signin). The password never
// reaches the server: the phone stretches it (PBKDF2, 210,000 rounds, salted with the league and the username) and
// sends that key, of which the server keeps a salted SHA-256, so the work happens on the phone, not in the Worker's
// few milliseconds of CPU. An account is then connected to its ESPN team once, and that's what levels, coins and the
// closet come from (the ESPN member, so it carries over seasons and teams). Two ways to prove the team is yours:
//   - its code (link/code): the commissioner makes one per team (codes.mjs, or the commissioner's tools in the app:
//     admin/codes, admin/code) and sends it to the owner; only its SHA-256 is kept. Wrong guesses are limited.
//   - ESPN (link/start, link/check): the app asks for a code, you set your team's abbreviation on ESPN to it for a
//     minute, and link/check reads ESPN's public league data and finds it there. The code comes from a random nonce
//     inside a signed challenge, so it is different for everyone who asks.
// A forgotten password is reset with the team's code (reset). One account per ESPN member. A session is a signed
// token kept on the phone for a year; "sign out everywhere" (and a reset) bumps a counter every older token carries.
// The commissioner is whoever's account is connected to COMMISSIONER_TEAM (wrangler.toml).
//
// Scores are worked out from the morning snapshot (SNAPSHOT_URL) and the shop's catalog (CATALOG_URL, next to
// it), both read from GitHub, so new items or a new season need no redeploy: XP is every coin the member's teams
// ever earned plus achievement XP, a level takes catalog.levels.xp·n·(n-1) XP, each new level pays coins, and
// levels and achievements hand out free items. Who the player is (a body: skin tone, hairstyle, hair colour,
// beard, number) is free and checked against the catalog's choices; up to catalog.fits outfits are kept in the
// account's locker. Kept in KV (binding ACCOUNTS): one document per account, one with every team's outfit and
// body (what the app dresses players in), and the signing secret.

import { makeCode, normCode } from "./words.js";

const DAY = 86400e3;
const CHALLENGE_MS = 15 * 60e3;
const SESSION_MS = 365 * DAY;
const ALPHA = "BCDFGHJKLMNPQRSTVWXZ";          // consonants: a code never spells a word
const ESPN = "https://lm-api-reads.fantasy.espn.com";
const enc = new TextEncoder();

// ------------------------------------------------------------------------------------------ answers
const CORS = {
  "Access-Control-Allow-Origin": "*",            // bearer tokens, never cookies: any page may call, none can act for you
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS, ...headers },
  });
}
const fail = (status, error, more) => json({ error, ...(more || {}) }, status);
const oops = (status, message) => Object.assign(new Error(message), { status });

// ------------------------------------------------------------------------------------------ signing
const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function hmacKey(env) {                    // the server's secret: set as SESSION_SECRET, or made on first use
  let secret = env.SESSION_SECRET || (await env.ACCOUNTS.get("secret"));
  if (!secret) {
    secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await env.ACCOUNTS.put("secret", secret);
  }
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function sign(key, payload) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return body + "." + b64u(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
}
async function unsign(key, token) {
  if (typeof token !== "string" || token.length > 2000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  try {
    if (!(await crypto.subtle.verify("HMAC", key, unb64u(sig), enc.encode(body)))) return null;
    return JSON.parse(new TextDecoder().decode(unb64u(body)));
  } catch {
    return null;
  }
}
async function codeOf(key, nonce) {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("code:" + nonce)));
  return [...mac.slice(0, 4)].map((b) => ALPHA[b % ALPHA.length]).join("");
}

// ------------------------------------------------------------------------------------------ what it reads
const cache = new Map();                         // url -> { at, data }, per Worker instance
export async function loadJson(url, ttl = 120e3) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  const r = await fetch(url, { cf: { cacheTtl: 120, cacheEverything: true } });
  if (!r.ok) throw oops(503, "The league's data didn't load (HTTP " + r.status + ")");
  const data = await r.json();
  cache.set(url, { at: Date.now(), data });
  return data;
}

async function espnTeams(ctx, fresh) {           // the league's teams as ESPN has them now: id, abbreviation, name, owners
  const E = ctx.snap.app.espn;
  const url = (ctx.env.ESPN_BASE || ESPN) + "/apis/v3/games/fba/seasons/" + E.season + "/segments/0/leagues/" + E.league_id +
    "?view=mTeam" + (fresh ? "&_=" + Date.now() : "");
  const r = await fetch(url, { headers: { Accept: "application/json", "Cache-Control": "no-cache" }, cf: { cacheTtl: fresh ? 0 : 60 } });
  if (!r.ok) throw oops(502, "ESPN didn't answer (HTTP " + r.status + "). Try again in a minute.");
  const d = await r.json();
  return (d.teams || []).map((t) => ({
    id: t.id, abbrev: String(t.abbrev || ""), owner: t.primaryOwner || (t.owners || [])[0] || null, owners: t.owners || [],
    name: nameOf(t),
  }));
}

const acctKey = (ctx, uid) => "acct:" + ctx.league + ":" + uid;
const userKey = (ctx, user) => "user:" + ctx.league + ":" + String(user).toLowerCase();   // username -> account
const memberKey = (ctx, member) => "member:" + ctx.league + ":" + member;               // ESPN member -> account
async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const USER = /^[A-Za-z0-9_.-]{3,20}$/, KEY = /^[0-9a-f]{64}$/;
const codesKey = (ctx) => "codes:" + ctx.league;          // { team: { hash, at } }: each team's sign-in code, hashed
export async function codeHash(league, team, code) {     // codes.mjs makes the same with node's crypto
  const d = await crypto.subtle.digest("SHA-256", enc.encode(league + ":" + team + ":" + normCode(code)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const looksKey = (ctx) => "looks:" + ctx.league;
async function getJson(env, key) { const v = await env.ACCOUNTS.get(key); return v ? JSON.parse(v) : null; }
async function putJson(env, key, v) { await env.ACCOUNTS.put(key, JSON.stringify(v)); }
function today(ctx) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: ctx.snap.app.espn.tz || "America/New_York" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

// ------------------------------------------------------------------------------------------ scores
export function levelOf(xp, per = 40) {          // the level for an XP total: level n starts at per·n·(n-1)
  let n = Math.max(1, Math.floor((1 + Math.sqrt(1 + (4 * Math.max(0, xp)) / per)) / 2));
  while (n > 1 && per * n * (n - 1) > xp) n--;
  while (per * (n + 1) * n <= xp) n++;
  return n;
}

export function scores(cat, doc) {               // XP, level and coins from what the account holds
  const ach = new Map(cat.achievements.map((a) => [a[0], a[3]]));
  const seasons = Object.values(doc.seasons || {});
  const career = seasons.reduce((n, s) => n + (s.coins || 0), 0);
  const titles = seasons.filter((s) => s.over && s.rank === 1).length;
  let achXp = Object.keys(doc.ach || {}).reduce((n, id) => n + (ach.get(id) || 0), 0);
  if (titles > 1) achXp += (titles - 1) * (ach.get("champion") || 0);       // every title counts
  const xp = career + achXp, level = levelOf(xp, cat.levels.xp);
  const levels = cat.levels.coins * ((level * (level + 1)) / 2 - 1);       // 2 + 3 + ... + level, times the bonus
  const earned = career + levels, spent = doc.spent || 0;
  return { xp, level, career, levels, earned, spent, wallet: Math.max(0, earned - spent), titles };
}

const has = (items, prefix) => items.some((i) => String(i[0]).startsWith(prefix));

export function playAchievements(weeks) {        // a season's weeks (coins.py's [week, coins, [[label, coins], ...]])
  const got = new Set();
  if (weeks.length) got.add("tipoff");
  weeks.forEach((w, i) => {
    const it = w[2] || [];
    if (has(it, "Win")) got.add("first-w");
    if (has(it, "Hot hand") || has(it, "On fire")) got.add("hot-hand");
    const fire = it.find((x) => String(x[0]).startsWith("On fire"));
    if (fire) {
      got.add("on-fire");
      if ((parseInt(String(fire[0]).replace(/\D+/g, ""), 10) || 3) >= 5) got.add("unstoppable");
    }
    if (has(it, "Top score")) got.add("top-dog");
    if (has(it, "Upset")) got.add("giant-killer");
    if (has(it, "Win") && i > 0 && has(weeks[i - 1][2] || [], "Under a cloud")) got.add("bounce-back");
  });
  return got;
}

function shopAchievements(doc, cat, items) {
  const own = doc.own.map((id) => items.get(id)).filter(Boolean), got = [];
  if (doc.body) got.push("fresh-face");                                     // made the player their own
  if ((doc.fits || []).some(Boolean)) got.push("fit-check");
  if (own.some((it) => it.price > 0)) got.push("fresh-fit");               // bought, not given
  if (own.length >= 10) got.push("collector");
  if (own.length >= 25) got.push("closet");
  if (own.length >= 50) got.push("museum");
  if (own.some((it) => it.rarity === "legendary")) got.push("legendary");
  if (own.some((it) => it.rarity === "mythic")) got.push("mythic");
  if ((cat.drops || []).some((d) => d.items.length && d.items.every((id) => doc.own.includes(id)))) got.push("drop-day");
  if (Object.entries(doc.on || {}).filter(([, id]) => doc.own.includes(id)).length >= 6) got.push("loaded");
  return got;
}

function seasonStats(snap, team) {               // this season so far, from the morning's snapshot
  const c = ((snap.app || {}).coins || {})[String(team)] || { total: 0, weeks: [] };
  const st = (snap.standings || []).find((r) => r.team_id === team) || {};
  const total = (snap.weeks || []).length, over = total > 0 && Object.keys(snap.results || {}).length >= total;
  return {
    team, name: ((snap.teams || []).find((t) => t.id === team) || {}).name || "Team " + team, coins: c.total || 0,
    wins: c.weeks.filter((w) => has(w[2] || [], "Win")).length, weeks: c.weeks.length, total, record: st.record || "",
    over, rank: over ? st.rank || null : null, size: (snap.teams || []).length,
  };
}

// Items the shop no longer sells (free in the Locker now): the coins they cost come back, and the look they gave
// stays, in the body. Returns whether anything changed.
export function retire(doc, cat) {
  const R = cat.retired || {};
  let changed = false;
  for (const id of (doc.own || []).filter((x) => R[x])) {
    changed = true;
    const r = R[id], worn = Object.keys(doc.on || {}).find((slot) => doc.on[slot] === id);
    doc.own = doc.own.filter((x) => x !== id);
    doc.spent = Math.max(0, (doc.spent || 0) - (r.refund || 0));
    if (!worn) continue;
    delete doc.on[worn];
    if (r.hair) doc.body = { ...(doc.body || {}), hair: r.hair };
    if (r.num && /^\d{1,2}$/.test(String(doc.num ?? ""))) doc.body = { ...(doc.body || {}), num: String(doc.num) };
  }
  if ("num" in doc) { delete doc.num; changed = true; }   // the number is the body's now
  return changed;
}

// Brings an account up to date with the snapshot: this season's numbers, new achievements, the items they and
// new levels give. Changes `doc`; returns what is new ({ ach: [...], items: [...] }).
export function progress(doc, snap, cat, team, day) {
  doc.own = doc.own || [];
  doc.ach = doc.ach || {};
  doc.seasons = doc.seasons || {};
  doc.rewards = doc.rewards || [];
  retire(doc, cat);
  const season = String(snap.season || ""), fresh = { ach: [], items: [] };
  if (team !== null && team !== undefined) doc.seasons[season] = seasonStats(snap, team);
  const weeks = team === null || team === undefined ? [] :
    ((((snap.app || {}).coins || {})[String(team)] || {}).weeks || []).slice().sort((a, b) => a[0] - b[0]);
  const got = playAchievements(weeks);
  const all = Object.values(doc.seasons);
  for (const s of all) {
    if (!s.over) continue;
    if (s.total && s.weeks >= s.total) got.add("iron-man");
    if (s.rank === 1) got.add("champion");
    if (s.rank && s.rank <= 3) got.add("podium");
    if (s.rank && s.size && s.rank === s.size) got.add("rock-bottom");
  }
  const played = all.filter((s) => s.weeks > 0).length, wins = all.reduce((n, s) => n + (s.wins || 0), 0);
  if (played >= 2) got.add("veteran");
  if (played >= 5) got.add("franchise");
  if (wins >= 25) got.add("wins-25");
  if (wins >= 50) got.add("wins-50");

  const items = new Map((cat.items || []).map((x) => [x.id, x])), known = new Set((cat.achievements || []).map((a) => a[0]));
  const earn = (id) => { if (known.has(id) && !doc.ach[id]) { doc.ach[id] = day; fresh.ach.push(id); } };
  const grant = (id) => { if (items.has(id) && !doc.own.includes(id)) { doc.own.push(id); fresh.items.push(id); } };
  got.forEach(earn);
  for (let pass = 0; pass < 6; pass++) {         // items give achievements give XP give levels give items...
    const known = Object.keys(doc.ach).length + doc.own.length;
    for (const it of items.values()) if (it.ach && doc.ach[it.ach]) grant(it.id);
    const { level } = scores(cat, doc);
    for (const [lvl, id] of cat.rewards || []) {
      if (lvl <= level && !doc.rewards.includes(lvl)) { doc.rewards.push(lvl); grant(id); }
    }
    shopAchievements(doc, cat, items).forEach(earn);
    if (Object.keys(doc.ach).length + doc.own.length === known) break;
  }
  return fresh;
}

function view(ctx, doc, team, fresh) {           // what the app shows: the profile, the wallet, the closet
  const cat = ctx.cat, sc = scores(cat, doc), per = cat.levels.xp;
  const title = cat.titles.filter(([lvl]) => lvl <= sc.level).pop();
  const next = (cat.rewards || []).find(([lvl]) => lvl > sc.level) || null;
  const seasons = Object.entries(doc.seasons || {}).sort(([a], [b]) => (a < b ? 1 : -1)).map(([season, s]) => ({ season, ...s }));
  return {
    id: doc.uid, user: doc.user, linked: !!doc.member, tag: doc.tag, team: team === undefined ? null : team, season: ctx.season, since: doc.created,
    ext: !doc.member && doc.ext ? { league: doc.ext.league, team: doc.ext.team, name: doc.ext.name, lname: doc.ext.lname } : null,
    commissioner: isCommissioner(ctx, doc) || undefined,
    level: sc.level, title: title ? title[1] : "", xp: sc.xp, xpFrom: per * sc.level * (sc.level - 1), xpTo: per * (sc.level + 1) * sc.level,
    next, wallet: sc.wallet, coins: { earned: sc.earned, spent: sc.spent, career: sc.career, levels: sc.levels },
    own: doc.own, on: doc.on || {}, body: doc.body || null, num: (doc.body || {}).num || null,
    fits: Array.from({ length: cat.fits || 6 }, (_, i) => (doc.fits || [])[i] || null),
    ach: doc.ach || {}, titles: sc.titles, seasons, fresh: fresh || { ach: [], items: [] },
  };
}

function isCommissioner(ctx, doc) {             // the owner of the commissioner's team, this season
  const t = Number(ctx.env.COMMISSIONER_TEAM);
  return !!t && (doc.teams || {})[ctx.season] === t;
}

async function syncLooks(ctx, doc, team, level) {   // the public document every phone dresses players from
  const L = (await getJson(ctx.env, looksKey(ctx))) || {}, before = JSON.stringify(L);
  const entry = team === null || team === undefined ? null :
    { team, season: ctx.season, on: doc.on || {}, body: doc.body || null, num: (doc.body || {}).num || null, tag: doc.tag, lvl: level };
  for (const [k, e] of Object.entries(L)) {      // one entry per team: an older account's (or an older scheme's) goes
    if (k !== doc.uid && entry && e.team === entry.team && e.season === entry.season) delete L[k];
  }
  if (entry) L[doc.uid] = entry;
  else delete L[doc.uid];
  if (JSON.stringify(L) !== before) await putJson(ctx.env, looksKey(ctx), L);
}

async function refresh(ctx, doc, save) {         // the account brought up to date (and saved when anything changed)
  const before = JSON.stringify(doc);
  if (doc.member && (doc.teams || {})[ctx.season] === undefined) {   // a new season: which team is this member's now?
    const teams = await espnTeams(ctx, false).catch(() => null);
    if (teams) {
      const t = teams.find((x) => x.owner === doc.member || x.owners.includes(doc.member));
      doc.teams = { ...(doc.teams || {}), [ctx.season]: t ? t.id : null };
    }
  }
  const team = doc.member ? (doc.teams || {})[ctx.season] : null;
  const fresh = progress(doc, ctx.snap, ctx.cat, team, today(ctx));
  if (save || JSON.stringify(doc) !== before) await putJson(ctx.env, acctKey(ctx, doc.uid), doc);
  const v = view(ctx, doc, team, fresh);
  await syncLooks(ctx, doc, team, v.level);
  return v;
}

// ------------------------------------------------------------------------------------------ signing in
const hits = new Map();                          // a light brake on the sign-in endpoints, per Worker instance
function limited(request, kind, max) {
  const ip = request.headers.get("CF-Connecting-IP") || "local", k = kind + ":" + ip, now = Date.now();
  const list = (hits.get(k) || []).filter((t) => now - t < 10 * 60e3);
  list.push(now);
  hits.set(k, list);
  if (hits.size > 5000) hits.clear();
  return list.length > max;
}

async function freeTag(ctx, wanted, uid) {       // a gamer tag nobody else in the league has
  const taken = new Set(Object.entries((await getJson(ctx.env, looksKey(ctx))) || {})
    .filter(([k]) => k !== uid).map(([, e]) => String(e.tag || "").toLowerCase()));
  let base = String(wanted || "Player").replace(/[^\p{L}\p{N} _.'!-]/gu, "").replace(/\s+/g, " ").trim();
  if (base.length > 20) base = base.slice(0, 21).replace(/\s+\S*$/, "").trim().slice(0, 20);   // whole words when it can
  if (base.length < 3) base = "Player";
  for (let i = 1; i < 100; i++) {
    const tag = i === 1 ? base : base.slice(0, 17).trim() + " " + i;
    if (!taken.has(tag.toLowerCase())) return tag;
  }
  return base;
}

async function issue(ctx, doc) {                 // a session for this account, and the account as the app shows it
  const token = await sign(ctx.key, { k: "s", u: doc.uid, l: ctx.league, g: doc.gen || 1, i: Date.now() });
  return json({ token, me: await refresh(ctx, doc, true) });
}

async function setPassword(doc, key) {
  const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
  doc.pw = { s: salt, h: await sha256(salt + ":" + key) };
}

async function signup(ctx, body, request) {
  if (limited(request, "signup", 10)) return fail(429, "Too many new accounts from here: wait ten minutes");
  const user = String(body.user || "").trim(), key = String(body.key || "");
  if (!USER.test(user)) return fail(400, "A username is 3 to 20 letters, numbers or . _ -");
  if (!KEY.test(key)) return fail(400, "That password didn't come through: try again");
  if (await ctx.env.ACCOUNTS.get(userKey(ctx, user))) return fail(409, "That username is taken");
  const doc = { v: 2, uid: b64u(crypto.getRandomValues(new Uint8Array(9))), user, member: null, tag: await freeTag(ctx, user, null),
                created: today(ctx), gen: 1, teams: {}, own: [], on: {}, body: null, fits: [], spent: 0, ach: {}, seasons: {}, rewards: [] };
  await setPassword(doc, key);
  await ctx.env.ACCOUNTS.put(userKey(ctx, user), doc.uid);
  return issue(ctx, doc);
}

async function signin(ctx, body, request) {
  const user = String(body.user || "").trim(), key = String(body.key || "");
  if (limited(request, "signin", 30) || limited(request, "signin:" + user.toLowerCase(), 10)) return fail(429, "Too many tries: wait ten minutes");
  const uid = USER.test(user) && KEY.test(key) ? await ctx.env.ACCOUNTS.get(userKey(ctx, user)) : null;
  const doc = uid ? await getJson(ctx.env, acctKey(ctx, uid)) : null;
  if (!doc || !doc.pw || doc.pw.h !== (await sha256(doc.pw.s + ":" + key))) return fail(403, "That username and password don't match");
  return issue(ctx, doc);
}

async function teamByCode(ctx, body, request) {  // the team whose commissioner-made code this is (or an answer saying why not)
  const team = Number(body.team), code = normCode(body.code);
  if (limited(request, "code", 20) || limited(request, "code:" + team, 10)) return fail(429, "Too many tries: wait ten minutes and try again");
  if (!/^[a-z]+(-[a-z]+){2}$/.test(code)) return fail(400, "A team code is three words, like rocket-maple-tiger");
  const codes = (await getJson(ctx.env, codesKey(ctx))) || {};
  if (!codes[team]) return fail(404, "That team has no code yet: ask the commissioner for one");
  if (codes[team].hash !== (await codeHash(ctx.league, team, code))) return fail(403, "That's not the code for that team. Check it with the commissioner.");
  const t = (await espnTeams(ctx, false)).find((x) => x.id === team);
  if (!t) return fail(404, "That team isn't in the league");
  if (!t.owner) return fail(409, "ESPN doesn't list an owner for that team");
  return t;
}

async function connect(ctx, doc, t) {            // this account is team t's ESPN owner's from now on
  const other = await ctx.env.ACCOUNTS.get(memberKey(ctx, t.owner));
  if (other && other !== doc.uid) {
    return fail(409, "That team is connected to another account already. Sign in to that one (forgot its password? reset it with the team's code).");
  }
  if (doc.member && doc.member !== t.owner && (await ctx.env.ACCOUNTS.get(memberKey(ctx, doc.member))) === doc.uid) {
    await ctx.env.ACCOUNTS.put(memberKey(ctx, doc.member), "");                         // switching teams: the old link goes
  }
  doc.member = t.owner;
  doc.teams = { ...(doc.teams || {}), [ctx.season]: t.id };
  await ctx.env.ACCOUNTS.put(memberKey(ctx, t.owner), doc.uid);
  return json(await refresh(ctx, doc, true));
}

async function linkCode(ctx, doc, body, request) {
  const t = await teamByCode(ctx, body, request);
  return t instanceof Response ? t : connect(ctx, doc, t);
}

async function linkStart(ctx, body, request) {   // no code: prove it on ESPN instead (this league, or { league } for another)
  if (limited(request, "start", 12)) return fail(429, "Too many tries: wait a few minutes and start again");
  const league = outsideLeague(ctx, body.league);
  if (league === false) return fail(400, "That doesn't look like an ESPN league ID");
  const L = league ? await espnLeague(ctx, league, false) : { teams: await espnTeams(ctx, false) };
  const team = Number(body.team), t = L.teams.find((x) => x.id === team);
  if (!t) return fail(404, "That team isn't in the league");
  const nonce = b64u(crypto.getRandomValues(new Uint8Array(12))), expires = Date.now() + CHALLENGE_MS;
  const challenge = await sign(ctx.key, { k: "c", t: team, n: nonce, e: expires, l: ctx.league, ...(league ? { x: league } : {}) });
  return json({ challenge, code: await codeOf(ctx.key, nonce), abbrev: t.abbrev, name: t.name, expires, ...(league ? { league, lname: L.name } : {}) });
}

async function linkCheck(ctx, doc, body, request) {
  if (limited(request, "check", 60)) return fail(429, "Too many checks: wait a few minutes");
  const c = await unsign(ctx.key, body.challenge);
  if (!c || c.k !== "c" || c.l !== ctx.league) return fail(400, "That check didn't come from here: start again");
  if (Date.now() > c.e) return fail(410, "That code has expired: start again for a new one");
  const L = c.x ? await espnLeague(ctx, c.x, true) : { teams: await espnTeams(ctx, true) };
  const code = await codeOf(ctx.key, c.n), t = L.teams.find((x) => x.id === c.t);
  if (!t) return fail(404, "That team isn't in the league");
  if (t.abbrev.toUpperCase() !== code) {
    return fail(409, "ESPN still shows " + (t.abbrev || "no abbreviation") + ", not " + code + ". It can take a minute after you save.", { abbrev: t.abbrev });
  }
  if (!t.owner) return fail(409, "ESPN doesn't list an owner for that team");
  return c.x ? connectOutside(ctx, doc, c.x, L.name, t) : connect(ctx, doc, t);
}

async function reset(ctx, body, request) {       // a forgotten password, in two steps: the team's code proves the account
  if (body.ticket) {                             // is yours and gives back its username (the phone stretches the new
    const r = await unsign(ctx.key, body.ticket);  // password with it), then the new key goes in with the ticket
    if (!r || r.k !== "r" || r.l !== ctx.league || Date.now() > r.e) return fail(410, "That took too long: start again");
    if (!KEY.test(String(body.key || ""))) return fail(400, "That password didn't come through: try again");
    const doc = await getJson(ctx.env, acctKey(ctx, r.u));
    if (!doc) return fail(404, "That account is gone");
    await setPassword(doc, String(body.key));
    doc.gen = (doc.gen || 1) + 1;                // every other phone is signed out
    return issue(ctx, doc);
  }
  const t = await teamByCode(ctx, body, request);
  if (t instanceof Response) return t;
  const uid = await ctx.env.ACCOUNTS.get(memberKey(ctx, t.owner));
  const doc = uid ? await getJson(ctx.env, acctKey(ctx, uid)) : null;
  if (!doc) return fail(404, "No account is connected to that team yet: create one instead");
  const ticket = await sign(ctx.key, { k: "r", u: doc.uid, l: ctx.league, e: Date.now() + CHALLENGE_MS });
  return json({ user: doc.user, ticket });
}

async function adminCodes(ctx, doc, body, post) {   // the commissioner's tools: which teams have codes, a new code for one
  if (!isCommissioner(ctx, doc)) return fail(403, "Only the commissioner can do that");
  const codes = (await getJson(ctx.env, codesKey(ctx))) || {};
  if (!post) {
    const teams = (ctx.snap.teams || []).map((t) => ({ id: t.id, name: t.name, at: (codes[t.id] || {}).at || null }));
    return json({ teams });
  }
  const team = Number(body.team);
  if (!(ctx.snap.teams || []).some((t) => t.id === team)) return fail(404, "That team isn't in the league");
  const code = makeCode();
  codes[team] = { hash: await codeHash(ctx.league, team, code), at: today(ctx) };
  await putJson(ctx.env, codesKey(ctx), codes);
  return json({ team, code });                   // shown once: only the hash is kept
}

async function session(ctx, request) {
  const m = /^Bearer (\S+)$/.exec(request.headers.get("Authorization") || "");
  const p = m && (await unsign(ctx.key, m[1]));
  if (!p || p.k !== "s" || !p.u || p.l !== ctx.league || !(Date.now() - p.i < SESSION_MS)) return null;
  const doc = await getJson(ctx.env, acctKey(ctx, p.u));
  return doc && (doc.gen || 1) === p.g ? doc : null;
}

// ------------------------------------------------------------------------------------------ the account
async function buy(ctx, doc, body) {
  const it = (ctx.cat.items || []).find((x) => x.id === body.item);
  if (!it) return fail(404, "There's no such item");
  const now = await refresh(ctx, doc);
  if (doc.own.includes(it.id)) return fail(409, "It's yours already", { me: now });
  if (it.reward) return fail(403, "That one is free at level " + it.reward);
  if (it.ach) return fail(403, "That one comes with an achievement");
  if (now.level < it.level) return fail(403, "That unlocks at level " + it.level);
  if (now.wallet < it.price) return fail(402, "You need " + (it.price - now.wallet) + " more coins");
  doc.own.push(it.id);
  doc.spent = (doc.spent || 0) + it.price;
  doc.on = { ...(doc.on || {}), [it.slot]: it.id };
  return json(await refresh(ctx, doc, true));
}

function cleanOn(ctx, doc, on) {                 // what's worn: items this account owns, each in its own slot
  const items = new Map((ctx.cat.items || []).map((x) => [x.id, x])), out = {};
  if (on === null || on === undefined) return { on: out };
  if (typeof on !== "object" || Array.isArray(on)) return { error: "That outfit didn't come through" };
  for (const [slot, id] of Object.entries(on)) {
    if ((ctx.cat.retired || {})[id]) continue;   // an older app's (the item is free in the Locker now)
    const it = items.get(id);
    if (!it || it.slot !== slot || !doc.own.includes(id)) return { error: "You can't wear " + (it ? it.name : "that") + " there" };
    out[slot] = id;
  }
  return { on: out };
}

export function cleanBody(cat, b) {             // who the player is: only the Locker's choices (null: the team's own look)
  if (b === null || b === undefined) return { body: null };
  if (typeof b !== "object" || Array.isArray(b)) return { error: "That look didn't come through" };
  const B = cat.body || null, out = {};
  const pick = (key, ok, what) => {
    if (b[key] === undefined) return true;
    if (!ok(b[key])) return false;
    out[key] = b[key];
    return true;
  };
  const among = (list, v) => (list || []).some((x) => x[0] === v);
  if (!pick("skin", (v) => Number.isInteger(v) && (B ? B.skins.includes(v) : v >= 0 && v < 16))) return { error: "There's no such skin tone" };
  if (!pick("hair", (v) => typeof v === "string" && (B ? among(B.hair, v) : /^[a-z]{2,12}$/.test(v)))) return { error: "There's no such hairstyle" };
  if (!pick("hc", (v) => Number.isInteger(v) && (B ? among(B.hc, v) : v >= 0 && v < 16))) return { error: "There's no such hair colour" };
  if (!pick("beard", (v) => typeof v === "string" && (B ? among(B.beards, v) : /^[a-z]{0,12}$/.test(v)))) return { error: "There's no such beard" };
  if (b.num !== undefined && b.num !== null) {
    if (!/^\d{1,2}$/.test(String(b.num))) return { error: "A number is 0 to 99" };
    out.num = String(b.num);
  }
  return { body: out };
}

async function wear(ctx, doc, body) {            // { on, body }; an older app sends { on, num }
  const o = cleanOn(ctx, doc, body.on);
  if (o.error) return fail(400, o.error);
  let look = doc.body || null;
  if (body.body !== undefined) {
    const b = cleanBody(ctx.cat, body.body);
    if (b.error) return fail(400, b.error);
    look = b.body;
  } else if (body.num !== undefined) {
    const num = body.num === null ? null : String(body.num);
    if (num !== null && !/^\d{1,2}$/.test(num)) return fail(400, "That number can't be worn");
    look = { ...(doc.body || {}) };
    if (num === null) delete look.num; else look.num = num;
  }
  doc.on = o.on;
  doc.body = look;
  return json(await refresh(ctx, doc, true));
}

async function saveFit(ctx, doc, body) {         // { slot, fit: { on, body } } into the locker, or { slot, fit: null } out
  const n = ctx.cat.fits || 6, slot = body.slot;
  if (!Number.isInteger(slot) || slot < 0 || slot >= n) return fail(400, "There's no such slot in your locker");
  const fits = Array.from({ length: n }, (_, i) => (doc.fits || [])[i] || null);
  if (body.fit === null) fits[slot] = null;
  else {
    const f = body.fit && typeof body.fit === "object" ? body.fit : {};
    const o = cleanOn(ctx, doc, f.on);
    if (o.error) return fail(400, o.error);
    const b = cleanBody(ctx.cat, f.body);
    if (b.error) return fail(400, b.error);
    fits[slot] = { on: o.on, body: b.body, at: today(ctx) };
  }
  doc.fits = fits;
  return json(await refresh(ctx, doc, true));
}

async function retag(ctx, doc, body) {
  const tag = String(body.tag || "").trim().replace(/\s+/g, " ");
  if (!/^[\p{L}\p{N} _.'!-]{3,20}$/u.test(tag)) return fail(400, "A gamer tag is 3 to 20 letters, numbers, spaces or . _ ' ! -");
  if ((await freeTag(ctx, tag, doc.uid)).toLowerCase() !== tag.toLowerCase()) return fail(409, "Someone in the league has that one");
  doc.tag = tag;
  return json(await refresh(ctx, doc, true));
}

async function looks(ctx) {                      // every team's player this season: { teams: { id: { on, body, num, tag, lvl } } }
  const L = (await getJson(ctx.env, looksKey(ctx))) || {}, teams = {};
  for (const e of Object.values(L)) {
    if (e.season === ctx.season) teams[e.team] = { on: e.on, body: e.body || null, num: e.num, tag: e.tag, lvl: e.lvl };
  }
  return json({ season: ctx.season, teams }, 200, { "Cache-Control": "public, max-age=30" });
}

// ------------------------------------------------------------------------------------------ friends
// Friends are accounts that agreed to see each other's teams, in this league or in any other public ESPN basketball
// league: an account that doesn't play here can connect its team from another league, proved the same way (its ESPN
// abbreviation set to a code). Every account has a friend code (8 consonants, also sent as a link); adding one sends a
// request and the other side accepts. A friend's page shows their player, level, team, record, this week's matchup and
// roster, read from ESPN by this server (a minute's cache per league), so any public league works. Kept apart from the
// accounts, so a request never rewrites anyone's account: fr:<league>:<uid> = { code, list, inb, out } and
// fc:<league>:<code> = uid.
const FRIENDS_MAX = 200, PENDING_MAX = 100;
const frKey = (ctx, uid) => "fr:" + ctx.league + ":" + uid;
const fcKey = (ctx, code) => "fc:" + ctx.league + ":" + code;
const NBA = { 0: "FA", 1: "ATL", 2: "BOS", 3: "NO", 4: "CHI", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET", 9: "GS", 10: "HOU", 11: "IND",
              12: "LAC", 13: "LAL", 14: "MIA", 15: "MIL", 16: "MIN", 17: "BKN", 18: "NY", 19: "ORL", 20: "PHI", 21: "PHX", 22: "POR",
              23: "SAC", 24: "SA", 25: "OKC", 26: "UTAH", 27: "WSH", 28: "TOR", 29: "MEM", 30: "CHA" };   // ESPN's own ids and abbreviations
const POSITIONS = ["PG", "SG", "SF", "PF", "C"];         // ESPN lineup slots 0-4
const HURT = { OUT: "OUT", DAY_TO_DAY: "DTD", QUESTIONABLE: "Q", DOUBTFUL: "D", SUSPENSION: "SUSP", INJURY_RESERVE: "IR" };
const espnSeason = (ctx) => String(ctx.snap.app.espn.season);
const r1 = (v) => Math.round((+v || 0) * 10) / 10;

async function friendDoc(ctx, uid) {
  const d = (await getJson(ctx.env, frKey(ctx, uid))) || {};
  return { code: d.code || null, list: d.list || [], inb: d.inb || [], out: d.out || [] };
}
const saveFriends = (ctx, uid, f) => putJson(ctx.env, frKey(ctx, uid), f);

async function friendCode(ctx, uid, f) {         // this account's code, made the first time it's asked for
  if (f.code) return f.code;
  for (let i = 0; i < 8; i++) {
    const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHA[b % ALPHA.length]).join("");
    if (await ctx.env.ACCOUNTS.get(fcKey(ctx, code))) continue;
    await ctx.env.ACCOUNTS.put(fcKey(ctx, code), uid);
    f.code = code;
    await saveFriends(ctx, uid, f);
    return code;
  }
  throw oops(503, "Couldn't make a friend code: try again");
}

function teamOf(ctx, d) {                        // an account's team: here (with the snapshot's name) or in another league, or null
  const t = (d.teams || {})[ctx.season];
  if (d.member && t !== undefined && t !== null) {
    return { league: ctx.league, id: t, home: true, name: ((ctx.snap.teams || []).find((x) => x.id === t) || {}).name || "Team " + t, lname: ctx.snap.league || "" };
  }
  return d.ext ? { league: d.ext.league, id: d.ext.team, home: false, name: d.ext.name, lname: d.ext.lname } : null;
}

const nameOf = (t) => t.name || [t.location, t.nickname].filter(Boolean).join(" ") || "Team " + t.id;
const posOf = (p) => POSITIONS.filter((_, i) => (p.eligibleSlots || []).includes(i)).join("/") || POSITIONS[(p.defaultPositionId || 1) - 1] || "";

async function espnRead(ctx, league, query, filter, ttl = 30) {   // one of ESPN's public league views, or a reason it can't be had
  const url = (ctx.env.ESPN_BASE || ESPN) + "/apis/v3/games/fba/seasons/" + espnSeason(ctx) + "/segments/0/leagues/" + league + "?" + query;
  const headers = { Accept: "application/json", ...(filter ? { "x-fantasy-filter": JSON.stringify(filter) } : {}) };
  const r = await fetch(url, { headers, cf: { cacheTtl: filter ? 0 : ttl } });       // (Cloudflare's cache doesn't tell filters apart)
  if (r.status === 401 || r.status === 403) throw oops(403, "That league is private on ESPN, so its teams can't be shown");
  if (r.status === 404) throw oops(404, "ESPN has no basketball league with that ID this season");
  if (!r.ok) throw oops(502, "ESPN didn't answer (HTTP " + r.status + "). Try again in a minute.");
  return r.json();
}

// ESPN's league as friends see it: its name, this matchup period's games and every team's record and rank (rosters are
// asked for one team at a time: a whole league's are 2 MB, too much for a Worker to read on every visit)
const views = new Map();                         // what was asked -> { at, data }, per Worker instance
export const forget = () => views.clear();       // (for the tests)
async function remember(key, ms, load) {
  const hit = views.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.data;
  const data = await load();
  views.set(key, { at: Date.now(), data });
  if (views.size > 200) views.delete(views.keys().next().value);
  return data;
}
export function parseLeague(d) {
  const st = d.status || {}, period = st.currentMatchupPeriod || 1, scoring = ((d.settings || {}).scoringSettings || {}).scoringType || "";
  const teams = (d.teams || []).map((t) => {
    const rec = (t.record || {}).overall || {};
    return {
      id: t.id, name: nameOf(t), abbrev: String(t.abbrev || ""), w: rec.wins || 0, l: rec.losses || 0, t: rec.ties || 0, pf: r1(rec.pointsFor), seed: t.playoffSeed || 0,
      streak: rec.streakLength ? (rec.streakType === "WIN" ? "W" : rec.streakType === "LOSS" ? "L" : "T") + rec.streakLength : "",
    };
  });
  teams.slice().sort((a, b) => (a.seed && b.seed ? a.seed - b.seed : b.w - a.w || b.pf - a.pf)).forEach((t, i) => { t.rank = i + 1; });
  const side = (s) => {
    if (!s) return null;
    const c = s.cumulativeScoreLive || s.cumulativeScore || {};
    return { id: s.teamId, pts: r1(s.totalPointsLive !== undefined && s.totalPointsLive !== null ? s.totalPointsLive : s.totalPoints),
             cats: c.wins !== undefined ? [c.wins || 0, c.losses || 0, c.ties || 0] : null };
  };
  const games = (d.schedule || []).filter((m) => m.matchupPeriodId === period).map((m) => ({ a: side(m.home), b: side(m.away), winner: m.winner || "UNDECIDED" }));
  return { name: (d.settings || {}).name || "", period, size: teams.length, cats: /CATEGORY|ROTO/.test(scoring), teams, games,
           deadline: ((d.settings || {}).tradeSettings || {}).deadlineDate || null };
}
const leagueView = (ctx, league) => remember("league:" + league, 60e3, async () =>
  parseLeague(await espnRead(ctx, league, "view=mTeam&view=mMatchupScore&view=mSettings&view=mStatus")));

const rosterOf = (ctx, league, team) => remember("roster:" + league + ":" + team, 60e3, async () => {   // a team's players: starting, bench, injured reserve
  const d = await espnRead(ctx, league, "view=mRoster&rosterForTeamId=" + team), t = (d.teams || []).find((x) => x.id === team) || {}, order = ["start", "bench", "ir"];
  return ((t.roster || {}).entries || []).map((e) => {
    const p = (e.playerPoolEntry || {}).player || {};
    return { name: p.fullName || "Player " + (e.playerId || ""), pos: posOf(p), nba: NBA[p.proTeamId] || "FA", hurt: HURT[p.injuryStatus || e.injuryStatus] || "",
             slot: e.lineupSlotId === 13 ? "ir" : e.lineupSlotId === 12 ? "bench" : "start" };
  }).sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot));
});

export function teamView(v, id, roster) {        // one team's record, rank and matchup (and its roster, when given)
  const t = v.teams.find((x) => x.id === id);
  if (!t) return null;
  const g = v.games.find((x) => (x.a && x.a.id === id) || (x.b && x.b.id === id));
  let game = null;
  if (g) {
    const me = g.a && g.a.id === id ? g.a : g.b, opp = me === g.a ? g.b : g.a, ot = opp && v.teams.find((x) => x.id === opp.id);
    const done = g.winner && g.winner !== "UNDECIDED", mine = g.a && g.a.id === id ? "HOME" : "AWAY";
    game = { pts: me.pts, cats: me.cats, opp: opp ? { id: opp.id, name: ot ? ot.name : "Team " + opp.id, pts: opp.pts, cats: opp.cats } : null,
             done, result: !done ? null : g.winner === mine ? "W" : g.winner === "TIE" ? "T" : "L" };
  }
  const team = { id: t.id, name: t.name, rec: t.w + "-" + t.l + (t.t ? "-" + t.t : ""), rank: t.rank, pf: t.pf, streak: t.streak };
  if (roster) team.roster = roster;
  return { team, game };
}

async function espnLeague(ctx, league, fresh) {   // another league's teams (for connecting one) and its name
  const url = (ctx.env.ESPN_BASE || ESPN) + "/apis/v3/games/fba/seasons/" + espnSeason(ctx) + "/segments/0/leagues/" + league +
    "?view=mTeam&view=mSettings" + (fresh ? "&_=" + Date.now() : "");
  const r = await fetch(url, { headers: { Accept: "application/json", "Cache-Control": "no-cache" }, cf: { cacheTtl: fresh ? 0 : 60 } });
  if (r.status === 401 || r.status === 403) throw oops(403, "That league is private on ESPN. Its commissioner can make it public in the league's settings.");
  if (r.status === 404) throw oops(404, "ESPN has no basketball league with that ID this season");
  if (!r.ok) throw oops(502, "ESPN didn't answer (HTTP " + r.status + "). Try again in a minute.");
  const d = await r.json();
  return { name: (d.settings || {}).name || "", teams: (d.teams || []).map((t) => ({
    id: t.id, abbrev: String(t.abbrev || ""), owner: t.primaryOwner || (t.owners || [])[0] || null, owners: t.owners || [],
    name: nameOf(t) })) };
}

function outsideLeague(ctx, v) {                 // another ESPN league's ID (its digits); null: this league; false: not an ID
  if (v === undefined || v === null || v === "" || String(v).trim() === ctx.league) return null;
  const s = String(v).trim();
  return /^\d{1,12}$/.test(s) ? s : false;
}

async function linkLeague(ctx, body, request) {   // { league } -> its name and teams, to pick yours from
  if (limited(request, "league", 30)) return fail(429, "Too many tries: wait a few minutes");
  const league = outsideLeague(ctx, body.league);
  if (league === false) return fail(400, "That doesn't look like an ESPN league ID");
  if (league === null) return fail(400, "That's " + (ctx.snap.league || "this league") + ": pick your team from the list above");
  const L = await espnLeague(ctx, league, false);
  return json({ league, name: L.name, teams: L.teams.map((t) => ({ id: t.id, name: t.name, abbrev: t.abbrev })) });
}

async function connectOutside(ctx, doc, league, lname, t) {   // a team in another league: for friends to follow (no coins or levels from it)
  if (doc.member) return fail(409, "Your account plays in " + (ctx.snap.league || "this league") + " already");
  doc.ext = { league, team: t.id, member: t.owner, name: t.name, lname: lname || "ESPN league " + league, season: espnSeason(ctx), at: today(ctx) };
  return json(await refresh(ctx, doc, true));
}

function friendCard(ctx, d, lv) {             // what a friend sees of an account: its player, level and team (and how it's doing)
  const sc = scores(ctx.cat, d), title = (ctx.cat.titles || []).filter(([lvl]) => lvl <= sc.level).pop(), tm = teamOf(ctx, d);
  const card = { id: d.uid, tag: d.tag, level: sc.level, title: title ? title[1] : "", team: tm };
  if (tm && tm.home) card.look = { on: d.on || {}, body: d.body || null };
  const tv = tm && lv && lv[tm.league] ? teamView(lv[tm.league], tm.id) : null;
  if (tv) Object.assign(card, { rec: tv.team.rec, rank: tv.team.rank, size: lv[tm.league].size, game: tv.game });
  return card;
}

async function friendsList(ctx, doc, f) {
  f = f || (await friendDoc(ctx, doc.uid));
  const code = await friendCode(ctx, doc.uid, f);
  const load = async (ids) => (await Promise.all(ids.map((u) => getJson(ctx.env, acctKey(ctx, u))))).filter(Boolean);
  const [list, inb, out] = await Promise.all([load(f.list), load(f.inb), load(f.out)]);
  const lv = {};
  await Promise.all([...new Set(list.map((d) => teamOf(ctx, d)).filter(Boolean).map((t) => t.league))].map(async (l) => {
    try { lv[l] = await leagueView(ctx, l); } catch (e) { /* that league's games stay unknown */ }
  }));
  return { code, friends: list.map((d) => friendCard(ctx, d, lv)), inb: inb.map((d) => friendCard(ctx, d)), out: out.map((d) => friendCard(ctx, d)) };
}

async function addFriend(ctx, doc, body, request) {   // { code }: a request (or, if they asked first, friends)
  if (limited(request, "friend", 30)) return fail(429, "Too many tries: wait a few minutes");
  const code = String(body.code || "").toUpperCase().replace(/[^A-Z]/g, "");
  if (code.length !== 8) return fail(400, "A friend code is 8 letters, like KXTR-BMPL");
  const uid = await ctx.env.ACCOUNTS.get(fcKey(ctx, code));
  if (!uid) return fail(404, "Nobody has that friend code. Check it with your friend.");
  if (uid === doc.uid) return fail(400, "That's your own code");
  if (!(await getJson(ctx.env, acctKey(ctx, uid)))) return fail(404, "That account is gone");
  const mine = await friendDoc(ctx, doc.uid), theirs = await friendDoc(ctx, uid);
  if (!mine.list.includes(uid)) {
    if (mine.list.length >= FRIENDS_MAX || theirs.list.length >= FRIENDS_MAX) return fail(409, "That's as many friends as an account can have");
    if (mine.inb.includes(uid)) {                  // they asked first: friends now
      mine.inb = mine.inb.filter((x) => x !== uid);
      theirs.out = theirs.out.filter((x) => x !== doc.uid);
      mine.list.push(uid);
      theirs.list.push(doc.uid);
    } else if (!mine.out.includes(uid)) {
      if (mine.out.length >= PENDING_MAX || theirs.inb.length >= PENDING_MAX) return fail(409, "Too many requests are waiting: try again later");
      mine.out.push(uid);
      theirs.inb.push(doc.uid);
    }
    await Promise.all([saveFriends(ctx, doc.uid, mine), saveFriends(ctx, uid, theirs)]);
  }
  return json(await friendsList(ctx, doc, mine));
}

async function answerFriend(ctx, doc, body) {    // { id, yes }: a request in your inbox, accepted or turned down
  const uid = String(body.id || ""), mine = await friendDoc(ctx, doc.uid);
  if (mine.inb.includes(uid)) {
    const theirs = await friendDoc(ctx, uid);
    mine.inb = mine.inb.filter((x) => x !== uid);
    theirs.out = theirs.out.filter((x) => x !== doc.uid);
    if (body.yes && !mine.list.includes(uid) && mine.list.length < FRIENDS_MAX) { mine.list.push(uid); theirs.list.push(doc.uid); }
    await Promise.all([saveFriends(ctx, doc.uid, mine), saveFriends(ctx, uid, theirs)]);
  }
  return json(await friendsList(ctx, doc, mine));
}

async function removeFriend(ctx, doc, body) {    // { id }: no longer friends (or a request taken back)
  const uid = String(body.id || ""), mine = await friendDoc(ctx, doc.uid), theirs = await friendDoc(ctx, uid);
  const drop = (a, x) => a.filter((y) => y !== x);
  [mine.list, mine.inb, mine.out] = [drop(mine.list, uid), drop(mine.inb, uid), drop(mine.out, uid)];
  [theirs.list, theirs.inb, theirs.out] = [drop(theirs.list, doc.uid), drop(theirs.inb, doc.uid), drop(theirs.out, doc.uid)];
  await Promise.all([saveFriends(ctx, doc.uid, mine), uid ? saveFriends(ctx, uid, theirs) : null]);
  return json(await friendsList(ctx, doc, mine));
}

async function friendTeam(ctx, doc, body) {      // { id }: a friend's (or your own) team this week, with its roster
  const uid = String(body.id || doc.uid);
  if (uid !== doc.uid && !(await friendDoc(ctx, doc.uid)).list.includes(uid)) return fail(403, "You can only see your friends' teams");
  const d = uid === doc.uid ? doc : await getJson(ctx.env, acctKey(ctx, uid)), tm = d && teamOf(ctx, d);
  if (!tm) return fail(404, uid === doc.uid ? "Connect your team first" : "They haven't connected a team yet");
  const [v, roster] = await Promise.all([leagueView(ctx, tm.league), rosterOf(ctx, tm.league, tm.id)]), tv = teamView(v, tm.id, roster);
  if (!tv) return fail(404, "That team isn't in its league this season");
  return json({ card: friendCard(ctx, d, { [tm.league]: v }), league: { id: tm.league, name: v.name || tm.lname, size: v.size, period: v.period, cats: v.cats }, ...tv });
}

// ------------------------------------------------------------------------------------------ trade offers
// Trades talked over in the app before they're made on ESPN (ESPN lets no other app make a move): one team's account
// offers, the other takes it, turns it down or counters, and once both agree the one who offered proposes it on ESPN and
// the other accepts it there. The app opens ESPN at the right place and sees in ESPN's public data when it's done.
// Each team has one document, of:<league>:<season>:<team>, that only its own account writes: { sent: [offer], ans: { an
// offer's id: { state, at, ctr } } }. Two teams acting at once never overwrite each other, and what a team sees is every
// team's document put together. An offer is { id, to, give, get, note, at, re (the offer it counters), off (taken back) },
// give and get being [id, name, positions, NBA team], names straight from ESPN. It stands for a week.
const OFFER_DAYS = 7, OFFER_KEEP = 45, OFFERS_OPEN = 20, OFFER_SIZE = 6, NOTE_MAX = 140;
const offerKey = (ctx, team) => "of:" + ctx.league + ":" + ctx.season + ":" + team;
const offerDoc = async (ctx, team) => ({ sent: [], ans: {}, ...((await getJson(ctx.env, offerKey(ctx, team))) || {}) });
const saveOffers = (ctx, team, d) => {           // what's old goes: a team's document stays small
  const since = Date.now() - OFFER_KEEP * DAY;
  d.sent = d.sent.filter((o) => (o.off || o.at) > since).slice(0, 80);
  d.ans = Object.fromEntries(Object.entries(d.ans).filter(([, a]) => a.at > since).slice(-160));
  return putJson(ctx.env, offerKey(ctx, team), d);
};

function homeTeam(ctx, doc) {                    // the account's team in this league, or a reason it can't trade
  const t = doc.member ? (doc.teams || {})[ctx.season] : null;
  if (t === null || t === undefined) throw oops(403, "Connect your account to your team in this league first");
  return t;
}

function merged(docs, me, now) {                 // every offer team `me` sent or got, the latest first, each with where it stands
  const out = [];
  for (const [team, d] of Object.entries(docs)) {
    for (const o of d.sent) {
      const from = Number(team);
      if (from !== me && o.to !== me) continue;
      const a = ((docs[o.to] || {}).ans || {})[o.id] || null;
      const state = o.done || (a && a.done) ? "done" : o.off ? "cancelled" : a ? a.state : now - o.at > OFFER_DAYS * DAY ? "expired" : "open";
      const side = (ps) => ps.map(([id, name, pos, nba]) => ({ id, name, pos, nba }));
      out.push({ id: o.id, from, to: o.to, give: side(o.give), get: side(o.get), note: o.note || "", at: o.at, state,
                 ans: o.off || (a && a.at) || null, re: o.re || null, ctr: (a && a.ctr) || null, ...(a && a.gone ? { gone: a.gone } : {}),
                 ...(state === "cancelled" && a && ["accepted", "cancelled"].includes(a.state) ? { agreed: true } : {}) });      // called off after a yes, not just taken back
    }
  }
  return out.sort((x, y) => (y.ans || y.at) - (x.ans || x.at) || (y.state === "open") - (x.state === "open"));
}

async function offerDocs(ctx) {                  // { team: its document }
  const ids = (ctx.snap.teams || []).map((t) => t.id), docs = await Promise.all(ids.map((t) => offerDoc(ctx, t)));
  return Object.fromEntries(ids.map((t, i) => [t, docs[i]]));
}

async function playersNow(ctx, ids) {            // who these players are and which team has them right now: Map(id -> { name, pos, nba, team, busy })
  const want = [...new Set(ids)].slice(0, 100);
  if (!want.length) return new Map();
  const d = await espnRead(ctx, ctx.league, "view=kona_player_info", { players: {
    filterIds: { value: want }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [] } } });
  return new Map((d.players || []).map((e) => {
    const p = e.player || {};
    return [e.id, { name: p.fullName || "Player " + e.id, pos: posOf(p), nba: NBA[p.proTeamId] || "FA", team: e.onTeamId || null, busy: !!e.tradeLocked }];
  }));
}

function moved(o, now) {                         // whether the trade has been made ("done"), or someone in it is gone (his name)
  const at = (p) => (now.get(p.id) || {}).team, all = [...o.give.map((p) => [p, o.from, o.to]), ...o.get.map((p) => [p, o.to, o.from])];
  if (all.every(([p, , to]) => at(p) === to)) return { done: true };
  const gone = all.find(([p, from]) => at(p) !== undefined && at(p) !== from);      // (someone ESPN didn't mention: not known)
  return gone ? { gone: gone[0].name } : {};
}

async function offersView(ctx, team, docs) {     // { offers, teams }: what the Trades screen shows, and which teams have an account to send to
  docs = docs || (await offerDocs(ctx));
  const list = merged(docs, team, Date.now()), live = list.filter((o) => o.state === "open" || o.state === "accepted");
  if (live.length) {
    const now = await playersNow(ctx, live.flatMap((o) => [...o.give, ...o.get].map((p) => p.id))).catch(() => null);
    let mine = false;
    for (const o of now ? live : []) {
      const m = moved(o, now);
      if (m.done) {                                // made on ESPN: remembered, since those players may move again
        o.state = "done";
        if (o.from === team) docs[team].sent.find((x) => x.id === o.id).done = Date.now();
        else docs[team].ans[o.id] = { at: Date.now(), state: "accepted", ...(docs[team].ans[o.id] || {}), done: Date.now() };
        mine = true;
      } else if (m.gone) {
        Object.assign(o, { state: "gone", gone: m.gone });
        if (o.to === team) { docs[team].ans[o.id] = { state: "gone", at: Date.now(), gone: m.gone }; mine = true; }      // it stops waiting for you
      }
    }
    if (mine) await saveOffers(ctx, team, docs[team]);
  }
  const accounts = Object.values((await getJson(ctx.env, looksKey(ctx))) || {}).filter((e) => e.season === ctx.season).map((e) => e.team);
  return { offers: list.slice(0, 60), teams: [...new Set(accounts)].sort((a, b) => a - b) };
}

async function offerCount(ctx, doc) {            // for the dot on the Team tab: offers waiting for you, and the last answer you got
  const team = doc.member ? (doc.teams || {})[ctx.season] : null;
  if (team === null || team === undefined) return null;
  const list = merged(await offerDocs(ctx), team, Date.now());
  return { in: list.filter((o) => o.to === team && o.state === "open").length,
           ans: Math.max(0, ...list.filter((o) => o.from === team && ["accepted", "declined"].includes(o.state)).map((o) => o.ans || 0)) };
}

async function sendOffer(ctx, doc, body, request) {   // { to, give: [player ids], get: [ids], note, re }: an offer, or a counter to one you got
  const team = homeTeam(ctx, doc), to = Number(body.to), teams = ctx.snap.teams || [];
  if (limited(request, "offer", 40)) return fail(429, "That's a lot of offers: try again in a few minutes");
  if (!teams.some((t) => t.id === to) || to === team) return fail(400, "Pick another team to trade with");
  const ids = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))], give = ids(body.give), get = ids(body.get);
  if (!give.length || !get.length) return fail(400, "Pick at least one player from each team");
  if (give.length > OFFER_SIZE || get.length > OFFER_SIZE) return fail(400, "At most " + OFFER_SIZE + " players from each team");
  const docs = await offerDocs(ctx), mine = docs[team], theirName = teams.find((t) => t.id === to).name;
  const L = (await getJson(ctx.env, looksKey(ctx))) || {};
  if (!Object.values(L).some((e) => e.team === to && e.season === ctx.season)) return fail(409, theirName + " has no account in the app yet: share the trade with them, or propose it on ESPN");
  const all = merged(docs, team, Date.now()), re = body.re ? all.find((o) => o.id === body.re) : null;
  if (body.re && !(re && re.from === to && re.to === team && re.state === "open")) return fail(409, "That offer isn't open any more");
  const same = (a, b) => a.length === b.length && a.every((p) => b.includes(p.id));
  const open = all.filter((o) => o.from === team && o.state === "open");
  if (open.some((o) => o.to === to && same(o.give, give) && same(o.get, get))) return fail(409, "You've already offered that: it's waiting for an answer");
  if (open.length >= OFFERS_OPEN) return fail(409, "You have " + OFFERS_OPEN + " offers waiting: take one back first");
  const [now, v] = await Promise.all([playersNow(ctx, [...give, ...get]), leagueView(ctx, ctx.league)]);
  if (v.deadline && Date.now() > v.deadline) return fail(409, "The league's trade deadline has passed");
  for (const [list, owner, whose] of [[give, team, "your team"], [get, to, theirName]]) {
    const away = list.find((id) => !now.has(id) || now.get(id).team !== owner);
    if (away) return fail(409, (now.has(away) ? now.get(away).name : "One of those players") + " isn't on " + whose + " any more");
  }
  const busy = [...give, ...get].find((id) => now.get(id).busy);
  if (busy) return fail(409, now.get(busy).name + " is in another trade on ESPN right now");
  const row = (id) => { const p = now.get(id); return [id, p.name, p.pos, p.nba]; };
  const offer = { id: b64u(crypto.getRandomValues(new Uint8Array(8))), to, give: give.map(row), get: get.map(row),
                  note: String(body.note || "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX), at: Date.now(), ...(re ? { re: re.id } : {}) };
  mine.sent.unshift(offer);
  if (re) mine.ans[re.id] = { state: "countered", at: offer.at, ctr: offer.id };
  await saveOffers(ctx, team, mine);
  return json({ ...(await offersView(ctx, team, docs)), id: offer.id });
}

async function answerOffer(ctx, doc, body) {     // { id, yes }: an offer you got, taken or turned down
  const team = homeTeam(ctx, doc), docs = await offerDocs(ctx), o = merged(docs, team, Date.now()).find((x) => x.id === body.id);
  if (!o || o.to !== team) return fail(404, "That offer isn't there any more");
  if (o.state !== "open") return fail(409, { cancelled: "They took that offer back", expired: "That offer has run out: they have a week" }[o.state] || "You've answered that one already");
  if (body.yes) {
    const m = moved(o, await playersNow(ctx, [...o.give, ...o.get].map((p) => p.id)));
    if (m.gone) return fail(409, m.gone + " has changed teams since, so this trade can't happen");
  }
  docs[team].ans[o.id] = { state: body.yes ? "accepted" : "declined", at: Date.now() };
  await saveOffers(ctx, team, docs[team]);
  return json(await offersView(ctx, team, docs));
}

async function cancelOffer(ctx, doc, body) {     // { id }: your offer taken back, or a trade you'd agreed to called off
  const team = homeTeam(ctx, doc), docs = await offerDocs(ctx), o = merged(docs, team, Date.now()).find((x) => x.id === body.id);
  if (!o) return fail(404, "That offer isn't there any more");
  if (o.from === team && ["open", "accepted"].includes(o.state)) docs[team].sent.find((x) => x.id === o.id).off = Date.now();
  else if (o.to === team && o.state === "accepted") docs[team].ans[o.id] = { state: "cancelled", at: Date.now() };
  else return fail(409, "It's too late to take that back");
  await saveOffers(ctx, team, docs[team]);
  return json(await offersView(ctx, team, docs));
}

// ------------------------------------------------------------------------------------------ shared cards
// A card someone shares from the app (a score, a recap, their player…) gets a short link here. /s/<id> is a page whose
// Open Graph tags point at the card itself (/s/<id>.png), so Discord, Messages, WhatsApp, X and Facebook unfurl the
// link into the picture; a person who opens it sees the card, then goes on to the app at the same thing. Only accounts
// connected to a team in the league can make one (nobody else can park pictures here), a picture must be one of the
// app's 1080 x 1080 PNG cards, the same card always gets the same link (its id is the picture's hash), and a link
// lasts a year. Kept in KV as share:<id> = { png (base64), t (title), d (caption), go (#where), s (league), at, by }.
const APP_URL = "https://will0wot.github.io/Fantasy_Calculator/";
const SHARE_DAYS = 365, SHARE_MAX = 600000;      // bytes of PNG
const GO = /^[a-z]{2,12}(-[A-Za-z0-9]{1,12}){0,16}$/;   // where in the app a link opens: recap-8-1, trade-2026-10-31-1-4, join, deal-1-6-g123-t456…
const shareKey = (id) => "share:" + id;
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const htmlEsc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function pngSize(bytes) {                 // [width, height] of a PNG, or null
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!bytes || bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return [v.getUint32(16), v.getUint32(20)];
}

async function makeShare(ctx, doc, body, request) {   // { png (base64), title, text, go } -> { id, url }
  if (!doc.member && !doc.ext) return fail(403, "Connect your account to your team to make links that show the picture");
  if (limited(request, "share", 40)) return fail(429, "That's a lot of sharing: try again in a few minutes");
  const b64 = typeof body.png === "string" ? body.png.replace(/^data:image\/png;base64,/, "") : "";
  if (!b64 || b64.length > SHARE_MAX * 1.4) return fail(400, "That picture didn't come through");
  let bytes;
  try { bytes = unb64(b64); } catch (e) { return fail(400, "That picture didn't come through"); }
  const size = pngSize(bytes);
  if (!size || size[0] !== 1080 || size[1] !== 1080 || bytes.length > SHARE_MAX) return fail(400, "Only the app's own cards can be shared");
  const clip = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
  const id = b64u(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 12), key = shareKey(id);
  if (!(await ctx.env.ACCOUNTS.get(key))) {
    await ctx.env.ACCOUNTS.put(key, JSON.stringify({ png: b64, t: clip(body.title, 140) || clip(ctx.snap.league, 60), d: clip(body.text, 400),
                                                     go: typeof body.go === "string" && GO.test(body.go) ? body.go : "",
                                                     s: clip(ctx.snap.league, 60), at: today(ctx), by: doc.uid }),
                               { expirationTtl: SHARE_DAYS * 86400 });
  }
  return json({ id, url: new URL(request.url).origin + "/s/" + id });
}

function sharePage(origin, id, e, app) {         // the card, with the tags that make a link unfurl into it, then on to the app
  const go = app + (e.go ? "#" + e.go : ""), img = origin + "/s/" + id + ".png", site = e.s || "Fantasy";
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<title>" + htmlEsc(e.t) + "</title><meta name=\"description\" content=\"" + htmlEsc(e.d) + '">' +
    '<meta property="og:type" content="website"><meta property="og:site_name" content="' + htmlEsc(site) + '">' +
    '<meta property="og:title" content="' + htmlEsc(e.t) + '"><meta property="og:description" content="' + htmlEsc(e.d) + '">' +
    '<meta property="og:url" content="' + htmlEsc(origin + "/s/" + id) + '"><meta property="og:image" content="' + htmlEsc(img) + '">' +
    '<meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1080"><meta property="og:image:height" content="1080">' +
    '<meta property="og:image:alt" content="' + htmlEsc(e.t) + '"><meta name="twitter:card" content="summary_large_image">' +
    '<meta name="twitter:image" content="' + htmlEsc(img) + '"><meta name="theme-color" content="#ffcf3f">' +
    '<meta http-equiv="refresh" content="3; url=' + htmlEsc(go) + '">' +
    "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#13112a;color:#f3efe0;font:16px/1.5 system-ui,sans-serif}" +
    "main{max-width:540px;padding:20px;text-align:center}img{width:100%;height:auto;image-rendering:pixelated;border:3px solid #4d4685}" +
    "a{display:inline-block;margin-top:12px;padding:12px 18px;color:#13112a;background:#ffcf3f;font-weight:700;text-decoration:none}</style></head>" +
    '<body><main><img src="' + htmlEsc(img) + '" alt="' + htmlEsc(e.t) + '" width="1080" height="1080"><p>' + htmlEsc(e.d) + "</p>" +
    '<a href="' + htmlEsc(go) + '">Open ' + htmlEsc(site) + " &#9658;</a></main></body></html>";
}

export async function handleShare(request, env) {    // GET /s/<id>: the page; /s/<id>.png: the card
  const url = new URL(request.url), app = env.APP_URL || APP_URL;
  const m = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{12})(\.png)?$/);
  if (!m || !env.ACCOUNTS || !["GET", "HEAD"].includes(request.method)) return Response.redirect(app, 302);
  const e = await getJson(env, shareKey(m[1])).catch(() => null);
  if (!e || !e.png) return m[2] ? new Response("Not found", { status: 404 }) : Response.redirect(app, 302);
  if (m[2]) {
    return new Response(unb64(e.png), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable",
                                                   "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" } });
  }
  return new Response(sharePage(url.origin, m[1], e, app), { headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" } });
}

export async function handleApi(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const path = new URL(request.url).pathname.replace(/\/+$/, ""), post = request.method === "POST";
  try {
    if (!env.ACCOUNTS) return fail(503, "Accounts aren't switched on for this server yet");
    const snap = await loadJson(env.SNAPSHOT_URL);
    const cat = await loadJson(env.CATALOG_URL || String(env.SNAPSHOT_URL).replace(/snapshot\.json(\?.*)?$/, "catalog.json"));
    const E = (snap.app || {}).espn;
    if (!E || !E.league_id) return fail(503, "This league isn't linked to ESPN yet");
    const ctx = { env, snap, cat, league: String(E.league_id), season: String(snap.season || E.season), key: await hmacKey(env) };
    const body = post ? await request.json().catch(() => ({})) : {};
    if (path === "/api/looks") return await looks(ctx);
    if (path === "/api/signup" && post) return await signup(ctx, body, request);
    if (path === "/api/signin" && post) return await signin(ctx, body, request);
    if (path === "/api/reset" && post) return await reset(ctx, body, request);
    const doc = await session(ctx, request);
    if (!doc) return fail(401, "Sign in again");
    if (retire(doc, ctx.cat)) await putJson(env, acctKey(ctx, doc.uid), doc);   // before anything reads the closet
    if (path === "/api/link/code" && post) return await linkCode(ctx, doc, body, request);
    if (path === "/api/link/start" && post) return await linkStart(ctx, body, request);
    if (path === "/api/link/check" && post) return await linkCheck(ctx, doc, body, request);
    if (path === "/api/link/league" && post) return await linkLeague(ctx, body, request);
    if (path === "/api/me") {
      const me = await refresh(ctx, doc), [f, offers] = await Promise.all([friendDoc(ctx, doc.uid), offerCount(ctx, doc)]);
      return json({ ...me, friendsIn: f.inb.length, offers });
    }
    if (path === "/api/trades") return json(await offersView(ctx, homeTeam(ctx, doc)));
    if (path === "/api/trades/send" && post) return await sendOffer(ctx, doc, body, request);
    if (path === "/api/trades/answer" && post) return await answerOffer(ctx, doc, body);
    if (path === "/api/trades/cancel" && post) return await cancelOffer(ctx, doc, body);
    if (path === "/api/friends") return await json(await friendsList(ctx, doc));
    if (path === "/api/friends/add" && post) return await addFriend(ctx, doc, body, request);
    if (path === "/api/friends/answer" && post) return await answerFriend(ctx, doc, body);
    if (path === "/api/friends/remove" && post) return await removeFriend(ctx, doc, body);
    if (path === "/api/friends/team" && post) return await friendTeam(ctx, doc, body);
    if (path === "/api/buy" && post) return await buy(ctx, doc, body);
    if (path === "/api/wear" && post) return await wear(ctx, doc, body);
    if (path === "/api/fit" && post) return await saveFit(ctx, doc, body);
    if (path === "/api/tag" && post) return await retag(ctx, doc, body);
    if (path === "/api/share" && post) return await makeShare(ctx, doc, body, request);
    if (path === "/api/admin/codes") return await adminCodes(ctx, doc, body, false);
    if (path === "/api/admin/code" && post) return await adminCodes(ctx, doc, body, true);
    if (path === "/api/signout-all" && post) {
      doc.gen = (doc.gen || 1) + 1;
      await putJson(env, acctKey(ctx, doc.uid), doc);
      return json({ ok: true });
    }
    return fail(404, "There's nothing here");
  } catch (e) {
    return fail(e.status || 500, e.status ? e.message : "Something went wrong on the server");
  }
}
