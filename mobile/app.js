/* The phone app (tradecalc/mobile.py builds it; see docs/design.md, "The phone app").

   Six tabs over one day's snapshot (snapshot.json: the Discord bot's numbers, rebuilt every morning) and
   ESPN's live scores, read straight from the phone:
     Game    your matchup as the live court (court.js, the website's court) and its projected final
     Scores  every matchup of a week: live, final or ahead, and the week's trades
     Table   standings with expected records, and the season forecast
     Heat    every team as its pixel player, on fire or under a cloud
     Shop    the coins every team earns buy your player's look: with accounts (API) your account, connected to your
             ESPN team, keeps your level, coins and closet and everyone sees your outfit; without them, purchases
             stay on this phone
     Locker  your profile: a locker room whose mirror opens Dress up (who the player is, free; what it wears, from
             the Shop), your saved outfits, your level, rewards, achievements, seasons and account
   Every finished week has a recap for every team (its score, best players, coins and trades, played out like a
   game's results screen), and every trade plays at center court.
   While NBA games are on, the app looks at ESPN every 40 seconds (plays.js turns the box scores into
   possessions); finished days are kept on the phone. Text reaches the page through esc() or textContent.
   Sound (sound.js, window.TCSound): every tap, the court, the Shop and the shows make 90s arcade noises. */
