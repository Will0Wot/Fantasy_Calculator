// The phone app's accounts (mobile/app.js calls these under /api/; see docs/design.md, "Accounts").
//
// An account belongs to an ESPN member, so it follows its owner from season to season and team to team. Signing
// in proves a team is yours without a password: the app asks for a code (login/start), you set your team's
// abbreviation on ESPN to it for a minute, and login/check reads ESPN's public league data and finds it there.
// The code comes from a random nonce inside a signed challenge, so it is different for everyone who asks: only the
// person who asked can use the abbreviation they set. A session is a signed token kept on the phone for a year;
// "sign out everywhere" bumps a counter in the account that every older token carries.
//
// Scores are worked out from the morning snapshot (SNAPSHOT_URL) and the shop's catalog (CATALOG_URL, next to
// it), both read from GitHub, so new items or a new season need no redeploy: XP is every coin the member's teams
// ever earned plus achievement XP, a level takes catalog.levels.xp·n·(n-1) XP, each new level pays coins, and
// levels and achievements hand out free items. Kept in KV (binding ACCOUNTS): one document per account, one
// with every team's outfit (what the app dresses players in), and the signing secret.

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

const acctKey = (ctx, member) => "acct:" + ctx.league + ":" + member;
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

// Brings an account up to date with the snapshot: this season's numbers, new achievements, the items they and
// new levels give. Changes `doc`; returns what is new ({ ach: [...], items: [...] }).
export function progress(doc, snap, cat, team, day) {
  doc.own = doc.own || [];
  doc.ach = doc.ach || {};
  doc.seasons = doc.seasons || {};
  doc.rewards = doc.rewards || [];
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

  const items = new Map((cat.items || []).map((x) => [x.id, x]));
  const earn = (id) => { if (!doc.ach[id]) { doc.ach[id] = day; fresh.ach.push(id); } };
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
    id: doc.uid, tag: doc.tag, team: team === undefined ? null : team, season: ctx.season, since: doc.created,
    level: sc.level, title: title ? title[1] : "", xp: sc.xp, xpFrom: per * sc.level * (sc.level - 1), xpTo: per * (sc.level + 1) * sc.level,
    next, wallet: sc.wallet, coins: { earned: sc.earned, spent: sc.spent, career: sc.career, levels: sc.levels },
    own: doc.own, on: doc.on || {}, num: doc.num || null, ach: doc.ach || {}, titles: sc.titles, seasons, fresh: fresh || { ach: [], items: [] },
  };
}

async function syncLooks(ctx, doc, team, level) {   // the public document every phone dresses players from
  const L = (await getJson(ctx.env, looksKey(ctx))) || {};
  const entry = team === null || team === undefined ? null :
    { team, season: ctx.season, on: doc.on || {}, num: doc.num || null, tag: doc.tag, lvl: level };
  if (JSON.stringify(L[doc.member] || null) === JSON.stringify(entry)) return;
  if (entry) L[doc.member] = entry;
  else delete L[doc.member];
  await putJson(ctx.env, looksKey(ctx), L);
}

