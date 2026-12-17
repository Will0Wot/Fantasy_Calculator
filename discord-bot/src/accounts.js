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
    name: t.name || [t.location, t.nickname].filter(Boolean).join(" ") || "Team " + t.id,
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

async function linkStart(ctx, body, request) {   // no code: prove it on ESPN instead
  if (limited(request, "start", 12)) return fail(429, "Too many tries: wait a few minutes and start again");
  const team = Number(body.team), teams = await espnTeams(ctx, false), t = teams.find((x) => x.id === team);
  if (!t) return fail(404, "That team isn't in the league");
  const nonce = b64u(crypto.getRandomValues(new Uint8Array(12))), expires = Date.now() + CHALLENGE_MS;
  const challenge = await sign(ctx.key, { k: "c", t: team, n: nonce, e: expires, l: ctx.league });
  return json({ challenge, code: await codeOf(ctx.key, nonce), abbrev: t.abbrev, name: t.name, expires });
}

async function linkCheck(ctx, doc, body, request) {
  if (limited(request, "check", 60)) return fail(429, "Too many checks: wait a few minutes");
  const c = await unsign(ctx.key, body.challenge);
  if (!c || c.k !== "c" || c.l !== ctx.league) return fail(400, "That check didn't come from here: start again");
  if (Date.now() > c.e) return fail(410, "That code has expired: start again for a new one");
  const code = await codeOf(ctx.key, c.n), t = (await espnTeams(ctx, true)).find((x) => x.id === c.t);
  if (!t) return fail(404, "That team isn't in the league");
  if (t.abbrev.toUpperCase() !== code) {
    return fail(409, "ESPN still shows " + (t.abbrev || "no abbreviation") + ", not " + code + ". It can take a minute after you save.", { abbrev: t.abbrev });
  }
  if (!t.owner) return fail(409, "ESPN doesn't list an owner for that team");
  return connect(ctx, doc, t);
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
    if (path === "/api/looks") return looks(ctx);
    if (path === "/api/signup" && post) return signup(ctx, body, request);
    if (path === "/api/signin" && post) return signin(ctx, body, request);
    if (path === "/api/reset" && post) return reset(ctx, body, request);
    const doc = await session(ctx, request);
    if (!doc) return fail(401, "Sign in again");
    if (retire(doc, ctx.cat)) await putJson(env, acctKey(ctx, doc.uid), doc);   // before anything reads the closet
    if (path === "/api/link/code" && post) return linkCode(ctx, doc, body, request);
    if (path === "/api/link/start" && post) return linkStart(ctx, body, request);
    if (path === "/api/link/check" && post) return linkCheck(ctx, doc, body, request);
    if (path === "/api/me") return json(await refresh(ctx, doc));
    if (path === "/api/buy" && post) return buy(ctx, doc, body);
    if (path === "/api/wear" && post) return wear(ctx, doc, body);
    if (path === "/api/fit" && post) return saveFit(ctx, doc, body);
    if (path === "/api/tag" && post) return retag(ctx, doc, body);
    if (path === "/api/admin/codes") return adminCodes(ctx, doc, body, false);
    if (path === "/api/admin/code" && post) return adminCodes(ctx, doc, body, true);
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