(() => {
  "use strict";
  const P = window.TCPlays;
  const ART = __ART__;
  const SHOP = __SHOP__;
  const SITE = __SITE__;
  const API = __API__;                           // the accounts server ("" until it's online: the app then works without accounts)
  const VERSION = document.documentElement.getAttribute("data-v") || "dev";
  const MIN = 60e3;
  const ESPN_URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const TONE = { fire: "tc-hot-t", hot: "tc-hot-t", rain: "tc-cold-t", storm: "tc-cold-t" };
  const MY_TZ = (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone || "America/New_York";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const store = {
    get(k, d) { try { const v = localStorage.getItem("tc." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("tc." + k, JSON.stringify(v)); } catch (e) { /* full or private: fine */ } },
  };

  const S = {
    snap: null, snapAt: 0, team: store.get("team", null) === "none" ? null : store.get("team", null), watching: store.get("team", null) === "none",
    tab: "game", watch: null, week: null,
    table: "standings", scores: {}, courts: {}, gameGen: 0, dirty: {}, air: false, offline: false, install: null,
    cat: "kit", tryOn: null, confirm: null, confirmTimer: 0, ward: null, jobs: [], showGen: 0, skipping: false, fresh: null,
    stest: 0, acct: null, looks: null, login: null, wearTimer: 0, loginTimer: 0,
  };
  const SND = window.TCSound || null;           // sound.js; nothing plays until the first tap, or when it's switched off
  const sfx = (n, o) => { if (SND && !S.skipping) SND.play(n, o); };

  // ------------------------------------------------------------------------------------------ numbers
  const pct = (p) => (p === null || p === undefined ? "–" : p < 0.005 ? "<1%" : p > 0.995 ? ">99%" : Math.round(p * 100) + "%");
  const n0 = (v) => Math.round(+v || 0).toLocaleString("en-US");
  const fmt1 = (v) => { const r = Math.floor(v * 10 + 0.5) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };
  const signed = (v) => (v >= 0 ? "+" : "-") + fmt1(Math.abs(v));
  const title = (s) => String(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  const md = (d) => MONTHS[+d.slice(5, 7) - 1] + " " + +d.slice(8, 10);
  const span = (w) => (w.start.slice(5, 7) === w.end.slice(5, 7) ? md(w.start) + "–" + +w.end.slice(8, 10) : md(w.start) + " – " + md(w.end));

  // ------------------------------------------------------------------------------------------ the league
  const app = () => S.snap.app || {};
  const espnInfo = () => app().espn || null;
  const leagueTz = () => (espnInfo() || {}).tz || "America/New_York";
  const today = () => P.today(leagueTz());
  const name = (t) => (S.snap.teams.find((x) => x.id === t) || {}).name || "Team " + t;
  const recOf = (t) => (S.snap.standings.find((r) => r.team_id === t) || {}).record || "";
  const weekNo = (n) => S.snap.weeks.find((w) => w.number === n);
  function curWeek() {
    const d = today(), ws = S.snap.weeks;
    return ws.find((w) => w.start <= d && d <= w.end) || ws.find((w) => w.start > d) || ws[ws.length - 1];
  }
  const weekState = (w) => { const d = today(); return w.end < d ? "final" : w.start <= d ? "live" : "upcoming"; };
  function pairsOf(n) {
    const s = S.snap.schedule[String(n)];
    if (s) return s.map((p) => p.slice());
    return (S.snap.results[String(n)] || []).map((r) => [r.home, r.away]);
  }
  const resultOf = (n, a, b) => (S.snap.results[String(n)] || []).find((r) => (r.home === a && r.away === b) || (r.home === b && r.away === a));
  function oppOf(n, t) { const p = pairsOf(n).find((x) => x.includes(t)); return p ? (p[0] === t ? p[1] : p[0]) : null; }
  function pWin(n, a, b) {
    const m = S.snap.odds[String(n)], ids = S.snap.team_ids;
    const v = m && m[ids.indexOf(a)] ? m[ids.indexOf(a)][ids.indexOf(b)] : null;
    return typeof v === "number" ? v : null;
  }
  const projOf = (n, t) => (S.snap.proj[String(n)] || {})[String(t)] || null;
  const liveTotal = (n, t) => { const s = S.scores[n]; return s && s.teams[t] ? s.teams[t].total : null; };
  function soFar(n, t) {                       // points this week so far: ESPN's live total, else this morning's
    const v = liveTotal(n, t);
    if (v !== null) return v;
    const p = projOf(n, t);
    return p ? p.banked : 0;
  }
  const gamesToday = () => { const E = espnInfo(); return E ? (app().tips || {})[String(P.spOf(today(), E.first_day))] || [] : []; };

  // ------------------------------------------------------------------------------------------ ESPN
  async function espn(qs, filter) {
    const E = espnInfo();
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 15000) : 0;
    try {
      const r = await fetch(ESPN_URL + E.season + "/segments/0/leagues/" + E.league_id + "?" + qs,
                            { headers: { "x-fantasy-filter": JSON.stringify(filter) }, cache: "no-store", signal: ctl ? ctl.signal : undefined });
      if (!r.ok) throw new Error("ESPN answered " + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }
  const fetchDay = async (week, team, sp) => P.parseDay(await espn("view=mMatchupScore&view=mScoreboard&scoringPeriodId=" + sp,
    { schedule: { filterMatchupPeriodIds: { value: [week] }, filterTeamIds: { value: [team] } } }), sp);

  async function getDay(week, team, sp, date) {   // a finished day: kept on the phone once its numbers are final
    const E = espnInfo(), k = "box." + E.season + "." + week + "." + team + "." + sp;
    const hit = store.get(k, null);
    const settled = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + 1, 11);   // ~6 AM Eastern next day
    if (hit && (hit.at >= settled || Date.now() - hit.at < 10 * MIN)) return hit.day;
    try {
      const d = await fetchDay(week, team, sp);
      store.set(k, { at: Date.now(), day: d });
      return d;
    } catch (e) {
      if (hit) return hit.day;
      throw e;
    }
  }

  function pruneDays(week) {                     // only this week's box scores stay on the phone
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i) || "";
        if (k.startsWith("tc.box.") && k.split(".")[3] !== String(week)) localStorage.removeItem(k);
      }
    } catch (e) { /* no storage */ }
  }

  async function refreshScores(n, force) {
    const cur = S.scores[n];
    if (!force && cur && Date.now() - cur.at < 30e3) return cur;
    const raw = await espn("view=mMatchupScore", { schedule: { filterMatchupPeriodIds: { value: [n] } } });
    S.scores[n] = { at: Date.now(), teams: P.parseScores(raw) };
    return S.scores[n];
  }

  // ------------------------------------------------------------------------------------------ pixel players
  // The website's players (sprites.baller): the snapshot has each team's look and kit; the stylesheet has the art.
  // A team wears what it has on in the Shop: with accounts (API), its account's outfit, which everyone sees; without
  // them, only your team, from what was bought on this phone. Who the player is (its body: skin tone, hairstyle, hair
  // colour, beard, number) is the team's own look until it's made in the Locker; items go over it.
  const baseLook = (t, i) => ((app().looks || {})[String(t)] || [])[i || 0] || ["crop", 2, 0, 0, "23"];
  const baseKit = (t) => (app().kits || {})[String(t)] || ["#00a3ad", "#00737a", "#f4efe1", "#f4efe1", "#5b2a86", "#ffffff"];

  function wearing(t) {                          // { on: {slot: id}, body } for team t's player, or null for its team's own look
    if (API) {
      if (S.acct && S.acct.team === t) return { on: S.acct.on || {}, body: S.acct.body || null };
      const L = S.looks && S.looks[String(t)];
      return L ? { on: L.on || {}, body: L.body || null, num: L.num } : null;
    }
    return t === S.team ? wardrobe(t) : null;
  }

  function dressed(t, w) {                       // [look, kit, gear]; w: what the player wears (default: what team t has on)
    const look = baseLook(t, 0).slice(), kit = baseKit(t).slice(), gear = {};
    if (!w && !(w = wearing(t))) return [look, kit, gear];
    const on = w.on || {}, b = w.body || {};
    if (ART.skins[b.skin]) look[1] = b.skin;
    if (b.hair && ART.hairTop[b.hair] !== undefined) look[0] = b.hair;
    if (ART.hair[b.hc]) look[2] = b.hc;
    if (BEARD.has(b.beard)) look[5] = b.beard;
    const num = b.num === undefined || b.num === null ? w.num : b.num;   // (an account from before the Locker: its number)
    if (/^\d{1,2}$/.test(String(num === undefined || num === null ? "" : num))) look[4] = String(num);
    const get = (slot) => { const it = item(on[slot]); return it && it.slot === slot ? it : null; };
    const k = get("kit"), sh = get("shoes"), fc = get("face"), hat = get("hat"), au = get("aura");
    if (k) { kit[0] = k.value[0]; kit[1] = k.value[1]; kit[2] = k.value[2]; if (k.value[3]) gear.fx = k.value[3]; if (k.art) gear.pattern = k.art; }
    if (sh) { kit[3] = sh.value[0]; kit[4] = sh.value[1]; if (sh.value[2]) gear.shfx = sh.value[2]; if (sh.art) gear.feet = sh.art; }
    if (get("skin")) look[1] = get("skin").value;    // [skin, shade]
    if (get("hair")) look[0] = get("hair").value;
    if (get("dye")) look[2] = get("dye").value;
    if (fc) { if (fc.value === true) look[3] = 1; else gear.face = fc.art; }
    if (hat) { gear.hat = hat.art; gear.hatTop = hat.top || 0; gear.hatHair = !!hat.hair; gear.brim = hat.brim; }
    if (get("back")) gear.back = get("back").art;
    if (get("pet")) gear.pet = get("pet").art;
    if (au) { if (au.art) gear.sparkle = au.art; else gear.aura = au.value; }
    if (get("band")) { kit[5] = get("band").value; gear.band = 1; }
    if (get("chain")) { gear.chain = get("chain").value; gear.chainArt = get("chain").art || ""; }
    if (get("wrist")) gear.wrist = get("wrist").value;
    return [look, kit, gear];
  }

  function mixHex(a, b, k) {                     // two #rrggbb colours mixed, k of the way to b (stubble: hair into skin)
    const c = (h, i) => parseInt(String(h).slice(1 + 2 * i, 3 + 2 * i), 16) || 0;
    return "#" + [0, 1, 2].map((i) => Math.round(c(a, i) * (1 - k) + c(b, i) * k).toString(16).padStart(2, "0")).join("");
  }

  function baller(look, face, kit, gear) {
    const [hair, skin, hc, shades, number, beard] = look, g = gear || {};
    const sk = Array.isArray(skin) ? skin : ART.skins[skin] || ART.skins[2], num = String(number);   // a tone, or a Shop skin's colours
    const hr = typeof hc === "string" && hc.charAt(0) === "#" ? hc : ART.hair[hc] || ART.hair[0];
    const bd = BEARD.has(beard) ? beard : "";
    const style = "width:" + ART.size[0] + "em;height:" + ART.size[1] + "em;--sk:" + sk[0] + ";--skd:" + sk[1] +
      ";--hr:" + hr + (bd ? ";--bd:" + mixHex(hr, sk[0], 0.55) : "") + ";--j:" + kit[0] + ";--jd:" + kit[1] + ";--jt:" + kit[2] + ";--sh:" + kit[3] +
      ";--she:" + kit[4] + ";--hb:" + (kit[5] || "#ffffff") + (g.chain ? ";--ch:" + g.chain : "") + (g.wrist ? ";--wb:" + g.wrist : "") +
      (g.hat && !g.hatHair && g.brim >= 0 ? ";--brim:" + g.brim : "");   // under the hat: the hair below its last row
    const digits = [...num].map((ch, i) => '<i class="tc-n tc-n' + (num.length === 2 ? i + 1 : 0) + " tc-d" + esc(ch) + '"></i>').join("");
    const f = ART.faces.includes(face) ? face : "ready";
    const fx = (g.fx ? " m-fx m-fx-" + g.fx : "") + (g.shfx ? " m-shfx m-shfx-" + g.shfx : "") + (g.aura ? " m-aura m-aura-" + g.aura : "") +
      (g.hat && !g.hatHair ? " m-hat" : "");
    const L = (cls, art) => '<i class="' + cls + (art ? " " + esc(art) : "") + '"></i>';     // a layer, and the piece it draws
    return '<span class="tc-px tc-bl tc-h-' + esc(hair) + " tc-m-" + f + (bd ? " tc-b-" + bd : "") + esc(fx) + '" style="' + esc(style) + '" aria-hidden="true">' +
      (g.back ? L("tc-lb", g.back) : "") + '<i class="tc-l0"></i>' + (g.pattern ? L("tc-l7", g.pattern) : "") + (g.feet ? L("tc-lf", g.feet) : "") +
      '<i class="tc-l1"></i><i class="tc-l2"></i>' + (bd ? '<i class="tc-lw"></i>' : "") + (shades ? '<i class="tc-l3"></i>' : "") + (g.face ? L("tc-l9", g.face) : "") +
      (g.band ? '<i class="tc-l4"></i>' : "") + (g.hat ? L("tc-l8", g.hat) : "") + (g.chain ? L("tc-l5", g.chainArt) : "") +
      (g.wrist ? '<i class="tc-l6"></i>' : "") + digits + (g.sparkle ? L("tc-lx", g.sparkle) : "") + (g.pet ? L("tc-lp", g.pet) : "") + "</span>";
  }
  const player = (t, mood, w) => { const [look, kit, gear] = dressed(t, w); return baller(look, mood, kit, gear); };
  function topOf(look, gear) {                   // the player's first row: its hair, or the hat over it
    const hair = ART.hairTop[look[0]] === undefined ? 4 : ART.hairTop[look[0]], g = gear || {};
    return g.hat ? (g.hatHair ? Math.min(hair, g.hatTop) : g.hatTop) : hair;
  }

  function headOf(look, kit, gear, mood) {       // a player's head and shoulders
    const top = Math.max(0, topOf(look, gear) - 1);
    return '<span class="m-face" aria-hidden="true">' + baller(look, mood || "ready", kit, gear).replace('style="', 'style="top:-' + top + "em;") + "</span>";
  }
  function face(t, mood) {                       // a team's player's head and shoulders, for lists
    const [look, kit, gear] = dressed(t);
    return headOf(look, kit, gear, mood);
  }

  function courtLooks(t) {                       // the court's two players: the first with the skin, hair, colour, shades and beard its team has on
    const looks = ((app().looks || {})[String(t)] || []).map((l) => l.slice());
    if (looks[0] && wearing(t)) { const l = dressed(t)[0]; [0, 1, 2, 3, 5].forEach((i) => { looks[0][i] = l[i]; }); }
    return looks;
  }

  // ------------------------------------------------------------------------------------------ Game
  function featured(n) {                         // a spectator's game: the week's closest matchup
    let best = null, gap = 2;
    for (const [a, b] of pairsOf(n)) {
      if (a == null || b == null) continue;
      const p = pWin(n, a, b), d = Math.abs((p == null ? 0.5 : p) - 0.5);
      if (d < gap) { gap = d; best = [a, b]; }
    }
    return best;
  }

  function gameMatchup() {
    const w = curWeek();
    if (S.watch && S.watch.week === w.number) return { w, a: S.watch.a, b: S.watch.b, mine: false };
    if (S.team === null) {
      const f = featured(w.number);
      return f ? { w, a: f[0], b: f[1], mine: false, featured: true } : { w, a: null, b: null, mine: true };
    }
    return { w, a: S.team, b: oppOf(w.number, S.team), mine: true };
  }

  function renderGame() {
    const el = $("#panel-game"), g = gameMatchup();
    S.gameGen++;
    if (g.a === null) {
      el.innerHTML = '<div class="m-empty"><p>Pick your team to see your game.</p>' + (API && !S.acct ? '<button class="m-btn m-btn-hi" type="button" data-act="signin">Sign in</button> ' : "") +
        '<button class="m-btn' + (API ? "" : " m-btn-hi") + '" type="button" data-menu="pick">Pick a team</button></div>';
      return;
    }
    if (g.b === null) {
      el.innerHTML = '<div class="m-empty"><p>' + esc(name(g.a)) + " has no game in week " + g.w.number + ".</p></div>";
      return;
    }
    const watch = g.mine ? "" : '<div class="m-watch"><span>' + (g.featured ? "Game of the week: <b>" : "Watching <b>") + esc(name(g.a)) +
      "</b> vs <b>" + esc(name(g.b)) + "</b></span>" + (S.team === null ? '<button class="m-chip" type="button" data-menu="pick">Pick a team</button>' :
      '<button class="m-chip" type="button" data-act="mine">My game</button>') + "</div>";
    el.innerHTML = installBanner() + watch + (g.mine ? tradeAlert() + recapBanner() : "") +
      '<div id="court-slot"><div class="tc-card m-empty">Warming up the court…</div></div>' +
      projectionCard(g) + (g.mine ? seasonCard(g) : "");
    loadCourt(g);
  }

  async function loadCourt(g) {
    const gen = S.gameGen, E = espnInfo();
    if (!E) { drawNoCourt("The live court needs this league's ESPN box scores; they arrive with the next morning update."); return; }
    const w = g.w, day0 = today(), now = Date.now();
    const key = [E.league_id, w.number, g.a, g.b, day0].join(":");
    const C = S.courts[key] || (S.courts[key] = { key, tonight: P.newTonight(key), pro: null, err: "" });
    const dates = [];
    for (let d = w.start; d <= w.end && d < day0; d = P.addDays(d, 1)) dates.push(d);
    const days = {};
    let failed = 0;
    await Promise.all(dates.map(async (d) => {
      const sp = P.spOf(d, E.first_day);
      try { days[sp] = await getDay(w.number, g.a, sp, d); } catch (e) { days[sp] = null; failed++; }
    }));
    const live = w.start <= day0 && day0 <= w.end;
    const games = gamesToday();
    let todayDay = null;
    if (live && (!C.tonight.looked || P.onAir(games, C.pro ? new Set(C.pro) : null, now))) {
      try { todayDay = await fetchDay(w.number, g.a, P.spOf(day0, E.first_day)); C.pro = todayDay.pro; C.err = ""; }
      catch (e) { C.err = "Tonight's box score didn't load (no connection?). The court tries again in a minute."; }
    }
    if (failed) { try { await refreshScores(w.number); } catch (e) { /* the days stay empty */ } }
    if (gen !== S.gameGen) return;                // another matchup was picked meanwhile
    const totals = {}, sc = S.scores[w.number];
    if (sc) [[0, g.a], [1, g.b]].forEach(([side, t]) => { const x = sc.teams[t]; if (x) for (const sp in x.days) totals[side + ":" + sp] = +x.days[sp]; });
    const feed = P.weekFeed({ number: w.number, start: w.start, end: w.end }, E.first_day, day0, g.a, g.b, (sp) => days[sp] || null,
                            { tips: P.tipTable(Object.values(app().tips || {})), tonight: live ? C.tonight : null, todayDay, totals });
    const teams = C.pro ? new Set(C.pro) : null;
    drawCourt(g, key, feed, { onAir: live && P.onAir(games, teams, Date.now()), more: live && P.stillToCome(games, teams, Date.now()),
                              line: live ? P.tonightLine(games, teams, Date.now(), MY_TZ) : "", err: C.err });
  }

  function drawNoCourt(msg) {
    const slot = $("#court-slot");
    if (slot) slot.innerHTML = '<div class="tc-card"><div class="tc-head"><span>The court</span></div><p class="m-small">' + esc(msg) + "</p></div>";
  }

  function courtData(g, key, feed, st) {
    return { key, status: feed.status, dayNow: feed.dayNow, days: feed.labels,
             tonight: st.line || (feed.status === "pregame" && feed.labels.length ? "Week " + g.w.number + " tips off " + title(feed.labels[0]) : ""),
             more: !!st.more, onAir: !!st.onAir,
             plays: feed.plays.map((p) => [p.id, p.day, p.team, p.who, p.jersey, p.pts, p.line, p.kind, p.live ? 1 : 0]),
             teams: [{ name: name(g.a), looks: courtLooks(g.a) }, { name: name(g.b), looks: courtLooks(g.b) }] };
  }

  function courtRight(feed, st) {
    if (feed.status === "pregame") return "<span>Tips off " + esc(title(feed.labels[0] || "")) + "</span>";
    if (feed.status === "final") return "<span>Final</span>";
    return st.onAir ? '<span class="tc-live">● LIVE</span>' : "<span>Day " + feed.dayNow + " of " + feed.labels.length + "</span>";
  }

  function courtNotes(feed, st, data) {
    let s = "";
    if (feed.source === "totals") s += '<div class="tc-lc-note">Player box scores didn\'t load, so each day is one possession per team (its total).</div>';
    if (!data.plays.length) s += '<div class="tc-lc-note">' + esc(data.tonight || "No games played yet.") + "</div>";
    if (st.err) s += '<div class="tc-lc-note">' + esc(st.err) + "</div>";
    return s;
  }

  function courtSr(feed, data) {
    return data.plays.map((p) => "<li>" + esc(title(feed.labels[p[1] - 1] || "")) + ": " + esc(p[3]) + " for " + esc(data.teams[p[2]].name) +
      ", " + esc(signed(p[5])) + " points" + (p[6] ? " (" + esc(p[6]) + ")" : "") + "</li>").join("");
  }

  function courtLabel(g, feed, data) {
    return "The court, week " + g.w.number + ": " + data.teams[0].name + " " + fmt1(feed.score[0]) + ", " + data.teams[1].name + " " +
      fmt1(feed.score[1]) + ({ pregame: ", not started yet", final: ", final" }[feed.status] || ", day " + feed.dayNow);
  }

  function drawCourt(g, key, feed, st) {
    const slot = $("#court-slot");
    if (!slot) return;
    const data = courtData(g, key, feed, st);
    let card = slot.querySelector(".tc-lc");
    const court = card && card.__court;
    if (court && !(data.plays.length && !card.querySelector(".tc-lc-ctl")) && court.feed(data)) {
      $(".m-lc-right", card).innerHTML = courtRight(feed, st);
      $(".m-lc-notes", card).innerHTML = courtNotes(feed, st, data);
      $(".tc-sr", card).innerHTML = courtSr(feed, data);
      card.setAttribute("aria-label", courtLabel(g, feed, data));
      return;
    }
    const tags = [[g.mine ? "1P" : "", recOf(g.a)].filter(Boolean).join(" · "), recOf(g.b)];
    const dayTxt = feed.status === "pregame" ? "TIP-OFF" : feed.status === "final" ? "FINAL" : "DAY " + feed.dayNow + " OF " + feed.labels.length;
    card = document.createElement("div");
    card.className = "tc-card tc-lc";
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", courtLabel(g, feed, data));
    card.setAttribute("data-court", JSON.stringify(data));
    card.innerHTML =
      '<div class="tc-head"><span>Week ' + g.w.number + " · " + esc(md(g.w.start)) + " – " + esc(md(g.w.end)) + '</span><span class="m-lc-right">' + courtRight(feed, st) + "</span></div>" +
      '<div class="tc-lc-board" aria-hidden="true">' +
      '<div class="tc-lc-a tc-f1"><span class="tc-lc-name">' + esc(data.teams[0].name) + '</span><span class="tc-lc-tag">' + esc(tags[0]) + "</span></div>" +
      '<div class="tc-lc-x tc-f1"><span class="tc-lc-pts" data-s="0">' + fmt1(feed.score[0]) + "</span></div>" +
      '<div class="tc-lc-m"><span class="tc-lbl">Week ' + g.w.number + '</span><span class="tc-lc-day">' + esc(dayTxt) + "</span></div>" +
      '<div class="tc-lc-y tc-f2"><span class="tc-lc-pts" data-s="1">' + fmt1(feed.score[1]) + "</span></div>" +
      '<div class="tc-lc-b tc-f2"><span class="tc-lc-name">' + esc(data.teams[1].name) + '</span><span class="tc-lc-tag">' + esc(tags[1]) + "</span></div></div>" +
      '<div class="tc-lc-stage"><canvas width="320" height="180" aria-hidden="true"></canvas></div>' +
      '<ol class="tc-lc-ticker" aria-hidden="true"></ol><div class="m-lc-notes">' + courtNotes(feed, st, data) + "</div>" +
      (data.plays.length ? '<div class="tc-lc-ctl tc-lc-off"><button type="button" data-act="replay">Replay the week</button>' +
                           '<button type="button" data-act="skip">Skip to now</button></div>' : "") +
      '<ol class="tc-sr">' + courtSr(feed, data) + "</ol>";
    slot.replaceChildren(card);
    if (window.tcCourt) window.tcCourt.mount(card);
  }

  function banner(p, who) {                      // arcade.odds_banner, from the left team's side
    if (p === null) return ["", "hi"];
    if (who) {
      if (p > 0.45 && p < 0.55) return ["Toss-up · " + pct(p) + " to " + pct(1 - p), "meh"];
      return p >= 0.55 ? [who[0] + " favored · " + pct(p) + " to win", "good"] : [who[1] + " favored · " + pct(1 - p) + " to win", "good"];
    }
    return p >= 0.55 ? ["Favored · " + pct(p) + " to win", "good"] : p <= 0.45 ? ["Underdog · " + pct(p) + " to win", "bad"] : ["Toss-up · " + pct(p) + " to win", "meh"];
  }

  function projectionCard(g) {                   // livecourt.projection: each side's projected final and the odds
    const n = g.w.number, a = projOf(n, g.a), b = projOf(n, g.b);
    if (!a || !b || weekState(g.w) === "final") return "";
    const p = pWin(n, g.a, g.b), day0 = today(), from = day0 > g.w.start ? day0 : g.w.start;
    const left = from <= g.w.end ? P.daysBetween(from, g.w.end) + 1 : 0;
    const [flag, tone] = banner(p, g.mine ? null : [name(g.a), name(g.b)]);
    const tags = [[g.mine ? "You" : "", recOf(g.a)].filter(Boolean).join(" · "), recOf(g.b)];
    const side = (i, t) => '<div class="tc-pj-' + "ab"[i] + " tc-f" + (i + 1) + '"><div class="tc-pj-name">' + esc(name(t)) + '</div><div class="tc-sub">' + esc(tags[i]) + "</div></div>";
    const pts = (i, x) => '<div class="tc-pj-' + "xy"[i] + ' tc-pj-pts">' + n0(x.mean) + '<span class="tc-unit">± ' + n0(x.sd) + "</span></div>";
    const meter = p === null ? "" : '<div class="tc-meter-labels" aria-hidden="true"><span>' + pct(p) + "</span><span>" + pct(1 - p) + "</span></div>" +
      '<div class="tc-meter" style="--p:' + (p * 100).toFixed(1) + '" aria-hidden="true"><i class="tc-a"></i><i class="tc-b"></i></div>';
    const label = "Projected final: " + name(g.a) + " " + n0(a.mean) + ", " + name(g.b) + " " + n0(b.mean) + (p === null ? "" : "; " + name(g.a) + " " + pct(p) + " to win");
    return '<div class="tc-card tc-pj" role="group" aria-label="' + esc(label) + '"><div class="tc-head"><span>Projected final</span><span>' +
      (left ? left + " day" + (left > 1 ? "s" : "") + " to play" : "") + '</span></div><div class="tc-pj-row">' + side(0, g.a) + pts(0, a) + pts(1, b) + side(1, g.b) +
      "</div>" + meter + (flag ? '<div class="tc-banner tc-' + tone + '">' + esc(flag) + "</div>" : "") + "</div>" +
      '<p class="m-asof">Projection from ' + esc(S.snap.as_of_label) + ". The court above is live.</p>";
  }

  function seasonCard(g) {                       // the weeks still to play, with your chance in each
    const rows = S.snap.weeks.filter((w) => w.number > g.w.number && S.snap.schedule[String(w.number)]).map((w) => {
      const o = oppOf(w.number, S.team);
      if (o === null) return "";
      const p = pWin(w.number, S.team, o);
      return "<li><span class=\"m-wk\">Wk " + w.number + '</span><span class="m-vs">vs ' + esc(name(o)) + "<small>" + esc(span(w)) + " · " + esc(recOf(o)) + "</small>" +
        (p === null ? "" : '<span class="m-bar" style="--p:' + (p * 100).toFixed(1) + '"><i></i></span>') + '</span><span class="m-p">' + pct(p) + "</span></li>";
    }).join("");
    return rows ? '<div class="m-h"><span>The rest of your season</span><b>Win chance</b></div><ol class="m-sched">' + rows + "</ol>" : "";
  }

  // ------------------------------------------------------------------------------------------ Scores
  function renderScores() {
    const el = $("#panel-scores"), cur = curWeek();
    const n = S.week || cur.number, w = weekNo(n) || cur, state = weekState(w), ws = S.snap.weeks;
    const prev = ws.some((x) => x.number === n - 1), next = ws.some((x) => x.number === n + 1);
    let status;
    if (state === "final") status = "Final";
    else if (state === "upcoming") status = "Starts " + title(P.dayLabel(w.start)) + " · win chances";
    else status = (S.air ? '<span class="tc-live">● Live</span> · ' : "") + "Day " + (P.daysBetween(w.start, today()) + 1) + " of " + (P.daysBetween(w.start, w.end) + 1) +
      (S.scores[n] ? " · ESPN " + new Date(S.scores[n].at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
    const pairs = pairsOf(n).sort((x, y) => (y.includes(S.team) ? 1 : 0) - (x.includes(S.team) ? 1 : 0));
    const rows = pairs.map(([a, b], i) => matchupRow(n, w, state, a, b, i)).join("");
    el.innerHTML = '<div class="m-week"><button class="m-chip" type="button" data-week="' + (n - 1) + '" aria-label="Previous week"' + (prev ? "" : " disabled") + ">◄</button>" +
      '<div class="m-week-name">Week ' + n + "<small>" + esc(span(w)) + "</small></div>" +
      '<button class="m-chip" type="button" data-week="' + (n + 1) + '" aria-label="Next week"' + (next ? "" : " disabled") + ">►</button></div>" +
      '<div class="m-status">' + status + "</div>" + (rows ? '<ul class="m-list">' + rows + "</ul>" : '<p class="m-empty">No games this week.</p>') +
      (state === "live" ? '<p class="m-note">Scores are live from ESPN; win chances are from this morning\'s projection.</p>' : "") + tradesCard(n);
  }

  function matchupRow(n, w, state, a, b, i) {
    if (S.team !== null && b === S.team) [a, b] = [b, a];
    const me = a === S.team || b === S.team, r = state === "final" ? resultOf(n, a, b) : null;
    let p = pWin(n, a, b), pts = [null, null], small = ["", ""], won = [false, false], foot = "";
    if (r) {
      const flip = r.home !== a;
      pts = flip ? [r.away_total, r.home_total] : [r.home_total, r.away_total];
      const pre = flip ? [r.p_away, r.p_home] : [r.p_home, r.p_away];
      won = [r.winner === (flip ? "AWAY" : "HOME"), r.winner === (flip ? "HOME" : "AWAY")];
      p = typeof pre[0] === "number" ? pre[0] : null;
      small = pre.map((x) => (typeof x === "number" ? "had " + pct(x) : ""));
      const w0 = won[0] ? 0 : won[1] ? 1 : -1;
      if (w0 >= 0 && typeof pre[w0] === "number" && pre[w0] < 0.45) foot = '<span class="m-upset">Upset · ' + esc(name(w0 ? b : a)) + " had " + pct(pre[w0]) + "</span>";
      else if (w0 < 0) foot = "<span>Tie</span>";
      if (recapOf(n, a)) foot = (foot || "<span></span>") + '<button class="m-chip m-rc-chip" type="button" data-recap="' + n + "," + a + '">Recap ►</button>';
    } else if (state === "live") {
      pts = [soFar(n, a), soFar(n, b)];
      small = [a, b].map((t) => { const x = projOf(n, t); return x ? "proj " + n0(x.mean) : ""; });
      foot = (me && !S.watch ? '<span>Your game</span>' : "<span></span>") + '<span class="m-go">Watch ►</span>';
    } else {
      pts = [a, b].map((t) => { const x = projOf(n, t); return x ? x.mean : null; });
      small = ["projected", "projected"];
    }
    const side = (t, k) => '<div class="m-side tc-f' + (k + 1) + (r ? (won[k] ? " m-won" : won[1 - k] ? " m-lost" : "") : "") + '">' + face(t) +
      '<span class="m-nm">' + esc(name(t)) + (won[k] ? '<span class="m-win">W</span>' : "") + "<small>" + esc(recOf(t)) + "</small></span>" +
      '<span class="m-pt">' + (pts[k] === null ? "–" : state === "upcoming" ? "~" + n0(pts[k]) : n0(pts[k])) + (small[k] ? "<small>" + esc(small[k]) + "</small>" : "") + "</span></div>";
    const meter = p === null ? "" : '<div class="tc-meter-labels" aria-hidden="true"><span>' + pct(p) + "</span><span>" + pct(1 - p) + "</span></div>" +
      '<div class="tc-meter" style="--p:' + (p * 100).toFixed(1) + '" aria-hidden="true"><i class="tc-a"></i><i class="tc-b"></i></div>';
    const label = name(a) + " " + (pts[0] === null ? "" : n0(pts[0])) + ", " + name(b) + " " + (pts[1] === null ? "" : n0(pts[1])) +
      (p === null ? "" : "; " + name(a) + " " + pct(p) + (r ? " before the week" : " to win"));
    const tag = state === "live" ? "button" : "div";
    return "<li>" + "<" + tag + ' class="m-mu' + (me ? " tc-me" : "") + '" style="--i:' + i + '"' + (state === "live" ? ' type="button" data-watch="' + a + "," + b + '"' : "") +
      ' aria-label="' + esc(label) + '">' + side(a, 0) + side(b, 1) + meter + (foot ? '<div class="m-mu-foot">' + foot + "</div>" : "") + "</" + tag + "></li>";
  }

  // ------------------------------------------------------------------------------------------ Table
  function renderTable() {
    const el = $("#panel-table"), v = S.table;
    const seg = '<div class="m-seg" role="group" aria-label="Table">' + [["standings", "Standings"], ["forecast", "Forecast"]].map(([k, t]) =>
      '<button type="button" data-table="' + k + '" aria-pressed="' + (v === k) + '">' + t + "</button>").join("") + "</div>";
    let body;
    if (v === "standings") {
      const rows = S.snap.standings.map((r) => '<div class="m-row m-st' + (r.team_id === S.team ? " tc-me" : "") + '"><span class="m-rk">' + r.rank + "</span>" + face(r.team_id) +
        '<span class="m-nm">' + esc(name(r.team_id)) + "<small>" + n0(r.points_for) + " pts</small></span>" +
        '<span class="m-num m-big">' + esc(r.record) + "<small>exp " + esc(r.exp_record) + "</small></span>" +
        '<span class="m-num ' + (r.vs_expected > 0.4 ? "tc-good" : r.vs_expected < -0.4 ? "tc-bad" : "") + '">' + (r.vs_expected > 0 ? "+" : r.vs_expected < 0 ? "−" : "") +
        fmt1(Math.abs(r.vs_expected)) + "</span></div>").join("");
      body = '<div class="m-table" role="table" aria-label="Standings"><div class="m-row m-st m-head"><span>#</span><span></span><span>Team</span><span class="m-num">W-L</span>' +
        '<span class="m-num">+/−</span></div>' + rows + "</div>" +
        '<p class="m-legend"><b>Exp</b> is the record each team was expected to have, from its win chance before every week. <b>+/−</b> is wins above or below it: luck, good or bad.</p>';
    } else {
      const rows = S.snap.forecast.map((r) => '<div class="m-row m-fc' + (r.team_id === S.team ? " tc-me" : "") + '"><span class="m-rk">' + r.rank + "</span>" + face(r.team_id) +
        '<span class="m-nm">' + esc(name(r.team_id)) + "<small>now " + esc(r.record) + "</small></span>" +
        '<span class="m-num m-big">' + fmt1(r.exp_wins) + "<small>" + n0(r.wins_p10) + "–" + n0(r.wins_p90) + "</small></span>" +
        '<span class="m-num">' + pct(r.p_first) + '</span><span class="m-num">' + pct(r.p_last) + "</span></div>").join("");
      body = '<div class="m-table" role="table" aria-label="Season forecast"><div class="m-row m-fc m-head"><span>#</span><span></span><span>Team</span><span class="m-num">Wins</span>' +
        '<span class="m-num">1st</span><span class="m-num">Last</span></div>' + rows + "</div>" +
        '<p class="m-legend"><b>Wins</b>: the final win total the season simulations average (most land in the small range). <b>1st</b> and <b>Last</b>: how often a team finished there.</p>' +
        (S.snap.last_place ? '<div class="m-poop">' + esc(S.snap.last_place) + "</div>" : "");
    }
    el.innerHTML = seg + body;
  }

  // ------------------------------------------------------------------------------------------ Heat check
  function renderHeat() {
    const el = $("#panel-heat"), H = app().heat;
    if (!H || !H.length) { el.innerHTML = '<p class="m-empty">The Heat check arrives with the next morning update.</p>'; return; }
    const longest = (k) => {
      let best = null;
      for (const f of H) {
        const m = f.streak.startsWith(k) ? +f.streak.slice(1) : 0;
        if (m >= 2 && (!best || m > +best.streak.slice(1))) best = f;
      }
      return best;
    };
    const done = Math.max(0, ...H.map((f) => f.results.length));
    const leader = H[0] && H[0].results ? H[0] : null, hot = longest("W"), cold = longest("L"), high = H.find((f) => f.hi_score) || null;
    const cell = (f, d) => (f ? name(f.team_id) + " · " + d : "Nobody yet");
    const cells = [["Leader", cell(leader, leader && leader.record)], ["Hottest", cell(hot, hot && hot.streak)], ["Coldest", cell(cold, cold && cold.streak)],
                   [done ? "High score wk " + done : "High score", cell(high, high && n0(high.last_pts))]];
    const board = '<div class="tc-board" role="group" aria-label="' + esc("Heat check: " + cells.map((c) => c.join(" ")).join("; ")) + '">' +
      cells.map(([k, v]) => '<div class="tc-cell"><span class="tc-lbl">' + esc(k) + '</span><span class="tc-val">' + esc(v) + "</span></div>").join("") + "</div>";
    const ic = (cls, w, h, size) => '<span class="tc-px ' + cls + '" style="font-size:' + size + "px;width:" + w + "em;height:" + h + 'em"><i></i></span>';
    const [FW, FH] = ART.flame;
    const legend = '<div class="tc-legend">' + [[ic("tc-fire", FW, FH, 1), "On fire: won 3+ straight"], [ic("tc-embers", FW, 6, 1), "Hot hand: won 2 straight"],
      [ic("tc-cloud", 18, 7, 1.5), "Under a cloud: lost 2 straight"], [ic("tc-cloud tc-storm-icon", 18, 7, 1.5), "In a slump: lost 3+ straight"],
      [ic("tc-crown", 11, 7, 2), "1st place"]].map(([i, t]) => "<span>" + i + esc(t) + "</span>").join("") + "</div>";
    const w = curWeek(), playing = weekState(w) === "live" ? w.number : null;
    el.innerHTML = board + legend + '<div class="tc-hc-grid">' + H.map((f, i) => heatCard(f, i, playing)).join("") + "</div>" +
      '<p class="m-note">Streaks count finished weeks (' + done + " of " + S.snap.weeks.length + " played). Under each name, the season: a bar up for a win, down for a loss; the blinking box is this week.</p>";
  }

  function heatCard(f, i, playing) {             // ui/court.py's card
    const t = f.team_id, [look, kit, gear] = dressed(t), top = topOf(look, gear);
    let scene = "";
    if (f.state === "fire") scene += '<span class="tc-px tc-fire"><i></i></span>';
    else if (f.state === "hot") scene += '<span class="tc-px tc-embers"><i></i></span>';
    scene += baller(look, f.face, kit, gear);
    const wet = f.state === "rain" || f.state === "storm";
    scene += '<span class="tc-px tc-dball' + (wet ? " tc-rest" : "") + '"><i></i></span>';
    if (wet) {
      scene += '<span class="tc-px tc-cloud" style="top:' + (top - 9) + 'em"><i></i></span><span class="tc-px tc-rain" style="top:' + (top - 2) + 'em"><i></i></span>';
      if (f.state === "storm") scene += '<span class="tc-px tc-bolt" style="top:' + (top - 5) + 'em"><i></i></span>';
    }
    if (f.rank === 1 && f.results) scene += '<span class="tc-px tc-crown" style="width:11em;height:7em;top:' + (top - 6) + 'em" aria-hidden="true"><i></i></span>';
    const nW = S.snap.weeks.length, marks = [...f.results].map((r) => ({ W: "tc-w", L: "tc-l", T: "tc-t" }[r] || ""));
    if (playing !== null && marks.length < nW) marks.push("tc-now");
    while (marks.length < nW) marks.push("");
    const strip = '<div class="tc-spark" style="--n:' + marks.length + '" aria-hidden="true">' + marks.map((c) => (c ? '<i class="' + c + '"></i>' : "<i></i>")).join("") + "</div>";
    let week = "";
    const opp = playing === null ? null : oppOf(playing, t), p = opp === null ? null : pWin(playing, t, opp);
    if (opp !== null && p !== null) {
      const kind = f.streak.slice(0, 1), k = +f.streak.slice(1) || 0;
      const goal = kind === "W" && k >= 2 ? "to extend it" : kind === "L" && k >= 2 ? "to snap it" : "to win";
      const mine = soFar(playing, t), theirs = soFar(playing, opp);
      week = "Week " + playing + " vs " + name(opp) + ": " + pct(p) + " " + goal + (mine || theirs ? " · " + n0(mine) + "–" + n0(theirs) + " so far" : "");
    }
    const badges = (f.hi_score ? '<span class="tc-badge tc-hi">High score ' + n0(f.last_pts) + "</span>" : "") +
      (f.brick ? '<span class="tc-badge tc-hc-rank">Brick ' + n0(f.last_pts) + "</span>" : "");
    const bits = [f.rank + ". " + name(t) + ", " + f.record];
    if (f.streak) bits.push(f.label.toLowerCase() + " (" + f.streak + ")");
    if (week) bits.push(week);
    return '<div class="tc-hc-card tc-st-' + esc(f.state) + (t === S.team ? " tc-me" : "") + '" style="--i:' + i + '" role="group" aria-label="' + esc(bits.join("; ")) + '">' +
      '<div class="tc-hc-top" aria-hidden="true"><span class="tc-hc-rank">#' + f.rank + "</span><span>" + (t === S.team ? '<span class="tc-1p">1P</span>' : "") + esc(f.record) + "</span></div>" +
      '<div class="tc-scene" aria-hidden="true"><div class="tc-stage">' + scene + "</div></div>" +
      '<div class="tc-hc-body" aria-hidden="true"><div class="tc-hc-name">' + esc(name(t)) + '</div><div class="tc-hc-state ' + (TONE[f.state] || "") + '">' +
      esc(f.streak ? f.label + " · " + f.streak : f.label) + "</div>" + strip + (week ? '<div class="tc-hc-week">' + esc(week) + "</div>" : "") +
      (badges ? '<div class="tc-badges">' + badges + "</div>" : "") + "</div></div>";
  }

  // ------------------------------------------------------------------------------------------ the shop
  // Coins: what a team has earned less what it bought. With accounts (API) the server keeps both, levels unlock the
  // better grades and everyone sees what you wear; without them, coins are the snapshot's (the same for everyone)
  // less what this phone bought.
  const ITEMS = new Map(SHOP.items.map((it) => [it.id, it]));
  const item = (id) => (typeof id === "string" && ITEMS.get(id)) || null;
  const BASE = { kit: "Team colours", shoes: "Team pair", hat: "No hat", face: "Bare face", back: "Nothing on", pet: "No pet",
                 skin: "Your own tone", hair: "Your own", dye: "Natural", aura: "No aura" };
  const RARE = { common: "Common", rare: "Rare", epic: "Epic", legendary: "Legendary", mythic: "Mythic" };
  const ACH = new Map((SHOP.achievements || []).map(([id, nm, desc, xp, kind]) => [id, { id, name: nm, desc, xp, kind }]));
  const wKey = (t) => "shop." + (S.snap.season || "") + "." + t;

  function ownedOn(on, own) {                    // what's worn, kept to items owned and in their own slots
    const out = {};
    if (on && typeof on === "object") {
      for (const [slot, id] of Object.entries(on)) { const it = item(id); if (it && it.slot === slot && own.includes(id)) out[slot] = id; }
    }
    return out;
  }

  function wardrobe(t) {                         // what a team owns and wears on this phone (no accounts): { own, on: {slot: id}, body, fits }
    if (S.ward && S.ward.t === t && S.ward.season === S.snap.season) return S.ward.w;
    const raw = store.get(wKey(t), null) || {};
    const own = (Array.isArray(raw.own) ? raw.own : []).filter((id, i, a) => item(id) && a.indexOf(id) === i);   // (items no longer sold drop out: their coins come back)
    const body = bodyFrom(raw.body) || (/^\d{1,2}$/.test(String(raw.num)) ? { num: String(raw.num) } : null);   // (before the Locker the number was alone)
    const fits = Array.from({ length: NFITS }, (_, i) => {
      const f = Array.isArray(raw.fits) ? raw.fits[i] : null;
      return f && typeof f === "object" ? { on: ownedOn(f.on, own), body: bodyFrom(f.body) } : null;
    });
    const w = { own, on: ownedOn(raw.on, own), body, fits };
    S.ward = { t, season: S.snap.season, w };
    return w;
  }

  function saveWardrobe(t, w) {
    store.set(wKey(t), w);
    S.ward = null;
    dirtyOthers();
  }
  function dirtyOthers() { for (const tab of Object.keys(RENDER)) if (tab !== S.tab) S.dirty[tab] = true; }   // your player is everywhere

  const earnedOf = (t) => (app().coins || {})[String(t)] || { total: 0, weeks: [] };
  const spentOf = (w) => w.own.reduce((n, id) => n + (item(id) ? item(id).price : 0), 0);

  function closet(t) {                           // what the Shop and the Locker work from: { own, on, body, fits, left, earned, spent, level } (null: not yours)
    if (API) {
      const a = S.acct;
      return a && a.team === t ? { own: a.own || [], on: a.on || {}, body: a.body || null, fits: a.fits || [], left: a.wallet,
                                   earned: a.coins.earned, spent: a.coins.spent, level: a.level } : null;
    }
    if (t === null) return null;
    const w = wardrobe(t), e = earnedOf(t), spent = spentOf(w);
    return { own: w.own, on: w.on, body: w.body, fits: w.fits, left: Math.max(0, e.total - spent), earned: e.total, spent, level: null };
  }
  const coinsLeft = (t) => { const c = closet(t); return c ? c.left : 0; };
  const coin = (px, spin, id) => '<span class="tc-px m-coin' + (spin ? " m-spin" : "") + '"' + (id ? ' id="' + id + '"' : "") +
    ' style="font-size:' + px + 'px;width:8em;height:8em" aria-hidden="true"><i></i></span>';
  const seenCoinsKey = (t) => "coinsSeen." + (API ? "acct" : S.snap.season || "") + "." + t;

  function lockOf(it, c) {                       // why it can't be bought: a free level reward, an achievement's prize, a level to reach
    if (it.reward) return "Free at level " + it.reward;
    if (it.ach) return "Earned with " + ((ACH.get(it.ach) || {}).name || "an achievement");
    if (c.level !== null && c.level < it.level) return "Unlocks at level " + it.level;
    return "";
  }

  function paintBadge() {                        // a dot on the Shop tab when new coins came in
    const b = $("#tab-shop"), c = S.snap && S.team !== null ? closet(S.team) : null;
    if (b) b.classList.toggle("m-new", !!c && c.earned > store.get(seenCoinsKey(S.team), 0));
  }

  function renderShop() {
    const el = $("#panel-shop"), c = S.team === null ? null : closet(S.team);
    if (!c) {
      el.innerHTML = API && S.acct && !S.acct.linked
        ? '<div class="m-empty"><p>Connect your account to your ESPN team to shop: your coins come from its games.</p><button class="m-btn m-btn-hi" type="button" data-act="account">Connect your team</button></div>'
        : API
        ? '<div class="m-empty"><p>Sign in to shop: your coins, items and level live in your account, and everyone sees what your player wears.</p><button class="m-btn m-btn-hi" type="button" data-act="signin">Sign in</button></div>'
        : '<div class="m-empty"><p>The shop is for teams: coins are earned by playing. Pick your team to spend its coins.</p><button class="m-btn m-btn-hi" type="button" data-menu="pick">Pick your team</button></div>';
      return;
    }
    const t = S.team;
    if (!S.fresh || S.fresh.t !== t || S.fresh.total !== c.earned) {   // new since the last visit: shown all this visit
      S.fresh = { t, total: c.earned, n: Math.max(0, c.earned - store.get(seenCoinsKey(t), 0)) };
      store.set(seenCoinsKey(t), c.earned);
    }
    const fresh = S.fresh.n;
    paintBadge();
    const wallet = '<div class="m-wallet" role="group" aria-label="' + esc(n0(c.left) + " coins to spend: " + n0(c.earned) + " earned, " + n0(c.spent) + " spent") + '">' +
      coin(4, true, "wallet-coin") + '<div class="m-wallet-n"><span class="m-led" id="wallet-n">' + n0(c.left) + "</span><small>Coins" +
      (fresh ? ' · <span class="m-new-coins">+' + n0(fresh) + " new</span>" : "") + '</small></div><div class="m-wallet-sub">' +
      (c.level !== null ? '<button class="m-lvl" type="button" data-act="account">Lv ' + c.level + "</button><br>" : "") + "Earned " + n0(c.earned) +
      "<br>Spent " + n0(c.spent) + "</div></div>";
    const cats = '<div class="m-cats" role="group" aria-label="Shop sections">' + [["drops", "Drops"]].concat(SHOP.cats).map(([k, label]) =>
      '<button class="m-chip' + (k === "drops" ? " m-chip-drop" : "") + '" type="button" data-cat="' + k + '" aria-pressed="' + (S.cat === k) + '">' + esc(label) + "</button>").join("") + "</div>";
    el.innerHTML = wallet + '<div class="tc-card m-dress">' + dressCard(t, c) + "</div>" + cats +
      (S.cat === "drops" ? dropsView(t, c) : '<div class="m-items">' + itemCards(t, c, S.cat) + "</div>") + earnings(t, earnedOf(t));
  }

  function rarity(it) { return '<span class="m-rar m-rar-' + it.rarity + '">' + RARE[it.rarity] + "</span>"; }

  function dressCard(t, c) {                     // your player, with what you're trying on
    const it = item(S.tryOn), on = Object.assign({}, c.on);
    if (it) on[it.slot] = it.id;
    let bar;
    if (!it) bar = '<p class="m-try-tip">Tap anything below to try it on. What you buy shows on your player all over the app' +
      (API ? ", for everyone." : " (on the court: hair and shades).") + ' Skin tone, hair, beard and number are free in the <button class="m-link" type="button" data-act="dress">Locker</button>.</p>';
    else {
      const lock = lockOf(it, c);
      const price = "<span><b>" + esc(it.name) + "</b>" + rarity(it) + (it.price && !lock ? coin(1.5) + " " + n0(it.price) : "") + "</span>";
      if (lock) bar = '<div class="m-try">' + price + '<button class="m-btn" type="button" disabled>' + esc(lock) + "</button></div>";
      else if (c.left >= it.price) {
        const sure = S.confirm === it.id;
        bar = '<div class="m-try">' + price + '<button class="m-btn m-btn-hi' + (sure ? " m-sure" : "") + '" type="button" data-act="buy">' + (sure ? "Tap to confirm" : "Buy") + "</button></div>";
      } else bar = '<div class="m-try">' + price + '<button class="m-btn" type="button" disabled>Need ' + n0(it.price - c.left) + " more</button></div>";
    }
    return '<div class="tc-head"><span>' + esc(name(t)) + "</span><span>" + (it ? "Trying on" : "Your player") + "</span></div>" +
      '<div class="m-stage"><div class="m-me">' + player(t, it ? "wow" : "happy", { on, body: c.body }) + "</div></div>" + bar;
  }

  function itemCards(t, c, cat, list) {          // a section's items (or a drop's), each on your player
    const out = [];
    const art = (on) => '<span class="m-item-art">' + player(t, "ready", { on, body: c.body }) + "</span>";
    if (!list && BASE[cat]) {                    // back to the team's own
      const on = Object.assign({}, c.on);
      delete on[cat];
      const bare = !c.on[cat];
      out.push('<button class="m-item" type="button" data-off="' + cat + '" aria-pressed="false" aria-label="' + esc(BASE[cat] + (bare ? ", wearing" : ", free")) + '">' + art(on) +
        '<span class="m-item-nm">' + esc(BASE[cat]) + "</span>" + (bare ? '<span class="m-tag m-tag-on">Wearing</span>' : '<span class="m-tag">Free</span>') + "</button>");
    }
    for (const it of list || [...ITEMS.values()].filter((x) => x.cat === cat)) {
      const on = Object.assign({}, c.on, { [it.slot]: it.id });
      const owned = c.own.includes(it.id), worn = c.on[it.slot] === it.id, lock = owned ? "" : lockOf(it, c);
      const tag = worn ? '<span class="m-tag m-tag-on">Wearing</span>' : owned ? '<span class="m-tag">Owned</span>' :
        lock ? '<span class="m-tag m-lock">' + esc(it.reward ? "Lv " + it.reward + " reward" : it.ach ? "Achievement" : "Lv " + it.level) + "</span>" :
        '<span class="m-price' + (c.left < it.price ? " m-short" : "") + '">' + coin(1.5) + n0(it.price) + "</span>";
      const label = it.name + ", " + RARE[it.rarity] + (worn ? ", wearing" + (it.cat === "gear" ? ": tap to take it off" : "") :
        owned ? ", owned: tap to wear it" : lock ? ". " + lock + ": tap to try it on" : ", " + it.price + " coins: tap to try it on");
      out.push('<button class="m-item m-r-' + it.rarity + '" type="button" data-item="' + esc(it.id) + '" aria-pressed="' + (S.tryOn === it.id) +
        '" aria-label="' + esc(label) + '">' + art(on) + '<span class="m-item-nm">' + esc(it.name) + "</span>" + rarity(it) + tag + "</button>");
    }
    return out.join("");
  }

  function dropsView(t, c) {                     // the collabs: each a set, with how much of it you own
    return (SHOP.drops || []).map((d) => {
      const have = d.items.filter((id) => c.own.includes(id)).length, done = have === d.items.length;
      return '<div class="m-drop' + (done ? " m-drop-done" : "") + '"><div class="m-drop-head"><span class="m-drop-x">Fun Fantasy ×</span><b>' + esc(d.name) +
        '</b><span class="m-drop-n">' + have + "/" + d.items.length + (done ? " · Set complete" : "") + '</span></div><p class="m-drop-blurb">' + esc(d.blurb) +
        '</p><div class="m-items">' + itemCards(t, c, null, d.items.map(item).filter(Boolean)) + "</div></div>";
    }).join("");
  }

  function earnings(t, e) {
    const rows = e.weeks.slice().reverse().map(([wk, n, items]) => {
      const R = recapOf(wk, t);
      const vs = R ? ({ W: "Won", L: "Lost", T: "Tied" }[R.result] || "Played") + " vs " + name(R.opp) : "Week " + wk;
      const inner = '<span class="m-wk">Wk ' + wk + '</span><span class="m-vs">' + esc(vs) + "<small>" + esc(items.map((x) => x[0]).join(" · ")) +
        '</small></span><span class="m-plus">+' + n0(n) + "</span>";
      return "<li>" + (R ? '<button class="m-earn" type="button" data-recap="' + wk + "," + t + '" aria-label="' + esc("Week " + wk + ": " + vs + ", " + n + " coins. Opens the recap") + '">' +
        inner + "</button>" : '<div class="m-earn">' + inner + "</div>") + "</li>";
    }).join("");
    const rules = (SHOP.rules || []).map(([label, n]) => "<li><span>" + esc(label) + "</span><b>+" + n0(n) + "</b></li>").join("");
    return '<div class="m-h"><span>Your coins, week by week</span><b>Tap for the recap</b></div>' +
      (rows ? '<ul class="m-earns">' + rows + "</ul>" : '<p class="m-empty">' + (app().coins ? "Your first coins come when week 1 is over." :
        "Your coins arrive with the next morning update.") + "</p>") +
      '<div class="m-h"><span>How coins are earned</span><b>Every week</b></div><ul class="m-rules">' + rules +
      (API ? "<li><span>Each new level (" + SHOP.levels.coins + " × the level)</span><b>Bonus</b></li>" : "") + "</ul>" +
      '<p class="m-note">' + (API ? "Every coin you earn is XP too, so playing levels you up; better grades unlock as you climb (rare at " + SHOP.rarity.rare +
        ", epic at " + SHOP.rarity.epic + ", legendary at " + SHOP.rarity.legendary + ", mythic at " + SHOP.rarity.mythic + ")."
        : "Coins come with the morning update and are the same for everyone. What you buy is saved on this phone.") + "</p>";
  }

  function setLook(next) {                       // what your player wears and who it is: on this phone, or in your account (everyone sees it)
    const t = S.team;
    if (!API) { const w = wardrobe(t); w.on = next.on; w.body = next.body; saveWardrobe(t, w); return; }
    S.acct.on = next.on;
    S.acct.body = next.body;
    S.acct.num = (next.body || {}).num || null;
    looksFromMe();
    dirtyOthers();
    paintAcct();
    clearTimeout(S.wearTimer);                   // a burst of taps goes as one
    S.wearing = true;
    S.wearTimer = setTimeout(flushWear, 400);
  }
  function flushWear() {                         // what's waiting to be saved, now (before a purchase or a saved outfit)
    clearTimeout(S.wearTimer);
    if (!S.wearing || !S.acct) return Promise.resolve();
    S.wearing = false;
    return api("/api/wear", { on: S.acct.on, body: S.acct.body })
      .then((me) => { if (S.wearing && S.acct) Object.assign(me, { on: S.acct.on, body: S.acct.body, num: S.acct.num }); gotMe(me); })   // newer taps win
      .catch((e) => { toast("Your look didn't save: " + e.message); refreshAccount(); });
  }
  const setOutfit = (t, on) => setLook({ on, body: (closet(t) || {}).body || null });   // the Shop changes only what's worn

  function tapItem(id) {                         // not yours yet: try it on; yours: wear it (gear comes off with another tap)
    const t = S.team, it = item(id), c = t === null ? null : closet(t);
    if (!c || !it) return;
    S.confirm = null;
    if (c.own.includes(id)) {
      S.tryOn = null;
      const on = Object.assign({}, c.on);
      if (on[it.slot] !== id) { on[it.slot] = id; sfx("equip"); setOutfit(t, on); }
      else if (it.cat === "gear") { delete on[it.slot]; sfx("unequip"); setOutfit(t, on); }
    } else { S.tryOn = S.tryOn === id ? null : id; sfx(S.tryOn ? "equip" : "unequip"); }
    renderShop();
  }

  function takeOff(slot) {
    const t = S.team, c = t === null ? null : closet(t);
    if (!c) return;
    S.tryOn = null;
    S.confirm = null;
    if (c.on[slot]) { const on = Object.assign({}, c.on); delete on[slot]; setOutfit(t, on); sfx("unequip"); }
    renderShop();
  }

  function buy(btn) {
    const t = S.team, it = item(S.tryOn), c = t === null ? null : closet(t);
    if (!c || !it || c.own.includes(it.id) || lockOf(it, c) || c.left < it.price) return;
    if (S.confirm !== it.id) {                   // two taps, so nothing is bought by accident
      S.confirm = it.id;
      clearTimeout(S.confirmTimer);
      S.confirmTimer = setTimeout(() => { if (S.confirm === it.id) { S.confirm = null; if (S.tab === "shop") renderShop(); } }, 4000);
      renderShop();
      sfx("confirm");
      return;
    }
    const target = btn.getBoundingClientRect(), before = c.left;
    const done = () => {
      renderShop();
      spendCoins(target, before, coinsLeft(t));
      sfx("buy");
      toast("Bought " + it.name + ". You're wearing it.");
    };
    S.confirm = null;
    S.tryOn = null;
    if (!API) {
      const w = wardrobe(t);
      w.own.push(it.id);
      w.on[it.slot] = it.id;
      saveWardrobe(t, w);
      done();
      return;
    }
    btn.disabled = true;
    flushWear().then(() => api("/api/buy", { item: it.id }))   // anything still being saved first, so the purchase goes over it
      .then((me) => { S.acct = me; looksFromMe(); dirtyOthers(); done(); gotMe(me); })   // the purchase first, then what it earned
      .catch((e) => { toast("That didn't go through: " + e.message); renderShop(); });
  }

  function spendCoins(rect, before, after) {     // coins fly from the wallet to what you bought, and the count runs down
    countUp($("#wallet-n"), before, after, 700, n0);
    const src = $("#wallet-coin");
    if (calm() || !src || !src.animate) return;
    const a = src.getBoundingClientRect(), x0 = a.left + a.width / 2 - 8, y0 = a.top + a.height / 2 - 8;
    const dx = rect.left + rect.width / 2 - 8 - x0, dy = rect.top + rect.height / 2 - 8 - y0;
    for (let i = 0; i < 6; i++) {
      const c = document.createElement("span");
      c.className = "tc-px m-coin m-fly";
      c.style.cssText = "font-size:2px;width:8em;height:8em;left:" + x0 + "px;top:" + y0 + "px";
      c.innerHTML = "<i></i>";
      document.body.appendChild(c);
      const anim = c.animate([{ transform: "translate(0px, 0px)" },
                              { transform: "translate(" + (dx / 2 + (i - 2.5) * 14) + "px, " + (dy / 2 - 46) + "px)", offset: 0.5 },
                              { transform: "translate(" + dx + "px, " + dy + "px)", opacity: 0.3 }],
                             { duration: 560 + i * 60, delay: i * 45, easing: "ease-in", fill: "forwards" });
      anim.onfinish = () => c.remove();
      setTimeout(() => c.remove(), 2500);
    }
  }

  function countUp(el, from, to, ms, fmt) {      // a number running to its value (at once without motion, or when skipped)
    if (!el) return;
    const f = fmt || n0, gen = S.showGen;
    if (calm() || S.skipping) { el.textContent = f(to); return; }
    const t0 = performance.now();
    let done = false;
    const step = (now) => {
      if (done || !el.isConnected) return;
      const k = gen !== S.showGen ? 1 : Math.min(1, (now - t0) / ms);
      el.textContent = f(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
      else done = true;
    };
    requestAnimationFrame(step);
    setTimeout(() => { if (!done && el.isConnected) { done = true; el.textContent = f(to); } }, ms + 250);   // frames can stall
  }

  // ------------------------------------------------------------------------------------------ recaps and trades
  // A recap plays like a game's results screen: the final score, the stamp, the best players, the coins, the trades.
  const recapOf = (wk, t) => ((app().recaps || {})[String(wk)] || {})[String(t)] || null;
  const tradeById = (id) => (app().trades || []).find((x) => x.id === id) || null;
  const calm = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const RESULT = { W: ["Win", "w"], L: ["Loss", "l"], T: ["Tie", "t"] };
  const seenKey = () => "seen." + (S.snap.season || "");
  function seen() {
    const s = store.get(seenKey(), null) || {};
    return { recap: +s.recap || 0, trades: Array.isArray(s.trades) ? s.trades : [] };
  }
  function markSeen(kind, v) {
    const s = seen();
    if (kind === "recap") s.recap = Math.max(s.recap, v);
    else if (!s.trades.includes(v)) s.trades = s.trades.concat([v]).slice(-80);
    store.set(seenKey(), s);
  }
  function lastRecap(t) {
    const wks = Object.keys(app().recaps || {}).map(Number).filter((k) => recapOf(k, t)).sort((a, b) => a - b);
    return wks.length ? wks[wks.length - 1] : null;
  }
  const gets = (tr, t) => name(t) + " gets " + ((tr.got[String(t)] || []).map((p) => p[0]).join(", ") || "nothing");
  function recAfter(t, wk) {                     // a team's record once week wk was over (a recap shows the record it had then)
    const n = { W: 0, L: 0, T: 0 };
    for (const [k, teams] of Object.entries(app().recaps || {})) {
      const r = +k <= wk && teams[String(t)];
      if (r && n[r.result] !== undefined) n[r.result]++;
    }
    return n.W + "-" + n.L + (n.T ? "-" + n.T : "");
  }

  function recapBanner() {                       // the Game tab: last week's recap, loud until it's been watched
    if (S.team === null) return "";
    const wk = lastRecap(S.team);
    if (wk === null) return "";
    const R = recapOf(wk, S.team), fresh = seen().recap < wk, res = RESULT[R.result] || ["Final", "t"];
    return '<button class="m-recap-btn' + (fresh ? " m-fresh" : "") + '" type="button" data-recap="' + wk + "," + S.team + '">' +
      '<span class="m-recap-k">' + (fresh ? "New · " : "") + "Week " + wk + " recap</span>" +
      '<span class="m-recap-v">' + esc(res[0] + " " + n0(R.pts) + "–" + n0(R.opp_pts) + " vs " + name(R.opp) + (R.coins ? " · +" + n0(R.coins) + " coins" : "")) + "</span>" +
      '<span class="m-go">Play ►</span></button>';
  }

  function tradeAlert() {                        // the Game tab: a trade of yours from the last ten days you haven't watched
    if (S.team === null) return "";
    const s = seen(), since = P.addDays(today(), -10);
    const tr = (app().trades || []).filter((x) => x.teams.includes(S.team) && x.date >= since && !s.trades.includes(x.id)).pop();
    if (!tr) return "";
    const got = (tr.got[String(S.team)] || []).map((p) => p[0]), them = tr.teams.find((x) => x !== S.team);
    return '<button class="m-alert" type="button" data-trade="' + esc(tr.id) + '"><span class="m-alert-k">Trade!</span>' +
      '<span class="m-recap-v">' + esc((got.length ? "You got " + got.join(", ") : "A trade") + " from " + name(them)) + '</span><span class="m-go">Watch ►</span></button>';
  }

  function refreshBanners() {                    // after a recap or a trade was watched, without touching the court
    const old = $$("#panel-game .m-alert, #panel-game .m-recap-btn");
    if (!old.length) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = tradeAlert() + recapBanner();
    old[0].replaceWith(...tmp.childNodes);
    old.slice(1).forEach((x) => x.remove());
  }

  function tradesCard(n) {                       // the Scores tab: the week's trades
    const list = (app().trades || []).filter((x) => x.week === n);
    if (!list.length) return "";
    return '<div class="m-h"><span>Trades this week</span><b>' + list.length + '</b></div><ul class="m-trades">' + list.map((tr) => {
      let [a, b] = tr.teams;
      if (b === S.team) [a, b] = [b, a];
      return '<li><button class="m-trade-row' + (tr.teams.includes(S.team) ? " tc-me" : "") + '" type="button" data-trade="' + esc(tr.id) + '">' +
        '<span class="m-tr-faces">' + face(a) + face(b) + '</span><span class="m-nm">' + esc(name(a)) + " ⇄ " + esc(name(b)) +
        "<small>" + esc(md(tr.date) + " · " + gets(tr, a) + "; " + gets(tr, b)) + '</small></span><span class="m-go">Watch ►</span></button></li>';
    }).join("") + "</ul>";
  }

  function tradeBlock(tr, t0) {                  // the trade at center court: both sides throw their cards across
    let [a, b] = tr.teams;
    if (b === S.team) [a, b] = [b, a];           // yours on the left
    const got = (t) => tr.got[String(t)] || [];
    const card = (from, to, cls) => {
      const list = got(to), shown = list.slice(0, 3);
      return '<div class="m-tr-card ' + cls + '" aria-hidden="true"><div class="m-tr-arc"><b><small>From </small>' + esc(name(from)) + "</b>" +
        shown.map((p) => "<span>" + esc(p[0]) + (p[1] ? " <small>" + esc(p[1]) + "</small>" : "") + "</span>").join("") +
        (list.length > shown.length ? "<span>+" + (list.length - shown.length) + " more</span>" : "") + "</div></div>";
    };
    return '<div class="m-trade" style="--t0:' + t0.toFixed(2) + 's">' +
      '<div class="m-tr-court" role="img" aria-label="' + esc("Trade, " + md(tr.date) + ": " + gets(tr, a) + "; " + gets(tr, b)) + '">' +
      '<div class="m-tr-led" aria-hidden="true">Trade!</div>' +
      '<div class="m-tr-p m-tr-a" aria-hidden="true">' + player(a, "ready") + "</div>" +
      '<div class="m-tr-p m-tr-b" aria-hidden="true">' + player(b, "ready") + "</div>" +
      card(a, b, "m-tr-ca tc-f1") + card(b, a, "m-tr-cb tc-f2") +
      '<div class="m-tr-spark" aria-hidden="true"><i></i><i></i></div></div>' +
      '<ul class="m-tr-sum"><li class="tc-f1">' + esc(gets(tr, a)) + '</li><li class="tc-f2">' + esc(gets(tr, b)) + "</li></ul>" +
      '<div class="m-tr-foot"><span>' + esc(title(P.dayLabel(tr.date))) + '</span><button class="m-chip" type="button" data-replay="' + esc(tr.id) + '">Replay</button></div></div>';
  }

  function cheer(scene) {                        // the throw is caught: both players grin
    if (!scene || !scene.isConnected) return;
    $$(".m-tr-p .tc-bl", scene).forEach((b) => { b.classList.remove("tc-m-ready"); b.classList.add("tc-m-grin"); });
  }

  function openTrade(id) {
    const tr = tradeById(id);
    if (!tr) return;
    if (tr.teams.includes(S.team)) markSeen("trade", id);
    openShow("Trade!", '<div class="m-show-body">' + tradeBlock(tr, 0.15) + "</div>");
    sfx(calm() ? "stinger" : "trade", { at: calm() ? 0 : 0.15, group: "show" });
    later(2.2, () => cheer($("#show-body .m-trade")));
  }

  function replayTrade(btn) {
    const old = btn.closest(".m-trade"), tr = tradeById(btn.dataset.replay);
    if (!old || !tr) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = tradeBlock(tr, 0.1);
    const fresh = tmp.firstElementChild;
    old.replaceWith(fresh);
    if (SND) SND.stop("show");
    sfx(calm() ? "stinger" : "trade", { at: calm() ? 0 : 0.1, group: "show" });
    later(2.15, () => cheer(fresh));
  }

  function openRecap(wk, t) {
    const R = recapOf(wk, t), w = weekNo(wk);
    if (!R || !w) { toast("No recap for week " + wk + " yet"); return; }
    if (t === S.team) markSeen("recap", wk);
    const res = RESULT[R.result] || ["Final", "t"], top = R.top || [];
    const best = Math.max(1, ...top.map((p) => +p[3] || 0));
    const mood = { W: "grin", L: "sad" }[R.result] || "ready", theirs = { W: "sad", L: "grin" }[R.result] || "ready";
    let at = 0;
    const cues = [[0, "jingle"]];                // the show's sounds: [seconds in, sound, options], in time with its acts
    const act = (html, step, tag, cls) => {
      const el = tag || "div", s = "<" + el + ' class="m-act' + (cls ? " " + cls : "") + '" style="--d:' + at.toFixed(2) + 's">' + html + "</" + el + ">";
      at += step;
      return s;
    };
    let h = act('<div class="m-rc-title"><span class="m-rc-wk">Week ' + wk + "</span><small>" + esc(span(w)) + " · " +
      esc(t === S.team ? "your recap" : name(t)) + "</small></div>", 0.45);
    cues.push([at + 0.15, "tally", { d: 1.1 }]);
    const side = (x, k, m, pts) => '<div class="m-rc-side tc-f' + k + '">' + face(x, m) + '<span class="m-rc-nm">' + esc(name(x)) + "<small>" + esc(recAfter(x, wk)) +
      '</small></span><span class="m-rc-pts" data-to="' + (+pts || 0) + '">0</span></div>';
    h += act('<div class="m-rc-board">' + side(t, 1, mood, R.pts) + '<div class="m-rc-mid">vs</div>' + side(R.opp, 2, theirs, R.opp_pts) + "</div>", 1.45);
    cues.push([at, "stamp"], [at + 0.05, { W: "win", L: "loss" }[R.result] || "tie"]);
    if (R.result === "W") cues.push([at + 0.3, "cheer", { v: 0.8 }]);
    else if (R.result === "L") cues.push([at + 0.7, "aww"]);
    h += act('<div class="m-stamp m-stamp-' + res[1] + '">' + esc(res[0]) + "</div>", 0.6);
    if (top.length) {
      h += act('<div class="m-h"><span>Top performers</span><b>Fantasy pts</b></div>', 0.3);
      h += '<ol class="m-top5">' + top.map((p, i) => (cues.push([at + 0.05, i ? "pop" : "mvp", { i }]), act('<span class="m-rk">' + (i + 1) + '</span><span class="m-nm">' + esc(p[0]) +
        (i === 0 ? '<span class="m-mvp">MVP</span>' : "") + "<small>" + esc([p[1], p[2] + (p[2] === 1 ? " game" : " games"), p[4]].filter(Boolean).join(" · ")) +
        '</small></span><span class="m-pts" data-to="' + (+p[3] || 0) + '">0</span><span class="m-bar" style="--p:' + (100 * (+p[3] || 0) / best).toFixed(1) + '"><i></i></span>', 0.35, "li"))).join("") + "</ol>";
    } else h += act('<p class="m-small">Each player\'s points for this week arrive with the next morning update.</p>', 0.3);
    if (typeof R.coins === "number") {
      const items = ((earnedOf(t).weeks || []).find((x) => x[0] === wk) || [0, 0, []])[2];
      at += 0.15;
      if (R.coins > 0) cues.push([at + 0.15, "coins", { n: Math.max(2, Math.min(6, Math.round(R.coins / 30))) }]);
      h += act('<div class="m-h"><span>Coins earned</span>' + (t === S.team ? "<b>" + n0(coinsLeft(t)) + " to spend</b>" : "") + "</div>" +
        '<div class="m-rc-coins">' + coin(4, true) + '<span class="m-rc-plus" data-to="' + R.coins + '" data-plus="1">+0</span></div>' +
        '<ul class="m-rc-items">' + items.map(([k, n]) => "<li><span>" + esc(k) + "</span><b>+" + n0(n) + "</b></li>").join("") + "</ul>" +
        (t === S.team ? '<div class="m-row-btns"><button class="m-btn" type="button" data-act="to-shop">Spend them in the Shop</button></div>' : ""), 1.0);
    }
    const trades = (R.trades || []).map(tradeById).filter(Boolean);
    let tradeAt = null;
    if (trades.length) {
      h += act('<div class="m-h"><span>' + (trades.length > 1 ? trades.length + " trades this week" : "Trade!") + "</span></div>", 0.3);
      tradeAt = at + 0.2;
      cues.push([tradeAt, "trade"]);
      h += act(tradeBlock(trades[0], tradeAt), 3.0);
      if (trades.length > 1) {
        h += act('<ul class="m-trades">' + trades.slice(1).map((tr) => {
          const o = tr.teams.find((x) => x !== t);
          return '<li><button class="m-trade-row" type="button" data-trade="' + esc(tr.id) + '"><span class="m-tr-faces">' + face(t) + face(o) + '</span><span class="m-nm">' +
            esc("With " + name(o)) + "<small>" + esc(md(tr.date) + " · " + gets(tr, t)) + '</small></span><span class="m-go">Watch ►</span></button></li>';
        }).join("") + "</ul>", 0.3);
      }
    }
    const mvp = Object.entries((app().recaps || {})[String(wk)] || {}).filter(([, r]) => r.top && r.top.length)
      .map(([k, r]) => [+k, r.top[0]]).sort((x, y) => y[1][3] - x[1][3])[0];
    if (mvp) h += act('<p class="m-rc-mvp">Player of the week, league-wide: <b>' + esc(mvp[1][0]) + "</b>, " + esc(fmt1(mvp[1][3])) + " for " + esc(name(mvp[0])) + "</p>", 0.2);
    const prev = recapOf(wk - 1, t) ? wk - 1 : null, next = recapOf(wk + 1, t) ? wk + 1 : null;
    h += '<div class="m-rc-nav">' + (prev ? '<button class="m-chip" type="button" data-recap="' + prev + "," + t + '">◄ Wk ' + prev + "</button>" : "<span></span>") +
      '<button class="m-chip" type="button" data-recap="' + wk + "," + R.opp + '">Their recap</button>' +
      (next ? '<button class="m-chip" type="button" data-recap="' + next + "," + t + '">Wk ' + next + " ►</button>" : "<span></span>") + "</div>";
    openShow("Week " + wk + " recap", '<div class="m-show-body">' + h + "</div>");
    if (calm()) sfx({ W: "win", L: "loss" }[R.result] || "tie", { group: "show" });       // no motion: just the result
    else cues.forEach(([s, n, o]) => sfx(n, Object.assign({ at: s, group: "show" }, o)));
    $$("#show-body [data-to]").forEach((el) => {
      const a = el.closest(".m-act"), d = a ? parseFloat(a.style.getPropertyValue("--d")) || 0 : 0, plus = el.hasAttribute("data-plus");
      later(d + 0.15, () => countUp(el, 0, +el.dataset.to, plus ? 700 : 1100, plus ? (v) => "+" + n0(v) : fmt1));
    });
    if (tradeAt !== null) later(tradeAt + 2.05, () => cheer($("#show-body .m-trade")));
  }

  // ------------------------------------------------------------------------------------------ the show (recaps, trades)
  function openShow(heading, html) {
    stopJobs();
    S.showGen++;
    const el = $("#show");
    if (SND) SND.show(true);
    $("#show-title").textContent = heading;
    $("#show-body").innerHTML = html;
    el.classList.toggle("m-calm", calm());
    el.classList.remove("m-skip");
    el.hidden = false;
    document.documentElement.classList.add("m-lock");
    const card = $(".m-show-card", el);
    card.scrollTop = 0;
    card.focus();
  }

  function closeShow() {
    const el = $("#show");
    if (el.hidden) return false;
    stopJobs();
    S.showGen++;
    if (SND) SND.show(false);
    sfx("close");
    el.hidden = true;
    $("#show-body").innerHTML = "";
    document.documentElement.classList.remove("m-lock");
    refreshBanners();
    return true;
  }

  function stopJobs() { S.jobs.forEach((j) => clearTimeout(j.id)); S.jobs = []; }

  function later(sec, fn) {                      // a step of the show, sec seconds in (at once without motion, or when skipped)
    if (calm() || S.skipping) { fn(); return; }
    const job = { fn, id: 0 };
    job.id = setTimeout(() => { S.jobs = S.jobs.filter((j) => j !== job); fn(); }, sec * 1000);
    S.jobs.push(job);
  }

  function skipShow() {                          // everything to its end: animations finished, numbers at their values
    const el = $("#show"), body = $("#show-body");
    if (el.hidden) return;
    if (SND) { SND.stop("show"); SND.play("skip"); }
    S.skipping = true;
    S.showGen++;
    if (body.getAnimations) {
      for (const an of body.getAnimations({ subtree: true })) {
        try { if (isFinite(an.effect.getComputedTiming().endTime)) an.finish(); } catch (e) { /* an endless one: it keeps going */ }
      }
    } else el.classList.add("m-skip");
    const jobs = S.jobs;
    S.jobs = [];
    jobs.forEach((j) => { clearTimeout(j.id); j.fn(); });
    S.skipping = false;
  }

  // ------------------------------------------------------------------------------------------ accounts
  // Your account is your own on this service (discord-bot/src/accounts.js): a username and a password, connected once
  // to your ESPN team with its code from the commissioner (or, without one, by setting your team's ESPN abbreviation
  // to a code for a minute). It keeps your level, coins, closet and player from season to season; everyone sees your
  // player. Signed in and connected, your profile is the Locker tab.
  async function api(path, body) {
    const headers = {}, tok = store.get("session", null);
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (tok) headers.Authorization = "Bearer " + tok;
    let r;
    try {
      r = await fetch(API + path, { method: body === undefined ? "GET" : "POST", headers, cache: "no-store",
                                    body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { throw new Error("the account server didn't answer (no connection?)"); }
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && tok) signedOut();
    if (!r.ok) throw Object.assign(new Error(data.error || "the account server answered " + r.status), { status: r.status, data });
    return data;
  }

  function signedOut() {                         // the server refused the session (or you signed out)
    store.set("session", null);
    S.acct = null;
    S.codes = null;
    closeDress();
    paintAcct();
    if (S.tab === "shop") renderShop(); else S.dirty.shop = true;
  }

  function looksFromMe() {                       // your outfit, as everyone's phones will show it
    const a = S.acct;
    if (!a || a.team === null) return;
    S.looks = Object.assign({}, S.looks, { [a.team]: { on: a.on, body: a.body, num: a.num, tag: a.tag, lvl: a.level } });
  }

  function gotMe(me) {                           // a fresh account from the server
    S.acct = me;
    if (me.team !== null && me.team !== S.team) {
      S.team = me.team;
      S.watching = false;
      store.set("team", me.team);
      S.dirty.game = true;
    }
    looksFromMe();
    paintAcct();
    celebrate();
    if (me.commissioner && !S.codes) loadCodes();   // the commissioner's list of teams and their codes
    repaintAcct();
    if (S.dx) paintDress();                      // (Dress up keeps what it shows; the wallet and the closet move)
  }

  function repaintAcct() {                       // the sign-in overlay and the Locker, wherever they're showing
    if (!$("#acct").hidden) renderAcct();
    if (S.tab === "locker" && !S.dx) renderLocker(); else S.dirty.locker = true;
  }

  function goAccount() {                         // the account button: the Locker once you're in, else signing in
    if (API && S.acct && S.acct.linked) { if (!$("#sheet").hidden) closeMenu(); show("locker", true); return; }
    openAcct();
  }

  async function refreshAccount() {              // the outfits everyone wears, and your account if you're signed in
    if (!API) return;
    const L = api("/api/looks").then((r) => { S.looks = r.teams || {}; }).catch(() => {});
    const me = store.get("session", null) ? api("/api/me").then(gotMe).catch(() => {}) : Promise.resolve();
    await Promise.all([L, me]);
    looksFromMe();
    rerenderAll();
  }

  function paintAcct() {                         // the top bar's account button: your face and level, or "Sign in"
    const b = $("#acct-btn");
    if (!b) return;
    b.hidden = !API;
    if (!API) return;
    const a = S.acct;
    b.innerHTML = a && a.team !== null ? face(a.team) + '<span class="m-acct-lv">' + a.level + "</span>" :
      '<span class="m-acct-in">' + (a ? "Connect" : "Sign in") + "</span>";
    b.setAttribute("aria-label", a ? (a.linked ? "Your Locker: " : "Your account: ") + a.tag + ", level " + a.level : "Sign in");
  }

  function openAcct() {
    const el = $("#acct");
    if (!API) return;
    if (el.hidden) sfx("open");
    el.hidden = false;
    document.documentElement.classList.add("m-lock");
    renderAcct();
    $(".m-show-card", el).scrollTop = 0;
    $(".m-show-card", el).focus();
    if (S.acct) api("/api/me").then((me) => { S.codes = null; gotMe(me); }).catch(() => {});
  }

  function closeAcct() {
    const el = $("#acct");
    if (el.hidden) return false;
    clearTimeout(S.loginTimer);
    S.codeShown = null;                          // a new code is shown once
    S.codeSure = null;
    el.hidden = true;
    document.documentElement.classList.remove("m-lock");
    sfx("close");
    return true;
  }

  function renderAcct() {                        // signed out: sign in; signed in: connect the ESPN team (then it's the Locker)
    const a = S.acct;
    if (a && a.linked) {
      if (!$("#acct").hidden) { closeAcct(); show("locker", true); }
      return;
    }
    $("#acct-title").textContent = !a ? (S.auth && S.auth.mode === "up" ? "Create an account" : S.auth && S.auth.mode === "forgot" ? "Forgot password" : "Sign in")
      : "Connect your ESPN team";
    $("#acct-body").innerHTML = '<div class="m-show-body">' + (!a ? authForms() : connectEspn()) + "</div>";
  }

  // ---- your account on this service: a username and a password (the phone stretches the password; it never leaves it)
  async function stretch(user, password) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    const salt = enc.encode("tc-account:" + ((espnInfo() || {}).league_id || "") + ":" + user.trim().toLowerCase());
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 210000 }, base, 256);
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function authForms() {                         // signed out: sign in, create an account, or reset a forgotten password
    const A = S.auth || { mode: "in" }, busy = A.busy ? " disabled" : "";
    const msg = A.msg ? '<p class="m-login-msg' + (A.good ? "" : " m-bad") + '" role="alert">' + esc(A.msg) + "</p>" : "";
    const field = (id, label, type, auto, extra) => '<label class="m-field"><span>' + label + '</span><input id="' + id + '" type="' + type + '" autocomplete="' + auto +
      '" autocapitalize="off" autocorrect="off" spellcheck="false"' + (extra || "") + "></label>";
    if (A.mode === "up") {
      return "<p>Make your account: a level, coins and an outfit everyone sees, kept from season to season. Then you'll connect it to your ESPN team.</p>" +
        '<form class="m-auth" data-form="signup">' + field("au-user", "Username", "text", "username", ' maxlength="20" value="' + esc(A.user || "") + '"') +
        field("au-pw", "Password (8 or more characters)", "password", "new-password", ' minlength="8"') + field("au-pw2", "The password again", "password", "new-password") +
        '<button class="m-btn m-btn-hi" type="submit"' + busy + ">" + (A.busy ? "Making your account…" : "Create account") + "</button></form>" + msg +
        '<div class="m-row-btns m-login-alt"><button class="m-chip" type="button" data-auth="in">I have an account</button></div>';
    }
    if (A.mode === "forgot") {
      if (A.ticket) {
        return "<p>Your username is <b>" + esc(A.user) + "</b>. Choose a new password (every other phone will be signed out).</p>" +
          '<form class="m-auth" data-form="reset2"><input type="text" autocomplete="username" value="' + esc(A.user) + '" hidden>' +
          field("au-pw", "New password (8 or more characters)", "password", "new-password", ' minlength="8"') + field("au-pw2", "The new password again", "password", "new-password") +
          '<button class="m-btn m-btn-hi" type="submit"' + busy + ">" + (A.busy ? "Saving…" : "Save the new password") + "</button></form>" + msg;
      }
      const teams = S.snap.teams.slice().sort((a, b) => a.name.localeCompare(b.name))
        .map((t) => '<option value="' + t.id + '"' + (A.team === t.id ? " selected" : "") + ">" + esc(t.name) + "</option>").join("");
      return "<p>Your team's code from the commissioner proves the account is yours.</p>" +
        '<form class="m-auth" data-form="reset1"><label class="m-field"><span>Your team</span><select id="au-team">' + teams + "</select></label>" +
        field("au-code", "Its code (three words)", "text", "off", ' placeholder="word-word-word"') +
        '<button class="m-btn m-btn-hi" type="submit"' + busy + ">" + (A.busy ? "Checking…" : "Next") + "</button></form>" + msg +
        '<div class="m-row-btns m-login-alt"><button class="m-chip" type="button" data-auth="in">Back to sign in</button></div>';
    }
    return '<form class="m-auth" data-form="signin">' + field("au-user", "Username", "text", "username", ' maxlength="20" value="' + esc(A.user || "") + '"') +
      field("au-pw", "Password", "password", "current-password") +
      '<button class="m-btn m-btn-hi" type="submit"' + busy + ">" + (A.busy ? "Signing in…" : "Sign in") + "</button></form>" + msg +
      '<div class="m-row-btns m-login-alt"><button class="m-chip" type="button" data-auth="up">Create an account</button>' +
      '<button class="m-chip" type="button" data-auth="forgot">Forgot password?</button></div>' +
      '<p class="m-small">New here? Create an account, then connect it to your ESPN team with the code the commissioner sends you.</p>';
  }

  const val = (id) => (($("#" + id) || {}).value || "");
  function authFail(e) { Object.assign(S.auth, { busy: false, msg: e.message, good: false }); sfx("nope"); renderAcct(); }

  async function doSignin() {
    const user = val("au-user").trim(), pw = val("au-pw");
    S.auth = { mode: "in", user, busy: true };
    if (!user || !pw) { authFail(new Error("Enter your username and password")); return; }
    renderAcct();
    try { signedIn(await api("/api/signin", { user, key: await stretch(user, pw) })); } catch (e) { authFail(e); }
  }

  async function doSignup() {
    const user = val("au-user").trim(), pw = val("au-pw"), pw2 = val("au-pw2");
    S.auth = { mode: "up", user, busy: true };
    if (!/^[A-Za-z0-9_.-]{3,20}$/.test(user)) { authFail(new Error("A username is 3 to 20 letters, numbers or . _ -")); return; }
    if (pw.length < 8) { authFail(new Error("Use 8 or more characters for the password")); return; }
    if (pw !== pw2) { authFail(new Error("The two passwords aren't the same")); return; }
    renderAcct();
    try { signedIn(await api("/api/signup", { user, key: await stretch(user, pw) })); } catch (e) { authFail(e); }
  }

  async function doReset(step) {                 // 1: the team's code gives back your username; 2: the new password
    const A = S.auth || {};
    if (step === 1) {
      const team = +val("au-team"), code = val("au-code");
      S.auth = { mode: "forgot", team, busy: true };
      renderAcct();
      try { const r = await api("/api/reset", { team, code }); S.auth = { mode: "forgot", team, user: r.user, ticket: r.ticket }; sfx("confirm"); renderAcct(); }
      catch (e) { authFail(e); }
      return;
    }
    const pw = val("au-pw"), pw2 = val("au-pw2");
    Object.assign(A, { busy: true, msg: "" });
    if (pw.length < 8) { authFail(new Error("Use 8 or more characters for the password")); return; }
    if (pw !== pw2) { authFail(new Error("The two passwords aren't the same")); return; }
    renderAcct();
    try { signedIn(await api("/api/reset", { ticket: A.ticket, key: await stretch(A.user, pw) })); toast("New password saved"); } catch (e) { authFail(e); }
  }

  function signedIn(r) {                         // a session (signed up, signed in or reset): next, the profile or the ESPN team
    store.set("session", r.token);
    S.auth = null;
    S.login = r.me.linked ? null : { step: "team" };
    gotMe(r.me);
    sfx(r.me.linked ? "whistle" : "confirm");
    rerenderAll();
    renderAcct();
  }

  // ---- connecting the account to its ESPN team: the team's code from the commissioner, or ESPN itself
  function connectEspn() {
    const L = S.login || { step: "team" }, a = S.acct;
    if (L.step === "team") {
      const teams = S.snap.teams.slice().sort((x, y) => x.name.localeCompare(y.name)).map((t) =>
        '<button class="m-team" type="button" data-login="' + t.id + '">' + face(t.id) + "<span>" + esc(t.name) + "</span></button>").join("");
      return "<p>Hi <b>" + esc(a.user) + "</b>! Connect your account to your ESPN team: your level, coins and outfit come from it, from season to season.</p>" +
        (L.err ? '<p class="m-login-msg m-bad" role="alert">' + esc(L.err) + "</p>" : "") +
        '<div class="m-h"><span>Which team is yours?</span></div><div class="m-teams">' + teams + "</div>" +
        '<div class="m-row-btns m-login-alt"><button class="m-chip" type="button" data-act="signout">Sign out</button></div>';
    }
    if (L.step === "code") {
      return '<div class="m-h"><span>' + esc(L.name || "") + '</span><b>Team code</b></div>' +
        "<p>Enter the code the commissioner sent you for this team: three words, like <b>rocket-maple-tiger</b>.</p>" +
        '<form class="m-code-form" data-form="code"><input id="code-in" value="' + esc(L.typed || "") + '" placeholder="word-word-word" aria-label="Team code"' +
        ' autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button class="m-btn m-btn-hi" type="submit"' +
        (L.busy ? " disabled" : "") + ">" + (L.busy ? "Connecting…" : "Connect") + "</button></form>" +
        (L.msg ? '<p class="m-login-msg m-bad" role="alert">' + esc(L.msg) + "</p>" : "") +
        '<div class="m-row-btns m-login-alt"><button class="m-chip" type="button" data-act="login-restart">Another team</button>' +
        '<button class="m-chip" type="button" data-act="login-espn">No code? Prove it on ESPN instead</button>' +
        '<button class="m-chip" type="button" data-act="signout">Sign out</button></div>';
    }
    const code = L.code || "";
    return '<div class="m-h"><span>' + esc(L.name || "") + '</span><b>Code for 15 minutes</b></div>' +
      '<div class="m-code" aria-label="' + esc("Your code: " + code.split("").join(" ")) + '">' + code.split("").map((c) => "<b>" + esc(c) + "</b>").join("") + "</div>" +
      '<div class="m-row-btns m-code-btns"><button class="m-btn" type="button" data-act="login-copy">Copy code</button></div>' +
      '<ol class="m-steps"><li>Open your team, <b>' + esc(L.name || "") + "</b>, in the ESPN Fantasy app or on espn.com.</li>" +
      "<li>Go to its settings (<b>Edit team info</b>), set the <b>Abbreviation</b> to <b>" + esc(code) + "</b> and save.</li>" +
      "<li>Come back here and tap <b>Check ESPN</b>.</li></ol>" +
      '<p class="m-small">Its abbreviation now: <b>' + esc(L.was || "none") + "</b>. Change it back once you're connected.</p>" +
      '<div class="m-row-btns"><button class="m-btn m-btn-hi" type="button" data-act="login-check"' + (L.busy ? " disabled" : "") + ">" +
      (L.busy ? "Checking ESPN…" : L.tries ? "Check again" : "Check ESPN") + '</button><button class="m-btn" type="button" data-act="login-restart">Start over</button></div>' +
      (L.msg ? '<p class="m-login-msg' + (L.bad ? " m-bad" : "") + '" role="status">' + esc(L.msg) + "</p>" : "");
  }

  function connected(me) {                       // the account now plays as its ESPN team: to the Locker, to make its player
    S.login = null;
    S.making = !me.body && me.team !== null;     // its player comes first; the level-up show after it
    gotMe(me);
    S.welcome = true;                            // (after gotMe, which may draw the page once already)
    sfx("whistle");
    rerenderAll();
    renderAcct();
    if (!me.body && me.team !== null) { store.set("made." + me.id, true); setTimeout(() => openDress("create"), 600); }
  }

  async function linkWithCode() {
    const L = S.login, el = $("#code-in");
    if (!L || L.busy || !el) return;
    L.typed = el.value;
    L.busy = true;
    renderAcct();
    try { connected(await api("/api/link/code", { team: L.team, code: L.typed })); }
    catch (e) { L.busy = false; L.msg = e.message; sfx("nope"); renderAcct(); const i = $("#code-in"); if (i) i.focus(); }
  }

  async function linkStart(team) {               // no code: prove it on ESPN instead
    S.login = { step: "espn", team, busy: false, tries: 0, name: name(team) };
    renderAcct();
    try {
      const r = await api("/api/link/start", { team });
      Object.assign(S.login, { challenge: r.challenge, code: r.code, was: r.abbrev, name: r.name || name(team) });
      sfx("confirm");
    } catch (e) { S.login = { step: "team", err: "Couldn't start: " + e.message }; }
    renderAcct();
  }

  async function linkCheck(auto) {
    const L = S.login;
    if (!L || !L.challenge || L.busy) return;
    clearTimeout(S.loginTimer);
    L.busy = true;
    renderAcct();
    try {
      connected(await api("/api/link/check", { challenge: L.challenge }));
      return;
    } catch (e) {
      L.busy = false;
      L.tries++;
      L.bad = e.status !== 409;
      L.msg = e.status === 409 && !/another account/.test(e.message) ? e.message + (L.tries < 10 ? " Checking again in a few seconds." : "") : e.message;
      if (e.status === 410 || e.status === 400) { S.login = { step: "team", err: e.message }; renderAcct(); return; }
      if (e.status === 409 && !/another account/.test(e.message) && L.tries < 10 && !$("#acct").hidden) S.loginTimer = setTimeout(() => linkCheck(true), 12000);
      if (!auto) sfx("nope");
    }
    renderAcct();
  }

  // ---- the profile
  function xpBar(a) {
    const k = Math.max(0, Math.min(1, (a.xp - a.xpFrom) / Math.max(1, a.xpTo - a.xpFrom))), segs = 20, on = Math.floor(k * segs);
    return '<div class="m-xp" role="progressbar" aria-label="XP to the next level" aria-valuemin="' + a.xpFrom + '" aria-valuemax="' + a.xpTo +
      '" aria-valuenow="' + a.xp + '">' + Array.from({ length: segs }, (_, i) => "<i" + (i < on ? ' class="m-on"' : "") + "></i>").join("") + "</div>";
  }

  function wearsIt(t, id, small) {               // your player with one item on (a reward, an achievement's prize)
    const w = wearing(t) || {}, it = item(id), on = Object.assign({}, w.on || {});
    if (it) on[it.slot] = id;
    return '<span class="m-mini' + (small ? " m-mini-s" : "") + '">' + player(t, "happy", { on, body: w.body || null, num: w.num }) + "</span>";
  }

  function codesPanel() {                        // the commissioner's: which teams have a code, a new one for any
    const shown = S.codeShown, list = S.codes;
    const whose = (n) => n + (/s$/i.test(n) ? "'" : "'s");
    const box = shown ? '<div class="m-code-new"><span class="m-lbl">' + esc(whose(name(shown.team))) + " new code (shown once: copy it now)</span>" +
      '<b class="m-code-big">' + esc(shown.code) + '</b><div class="m-row-btns"><button class="m-btn m-btn-hi" type="button" data-act="code-share">Share</button>' +
      '<button class="m-btn" type="button" data-act="code-copy">Copy</button></div></div>' : "";
    if (!list) return box + '<p class="m-small">Loading the teams…</p>';
    return box + "<p class=\"m-small\">Send each owner their team's code privately. A new code replaces the old one (whoever is signed in stays signed in).</p>" +
      '<ul class="m-codes">' + list.map((t) => "<li><span>" + esc(t.name) + "<small>" + (t.at ? "code made " + esc(md(t.at)) : "no code yet") + "</small></span>" +
        '<button class="m-chip" type="button" data-newcode="' + t.id + '">' + (S.codeSure === t.id ? "Replace it?" : t.at ? "New code" : "Make code") + "</button></li>").join("") + "</ul>";
  }

  function loadCodes() { api("/api/admin/codes").then((r) => { S.codes = r.teams; repaintAcct(); }).catch(() => {}); }

  async function newCode(team) {
    if (S.codeBusy || !S.codes) return;          // one at a time (a double tap mustn't make two), once the list is in
    const had = S.codes.find((t) => t.id === team && t.at);
    if (had && S.codeSure !== team) { S.codeSure = team; repaintAcct(); sfx("confirm"); return; }   // two taps to replace one
    S.codeSure = null;
    S.codeBusy = true;
    try {
      const r = await api("/api/admin/code", { team });
      S.codeShown = { team: r.team, code: r.code };
      sfx("coin");
      loadCodes();
    } catch (e) { toast(e.message); }
    S.codeBusy = false;
    repaintAcct();
  }

  function shareCode(copyOnly) {
    const c = S.codeShown;
    if (!c) return;
    const link = location.href.split("#")[0].split("?")[0];
    const text = "Your " + S.snap.league + " sign-in code for " + name(c.team) + ": " + c.code + "\nOpen " + link + ", tap Sign in, pick your team and enter it.";
    if (!copyOnly && navigator.share) { navigator.share({ text }).catch(() => {}); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(copyOnly ? c.code : text) : Promise.reject()).then(() => toast("Copied"), () => toast("The code: " + c.code));
  }

  async function saveTag() {
    const v = ($("#tag-in") || {}).value || "";
    try { S.editTag = false; gotMe(await api("/api/tag", { tag: v })); sfx("confirm"); toast("Gamer tag saved"); }
    catch (e) { S.editTag = true; toast(e.message); sfx("nope"); }
    repaintAcct();
  }

  // ---- what's new: a level-up screen, achievement toasts (once per phone)
  function celebrate() {
    const a = S.acct;
    if (!a || !a.id) return;
    const key = "seen.acct." + a.id, seen = store.get(key, null);
    const ach = Object.keys(a.ach);
    if (seen && (S.dx || S.making || S.hold)) return;   // dressing (or about to make a player): when Dress up closes
    store.set(key, { level: a.level, ach });
    if (!seen) return;                           // a first look (just signed in): the welcome says it all
    const fresh = ach.filter((x) => !seen.ach.includes(x));
    if (a.level > seen.level) setTimeout(() => levelUp(a, seen.level), 300);
    else if (fresh.length) {
      const one = (SHOP.achievements || []).find((x) => x[0] === fresh[0]);
      if (one) setTimeout(() => {                // after whatever toast is up now (a purchase's)
        sfx("unlock");
        toast("Achievement: " + one[1] + " (+" + one[3] + " XP)" + (fresh.length > 1 ? " and " + (fresh.length - 1) + " more" : ""));
      }, $("#toast").hidden ? 200 : 2600);
    }
  }

  function levelUp(a, from) {                    // LEVEL UP: the new level, the coins, the rewards on the way
    const got = (SHOP.rewards || []).filter(([lvl]) => lvl > from && lvl <= a.level);
    const coins = Array.from({ length: a.level - from }, (_, i) => SHOP.levels.coins * (from + 1 + i)).reduce((x, y) => x + y, 0);
    openShow("Level up!", '<div class="m-show-body m-lvlup"><div class="m-act" style="--d:0s"><div class="m-badge m-badge-big"><small>LV</small>' + a.level +
      '</div><p class="m-lvl-t">' + esc(a.title) + "</p></div>" +
      '<div class="m-act" style="--d:.5s"><p class="m-rc-plus">+' + n0(coins) + " coins</p></div>" +
      got.map(([lvl, id], i) => '<div class="m-act m-lvl-r" style="--d:' + (0.9 + i * 0.4).toFixed(1) + 's">' + (a.team !== null ? wearsIt(a.team, id) : "") +
        "<b>" + esc(item(id) ? item(id).name : id) + '</b><small>Level ' + lvl + " reward, in your closet</small></div>").join("") +
      '<div class="m-row-btns"><button class="m-btn m-btn-hi" type="button" ' + (got.length && item(got[0][1]) ? 'data-act="to-dress" data-cat="' +
        esc(item(got[0][1]).cat) + '"' : 'data-act="to-shop"') + ">" + (got.length ? "Try it on" : "To the Shop") + "</button></div></div>");
    sfx("levelup", { group: "show" });
  }

  // ------------------------------------------------------------------------------------------ Locker
  // Your player, your way: a locker room. The mirror opens Dress up, your locker keeps outfits (fits), the shelf has
  // your trophies; under it your level, the rewards on the way up, achievements, seasons and your account. Who the
  // player is (a body: skin tone, hairstyle, natural hair colour, beard, number) is free; what it wears is what you
  // own (things you don't own yet can be tried on, with their price). Dress up works like a doll maker: a part on the
  // left, its choices beside it, and the player on a pedestal wears each one as it's tapped; undo, shuffle, and save
  // the outfit into one of the locker's slots. A newly connected account makes its player there first.
  const BODY = SHOP.body || { skins: [], hair: [], hc: [], beards: [] };
  const BEARD = new Set(BODY.beards.map((b) => b[0]).filter(Boolean));
  const NFITS = SHOP.fits || 6;
  const DCATS = [["skin", "Skin"], ["hair", "Hair"], ["dye", "Colour"], ["beard", "Beard"], ["num", "Number"], ["kit", "Jersey"],
                 ["shoes", "Shoes"], ["hat", "Hat"], ["face", "Face"], ["back", "Back"], ["pet", "Pet"], ["gear", "Gear"], ["aura", "Aura"]];
  const MAKE = ["skin", "hair", "dye", "beard", "num"];          // creating a player: who it is, not what it wears
  const HEADS = new Set(["skin", "hair", "dye", "beard", "hat", "face"]);   // choices shown as the head
  const OVER = { skin: "skin", hair: "hair", dye: "dye" };       // the Shop's slot that goes over the body's choice
  const catName = (k) => (DCATS.find((d) => d[0] === k) || [k, k])[1];

  function glyph(name, px) {                     // one of ART.glyphs in the text colour (mobile.glyph)
    const rows = (ART.glyphs || {})[name];
    if (!rows) return "";
    const sh = [];
    rows.forEach((r, y) => { for (let x = 0; x < r.length; x++) if (r[x] === "#") sh.push((x + 1) + "em " + (y + 1) + "em currentColor"); });
    return '<span class="tc-px m-glyph" style="font-size:' + (px || 2) + "px;width:" + rows[0].length + "em;height:" + rows.length +
      'em" aria-hidden="true"><i style="box-shadow:' + sh.join(",") + '"></i></span>';
  }

  function bodyFrom(b) {                         // a body as the Locker offers it (anything else is dropped); null: none
    if (!b || typeof b !== "object") return null;
    const out = {};
    if (BODY.skins.includes(b.skin)) out.skin = b.skin;
    if (BODY.hair.some((h) => h[0] === b.hair)) out.hair = b.hair;
    if (BODY.hc.some((h) => h[0] === b.hc)) out.hc = b.hc;
    if (b.beard === "" || BEARD.has(b.beard)) out.beard = b.beard;
    if (/^\d{1,2}$/.test(String(b.num))) out.num = String(b.num);
    return out;
  }
  function baseBody(t) {                         // the team's own look, as a body
    const l = baseLook(t, 0);
    return { skin: l[1], hair: l[0], hc: l[2], beard: "", num: String(l[4]) };
  }
  const fullBody = (t, b) => Object.assign(baseBody(t), b || {});
  const copyLook = (x) => ({ on: Object.assign({}, (x && x.on) || {}), body: x && x.body ? Object.assign({}, x.body) : null });
  function lookKey(x) {                          // a look as text, to tell when two are the same
    const k = (o) => JSON.stringify(Object.keys(o || {}).sort().map((n) => [n, o[n]]));
    return k(x && x.on) + "|" + k(x && x.body);
  }

  // ---- the tab
  function renderLocker() {
    const el = $("#panel-locker"), t = S.team, a = API ? S.acct : null;
    if (API && !a) { el.innerHTML = lockerShut("Sign in to make your player your own: skin tone, hair, beard and number, then dress it in what your team earns. The whole league sees it.", "signin", "Sign in"); return; }
    if (API && !a.linked) { el.innerHTML = lockerShut("Connect your account to your ESPN team, then make its player your own.", "account", "Connect your team"); return; }
    const c = t === null ? null : closet(t);
    if (!c) { el.innerHTML = lockerShut("The Locker is for teams: pick yours and make its player your own.", null, "Pick your team"); return; }
    const welcome = S.welcome && a ? '<div class="m-banner m-welcome"><span>Connected to ' + esc(name(t)) + "! Level " + a.level + " to start with" +
      (Object.keys(a.ach).length ? " and " + Object.keys(a.ach).length + " achievements already" : "") + ".</span></div>" : "";
    S.welcome = false;
    const make = c.body ? "" : '<div class="m-banner m-make"><span>This is still ' + esc(name(t)) + "'s stock player. Make it yours: skin tone, hair, beard and number, free.</span>" +
      '<button class="m-btn m-btn-hi" type="button" data-act="create">Create</button></div>';
    el.innerHTML = welcome + make + lockerScene(t, c, a) + (a ? idCard(t, a) : "") +
      '<div class="m-row-btns m-lr-btns"><button class="m-btn m-btn-hi" type="button" data-act="dress">' + glyph("hair", 2) + "Dress up</button>" +
      '<button class="m-btn" type="button" data-act="to-shop2">' + "Shop</button></div>" + fitsView(t, c) + (a ? lockerProfile(t, a) :
      '<p class="m-note">Your player and outfits are saved on this phone.</p>');
    stillHopping();
  }

  function lockerShut(msg, act, label) {         // the locker room with the lights off: what to do first
    return '<div class="m-lr m-lr-shut" aria-hidden="true"><div class="m-lr-lockers"><i></i><i></i><i></i><i></i></div><div class="m-lr-bench"></div></div>' +
      '<div class="m-empty"><p>' + esc(msg) + '</p><button class="m-btn m-btn-hi" type="button" ' + (act ? 'data-act="' + act + '"' : 'data-menu="pick"') + ">" + esc(label) + "</button></div>";
  }

  function lockerScene(t, c, a) {
    const kit = baseKit(t), saved = (c.fits || []).filter(Boolean).length;
    const done = a ? Object.keys(a.ach).length : 0, all = (SHOP.achievements || []).length, cups = a ? Math.min(3, Math.ceil((3 * done) / Math.max(1, all))) : 0;
    return '<div class="m-lr" style="--lj:' + esc(kit[0]) + ";--ljd:" + esc(kit[1]) + ";--ljt:" + esc(kit[2]) + '">' +
      '<button class="m-lr-mirror" type="button" data-act="dress" aria-label="The mirror: dress up your player">' +
      '<span class="m-lr-glass">' + face(t, "happy") + '</span><span class="m-lr-sign">Dress up</span></button>' +
      '<div class="m-lr-lockers"><i></i><button class="m-lr-mine" type="button" data-act="fits" aria-label="' + esc("Your locker: " + saved + " of " + NFITS + " outfits saved") + '">' +
      '<span class="m-lr-plate">' + esc(String(dressed(t)[0][4])) + '</span><span class="m-lr-sign">Fits ' + saved + "</span></button><i></i><i></i></div>" +
      (a ? '<button class="m-lr-shelf" type="button" data-act="trophies" aria-label="' + esc("Trophies: " + done + " of " + all + " achievements") + '">' +
        '<span class="m-lr-cups">' + [0, 1, 2].map((i) => '<i class="m-cup' + (i < cups ? " m-on" : "") + '"></i>').join("") + '</span><span class="m-lr-sign">' + done + "/" + all + "</span></button>" : "") +
      '<div class="m-lr-bench" aria-hidden="true"></div>' +
      '<button class="m-lr-me" type="button" data-act="hop" aria-label="' + esc("Your player, " + (a ? a.tag : name(t))) + '"><span class="m-lr-idle">' + player(t, "happy") + "</span></button></div>";
  }

  function idCard(t, a) {                        // level, gamer tag, title, XP
    return '<div class="m-prof"><div class="m-prof-id"><div class="m-badge" aria-label="Level ' + a.level + '"><small>LV</small>' + a.level + '</div><div class="m-prof-nm">' +
      (S.editTag ? '<form class="m-tag-form" data-form="tag"><input id="tag-in" maxlength="20" value="' + esc(a.tag) + '" aria-label="Gamer tag" autocomplete="off">' +
        '<button class="m-chip" type="submit">Save</button></form>' : '<b>' + esc(a.tag) + '</b><button class="m-chip m-tag-edit" type="button" data-act="tag-edit" aria-label="Change your gamer tag">Edit</button>') +
      "<small>" + esc(a.title) + " · " + esc(name(t)) + "</small></div></div>" +
      xpBar(a) + '<div class="m-xp-n"><span>' + n0(a.xp) + " XP</span><span>" + n0(a.xpTo - a.xp) + " to level " + (a.level + 1) + "</span></div></div>";
  }

  function fitsView(t, c) {                      // the locker's slots: tap one to wear it
    const now = lookKey({ on: c.on, body: c.body }), fits = Array.from({ length: NFITS }, (_, i) => (c.fits || [])[i] || null);
    return '<div class="m-h" id="locker-fits"><span>Your locker</span><b>' + fits.filter(Boolean).length + " of " + NFITS + " saved</b></div>" +
      '<div class="m-fits">' + fits.map((f, i) => {
        if (!f) return '<button class="m-fit m-fit-empty" type="button" data-act="dress-save" aria-label="' + esc("Fit " + (i + 1) + ": empty. Save one from Dress up") + '"><b>Fit ' + (i + 1) + "</b><small>Empty</small></button>";
        const on = lookKey(f) === now;
        return '<button class="m-fit' + (on ? " m-fit-on" : "") + '" type="button" data-fit="' + i + '" aria-pressed="' + on + '" aria-label="' + esc("Fit " + (i + 1) + (on ? ", wearing it" : ": wear it")) + '">' +
          '<span class="m-mini">' + player(t, "ready", f) + "</span><b>Fit " + (i + 1) + "</b>" + (on ? '<span class="m-tag m-tag-on">On</span>' : '<span class="m-tag">Wear</span>') + "</button>";
      }).join("") + "</div>";
  }

  function lockerProfile(t, a) {                 // the rest of the profile: next reward, the track, achievements, seasons, the account
    const next = a.next && item(a.next[1]) ? '<div class="m-next">' + wearsIt(t, a.next[1]) + '<div><span class="m-lbl">Level ' + a.next[0] +
      " reward</span><b>" + esc(item(a.next[1]).name) + "</b>" + rarity(item(a.next[1])) + "</div></div>" : "";
    const track = '<div class="m-h"><span>Rewards on the way up</span><b>Free</b></div><ol class="m-track">' + (SHOP.rewards || []).map(([lvl, id]) => {
      const it = item(id), got = a.level >= lvl;
      return '<li class="' + (got ? "m-got" : "") + '">' + wearsIt(t, id, true) + "<b>Lv " + lvl + "</b><small>" + esc(it ? it.name : id) + "</small></li>";
    }).join("") + "</ol>";
    const achs = (SHOP.achievements || []).map(([id, nm, desc, xp]) => {
      const when = a.ach[id], n = id === "champion" && a.titles > 1 ? " ×" + a.titles : "";
      return '<li class="' + (when ? "m-got" : "") + '"><b>' + esc(nm + n) + "</b><small>" + esc(desc) + "</small><span>" + (when ? "✓ " : "") + "+" + n0(xp) + " XP</span></li>";
    }).join("");
    const done = Object.keys(a.ach).length;
    const codes = a.commissioner ? '<div class="m-h"><span>Team sign-in codes</span><b>Commissioner</b></div>' + codesPanel() : "";
    const seasons = a.seasons.map((x) => "<li><span>" + esc(x.season) + "</span><span>" + esc(x.name || "") + "<small>" + esc([x.record, x.over && x.rank ? "finished #" + x.rank : "in progress"].filter(Boolean).join(" · ")) +
      "</small></span><b>+" + n0(x.coins) + "</b></li>").join("");
    return next + track +
      '<div class="m-h" id="locker-achs"><span>Achievements</span><b>' + done + " of " + (SHOP.achievements || []).length + '</b></div><ul class="m-achs">' + achs + "</ul>" +
      '<div class="m-h"><span>Seasons</span><b>Coins earned</b></div><ul class="m-seasons">' + seasons + "</ul>" +
      '<p class="m-note">XP is every coin your team earns, plus achievements. Each level pays ' + SHOP.levels.coins + " coins × the level; better grades unlock in the Shop as you climb.</p>" +
      codes + '<div class="m-h"><span>Account</span></div><p class="m-small">Signed in as <b>' + esc(a.user || "") + "</b>" +
      (a.since ? ", since " + esc(md(a.since)) + " " + esc(a.since.slice(0, 4)) : "") + ". Connected to your ESPN team, " + esc(name(t)) +
      ". Your player, wardrobe, coins and level are kept on the server.</p>" +
      '<div class="m-row-btns"><button class="m-btn" type="button" data-act="signout">Sign out</button>' +
      '<button class="m-btn" type="button" data-act="signout-all">Sign out everywhere</button></div>';
  }

  function wearFit(i) {                          // a saved outfit, on (only what's still yours: all of it)
    const c = S.team === null ? null : closet(S.team), f = c && (c.fits || [])[i];
    if (!f) return;
    setLook({ on: ownedOn(f.on, c.own), body: f.body ? Object.assign({}, f.body) : null });
    sfx("equip");
    toast("Wearing fit " + (i + 1));
    renderLocker();
    hop();
  }

  function hop() {                               // your player jumps (tap it)
    const me = $(".m-lr-me");
    if (!me) return;
    S.hopAt = Date.now();
    me.style.animationDelay = "";
    me.classList.remove("m-hop");
    void me.offsetWidth;
    me.classList.add("m-hop");
  }
  function stillHopping() {                      // the Locker drawn again mid-jump (the server's answer): the jump carries on
    const since = Date.now() - (S.hopAt || 0), me = $(".m-lr-me");
    if (since < 500 && me) { me.style.animationDelay = -since + "ms"; me.classList.add("m-hop"); }
  }

  function firstVisit() {                        // a player nobody has made yet: straight to "Create your player", once per phone
    const c = S.team === null ? null : closet(S.team);
    if (!c || c.body || S.dx) return;
    const key = "made." + (API ? (S.acct || {}).id : "local." + S.team);
    if (store.get(key, false)) return;
    store.set(key, true);
    setTimeout(() => { if (S.tab === "locker") openDress("create"); }, 450);
  }

  // ---- Dress up
  function openDress(mode, cat) {
    const t = S.team, c = t === null ? null : closet(t);
    S.making = false;
    if (!c) { if (API && !(S.acct && S.acct.linked)) goAccount(); return; }
    const cats = mode === "create" ? MAKE : DCATS.map((d) => d[0]);
    S.dx = { mode: mode === "create" ? "create" : "dress", cat: cats.includes(cat) ? cat : cats[0], cur: copyLook({ on: c.on, body: c.body }),
             hist: [], merge: null, tryOn: null, confirm: null, slots: false, sure: null, poof: false };
    const el = $("#dress");
    el.hidden = false;
    document.documentElement.classList.add("m-lock");
    renderDress();
    $("#dress-card").focus();
    sfx("sparkle");
    if (SND) SND.music("shop");
  }

  function closeDress(ready) {
    const el = $("#dress");
    if (el.hidden) return false;
    clearTimeout(S.dxTimer);
    el.hidden = true;
    S.dx = null;
    document.documentElement.classList.remove("m-lock");
    if (S.tab === "locker") renderLocker(); else S.dirty.locker = true;
    if (S.tab === "shop") renderShop();
    if (ready) { sfx("jingle"); toast("Your player is ready. The whole league sees it."); setTimeout(hop, 150); }
    else sfx("close");
    if (SND) SND.music(S.tab === "shop" || S.tab === "locker" ? "shop" : "theme");
    S.hold = true;                               // what happened while dressing (a level, achievements): once it's saved, after a beat
    flushWear().then(() => setTimeout(() => { S.hold = false; celebrate(); }, ready ? 900 : 250));
    return true;
  }

  function renderDress() {
    const d = S.dx;
    if (!d) return;
    const make = d.mode === "create", cats = make ? MAKE : DCATS.map((x) => x[0]);
    const ico = (act, g, label, id) => '<button class="m-dx-ico" type="button" data-act="' + act + '" aria-label="' + esc(label) + '"' + (id ? ' id="' + id + '"' : "") + ">" + glyph(g, 3) + "</button>";
    $("#dress-card").innerHTML = '<div class="m-dx-head">' + ico("dress-done", "done", make ? "Later" : "Done") +
      '<h2 id="dress-title">' + (make ? "Create your player" : "Dress up") + "</h2>" + ico("dress-undo", "undo", "Undo", "dx-undo") + ico("dress-dice", "dice", "Shuffle") +
      (make ? "" : ico("dress-save", "save", "Save this outfit to your locker", "dx-save")) + "</div>" +
      '<div class="m-dx-main"><nav class="m-dx-cats" role="tablist" aria-label="What to change">' + cats.map((k) =>
        '<button class="m-dx-cat" type="button" role="tab" data-dxcat="' + k + '" aria-selected="' + (d.cat === k) + '">' + glyph(k, 3) + "<span>" + esc(catName(k)) + "</span></button>").join("") +
      '</nav><div class="m-dx-strip"><button class="m-dx-arrow" type="button" data-act="dx-up" aria-label="Scroll the choices up">' + glyph("up", 2) + "</button>" +
      '<div class="m-dx-list" id="dx-list"></div><button class="m-dx-arrow" type="button" data-act="dx-down" aria-label="Scroll the choices down">' + glyph("down", 2) + "</button></div>" +
      '<div class="m-dx-stage" id="dx-stage"></div></div><div class="m-dx-foot" id="dx-foot" aria-live="polite"></div>';
    paintDress(true);
  }

  function paintDress(fresh) {                   // the choices, the stage and the label (the list keeps its scroll)
    const d = S.dx, list = $("#dx-list");
    if (!d || !list) return;
    const top = fresh ? 0 : list.scrollTop;
    $$(".m-dx-cat").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.dxcat === d.cat)));
    list.setAttribute("role", d.cat === "num" ? "group" : "listbox");
    list.setAttribute("aria-label", catName(d.cat));
    list.innerHTML = d.cat === "num" ? numPicker() : dxOptions(d.cat).map(optHtml).join("");
    list.scrollTop = top;
    if (fresh) { const on = $('.m-dx-opt[aria-selected="true"]', list); if (on && on.offsetTop > list.clientHeight - 60) list.scrollTop = on.offsetTop - 40; }
    $("#dx-stage").innerHTML = d.slots ? slotsHtml() : stageHtml();
    $("#dx-foot").innerHTML = footHtml();
    const u = $("#dx-undo");
    if (u) u.disabled = !d.hist.length;
    const sv = $("#dx-save");
    if (sv) sv.setAttribute("aria-pressed", String(d.slots));
    d.poof = false;
  }

  function dxOptions(cat) {                      // the choices for a part: { key, name, it?, owned, lock, sel, look (the thumbnail), apply (the tap) }
    const d = S.dx, t = S.team, c = closet(t), cur = d.cur, B = fullBody(t, cur.body), out = [];
    const next = (fn) => (x) => { const n = copyLook(x); fn(n); return n; };
    const setBody = (k, v) => next((n) => { n.body = Object.assign({}, n.body || {}, { [k]: v }); if (OVER[cat]) delete n.on[OVER[cat]]; });
    const body = (key, nm, k, v, sel) => { const f = setBody(k, v); out.push({ key, name: nm, owned: true, lock: "", sel, look: f, apply: f }); };
    if (cat === "skin") BODY.skins.forEach((i, n) => body("b" + i, "Tone " + (n + 1), "skin", i, !cur.on.skin && B.skin === i));
    else if (cat === "hair") BODY.hair.forEach(([h, nm]) => body("b" + h, nm, "hair", h, !cur.on.hair && B.hair === h));
    else if (cat === "dye") BODY.hc.forEach(([i, nm]) => body("b" + i, nm, "hc", i, !cur.on.dye && B.hc === i));
    else if (cat === "beard") BODY.beards.forEach(([b, nm]) => body("b" + b, nm, "beard", b, (B.beard || "") === b));
    else {
      const slots = cat === "gear" ? ["band", "wrist", "chain"] : [cat], off = next((n) => slots.forEach((x) => delete n.on[x]));
      out.push({ key: "none", name: cat === "gear" ? "No gear" : BASE[cat] || "None", owned: true, lock: "", sel: slots.every((x) => !cur.on[x]), look: off, apply: off });
    }
    const items = d.mode === "create" ? [] : [...ITEMS.values()].filter((it) => (cat === "gear" ? it.cat === "gear" : it.slot === cat));   // making a player: who it is, free
    const mine = items.filter((it) => c.own.includes(it.id)), rest = items.filter((it) => !c.own.includes(it.id));
    for (const it of mine.concat(rest)) {
      const owned = c.own.includes(it.id), on = cur.on[it.slot] === it.id;
      out.push({ key: it.id, name: it.name, it, owned, lock: owned ? "" : lockOf(it, c), sel: on, look: next((n) => { n.on[it.slot] = it.id; }),
                 apply: next((n) => { if (cat === "gear" && on) delete n.on[it.slot]; else n.on[it.slot] = it.id; }) });
    }
    return out;
  }

  function optHtml(o) {
    const d = S.dx, [look, kit, gear] = dressed(S.team, o.look(d.cur));
    const art = HEADS.has(d.cat) ? headOf(look, kit, gear) : '<span class="m-dx-body">' + baller(look, "ready", kit, gear) + "</span>";
    const tag = o.sel ? '<span class="m-dx-tag m-dx-on">On</span>' : o.it && !o.owned ? (o.lock ? '<span class="m-dx-tag m-dx-shut">' + glyph("lock", 1) + "</span>" :
      '<span class="m-dx-tag">' + coin(1) + n0(o.it.price) + "</span>") : "";
    const label = o.name + (o.it ? ", " + RARE[o.it.rarity] : "") + (o.sel ? ", wearing" + (d.cat === "gear" && o.it ? ": tap to take it off" : "") :
      o.it && !o.owned ? (o.lock ? ". " + o.lock + ": tap to try it on" : ", " + o.it.price + " coins: tap to try it on") : "");
    return '<button class="m-dx-opt' + (o.it ? " m-r-" + o.it.rarity : "") + (o.it && !o.owned ? " m-dx-not" : "") + (o.it && d.tryOn === o.it.id ? " m-dx-try" : "") +
      '" type="button" role="option" aria-selected="' + !!o.sel + '" data-dxopt="' + esc(o.key) + '" aria-label="' + esc(label) + '">' + art + tag + "</button>";
  }

  function numPicker() {
    const n = fullBody(S.team, S.dx.cur.body).num, b = (step, label, txt) => '<button class="m-chip" type="button" data-dxnum="' + step + '" aria-label="' + label + '">' + txt + "</button>";
    return '<div class="m-dx-num">' + b(10, "Up ten", "+10") + b(1, "Up one", glyph("up", 2)) + '<span class="m-led" aria-live="polite">' + esc(n) + "</span>" +
      b(-1, "Down one", glyph("down", 2)) + b(-10, "Down ten", "−10") + "</div>";
  }

  function stageHtml() {                         // the player on its pedestal, in the spotlight
    const d = S.dx, it = item(d.tryOn), shown = copyLook(d.cur);
    if (it) shown.on[it.slot] = it.id;
    return '<div class="m-dx-spot" aria-hidden="true"></div><div class="m-dx-ped" aria-hidden="true"></div>' +
      '<div class="m-dx-me' + (d.poof ? " m-poof" : "") + (item(shown.on.pet) ? " m-dx-pet" : "") + '"><span class="m-dx-idle">' + player(S.team, it ? "wow" : "happy", shown) + "</span></div>" +
      (it ? '<span class="m-dx-trying">Trying on</span>' : "");
  }

  function footHtml() {                          // the label: what's on (or being tried on), and what you can do
    const d = S.dx, t = S.team, c = closet(t), it = item(d.tryOn);
    let what, act = "";
    if (it) {
      const lock = lockOf(it, c);
      what = '<span class="m-dx-k">Trying on</span><b>' + esc(it.name) + "</b>" + rarity(it) + (lock ? "" : '<span class="m-price">' + coin(1.5) + n0(it.price) + "</span>");
      if (lock) act = '<button class="m-btn" type="button" disabled>' + esc(lock) + "</button>";
      else if (c.left >= it.price) act = '<button class="m-btn m-btn-hi' + (d.confirm === it.id ? " m-sure" : "") + '" type="button" data-act="dress-buy">' + (d.confirm === it.id ? "Tap to confirm" : "Buy") + "</button>";
      else act = '<button class="m-btn" type="button" disabled>Need ' + n0(it.price - c.left) + " more</button>";
    } else {
      const on = d.cat === "num" ? { name: "#" + fullBody(t, d.cur.body).num } : dxOptions(d.cat).filter((o) => o.sel).pop() || { name: "" };
      what = '<span class="m-dx-k">' + esc(catName(d.cat)) + "</span><b>" + esc(on.name) + "</b>" + (on.it ? rarity(on.it) : '<span class="m-dx-free">Free</span>');
      if (d.mode === "create") act = '<button class="m-btn m-btn-hi" type="button" data-act="dress-ready">Ready!</button>';
    }
    return '<div class="m-dx-what">' + what + "</div>" + (d.mode === "create" ? "" : '<span class="m-dx-coins" aria-label="' + esc(n0(c.left) + " coins to spend") + '">' + coin(1.5) + n0(c.left) + "</span>") + act;
  }

  function slotsHtml() {                         // saving: the locker's slots, over the stage
    const d = S.dx, t = S.team, c = closet(t), fits = Array.from({ length: NFITS }, (_, i) => (c.fits || [])[i] || null);
    return '<div class="m-dx-slots"><p class="m-dx-k">Save this outfit to a slot</p><div class="m-dx-slot-grid">' + fits.map((f, i) =>
      '<div class="m-dx-slot"><button class="m-fit' + (f ? "" : " m-fit-empty") + '" type="button" data-dxslot="' + i + '" aria-label="' + esc("Fit " + (i + 1) + (f ? ": replace it with this outfit" : ": save this outfit here")) + '">' +
        (f ? '<span class="m-mini">' + player(t, "ready", f) + "</span>" : "") + "<b>Fit " + (i + 1) + "</b><small" + (d.sure === i ? ' class="m-sure"' : "") + ">" + (d.sure === i ? "Tap to replace" : f ? "Replace" : "Save here") + "</small></button>" +
        (f ? '<button class="m-chip m-dx-clear' + (d.sure === "x" + i ? " m-sure" : "") + '" type="button" data-dxclear="' + i + '" aria-label="' + esc("Empty fit " + (i + 1)) + '">' + (d.sure === "x" + i ? "Sure?" : "Empty") + "</button>" : "") +
      "</div>").join("") + '</div><button class="m-chip" type="button" data-act="dress-save-x">Back to dressing</button></div>';
  }

  function dxCommit(next, merge) {               // a change worn (and saved); a run of the same kind (the number) undoes as one
    const d = S.dx;
    if (!merge || d.merge !== merge) d.hist.push(d.cur);
    if (d.hist.length > 40) d.hist.shift();
    d.merge = merge || null;
    d.cur = next;
    d.poof = true;
    setLook(next);
    paintDress();
  }

  function dxPick(key) {
    const d = S.dx, o = d && dxOptions(d.cat).find((x) => x.key === key);
    if (!o) return;
    d.confirm = null;
    if (o.it && !o.owned) { d.tryOn = d.tryOn === o.it.id ? null : o.it.id; sfx(d.tryOn ? "equip" : "unequip"); paintDress(); return; }   // not yours: try it on
    d.tryOn = null;
    if (o.sel && !(o.it && d.cat === "gear")) { sfx("tap"); paintDress(); return; }
    sfx(o.sel ? "unequip" : "equip");
    dxCommit(o.apply(d.cur));
  }

  function dxNum(step) {
    const d = S.dx, n = +fullBody(S.team, d.cur.body).num || 0;
    sfx("tick", { up: step > 0 });
    dxCommit({ on: d.cur.on, body: Object.assign({}, d.cur.body || {}, { num: String((((n + step) % 100) + 100) % 100) }) }, "num");
  }

  function dxUndo() {
    const d = S.dx;
    if (!d || !d.hist.length) return;
    Object.assign(d, { cur: d.hist.pop(), merge: null, tryOn: null, confirm: null, poof: true });
    setLook(d.cur);
    sfx("rewind");
    paintDress();
  }

  function dxDice() {                            // a random player (and, dressing, a random outfit from what you own)
    const d = S.dx, c = d && closet(S.team), pick = (a) => a[Math.floor(Math.random() * a.length)];
    if (!c) return;
    const body = Object.assign({}, d.cur.body || {}, { skin: pick(BODY.skins), hair: pick(BODY.hair)[0], hc: pick(BODY.hc)[0],
                                                     beard: Math.random() < 0.3 ? pick(BODY.beards.filter((b) => b[0]))[0] : "" });
    const on = d.mode === "create" ? Object.assign({}, d.cur.on) : {};
    if (d.mode === "create") Object.values(OVER).forEach((x) => delete on[x]);
    else {
      for (const slot of ["kit", "shoes", "hat", "face", "back", "pet", "aura", "skin", "hair", "dye", "band", "wrist", "chain"]) {
        const mine = c.own.filter((id) => item(id) && item(id).slot === slot);
        if (mine.length && Math.random() < ({ kit: 0.8, shoes: 0.7, skin: 0.2, hair: 0.3, dye: 0.3 }[slot] || 0.45)) on[slot] = pick(mine);
      }
    }
    Object.assign(d, { tryOn: null, confirm: null });
    sfx("dice");
    dxCommit({ on, body });
  }

  function dxReady() {                           // "Create your player": done (the team's look, if nothing changed, is yours now)
    const d = S.dx;
    if (!d) return;
    if (!d.cur.body) dxCommit({ on: d.cur.on, body: fullBody(S.team, null) });
    closeDress(true);
  }

  async function dxBuy(btn) {                    // the one being tried on: two taps, and it's on
    const d = S.dx, t = S.team, it = item(d && d.tryOn), c = t === null ? null : closet(t);
    if (!d || !it || !c || c.own.includes(it.id) || lockOf(it, c) || c.left < it.price) return;
    if (d.confirm !== it.id) { d.confirm = it.id; paintDress(); sfx("confirm"); return; }
    d.confirm = null;
    const next = copyLook(d.cur);
    next.on[it.slot] = it.id;
    if (!API) {
      const w = wardrobe(t);
      w.own.push(it.id);
      saveWardrobe(t, w);
      d.tryOn = null;
      sfx("buy");
      toast("Bought " + it.name + ". You're wearing it.");
      dxCommit(next);
      return;
    }
    btn.disabled = true;
    try {
      await flushWear();
      const me = await api("/api/buy", { item: it.id });   // the server puts it on, over what's worn
      d.hist.push(d.cur);
      Object.assign(d, { tryOn: null, merge: null, cur: copyLook({ on: me.on, body: me.body }), poof: true });
      S.acct = me;
      looksFromMe();
      dirtyOthers();
      sfx("buy");
      toast("Bought " + it.name + ". You're wearing it.");
      gotMe(me);
    } catch (e) { toast("That didn't go through: " + e.message); sfx("nope"); }
    paintDress();
  }

  async function dxSlot(i, clear) {              // save the outfit into slot i (or empty it): two taps over one that's there
    const d = S.dx, c = d && closet(S.team);
    if (!c) return;
    const had = (c.fits || [])[i], key = clear ? "x" + i : i;
    if ((had || clear) && d.sure !== key) { d.sure = key; paintDress(); sfx("confirm"); return; }
    d.sure = null;
    const fit = clear ? null : copyLook(d.cur);
    try {
      if (!API) { const w = wardrobe(S.team); w.fits[i] = fit; saveWardrobe(S.team, w); }
      else { await flushWear(); gotMe(await api("/api/fit", { slot: i, fit })); }
      sfx(clear ? "unequip" : "coin");
      toast(clear ? "Fit " + (i + 1) + " is empty" : "Saved to your locker: fit " + (i + 1));
      if (!clear) d.slots = false;
    } catch (e) { toast(e.message); sfx("nope"); }
    paintDress();
  }

  // ------------------------------------------------------------------------------------------ the menu
  const standalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  function installBanner() {
    if (standalone() || store.get("noInstallTip", false)) return "";
    return '<div class="m-banner"><span>Put this on your home screen: it opens full screen, like an app.</span>' +
      '<button class="m-chip" type="button" data-menu="install">How</button><button class="m-chip" type="button" data-act="no-tip" aria-label="Hide this tip">×</button></div>';
  }

  function installHelp() {
    if (standalone()) return "<p>It's on your home screen already. Open it from there any time.</p>";
    const btn = S.install ? '<div class="m-row-btns"><button class="m-btn m-btn-hi" type="button" data-act="install">Install the app</button></div>' : "";
    return isApple()
      ? '<ol class="m-steps"><li>Open this page in Safari.</li><li>Tap the Share button (the square with the arrow).</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>'
      : btn + '<ol class="m-steps"><li>Open this page in Chrome.</li><li>Tap the ⋮ menu.</li><li>Tap <b>Install app</b> (or <b>Add to Home screen</b>).</li></ol>';
  }

  function soundMenu() {                         // Menu > Sound: on/off, the music, and an old cartridge's sound test
    if (!SND || !SND.supported) return "";
    const p = SND.prefs();
    const seg = (k, label, on) => '<div class="m-seg" role="group" aria-label="' + label + '"><button type="button" data-' + k + '="1" aria-pressed="' + on + '">' +
      label + ' on</button><button type="button" data-' + k + '="0" aria-pressed="' + !on + '">Off</button></div>';
    return '<div class="m-h"><span>Sound</span></div>' + seg("snd", "Sound", p.on) + seg("music", "Music", p.music) +
      '<div class="m-stest" role="group" aria-label="Sound test"><span>Sound test</span>' +
      '<button class="m-chip" type="button" data-stest="-1" aria-label="Previous sound">◄</button><span class="m-led" id="stest-n">' + String(S.stest + 1).padStart(2, "0") + "</span>" +
      '<button class="m-chip" type="button" data-stest="1" aria-label="Next sound">►</button><button class="m-chip" type="button" data-act="stest">Play</button>' +
      '<span class="m-stest-name" id="stest-name" aria-live="polite">' + esc(SND.tests[S.stest] || "") + "</span></div>" +
      "<p class=\"m-small\">Every sound is made right in the phone, 90s arcade style. Music: Tip-off on every tab, Pro shop in the Shop. No sound on an iPhone? Turn off silent mode.</p>";
  }

  function paintSound() {                        // the speaker in the top bar and the menu's switches
    const b = $("#snd");
    if (!SND) { if (b) b.hidden = true; return; }
    const p = SND.prefs();
    if (b) { b.hidden = !SND.supported; b.setAttribute("aria-pressed", String(p.on)); }
    $$("[data-snd]").forEach((x) => x.setAttribute("aria-pressed", String((x.dataset.snd === "1") === p.on)));
    $$("[data-music]").forEach((x) => x.setAttribute("aria-pressed", String((x.dataset.music === "1") === p.music)));
  }

  function paintTest(playing) {
    const n = $("#stest-n"), nm = $("#stest-name"), b = $("[data-act='stest']");
    if (n) n.textContent = String(S.stest + 1).padStart(2, "0");
    if (nm) nm.textContent = SND.tests[S.stest] || "";
    if (b) b.textContent = playing ? "Stop" : "Play";
  }

  function openMenu(mode) {
    const theme = store.get("theme", "auto"), body = $("#sheet-body");
    if ($("#sheet").hidden) sfx("open");
    $("#sheet-title").textContent = mode === "pick" ? (API ? "Welcome" : "Who are you?") : "Menu";
    const teams = S.snap.teams.slice().sort((a, b) => a.name.localeCompare(b.name)).map((t) =>
      '<button class="m-team" type="button" data-team="' + t.id + '" aria-pressed="' + (t.id === S.team) + '">' + face(t.id) + "<span>" + esc(t.name) + "</span></button>").join("");
    const a = S.acct;
    const you = a ? '<div class="m-h"><span>You</span></div><button class="m-team m-you" type="button" data-act="account">' + (a.team !== null ? face(a.team) : "") +
      "<span><b>" + esc(a.tag) + "</b><small>" + (a.linked ? "Level " + a.level + " · " + esc(a.title) + (a.team !== null ? " · " + esc(name(a.team)) : "") :
        esc(a.user) + " · connect your ESPN team") + "</small></span></button>" : "";
    const join = API && !a ? '<div class="m-signin"><p>' + (mode === "pick" ? "Sign in or create your account: a level, coins and an outfit everyone sees, kept from season to season."
      : "Sign in or create your account: your level, coins and outfit, kept from season to season.") +
      '</p><button class="m-btn m-btn-hi" type="button" data-act="signin">Sign in</button></div>' : "";
    body.innerHTML = you + join +
      (mode === "pick" ? "<p>" + (API ? "Or just follow a team (or none) to look around:" : "Pick your team: the Game tab plays your matchup and your team is marked everywhere. You can change it here any time.") + "</p>" : "") +
      (a ? "" : '<div class="m-h"><span>' + (API ? "Follow a team" : "Your team") + '</span></div><div class="m-teams">' + teams +
      '<button class="m-team" type="button" data-team="none" aria-pressed="' + (S.team === null && S.watching) + '"><span>No team: just watching</span></button></div>') +
      '<div class="m-h"><span>Theme</span></div><div class="m-seg" role="group" aria-label="Theme">' +
      [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([k, t]) => '<button type="button" data-theme="' + k + '" aria-pressed="' + (theme === k) + '">' + t + "</button>").join("") + "</div>" +
      soundMenu() +
      '<div class="m-h" id="install-help"><span>On your home screen</span></div>' + installHelp() +
      '<div class="m-h"><span>The numbers</span></div><p>Projections, odds, standings and the forecast come from this morning\'s update (' + esc(S.snap.as_of_label) +
      "). Scores and the court come live from ESPN, every 40 seconds while games are on.</p>" +
      '<div class="m-row-btns"><a class="m-btn" href="' + esc(SITE) + '" target="_blank" rel="noopener">Full website ↗</a></div>' +
      '<p class="m-small">Version ' + esc(VERSION) + "</p>";
    const sheet = $("#sheet");
    sheet.hidden = false;
    sheet.dataset.mode = mode || "";
    if (mode === "install") { const h = $("#install-help"); if (h) h.scrollIntoView(); }
    $(".m-sheet-card").focus();
  }

  function closeMenu() {
    const sheet = $("#sheet");
    if (sheet.hidden) return;
    if (S.team === null && !S.watching) { S.watching = true; store.set("team", "none"); rerenderAll(); }   // closed without a team: watching
    if (SND) SND.preview(null);                  // a sound test's tune stops with the menu
    sfx("close");
    sheet.hidden = true;
    $("#menu-btn").focus();
  }

  function applyTheme() {
    const t = store.get("theme", "auto");
    const dark = t === "dark" || (t === "auto" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-tc-mode", dark ? "dark" : "light");
  }

  let toastTimer = 0;
  function toast(msg, action, fn) {
    const el = $("#toast");
    el.innerHTML = "<span>" + esc(msg) + "</span>" + (action ? '<button type="button">' + esc(action) + "</button>" : "");
    el.hidden = false;
    if (action) $("button", el).onclick = () => { el.hidden = true; fn(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, action ? 12000 : 4000);
  }

  // ------------------------------------------------------------------------------------------ tabs and the top bar
  const RENDER = { game: renderGame, scores: renderScores, table: renderTable, heat: renderHeat, shop: renderShop, locker: renderLocker };
  const TAB_ORDER = Object.keys(RENDER);

  function heatSound() {                         // your player's weather, out loud
    const f = S.team === null ? null : (app().heat || []).find((x) => x.team_id === S.team);
    const s = f && { fire: "fire", hot: "embers", rain: "rain", storm: "thunder" }[f.state];
    if (s) sfx(s, { at: 0.12 });
  }

  function show(tab, zap) {
    S.tab = tab;
    $$(".m-tab").forEach((b) => {
      b.setAttribute("aria-selected", String(b.dataset.tab === tab));
      if (zap && b.dataset.tab === tab) { b.classList.remove("m-zap"); void b.offsetWidth; b.classList.add("m-zap"); setTimeout(() => b.classList.remove("m-zap"), 800); }
    });
    $$(".m-panel").forEach((p) => { p.hidden = p.id !== "panel-" + tab; });
    const panel = $("#panel-" + tab);
    if (!panel.childElementCount || S.dirty[tab]) { S.dirty[tab] = false; RENDER[tab](); }
    else if (tab === "game") { const g = gameMatchup(); if (g.a !== null && g.b !== null) loadCourt(g); }
    window.scrollTo(0, 0);
    if (SND) SND.music(tab === "shop" || tab === "locker" ? "shop" : "theme");
    if (tab === "locker") firstVisit();
    if (!zap) return;
    sfx("tab", { i: TAB_ORDER.indexOf(tab) });
    if (tab === "heat") heatSound();
    else if (tab === "shop" && S.fresh && S.fresh.n > 0 && !S.fresh.rang) { S.fresh.rang = true; sfx("coins", { at: 0.15 }); }
  }

  function rerenderAll() {
    for (const t of Object.keys(RENDER)) {
      if (t === S.tab) RENDER[t]();
      else S.dirty[t] = true;
    }
    paintBadge();
  }

  function paintSub() {
    const w = curWeek(), st = weekState(w), el = $("#sub");
    let s;
    if (st === "live") s = "Week " + w.number + " · Day " + (P.daysBetween(w.start, today()) + 1) + " of " + (P.daysBetween(w.start, w.end) + 1);
    else if (st === "upcoming") s = "Week " + w.number + " · tips off " + title(P.dayLabel(w.start));
    else s = "Season over · final standings";
    el.innerHTML = esc(s) + (S.air ? ' · <span class="m-on">● Live</span>' : "") + (S.offline ? " · offline" : "");
  }

  // ------------------------------------------------------------------------------------------ data
  async function loadSnap() {
    const r = await fetch("snapshot.json", { cache: "no-cache" });
    if (!r.ok) throw new Error("the day's numbers answered " + r.status);
    const s = await r.json();
    const changed = !S.snap || S.snap.as_of !== s.as_of;
    S.snap = s;
    S.snapAt = Date.now();
    if (S.team !== null && !s.team_ids.includes(S.team)) S.team = null;
    return changed;
  }

  let busy = false;
  async function tick(force) {                   // every 40 seconds: new points while games are on
    if (busy || !S.snap || (document.hidden && !force)) return;
    busy = true;
    try {
      if (Date.now() - S.snapAt > 30 * MIN) {
        try { if (await loadSnap()) { rerenderAll(); refreshAccount(); } } catch (e) { /* keep today's */ }
      }
      const E = espnInfo();
      if (!E) return;
      const w = curWeek(), live = weekState(w) === "live", now = Date.now();
      S.air = live && P.onAir(gamesToday(), null, now);
      if (live && (force || S.air || !S.scores[w.number] || now - S.scores[w.number].at > 10 * MIN)) {
        try { await refreshScores(w.number, force); S.offline = false; } catch (e) { S.offline = !navigator.onLine; }
        for (const t of ["scores", "heat"]) { if (S.tab === t) RENDER[t](); else S.dirty[t] = true; }
      }
      if (S.tab === "game" && live) { const g = gameMatchup(); if (g.a !== null && g.b !== null && $("#court-slot")) await loadCourt(g); }
    } finally {
      busy = false;
      paintSub();
    }
  }

  async function sync() {
    const b = $("#sync");
    b.classList.add("m-spin");
    try {
      if (await loadSnap()) { rerenderAll(); refreshAccount(); }
      S.offline = false;
    } catch (e) { S.offline = true; toast("No connection: showing what's saved"); }
    await tick(true);
    b.classList.remove("m-spin");
  }

  // ------------------------------------------------------------------------------------------ taps
  function wire() {
    document.addEventListener("click", (e) => {
      const t = e.target.closest("button, a, [data-close]");      // [data-close]: the dimmed area around the menu
      if (!t) return;
      if (t.classList.contains("m-tab")) { show(t.dataset.tab, true); return; }
      if (t.id === "menu-btn") { openMenu(); return; }
      if (t.id === "sync") { sfx("tap"); sync(); return; }
      if (t.id === "acct-btn") { goAccount(); return; }
      if (t.dataset.login) { S.login = { step: "code", team: +t.dataset.login, name: name(+t.dataset.login) }; renderAcct(); sfx("tap"); const i = $("#code-in"); if (i) i.focus(); return; }
      if (t.dataset.newcode) { newCode(+t.dataset.newcode); return; }
      if (t.dataset.auth) { S.auth = { mode: t.dataset.auth }; renderAcct(); sfx("tap"); const i = $("#au-user") || $("#au-code"); if (i) i.focus(); return; }
      if (t.id === "snd" && SND) { SND.set("on", !SND.prefs().on); paintSound(); toast(SND.prefs().on ? "Sound on" : "Sound off"); return; }
      if (t.dataset.snd && SND) { SND.set("on", t.dataset.snd === "1"); paintSound(); return; }
      if (t.dataset.music && SND) {
        const on = t.dataset.music === "1";
        if (on && !SND.prefs().on) SND.set("on", true);       // music on means sound on
        SND.set("music", on);
        paintSound();
        return;
      }
      if (t.dataset.stest && SND) { S.stest = (S.stest + +t.dataset.stest + SND.tests.length) % SND.tests.length; SND.preview(null); paintTest(false); sfx("tick", { up: +t.dataset.stest > 0 }); return; }
      if (t.hasAttribute("data-close")) { closeMenu(); return; }
      if (t.dataset.menu) { openMenu(t.dataset.menu); return; }
      if (t.dataset.team) {
        S.watching = t.dataset.team === "none";
        S.team = S.watching ? null : +t.dataset.team;
        S.watch = null;
        S.tryOn = null;
        S.confirm = null;
        store.set("team", S.watching ? "none" : S.team);
        sfx(S.watching ? "cheer" : "whistle", S.watching ? { v: 0.6, d: 0.9 } : undefined);    // tip-off (or a seat in the stands)
        $$(".m-team").forEach((x) => x.setAttribute("aria-pressed", String(x === t)));
        if ($("#sheet").dataset.mode === "pick") closeMenu();
        rerenderAll();
        return;
      }
      if (t.dataset.theme) {
        store.set("theme", t.dataset.theme);
        sfx("tap");
        $$("[data-theme]").forEach((x) => x.setAttribute("aria-pressed", String(x === t)));
        applyTheme();
        return;
      }
      if (t.dataset.week) { sfx("tick", { up: +t.dataset.week > (S.week || curWeek().number) }); S.week = +t.dataset.week; renderScores(); return; }
      if (t.dataset.cat) { sfx("tick"); S.cat = t.dataset.cat; S.tryOn = null; S.confirm = null; renderShop(); return; }
      if (t.dataset.item) { tapItem(t.dataset.item); return; }
      if (t.dataset.off) { takeOff(t.dataset.off); return; }
      if (t.dataset.dxcat) {
        const d = S.dx;
        if (d && d.cat !== t.dataset.dxcat) { Object.assign(d, { cat: t.dataset.dxcat, tryOn: null, confirm: null, slots: false, sure: null }); sfx("whoosh"); paintDress(true); }
        return;
      }
      if (t.dataset.dxopt !== undefined) { dxPick(t.dataset.dxopt); return; }
      if (t.dataset.dxnum) { dxNum(+t.dataset.dxnum); return; }
      if (t.dataset.dxslot) { dxSlot(+t.dataset.dxslot, false); return; }
      if (t.dataset.dxclear) { dxSlot(+t.dataset.dxclear, true); return; }
      if (t.dataset.fit) { wearFit(+t.dataset.fit); return; }
      if (t.dataset.recap) { const [wk, tm] = t.dataset.recap.split(",").map(Number); openRecap(wk, tm); return; }
      if (t.dataset.trade) { openTrade(t.dataset.trade); return; }
      if (t.dataset.replay) { replayTrade(t); return; }
      if (t.dataset.table) { sfx("tap"); S.table = t.dataset.table; renderTable(); return; }
      if (t.dataset.watch) {
        const [a, b] = t.dataset.watch.split(",").map(Number);
        sfx("whistle");
        S.watch = a === S.team || b === S.team ? null : { week: curWeek().number, a, b };
        S.dirty.game = true;
        show("game", true);
        return;
      }
      const act = t.dataset.act;
      if (act === "buy") buy(t);
      else if (act === "skip-show") skipShow();
      else if (act === "close-show") closeShow();
      else if (act === "to-shop") { closeShow(); closeAcct(); show("shop", true); }
      else if (act === "to-shop2") { closeAcct(); show("shop", true); }
      else if (act === "signin" || act === "account") { if (!$("#sheet").hidden) closeMenu(); goAccount(); }
      else if (act === "dress" || act === "create") {
        if (S.tab !== "locker" && API && !(S.acct && S.acct.linked)) { goAccount(); return; }
        if (S.tab !== "locker") show("locker", true);
        openDress(act);
      }
      else if (act === "to-dress") { closeShow(); closeAcct(); show("locker", true); openDress("dress", t.dataset.cat); }
      else if (act === "dress-done") closeDress();
      else if (act === "dress-ready") dxReady();
      else if (act === "dress-undo") dxUndo();
      else if (act === "dress-dice") dxDice();
      else if (act === "dress-buy") dxBuy(t);
      else if (act === "dress-save") {
        if (!S.dx) openDress("dress");
        if (S.dx) { Object.assign(S.dx, { slots: !S.dx.slots, sure: null, tryOn: null, confirm: null }); sfx("tap"); paintDress(); }
      }
      else if (act === "dress-save-x" && S.dx) { Object.assign(S.dx, { slots: false, sure: null }); sfx("tap"); paintDress(); }
      else if (act === "dx-up" || act === "dx-down") { const l = $("#dx-list"); if (l) l.scrollBy({ top: (act === "dx-up" ? -0.8 : 0.8) * l.clientHeight, behavior: calm() ? "auto" : "smooth" }); sfx("tick", { up: act === "dx-up" }); }
      else if (act === "hop") { hop(); sfx("boing"); }
      else if (act === "fits" || act === "trophies") {
        const h = $(act === "fits" ? "#locker-fits" : "#locker-achs");
        sfx("tap");
        if (h) h.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
      }
      else if (act === "acct-close") closeAcct();
      else if (act === "login-check") linkCheck(false);
      else if (act === "login-espn" && S.login) linkStart(S.login.team);
      else if (act === "code-share") shareCode(false);
      else if (act === "code-copy") shareCode(true);
      else if (act === "login-restart") { clearTimeout(S.loginTimer); S.login = null; renderAcct(); sfx("tap"); }
      else if (act === "login-copy" && S.login && S.login.code) {
        const c = S.login.code;
        (navigator.clipboard ? navigator.clipboard.writeText(c) : Promise.reject()).then(() => toast("Copied " + c), () => toast("Your code is " + c));
      }
      else if (act === "tag-edit") { S.editTag = true; repaintAcct(); const i = $("#tag-in"); if (i) { i.focus(); i.select(); } }
      else if (act === "signout") { signedOut(); S.login = null; S.auth = null; repaintAcct(); toast("Signed out on this phone"); }
      else if (act === "signout-all") {
        api("/api/signout-all", {}).then(() => { signedOut(); repaintAcct(); toast("Signed out everywhere"); }).catch((e) => toast(e.message));
      }
      else if (act === "mine") { sfx("tap"); S.watch = null; renderGame(); }
      else if (act === "stest" && SND) {
        if (!SND.prefs().on) { toast("The sound is off: switch it on above"); return; }
        paintTest(SND.test(S.stest));
      }
      else if (act === "no-tip") { store.set("noInstallTip", true); const b = t.closest(".m-banner"); if (b) b.remove(); }
      else if (act === "install" && S.install) { S.install.prompt(); S.install = null; }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !closeShow() && !closeDress() && !closeAcct()) closeMenu(); });
    document.addEventListener("submit", (e) => {
      if (e.target.dataset.form === "tag") { e.preventDefault(); saveTag(); }
      if (e.target.dataset.form === "code") { e.preventDefault(); linkWithCode(); }
      if (e.target.dataset.form === "signin") { e.preventDefault(); doSignin(); }
      if (e.target.dataset.form === "signup") { e.preventDefault(); doSignup(); }
      if (e.target.dataset.form === "reset1") { e.preventDefault(); doReset(1); }
      if (e.target.dataset.form === "reset2") { e.preventDefault(); doReset(2); }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
    window.addEventListener("online", () => { S.offline = false; tick(true); });
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.install = e; });
    if (window.matchMedia) {
      const mq = matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", applyTheme);
    }
  }

  function worker() {
    if (!("serviceWorker" in navigator)) return;
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("sw.js").catch(() => { /* works without it, just not offline */ });
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (had) toast("A new version is ready", "Reload", () => location.reload());
    });
  }

  async function start() {
    applyTheme();
    wire();
    worker();
    try {
      await loadSnap();
    } catch (e) {
      $("#boot").innerHTML = '<p class="tc-pixel">Couldn\'t load the league</p><p>' + esc(e.message) + '</p><button class="m-btn" type="button" onclick="location.reload()">Try again</button>';
      return;
    }
    $("#boot").remove();
    paintSound();
    paintAcct();
    pruneDays(curWeek().number);
    paintSub();
    show("game");
    paintBadge();
    if (S.team === null && !S.watching && !store.get("session", null)) openMenu("pick");
    refreshAccount();
    tick(true);
    setInterval(tick, P.POLL_S * 1000);
  }

  start();
})();