async function refresh(ctx, doc, save) {         // the account brought up to date (and saved when anything changed)
  const before = JSON.stringify(doc);
  if ((doc.teams || {})[ctx.season] === undefined) {   // a new season: which team is this member's now?
    const teams = await espnTeams(ctx, false).catch(() => null);
    if (teams) {
      const t = teams.find((x) => x.owner === doc.member || x.owners.includes(doc.member));
      doc.teams = { ...(doc.teams || {}), [ctx.season]: t ? t.id : null };
    }
  }
  const team = (doc.teams || {})[ctx.season];
  const fresh = progress(doc, ctx.snap, ctx.cat, team, today(ctx));
  if (save || JSON.stringify(doc) !== before) await putJson(ctx.env, acctKey(ctx, doc.member), doc);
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

async function freeTag(ctx, wanted, member) {    // a gamer tag nobody else in the league has
  const taken = new Set(Object.entries((await getJson(ctx.env, looksKey(ctx))) || {})
    .filter(([m]) => m !== member).map(([, e]) => String(e.tag || "").toLowerCase()));
  let base = String(wanted || "Player").replace(/[^\p{L}\p{N} _.'!-]/gu, "").replace(/\s+/g, " ").trim();
  if (base.length > 20) base = base.slice(0, 21).replace(/\s+\S*$/, "").trim().slice(0, 20);   // whole words when it can
  if (base.length < 3) base = "Player";
  for (let i = 1; i < 100; i++) {
    const tag = i === 1 ? base : base.slice(0, 17).trim() + " " + i;
    if (!taken.has(tag.toLowerCase())) return tag;
  }
  return base;
}

async function loginStart(ctx, body, request) {
  if (limited(request, "start", 12)) return fail(429, "Too many tries: wait a few minutes and start again");
  const team = Number(body.team), teams = await espnTeams(ctx, false), t = teams.find((x) => x.id === team);
  if (!t) return fail(404, "That team isn't in the league");
  const nonce = b64u(crypto.getRandomValues(new Uint8Array(12))), expires = Date.now() + CHALLENGE_MS;
  const challenge = await sign(ctx.key, { k: "c", t: team, n: nonce, e: expires, l: ctx.league });
  return json({ challenge, code: await codeOf(ctx.key, nonce), abbrev: t.abbrev, name: t.name, expires });
}

async function loginCheck(ctx, body, request) {
  if (limited(request, "check", 60)) return fail(429, "Too many checks: wait a few minutes");
  const c = await unsign(ctx.key, body.challenge);
  if (!c || c.k !== "c" || c.l !== ctx.league) return fail(400, "That sign-in didn't come from here: start again");
  if (Date.now() > c.e) return fail(410, "That code has expired: start again for a new one");
  const code = await codeOf(ctx.key, c.n), t = (await espnTeams(ctx, true)).find((x) => x.id === c.t);
  if (!t) return fail(404, "That team isn't in the league");
  if (t.abbrev.toUpperCase() !== code) {
    return fail(409, "ESPN still shows " + (t.abbrev || "no abbreviation") + ", not " + code + ". It can take a minute after you save.", { abbrev: t.abbrev });
  }
  if (!t.owner) return fail(409, "ESPN doesn't list an owner for that team");
  let doc = await getJson(ctx.env, acctKey(ctx, t.owner));
  if (!doc) {
    doc = { v: 1, member: t.owner, uid: b64u(crypto.getRandomValues(new Uint8Array(9))), tag: await freeTag(ctx, t.name, t.owner),
            created: today(ctx), gen: 1, teams: {},
            own: [], on: {}, num: null, spent: 0, ach: {}, seasons: {}, rewards: [] };
  }
  doc.teams = { ...(doc.teams || {}), [ctx.season]: t.id };
  const token = await sign(ctx.key, { k: "s", m: t.owner, l: ctx.league, g: doc.gen || 1, i: Date.now() });
  return json({ token, me: await refresh(ctx, doc, true) });
}

async function session(ctx, request) {
  const m = /^Bearer (\S+)$/.exec(request.headers.get("Authorization") || "");
  const p = m && (await unsign(ctx.key, m[1]));
  if (!p || p.k !== "s" || p.l !== ctx.league || !(Date.now() - p.i < SESSION_MS)) return null;
  const doc = await getJson(ctx.env, acctKey(ctx, p.m));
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

async function wear(ctx, doc, body) {
  const items = new Map((ctx.cat.items || []).map((x) => [x.id, x])), on = {};
  for (const [slot, id] of Object.entries(body.on || {})) {
    const it = items.get(id);
    if (!it || it.slot !== slot || !doc.own.includes(id)) return fail(400, "You can't wear " + (it ? it.name : "that") + " there");
    on[slot] = id;
  }
  const num = body.num === null || body.num === undefined ? null : String(body.num);
  if (num !== null && (!/^\d{1,2}$/.test(num) || !doc.own.includes("gear.number"))) return fail(400, "That number can't be worn");
  doc.on = on;
  doc.num = num;
  return json(await refresh(ctx, doc, true));
}

async function retag(ctx, doc, body) {
  const tag = String(body.tag || "").trim().replace(/\s+/g, " ");
  if (!/^[\p{L}\p{N} _.'!-]{3,20}$/u.test(tag)) return fail(400, "A gamer tag is 3 to 20 letters, numbers, spaces or . _ ' ! -");
  if ((await freeTag(ctx, tag, doc.member)).toLowerCase() !== tag.toLowerCase()) return fail(409, "Someone in the league has that one");
  doc.tag = tag;
  return json(await refresh(ctx, doc, true));
}

async function looks(ctx) {                      // every team's outfit this season: { teams: { id: { on, num, tag, lvl } } }
  const L = (await getJson(ctx.env, looksKey(ctx))) || {}, teams = {};
  for (const e of Object.values(L)) if (e.season === ctx.season) teams[e.team] = { on: e.on, num: e.num, tag: e.tag, lvl: e.lvl };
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
    if (path === "/api/login/start" && post) return loginStart(ctx, body, request);
    if (path === "/api/login/check" && post) return loginCheck(ctx, body, request);
    const doc = await session(ctx, request);
    if (!doc) return fail(401, "Sign in again");
    if (path === "/api/me") return json(await refresh(ctx, doc));
    if (path === "/api/buy" && post) return buy(ctx, doc, body);
    if (path === "/api/wear" && post) return wear(ctx, doc, body);
    if (path === "/api/tag" && post) return retag(ctx, doc, body);
    if (path === "/api/signout-all" && post) {
      doc.gen = (doc.gen || 1) + 1;
      await putJson(env, acctKey(ctx, doc.member), doc);
      return json({ ok: true });
    }
    return fail(404, "There's nothing here");
  } catch (e) {
    return fail(e.status || 500, e.status ? e.message : "Something went wrong on the server");
  }
}
