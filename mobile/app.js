/* The phone app (tradecalc/mobile.py builds it; see docs/design.md, "The phone app").

   Seven tabs over one day's snapshot (snapshot.json: the Discord bot's numbers, rebuilt every morning) and
   ESPN's live scores, read straight from the phone:
     Game    your matchup as the live court (court.js, the website's court) and its projected final
     Team    rosters, lineups, every player, pickups, waivers and trades (team.js, a file of its own)
     Scores  the season three ways: a week's matchups (live, final or ahead, and the week's trades), one person's every
             week with the odds of each, and everyone's odds in one grid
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
  const ESPN = __ESPN__;                         // where ESPN's public league data is read from
  const VERSION = document.documentElement.getAttribute("data-v") || "dev";
  const MIN = 60e3;
  const ESPN_URL = ESPN + "/apis/v3/games/fba/seasons/";
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const TONE = { fire: "tc-hot-t", hot: "tc-hot-t", rain: "tc-cold-t", storm: "tc-cold-t" };
  const MY_TZ = (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone || "America/New_York";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const soft = (s) => esc(s).replace(/([a-z])([A-Z])/g, "$1<wbr>$2");      // a name in a narrow place: "ParshyNextDoor" breaks between its words
  const store = {
    get(k, d) { try { const v = localStorage.getItem("tc." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("tc." + k, JSON.stringify(v)); } catch (e) { /* full or private: fine */ } },
  };

  const S = {
    snap: null, snapAt: 0, team: store.get("team", null) === "none" ? null : store.get("team", null), watching: store.get("team", null) === "none",
    tab: "game", watch: null, week: null, sview: "week", who: null, sc: { html: {}, at: "" }, gridX: null,
    table: "standings", scores: {}, lineups: {}, match: null, courts: {}, gameGen: 0, dirty: {}, air: false, offline: false, install: null,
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
  const rankOf = (t) => (S.snap.standings.find((r) => r.team_id === t) || {}).rank || null;
  const people = () => S.snap.standings.map((r) => r.team_id).sort((a, b) => (b === S.team ? 1 : 0) - (a === S.team ? 1 : 0));   // you, then the standings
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
  function weekPairs(n) {                        // a week's matchups as they're listed: your own first, with you on the left
    const mine = (x) => (x[0] === S.team ? 1 : 0);
    return pairsOf(n).filter((x) => x[0] != null && x[1] != null).map(([a, b]) => (b === S.team ? [b, a] : [a, b])).sort((x, y) => mine(y) - mine(x));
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
    el.innerHTML = installBanner() + watch + '<div id="tm-alert"></div>' + (g.mine ? tradeAlert() + recapBanner() : "") +
      '<div id="court-slot"><div class="tc-card m-empty">Warming up the court…</div></div>' +
      shareRow("score", g.mine ? "Share your score" : "Share this game") + projectionCard(g) + (g.mine ? seasonCard(g) : "");
    TEAM.alert();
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
    S.court = { n: g.w.number, a: g.a, b: g.b, score: feed.score.slice() };   // what Share the score says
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

  const meter = (p, what) => (p === null ? "" : '<div class="tc-meter-labels" aria-hidden="true"><span>' + pct(p) + "</span>" + (what ? "<span>" + what + "</span>" : "") +
    "<span>" + pct(1 - p) + '</span></div><div class="tc-meter" style="--p:' + (p * 100).toFixed(1) + '" aria-hidden="true"><i class="tc-a"></i><i class="tc-b"></i></div>');

  function projectionCard(g) {                   // livecourt.projection: each side's projected final and the odds
    const n = g.w.number, a = projOf(n, g.a), b = projOf(n, g.b);
    if (!a || !b || weekState(g.w) === "final") return "";
    const p = pWin(n, g.a, g.b), day0 = today(), from = day0 > g.w.start ? day0 : g.w.start;
    const left = from <= g.w.end ? P.daysBetween(from, g.w.end) + 1 : 0;
    const [flag, tone] = banner(p, g.mine ? null : [name(g.a), name(g.b)]);
    const tags = [[g.mine ? "You" : "", recOf(g.a)].filter(Boolean).join(" · "), recOf(g.b)];
    const side = (i, t) => '<div class="tc-pj-' + "ab"[i] + " tc-f" + (i + 1) + '"><div class="tc-pj-name">' + esc(name(t)) + '</div><div class="tc-sub">' + esc(tags[i]) + "</div></div>";
    const pts = (i, x) => '<div class="tc-pj-' + "xy"[i] + ' tc-pj-pts">' + n0(x.mean) + '<span class="tc-unit">± ' + n0(x.sd) + "</span></div>";
    const label = "Projected final: " + name(g.a) + " " + n0(a.mean) + ", " + name(g.b) + " " + n0(b.mean) + (p === null ? "" : "; " + name(g.a) + " " + pct(p) + " to win");
    return '<div class="tc-card tc-pj" role="group" aria-label="' + esc(label) + '"><div class="tc-head"><span>Projected final</span><span>' +
      (left ? left + " day" + (left > 1 ? "s" : "") + " to play" : "") + '</span></div><div class="tc-pj-row">' + side(0, g.a) + pts(0, a) + pts(1, b) + side(1, g.b) +
      "</div>" + meter(p) + (flag ? '<div class="tc-banner tc-' + tone + '">' + esc(flag) + "</div>" : "") + "</div>" +
      '<p class="m-asof">Projection from ' + esc(S.snap.as_of_label) + ". The court above is live.</p>";
  }

  function seasonCard(g) {                       // the weeks still to play, with your chance in each
    const rows = P.season(S.snap, S.team).filter((x) => x.n > g.w.number && x.opp !== null && !x.res).map((x) => seasonRow(S.team, x)).join("");
    return rows ? '<div class="m-h"><span>The rest of your season</span><b>Win chance</b></div><ol class="m-sched">' + rows + "</ol>" +
      '<div class="m-row-btns m-share-row"><button class="m-btn" type="button" data-sview="all">Everyone\'s odds ►</button></div>' : "";
  }

  // ------------------------------------------------------------------------------------------ Scores
  // The season three ways: a week's matchups, one person's every week, and everyone's odds in one grid. The strip of weeks
  // (or people) stays under the top bar, so the next one is always a tap away. Only what changed is drawn again: a live
  // score coming in leaves the strip, and how far you've scrolled it, alone.
  const SVIEWS = [["week", "By week"], ["person", "By person"], ["all", "Everyone"]];
  const weekNow = () => (weekNo(S.week) ? S.week : curWeek().number);
  const whoNow = () => (S.snap.team_ids.includes(S.who) ? S.who : people()[0]);

  function renderScores() {
    const el = $("#panel-scores"), v = S.sview, on = v === "week" ? weekNow() : v === "person" ? whoNow() : 0, at = v + on, grid = $("#sc-grid");
    if (!$("#sc-body")) {
      S.sc = { html: {}, at: "" };
      el.innerHTML = '<div class="m-seg" role="group" aria-label="Scores and odds">' + SVIEWS.map(([k, t]) => '<button type="button" data-sview="' + k + '">' + t + "</button>").join("") +
        '</div><div class="m-strip" id="sc-strip" role="group"></div><div id="sc-body"></div>';
    }
    if (grid) S.gridX = grid.scrollLeft;
    const same = S.sc.at === at, put = (id, html) => { if (S.sc.html[id] === html) return false; S.sc.html[id] = html; $(id).innerHTML = html; return true; };
    S.sc.at = at;
    $$(".m-seg button", el).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sview === v)));
    const strip = $("#sc-strip"), fresh = put("#sc-strip", v === "week" ? weekStrip() : v === "person" ? whoStrip() : "");
    strip.hidden = v === "all";
    strip.setAttribute("aria-label", v === "week" ? "Pick a week" : "Pick a person");
    $$("button", strip).forEach((b) => {         // the one you're on: lit, and in the middle
      const lit = +(b.dataset.week || b.dataset.who) === on;
      b.setAttribute("aria-pressed", String(lit));
      if (lit && (fresh || !same)) strip.scrollTo({ left: b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2, behavior: fresh || calm() ? "auto" : "smooth" });
    });
    const body = $("#sc-body"), held = document.activeElement, key = held && body.contains(held) ? held.dataset.match : "";
    body.classList.toggle("m-still", same);      // new points in the same week: the cards don't make their entrance again
    if (put("#sc-body", v === "week" ? weekView(on) : v === "person" ? personView(on) : gridView())) {
      const back = key && $('[data-match="' + key + '"]', body), g = $("#sc-grid");
      if (back) back.focus({ preventScroll: true });
      if (g) g.scrollLeft = S.gridX === null ? $$("thead th", g)[S.snap.weeks.indexOf(curWeek()) + 1].offsetLeft - $("th", g).offsetWidth - 1 : S.gridX;   // this week first, beside the names (the 2 px gap between boxes, less the 1 under the frame)
    }
    if (v === "week" && espnInfo() && !S.scores[on] && weekState(weekNo(on)) === "final" && !(S.snap.results[String(on)] || []).length) {
      refreshScores(on).then(() => { if (S.sc.at === at) renderScores(); }).catch(() => { /* the morning update has it */ });   // over, but not in the snapshot yet
    }
  }

  function goScores(to) {                        // the Scores tab on a week, a person or everyone, from wherever you are
    Object.assign(S, to);
    if (S.tab !== "scores") { S.dirty.scores = true; show("scores", true); return; }
    renderScores();
    const past = $("#panel-scores .m-seg").getBoundingClientRect().bottom + 14 - $(".m-top").offsetHeight;
    if (past < 0) window.scrollBy(0, past);      // scrolled down the last one: the new one starts at its top, just under the strip
  }

  const starts = (w) => (weekState(w) === "live" ? "Now" : md(w.start));
  const weekStrip = () => S.snap.weeks.map((w) => '<button type="button" data-week="' + w.number + '" class="m-sp' + (weekState(w) === "final" ? " m-sp-old" : "") +
    '" aria-label="Week ' + w.number + ", " + esc(span(w)) + '">Wk ' + w.number + "<small>" + starts(w) + "</small></button>").join("");
  const whoStrip = () => people().map((t) => '<button type="button" data-who="' + t + '" class="m-sp m-sp-who">' + face(t) + "<span>" + soft(name(t)) + "</span></button>").join("");

  // ---- by week
  function weekView(n) {
    const w = weekNo(n), state = weekState(w), rows = weekPairs(n).map(([a, b], i) => matchupRow(n, w, state, a, b, i)).join("");
    const when = state === "final" ? "Final" : state === "upcoming" ? "Win chance" :
      (S.air ? '<span class="tc-live">● Live</span> · ' : "") + "Day " + (P.daysBetween(w.start, today()) + 1) + " of " + (P.daysBetween(w.start, w.end) + 1);
    const note = state === "live" ? "Scores are live from ESPN" + (S.scores[n] ? " (" + new Date(S.scores[n].at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + ")" : "") +
      "; win chances are from this morning's projection." : state === "upcoming" ? "Each team's chance to win and the points it's projected for, from this morning's update. Tap a matchup to see the players." : "";
    return '<div class="m-h"><span>Week ' + n + " · " + esc(span(w)) + "</span><b>" + when + "</b></div>" + (rows ? '<ul class="m-list">' + rows + "</ul>" +
      shareRow("week:" + n, "Share week " + n + (state === "upcoming" ? "'s odds" : "'s scores")) : '<p class="m-empty">No games this week.</p>') +
      (note ? '<p class="m-note">' + esc(note) + "</p>" : "") + tradesCard(n);
  }

  function matchupRow(n, w, state, a, b, i) {
    const me = a === S.team || b === S.team, r = state === "final" ? resultOf(n, a, b) : null;
    let p = pWin(n, a, b), pts = [null, null], big = null, small = ["", ""], won = [false, false], foot = "", chip = "";
    if (r) {
      const flip = r.home !== a;
      pts = flip ? [r.away_total, r.home_total] : [r.home_total, r.away_total];
      const pre = flip ? [r.p_away, r.p_home] : [r.p_home, r.p_away];
      won = [r.winner === (flip ? "AWAY" : "HOME"), r.winner === (flip ? "HOME" : "AWAY")];
      p = typeof pre[0] === "number" ? pre[0] : null;
      const w0 = won[0] ? 0 : won[1] ? 1 : -1;
      if (w0 >= 0 && typeof pre[w0] === "number" && pre[w0] < 0.45) foot = '<span class="m-upset">Upset · ' + esc(name(w0 ? b : a)) + " had " + pct(pre[w0]) + "</span>";
      else if (w0 < 0) foot = "<span>Tie</span>";
      if (recapOf(n, a)) chip = '<button class="m-chip m-rc-chip" type="button" data-recap="' + n + "," + a + '">Recap ►</button>';
    } else if (state === "upcoming") {           // the odds are the story, with the points they come from under them
      pts = [a, b].map((t) => { const x = projOf(n, t); return x ? x.mean : null; });
      big = [pct(p), pct(p === null ? null : 1 - p)];
      small = pts.map((x) => (x === null ? "" : "proj " + n0(x)));
    } else {
      pts = [soFar(n, a), soFar(n, b)];
      small = [a, b].map((t) => { const x = projOf(n, t); return x && state === "live" ? "proj " + n0(x.mean) : ""; });
      foot = me && !S.watch && state === "live" ? "<span>Your game</span>" : "";
      if (state === "live") chip = '<button class="m-chip m-rc-chip" type="button" data-watch="' + a + "," + b + '">Watch ►</button>';
    }
    const side = (t, k) => '<div class="m-side tc-f' + (k + 1) + (r ? (won[k] ? " m-won" : won[1 - k] ? " m-lost" : "") : "") + '">' + face(t) +
      '<span class="m-nm">' + esc(name(t)) + (won[k] ? '<span class="m-win">W</span>' : "") + "<small>" + esc(recOf(t)) + "</small></span>" +
      '<span class="m-pt">' + (big ? big[k] : pts[k] === null ? "–" : n0(pts[k])) + (small[k] ? "<small>" + esc(small[k]) + "</small>" : "") + "</span></div>";
    const label = name(a) + " " + (pts[0] === null ? "" : n0(pts[0])) + ", " + name(b) + " " + (pts[1] === null ? "" : n0(pts[1])) + (big ? " projected" : "") +
      (p === null ? "" : "; " + name(a) + " " + pct(p) + (r ? " before the week" : " to win"));
    return '<li class="m-mu' + (me ? " tc-me" : "") + '" style="--i:' + i + '"><button class="m-mu-tap" type="button" data-match="' + [n, a, b] + '" aria-label="' + esc(label) +
      '. See both teams\' players" aria-haspopup="dialog"></button>' + side(a, 0) + side(b, 1) +
      (big ? '<div class="m-mu-odds">' + meter(p) + '<span class="m-go" aria-hidden="true">►</span></div>' : meter(p, state === "live" ? "Win chance" : r ? "Before the week" : "Last odds") +
      '<div class="m-mu-foot">' + (foot || "<span></span>") + '<span class="m-go">Players ►</span>' + chip + "</div>") + "</li>";
  }

  // ---- by person: every week of one team's season, the ones still to play first
  function oddsBox(x, unit) {                    // a week's odds, in a box as red as a loss or as teal as a win is likely; once it's played, how it went too
    const p = x.p, k = p === null ? 0 : Math.max(0, Math.abs(p - 0.5) - 0.05) / 0.45, num = p === null ? "–" : pct(p).replace("%", unit);
    if (x.res) return ['class="m-od m-od-done"', '<b><i class="m-od-' + x.res.toLowerCase() + '">' + x.res + "</i>" + num + "</b>"];
    return ['class="m-od' + (k ? (p > 0.5 ? " m-od-up" : " m-od-dn") : "") + '" style="--k:' + k.toFixed(2) + '"', "<b>" + num + "</b>"];
  }

  function seasonRow(t, x) {
    const w = weekNo(x.n), state = weekState(w), [box, num] = oddsBox(x, "%");
    const sub = x.res ? { W: "Won ", L: "Lost ", T: "Tied " }[x.res] + n0(x.pts[0]) + "–" + n0(x.pts[1]) :
      state === "upcoming" ? recOf(x.opp) + " · #" + rankOf(x.opp) : n0(soFar(x.n, t)) + "–" + n0(soFar(x.n, x.opp)) + (state === "live" ? " so far" : " · final soon");
    return '<li><button class="m-sea" type="button" data-match="' + [x.n, t, x.opp] + '" data-walk="' + t + '" aria-haspopup="dialog"><span class="m-wk">Wk ' + x.n + "<small>" +
      (state === "live" ? '<i class="m-on">Now</i>' : md(w.start)) + "</small></span>" + face(x.opp) + '<span class="m-vs">vs ' + esc(name(x.opp)) + "<small>" + esc(sub) + "</small></span><span " + box + ">" + num + "</span></button></li>";
  }

  function personView(t) {
    const all = P.season(S.snap, t).filter((x) => x.opp !== null), ahead = all.filter((x) => !x.res), done = all.filter((x) => x.res).reverse();
    const fc = (S.snap.forecast || []).find((r) => r.team_id === t), fav = ahead.filter((x) => x.p > 0.5).length;
    const list = (h, b, xs) => (xs.length ? '<div class="m-h"><span>' + h + "</span><b>" + b + '</b></div><ol class="m-sched">' + xs.map((x) => seasonRow(t, x)).join("") + "</ol>" : "");
    return '<div class="m-who' + (t === S.team ? " tc-me" : "") + '"><span class="m-who-me">' + player(t, "happy") + "</span><div><b>" + esc(name(t)) + "</b><p>#" + rankOf(t) + " · " + esc(recOf(t)) +
      (fc ? " · " + fmt1(fc.exp_wins) + " wins projected" : "") + "</p>" + (ahead.length ? "<p>" + (ahead.length > 1 ? "Favored in " + fav + " of the " + ahead.length + " weeks left" : (fav ? "Favored" : "Not favored") + " in the last week") + "</p>" : "") + "</div></div>" +
      list("Still to play", "Win chance", ahead) + list("Played", t === S.team ? "Chance you had" : "Chance they had", done) + '<p class="m-legend">From this morning\'s update. Tap a week to see both teams\' players.</p>';
  }

  // ---- everyone: a row a person, a column a week
  function gridView() {
    const brief = P.briefs(S.snap.teams);
    const head = S.snap.weeks.map((w) => '<th scope="col"' + (weekState(w) === "live" ? ' class="m-og-now"' : "") + '><button type="button" data-week="' + w.number + '" aria-label="Week ' + w.number + ", " + esc(span(w)) +
      ': its matchups">' + w.number + "<small>" + starts(w) + "</small></button></th>").join("");
    const cell = (t, x) => {
      if (x.opp === null) return "<td></td>";
      const [box, num] = oddsBox(x, ""), had = x.p === null ? "" : pct(x.p);
      return '<td><button type="button" ' + box + ' data-match="' + [x.n, t, x.opp] + '" data-walk="' + t + '" aria-haspopup="dialog" aria-label="' + esc("Week " + x.n + ": " + name(t) + " " +
        (x.res ? { W: "beat ", L: "lost to ", T: "tied " }[x.res] + name(x.opp) + (had ? ", had " + had : "") : had + " to beat " + name(x.opp))) + '">' + num + "<small>" + esc(brief[x.opp]) + "</small></button></td>";
    };
    const rows = people().map((t) => "<tr" + (t === S.team ? ' class="tc-me"' : "") + '><th scope="row"><button type="button" data-who="' + t + '" aria-label="' + esc(name(t)) + ': every week">' + soft(name(t)) +
      "</button></th>" + P.season(S.snap, t).map((x) => cell(t, x)).join("") + "</tr>").join("");
    const key = [0.02, 0.25, 0.5, 0.75, 0.98].map((p) => "<i " + oddsBox({ p, res: "" }, "")[0] + "></i>").join("");
    return '<div class="m-h"><span>Win chance, every week</span><b>◄ Swipe ►</b></div><div class="m-og" id="sc-grid" tabindex="-1"><table aria-label="Everyone\'s win chance, week by week"><thead><tr><th scope="col">Win %</th>' + head +
      "</tr></thead><tbody>" + rows + '</tbody></table></div><div class="m-od-key" aria-hidden="true"><span>Likely loss</span>' + key + "<span>Likely win</span></div>" +
      '<p class="m-legend">Each box is the team\'s chance to win that week, over who it plays. <b>W</b> and <b>L</b>: already played, with the chance the team had. ' +
      "Tap a box for both teams' players, a name for that person's season, or a week for its matchups.</p>";
  }

  // ---- a matchup, opened: both teams' players side by side, straight from ESPN. A week that's on has three views: everyone by
  // points this week, today's lineups slot by slot, and season averages. A finished week has its points, one to come the averages.
  const VIEWS = { live: [["week", "This week"], ["today", "Today"], ["season", "Season avg"]], final: [["week", "Points"]], upcoming: [["season", "Season avg"]] };
  const GROUPS = { start: "Starting", bench: "Bench", ir: "Injured reserve" };

  function openMatch(key, who, last) {           // key: "week,left,right"; who: the person whose weeks ◄ ► go through (none: the week's games); last: the matchup it came from
    const [n, a, b] = key.split(",").map(Number), state = weekState(weekNo(n)), el = $("#match");
    const pick = last ? last.pick : "", view = VIEWS[state].some(([k]) => k === pick) ? pick :      // the view you picked, while you step through
      state === "live" && !soFar(n, a) && !soFar(n, b) ? "season" : VIEWS[state][0][0];      // (no points yet: the averages say more)
    S.match = { key, first: last ? last.first : key, n, a, b, who: who || null, state, view, pick, points: null, season: null, err: "", html: {} };
    $("#match-title").textContent = "Week " + n + " · Head to head";
    el.hidden = false;
    document.documentElement.classList.add("m-lock");
    $("#match-body").innerHTML = '<div class="m-show-body m-mt"><div id="mt-head"></div><div id="mt-odds"></div><div id="mt-players"></div></div>';
    paintMatch();
    $(".m-show-card", el).scrollTop = 0;
    if (!last) { $(".m-show-card", el).focus(); sfx("open"); }
    loadMatch();
  }

  function walk(M) {                             // the matchups ◄ ► step through, in order, and where this one is
    const keys = (M.who === null ? weekPairs(M.n).map(([a, b]) => [M.n, a, b]) : P.season(S.snap, M.who).filter((x) => x.opp !== null).map((x) => [x.n, M.who, x.opp])).map(String);
    return { keys, i: keys.indexOf(M.key) };
  }

  function stepMatch(by) {
    const M = S.match, { keys, i } = walk(M), key = keys[i + by];
    if (i < 0 || !key) return;
    sfx("tick", { up: by > 0 });
    openMatch(key, M.who, M);
    ($('#match-body [data-mstep="' + by + '"]:not(:disabled)') || $("#match .m-show-card")).focus({ preventScroll: true });
  }

  function closeMatch(quiet) {
    const el = $("#match");
    if (el.hidden) return false;
    const { key, first } = S.match, at = (k) => $("#panel-" + S.tab + ' [data-match="' + k + '"]'), from = at(key) || at(first);
    el.hidden = true;
    S.match = null;
    $("#match-body").innerHTML = "";
    unlock();
    if (from) { from.focus({ preventScroll: true }); if (key !== first) from.scrollIntoView({ block: "nearest", inline: "nearest" }); }   // back where you got to
    if (!quiet) sfx("close");
    return true;
  }

  async function matchData(M, season, force) {   // from ESPN, kept a while: switching views or opening it again is instant
    const E = espnInfo(), key = [season ? "avg" : "pts", M.n, M.a, M.b].join(":"), hit = S.lineups[key];
    const keep = season ? 10 * MIN : M.state === "final" ? Infinity : 30e3;
    if (hit && !force && Date.now() - hit.at < keep) return hit.data;
    const sp = Math.max(1, P.spOf(M.state === "final" ? weekNo(M.n).end : today(), E.first_day));
    const data = season ? P.parseRosters(await espn("view=mRoster&rosterForTeamId=" + M.a + "&rosterForTeamId=" + M.b + "&scoringPeriodId=" + sp, {}), E.season) :
      P.parseMatchup(await espn("view=mMatchupScore&view=mScoreboard&scoringPeriodId=" + sp,
                                { schedule: { filterMatchupPeriodIds: { value: [M.n] }, filterTeamIds: { value: [M.a] } } }), sp);
    if (!data[M.a] || !data[M.b]) throw new Error("ESPN didn't send both teams");
    S.lineups[key] = { at: Date.now(), data };
    return data;
  }

  async function loadMatch(force) {
    const M = S.match, kind = M && M.view === "season" ? "season" : "points";
    if (!M) return;
    if (!espnInfo()) M.err = "The players arrive with the next morning update.";
    else {
      try { M[kind] = await matchData(M, kind === "season", force); M.err = ""; }
      catch (e) { M.err = navigator.onLine ? "ESPN didn't answer. Try again in a moment." : "You're offline, and the players come straight from ESPN."; }
    }
    if (S.match === M) paintMatch();
  }

  function paintMatch() {                        // only the parts that changed are drawn again (so the odds bar fills up once)
    const M = S.match;
    if (!M) return;
    const d = M.view === "season" ? M.season : M.points, m = scoreInfo(M.n, M.a, M.b), on = document.activeElement, at = on && on.dataset ? on.dataset : {};
    const held = at.mview ? '[data-mview="' + at.mview + '"]' : at.mstep ? '[data-mstep="' + at.mstep + '"]' : "";
    const put = (id, html) => { if (M.html[id] !== html) { M.html[id] = html; $(id).innerHTML = html; } };
    const seg = VIEWS[M.state].length < 2 ? "" : '<div class="m-seg" role="group" aria-label="What to compare">' + VIEWS[M.state].map(([k, t]) =>
      '<button type="button" data-mview="' + k + '" aria-pressed="' + (M.view === k) + '">' + t + "</button>").join("") + "</div>";
    const left = M.state === "live" && M.points ? [M.a, M.b].map((t) => stillToPlay(M.points[t].players)) : [0, 0];
    put("#mt-head", matchHead(M, m));
    put("#mt-odds", meter(m.p, { final: "Before the week", live: "This morning's odds", upcoming: "Win chance" }[M.state]));
    put("#mt-players", (left[0] || left[1] ? '<p class="m-mt-left"><b>' + left[0] + "</b><span>starters still to play today</span><b>" + left[1] + "</b></p>" : "") +
      seg + (d ? matchPlayers(M, d) :
      '<div class="m-empty"><p>' + (M.err ? esc(M.err) : "Reading both teams from ESPN…") + "</p>" + (M.err ? '<button class="m-btn" type="button" data-act="match-again">Try again</button>' : "") + "</div>") +
      (M.state === "live" ? '<div class="m-row-btns m-share-row"><button class="m-btn m-btn-hi" type="button" data-watch="' + M.a + "," + M.b + '">Watch ' + (M.a === S.team ? "your" : "this") + " game ►</button></div>" :
        M.state === "final" && recapOf(M.n, M.a) ? '<div class="m-row-btns m-share-row"><button class="m-btn m-btn-hi" type="button" data-recap="' + M.n + "," + M.a + '">Watch the recap ►</button></div>' : ""));
    if (held) { const b = $("#match-body " + held); if (b && b !== document.activeElement) b.focus({ preventScroll: true }); }
  }

  function matchHead(M, m) {                     // the two teams and the score
    const d = M.points, final = M.state === "final";
    if (d) m.pts = [d[M.a].total, d[M.b].total];  // ESPN's own count, as fresh as the players under it
    const side = (t, k) => '<div class="m-mt-side tc-f' + (k + 1) + (final && m.won[1 - k] ? " m-lost" : "") + '"><span class="m-mt-me">' +
      player(t, final ? (m.won[k] ? "grin" : m.won[1 - k] ? "sad" : "ready") : "ready") + "</span><b>" + esc(name(t)) + "</b><small>" + esc(recOf(t)) + "</small>" +
      '<span class="m-mt-pts">' + (m.pts[k] === null ? "–" : (m.proj ? "~" : "") + n0(m.pts[k])) + (m.won[k] ? '<span class="m-win">W</span>' : "") + "</span></div>";
    const { keys, i } = walk(M), step = (by) => {
      const k = i < 0 ? "" : keys[i + by], wk = k && M.who !== null ? "Wk " + k.split(",")[0] : "";
      return '<button class="m-chip" type="button" data-mstep="' + by + '" aria-label="' + (by < 0 ? "Previous " : "Next ") + (M.who === null ? "game" : "week") + '"' + (k ? "" : " disabled") + ">" + (by < 0 ? "◄ " + wk : wk + " ►") + "</button>";
    };
    return '<div class="m-mt-top">' + step(-1) + '<p class="m-mt-when">' + (m.proj ? "Projected" : M.state === "live" && S.air ? '<span class="tc-live">● Live</span> · ' + esc(m.when.replace(/ of .*/, "")) : esc(m.when)) +
      "<small>" + (M.who === null && i >= 0 ? "Game " + (i + 1) + " of " + keys.length : esc(span(weekNo(M.n)))) + "</small></p>" + step(1) + "</div>" +
      '<div class="m-mt-head">' + side(M.a, 0) + '<span class="m-mt-vs" aria-hidden="true">VS</span>' + side(M.b, 1) + "</div>";
  }

  const stillToPlay = (ps) => ps.filter((p) => { // starters whose game tips off later today
    const g = P.gameOf(gamesToday(), p.pro);
    return p.slot !== null && p.slot < 12 && p.hurt !== "OUT" && g && g[0] > Date.now();
  }).length;

  function shortNames(ps) {                      // id -> "V. Wembanyama", kept on one line; two who'd read the same (Keyonte and Kyshawn George) in full
    const n = {};
    ps.forEach((p) => { const s = P.short(p.name); n[s] = (n[s] || 0) + 1; });
    return new Map(ps.map((p) => [p.id, n[P.short(p.name)] > 1 ? p.name : P.short(p.name).replace(". ", ".\u00a0")]));
  }

  function matchPlayers(M, d) {
    const A = d[M.a].players, B = d[M.b].players, names = [shortNames(A), shortNames(B)], tips = app().tips || {}, now = Date.now(), w = weekNo(M.n);
    const live = M.state === "live", first = P.spOf(w.start, espnInfo().first_day);
    const sps = Array.from({ length: P.daysBetween(w.start, w.end) + 1 }, (_, i) => first + i);
    const games = P.gamesLeft(tips, sps, 1, 0) !== null;       // the tip-off times reach this week
    const val = {                                // [what's shown, the number to compare, a line under it, its look]
      week: (p) => [p.week === null ? "–" : fmt1(p.week), p.week],
      today: (p) => {
        const g = P.gameOf(gamesToday(), p.pro);
        if (g && g[0] > now) return [new Date(g[0]).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), null, "", "m-mt-tip"];
        return g || p.day !== null ? [fmt1(p.day || 0), p.day || 0] : games ? ["off", 0, "", "m-mt-tip"] : ["–", null];
      },
      season: (p) => {
        const k = P.gamesLeft(tips, sps, p.pro, live ? now : 0);
        return [p.avg === null ? "–" : p.avg.toFixed(1), p.avg, !games || (live && !k) ? "" : k + (live ? " left" : " gm")];
      },
    }[M.view];
    const long = (s) => { const k = Math.max(...s.split(/[ -]/).map((x) => x.length)); return k > 14 ? " m-mt-xlong" : k > 12 ? " m-mt-long" : ""; };
    const who = (p, k) => p ? '<span class="m-nm' + long(names[k].get(p.id)) + '">' + esc(names[k].get(p.id)) + "<small>" + esc([p.nba, p.pos].filter(Boolean).join(" · ")) +
      (p.slot === null ? ' <i class="m-mt-tag">Gone</i>' : p.hurt && M.state !== "final" ? ' <i class="m-mt-tag m-mt-hurt">' + esc(p.hurt) + "</i>" : "") + "</small></span>" :
      '<span class="m-nm m-mt-none">' + (M.view === "today" ? "Empty" : "") + "</span>";
    const pts = (v, lead) => '<span class="m-mt-pt' + (lead ? " m-mt-lead" : "") + (v[3] ? " " + v[3] : "") + '">' + esc(v[0]) + (v[2] ? "<small>" + esc(v[2]) + "</small>" : "") + "</span>";
    const row = ([label, a, b]) => {
      const none = ["", M.view === "today" ? 0 : null], x = a ? val(a) : none, y = b ? val(b) : none;      // (an empty spot scores nothing today)
      const gap = x[1] === null || y[1] === null ? 0 : x[1] - y[1];
      return '<li class="m-mt-row"><span class="tc-f1">' + who(a, 0) + pts(x, gap > 0) + '</span><span class="m-mt-k">' + esc(label) + '</span><span class="tc-f2">' + pts(y, gap < 0) + who(b, 1) + "</span></li>";
    };
    const total = (rows, i) => fmt1(rows.reduce((s, r) => s + (r[i] && r[i].day ? r[i].day : 0), 0));
    const heading = (g) => GROUPS[g.key] || { final: "Points that week", upcoming: "Season average" }[M.state] || "";
    const body = P.faceoff(M.view, A, B).map((g) => (heading(g) ? '<div class="m-mt-group"><b>' + (g.key === "start" ? total(g.rows, 1) : "") + "</b><span>" + heading(g) +
      "</span><b>" + (g.key === "start" ? total(g.rows, 2) : "") + "</b></div>" : "") + '<ul class="m-mt-list">' + g.rows.map(row).join("") + "</ul>").join("");
    const gone = M.view === "week" && A.concat(B).some((p) => p.slot === null);
    const note = { week: "Points that counted for each team, best against best." + (gone ? " Gone: scored that week, then dropped or traded." : ""),
      today: "Today's lineups on ESPN. Points from the bench and injured reserve don't count.",
      season: "Fantasy points a game this season, best against best" + (games ? ", with the games each player's NBA team has " + (live ? "left this week." : "that week.") : ".") }[M.view];
    return body + '<p class="m-small m-mt-note">' + note + "</p>";
  }

  // ------------------------------------------------------------------------------------------ Table
  function renderTable() {
    const el = $("#panel-table"), v = S.table, whoTap = (t) => '<button class="m-row-tap" type="button" data-who="' + t + '" aria-label="' + esc(name(t)) + ': the odds of every week"></button>';
    const seg = '<div class="m-seg" role="group" aria-label="Table">' + [["standings", "Standings"], ["forecast", "Forecast"]].map(([k, t]) =>
      '<button type="button" data-table="' + k + '" aria-pressed="' + (v === k) + '">' + t + "</button>").join("") + "</div>";
    let body;
    if (v === "standings") {
      const rows = S.snap.standings.map((r) => '<div class="m-row m-st' + (r.team_id === S.team ? " tc-me" : "") + '">' + whoTap(r.team_id) + '<span class="m-rk">' + r.rank + "</span>" + face(r.team_id) +
        '<span class="m-nm">' + esc(name(r.team_id)) + "<small>" + n0(r.points_for) + " pts</small></span>" +
        '<span class="m-num m-big">' + esc(r.record) + "<small>exp " + esc(r.exp_record) + "</small></span>" +
        '<span class="m-num ' + (r.vs_expected > 0.4 ? "tc-good" : r.vs_expected < -0.4 ? "tc-bad" : "") + '">' + (r.vs_expected > 0 ? "+" : r.vs_expected < 0 ? "−" : "") +
        fmt1(Math.abs(r.vs_expected)) + "</span></div>").join("");
      body = '<div class="m-table" role="table" aria-label="Standings"><div class="m-row m-st m-head"><span>#</span><span></span><span>Team</span><span class="m-num">W-L</span>' +
        '<span class="m-num">+/−</span></div>' + rows + "</div>" +
        '<p class="m-legend"><b>Exp</b> is the record each team was expected to have, from its win chance before every week. <b>+/−</b> is wins above or below it: luck, good or bad.</p>';
    } else {
      const rows = S.snap.forecast.map((r) => '<div class="m-row m-fc' + (r.team_id === S.team ? " tc-me" : "") + '">' + whoTap(r.team_id) + '<span class="m-rk">' + r.rank + "</span>" + face(r.team_id) +
        '<span class="m-nm">' + esc(name(r.team_id)) + "<small>now " + esc(r.record) + "</small></span>" +
        '<span class="m-num m-big">' + fmt1(r.exp_wins) + "<small>" + n0(r.wins_p10) + "–" + n0(r.wins_p90) + "</small></span>" +
        '<span class="m-num">' + pct(r.p_first) + '</span><span class="m-num">' + pct(r.p_last) + "</span></div>").join("");
      body = '<div class="m-table" role="table" aria-label="Season forecast"><div class="m-row m-fc m-head"><span>#</span><span></span><span>Team</span><span class="m-num">Wins</span>' +
        '<span class="m-num">1st</span><span class="m-num">Last</span></div>' + rows + "</div>" +
        '<p class="m-legend"><b>Wins</b>: the final win total the season simulations average (most land in the small range). <b>1st</b> and <b>Last</b>: how often a team finished there.</p>' +
        (S.snap.last_place ? '<div class="m-poop">' + esc(S.snap.last_place) + "</div>" : "");
    }
    el.innerHTML = seg + body + '<p class="m-legend">Tap a team for its whole season, with the odds of every week.</p>' + shareRow("table:" + v, v === "forecast" ? "Share the forecast" : "Share the standings");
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
    return '<div class="m-h"><span>Trades this week</span><b>' + list.length + '</b></div><ul class="m-trades">' + list.map(tradeRow).join("") + "</ul>";
  }
  function tradeRow(tr) {                        // a finished trade in a list: tap to watch it
    let [a, b] = tr.teams;
    if (b === S.team) [a, b] = [b, a];
    return '<li><button class="m-trade-row' + (tr.teams.includes(S.team) ? " tc-me" : "") + '" type="button" data-trade="' + esc(tr.id) + '">' +
      '<span class="m-tr-faces">' + face(a) + face(b) + '</span><span class="m-nm">' + esc(name(a)) + " ⇄ " + esc(name(b)) +
      "<small>" + esc(md(tr.date) + " · " + gets(tr, a) + "; " + gets(tr, b)) + '</small></span><span class="m-go">Watch ►</span></button></li>';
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
      '<div class="m-tr-foot"><span>' + esc(title(P.dayLabel(tr.date))) + '</span>' + shareBtn("trade:" + tr.id, "Share", true) +
      '<button class="m-chip" type="button" data-replay="' + esc(tr.id) + '">Replay</button></div></div>';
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
      (next ? '<button class="m-chip" type="button" data-recap="' + next + "," + t + '">Wk ' + next + " ►</button>" : "<span></span>") + "</div>" +
      shareRow("recap:" + wk + ":" + t, "Share this recap");
    openShow("Week " + wk + " recap", '<div class="m-show-body">' + h + "</div>");
    if (calm()) sfx({ W: "win", L: "loss" }[R.result] || "tie", { group: "show" });       // no motion: just the result
    else cues.forEach(([s, n, o]) => sfx(n, Object.assign({ at: s, group: "show" }, o)));
    $$("#show-body [data-to]").forEach((el) => {
      const a = el.closest(".m-act"), d = a ? parseFloat(a.style.getPropertyValue("--d")) || 0 : 0, plus = el.hasAttribute("data-plus");
      later(d + 0.15, () => countUp(el, 0, +el.dataset.to, plus ? 700 : 1100, plus ? (v) => "+" + n0(v) : fmt1));
    });
    if (tradeAt !== null) later(tradeAt + 2.05, () => cheer($("#show-body .m-trade")));
  }

  // Whatever covers the page (a show, a sheet) stops it scrolling underneath, until the last of them closes
  const COVERS = ["#show", "#acct", "#friend", "#match", "#play", "#share", "#dress", "#sheet"];
  const unlock = () => { if (COVERS.every((x) => $(x).hidden)) document.documentElement.classList.remove("m-lock"); };
  function welcome() {                           // a newcomer's welcome, after what they came to see
    if (!S.afterShow) return;
    const next = S.afterShow;
    S.afterShow = null;
    setTimeout(next, 250);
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
    unlock();
    refreshBanners();
    welcome();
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
    S.friends = null;
    closeFriend();
    paintFriendDot();
    TEAM.who();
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
    if (S.acct) for (const k of ["friendsIn", "offers"]) if (me[k] === undefined) me[k] = S.acct[k];   // (only /api/me counts friend requests and trade offers)
    S.acct = me;
    if (me.team !== null && me.team !== S.team) {
      S.team = me.team;
      S.watching = false;
      store.set("team", me.team);
      S.dirty.game = true;
    }
    looksFromMe();
    paintAcct();
    paintFriendDot();
    TEAM.who();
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
    if (connectedAcct()) { if (!$("#sheet").hidden) closeMenu(); show("locker", true); return; }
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
      a && a.ext ? friendFace(myCard()) + '<span class="m-acct-lv">' + a.level + "</span>" :
      '<span class="m-acct-in">' + (a ? "Connect" : "Sign in") + "</span>";
    b.setAttribute("aria-label", a ? (a.linked || a.ext ? "Your Locker: " : "Your account: ") + a.tag + ", level " + a.level : "Sign in");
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
    unlock();
    sfx("close");
    return true;
  }

  function renderAcct() {                        // signed out: sign in; signed in: connect the ESPN team (then it's the Locker)
    const a = S.acct;
    if (a && (a.linked || a.ext)) {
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
        '<div class="m-row-btns m-login-alt"><button class="m-chip" type="button" data-act="login-other">My team is in another ESPN league</button>' +
        '<button class="m-chip" type="button" data-act="signout">Sign out</button></div>';
    }
    if (L.step === "other") return otherLeagueStep(L);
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
    loadFriends(true);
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

  async function linkStart(team, league) {       // no code: prove it on ESPN instead (league: another league's ID)
    const was = S.login, nm = league ? ((((was || {}).teams || []).find((t) => t.id === team) || {}).name || "Your team") : name(team);
    S.login = { step: "espn", team, league: league || null, busy: false, tries: 0, name: nm };
    renderAcct();
    try {
      const r = await api("/api/link/start", league ? { team, league } : { team });
      Object.assign(S.login, { challenge: r.challenge, code: r.code, was: r.abbrev, name: r.name || nm });
      sfx("confirm");
    } catch (e) { S.login = league ? Object.assign(was || { step: "other" }, { msg: "Couldn't start: " + e.message, busy: false }) : { step: "team", err: "Couldn't start: " + e.message }; }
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
      '<div class="m-row-btns"><button class="m-btn m-btn-hi" type="button" ' + (got.length && item(got[0][1]) ? 'data-act="to-dress" data-part="' +
        esc(item(got[0][1]).cat) + '"' : 'data-act="to-shop"') + ">" + (got.length ? "Try it on" : "To the Shop") + "</button>" +
      (a.team !== null ? shareBtn("level", "Share") : "") + "</div></div>");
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
    if (API && a.ext && !a.linked) { el.innerHTML = outsiderLocker(a); loadFriends(); return; }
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
      '<button class="m-btn" type="button" data-act="to-shop2">' + "Shop</button>" +
      '<button class="m-btn m-share-btn m-share-ico" type="button" data-share="player" aria-label="Share your player">' + glyph("share", 2) + "</button></div>" +
      (a ? '<div id="lk-friends">' + friendsSection() + "</div>" : "") + fitsView(t, c) + (a ? lockerProfile(t, a) :
      '<p class="m-note">Your player and outfits are saved on this phone.</p>');
    stillHopping();
    if (a) loadFriends();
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
    unlock();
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

  // ------------------------------------------------------------------------------------------ friends
  // Friends are accounts that agreed to see each other's teams, here or in any other public ESPN basketball league (an
  // account that doesn't play here connects its team from its own league). The Locker lists them with how their week
  // is going; a friend's page has their player, level, team, record, this week's matchup and roster, read from ESPN by
  // the accounts server. Each account has a friend code (8 letters), sent as a link (#friend-CODE) or typed in; adding
  // one sends a request, and the other side accepts.
  const fmtCode = (c) => (c ? c.slice(0, 4) + "-" + c.slice(4) : "");
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
  const KITS = [["#c8102e", "#8a0b20", "#f4efe1"], ["#1d428a", "#122b5c", "#ffc72c"], ["#006bb6", "#00477a", "#f58426"], ["#007a33", "#00521f", "#f4efe1"],
                ["#5a2d81", "#3b1d56", "#d9d9d9"], ["#ce1141", "#8c0b2c", "#111111"], ["#0e2240", "#081426", "#fec524"], ["#f9a01b", "#b87410", "#002d62"]];
  const SEED_HAIR = ["crop", "hitop", "afro", "band", "buzz", "curls", "mohawk", "cornrows", "locs", "bun"];

  function seedLook(seed) {                      // a player for a team from another league: picked from its id, the same every time
    let h = 2166136261;
    for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const k = KITS[(h >>> 4) % KITS.length];
    return [[SEED_HAIR[h % SEED_HAIR.length], (h >>> 8) % 10, (h >>> 12) % 6, 0, String((h >>> 16) % 100)], [k[0], k[1], k[2], "#f4efe1", k[1]]];
  }
  function friendDressed(f, mood) {              // [look, kit, gear] for a friend: their own player here, a seeded one from elsewhere
    const tm = f && f.team;
    if (tm && tm.home && S.snap.teams.some((x) => x.id === tm.id)) return dressed(tm.id, f.look || { on: {}, body: null });
    const [look, kit] = seedLook(tm ? tm.league + ":" + tm.id : (f && f.id) || "?");
    return [look, kit, {}];
  }
  const friendPlayer = (f, mood) => { const [look, kit, gear] = friendDressed(f); return baller(look, mood || "happy", kit, gear); };
  const friendFace = (f) => { const [look, kit, gear] = friendDressed(f); return headOf(look, kit, gear, "happy"); };
  const friendWhere = (f) => (f.team ? f.team.name + " · " + f.team.lname : "No team connected yet");
  const friendById = (id) => (S.friends ? [...S.friends.friends, ...S.friends.inb, ...S.friends.out].find((x) => x.id === id) : null) ||
    (S.acct && S.acct.id === id ? myCard() : null);
  const connectedAcct = () => !!(API && S.acct && (S.acct.linked || S.acct.ext));

  function myCard() {                            // your own account, as a friend sees it
    const a = S.acct, x = a.ext;
    const team = a.linked && a.team !== null ? { league: "", id: a.team, home: true, name: name(a.team), lname: S.snap.league || "" } :
      x ? { league: x.league, id: x.team, home: false, name: x.name, lname: x.lname } : null;
    return { id: a.id, tag: a.tag, level: a.level, title: a.title, team, look: { on: a.on || {}, body: a.body || null } };
  }

  function gameLine(g) {                         // how a week is going, in a few words: [text, good|bad|""]
    if (!g) return ["", ""];
    if (!g.opp) return ["Bye this week", ""];
    const cats = !!g.cats, mine = cats ? g.cats[0] - g.cats[1] : g.pts - g.opp.pts;
    const score = cats ? g.cats.join("-") : fmt1(g.pts) + "–" + fmt1(g.opp.pts);
    const word = g.done ? { W: "Won", L: "Lost", T: "Tied" }[g.result] || "Final" : mine > 0 ? "Leading" : mine < 0 ? "Trailing" : "Tied";
    return [word + " " + score + " vs " + g.opp.name, /Won|Leading/.test(word) ? "tc-good" : /Lost|Trailing/.test(word) ? "tc-bad" : ""];
  }

  function friendsSection() {                    // the Locker's: your friends and their weeks, requests, adding one, your code
    if (!connectedAcct()) return "";
    const F = S.friends;
    const head = '<div class="m-h" id="locker-friends"><span>Friends</span><b>' + (F ? F.friends.length + (F.friends.length === 1 ? " friend" : " friends") : "") + "</b></div>";
    if (!F) {
      return head + '<p class="m-small">' + (S.friendsErr ? esc("Your friends didn't load: " + S.friendsErr) + ' <button class="m-chip" type="button" data-act="friends-load">Try again</button>'
        : "Loading your friends…") + "</p>";
    }
    const row = (f, inner, btn) => (btn ? '<li><button class="m-fr" type="button" data-friend="' + esc(f.id) + '" aria-label="' + esc(f.tag + ": their team") + '">' :
      '<li class="m-fr">') + '<span class="m-fr-face">' + friendFace(f) + "</span>" + inner + (btn ? '<span class="m-go" aria-hidden="true">►</span></button></li>' : "</li>");
    const inb = F.inb.length ? '<div class="m-h m-h-sub"><span>Friend requests</span><b>' + F.inb.length + '</b></div><ul class="m-frs">' + F.inb.map((f) =>
      row(f, '<span class="m-nm">' + esc(f.tag) + "<small>" + esc(friendWhere(f)) + "</small></span>" +
        '<span class="m-fr-btns"><button class="m-chip m-chip-hi" type="button" data-fyes="' + esc(f.id) + '">Accept</button>' +
        '<button class="m-chip" type="button" data-fno="' + esc(f.id) + '" aria-label="' + esc("Turn down " + f.tag) + '">No</button></span>')).join("") + "</ul>" : "";
    const list = F.friends.length ? '<ul class="m-frs">' + F.friends.map((f) => {
      const [line, tone] = gameLine(f.game), rec = f.rec ? f.rec + (f.rank ? " · " + ordinal(f.rank) + (f.size ? " of " + f.size : "") : "") : "";
      return row(f, '<span class="m-nm">' + esc(f.tag) + ' <span class="m-fr-lv">LV ' + f.level + "</span><small>" + esc(friendWhere(f)) + "</small>" +
        (line ? '<small class="m-fr-game ' + tone + '">' + esc(line) + "</small>" : rec ? "<small>" + esc(rec) + "</small>" : "") + "</span>", true);
    }).join("") + "</ul>" : '<p class="m-small">No friends yet. Send a friend your code (they can play in any public ESPN league), or add theirs below.</p>';
    const add = '<form class="m-fr-add" data-form="friend"><input id="fr-code" maxlength="12" placeholder="KXTR-BMPL" value="' + esc(fmtCode(S.addCode || "")) + '"' +
      ' aria-label="A friend\'s code" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="send">' +
      '<button class="m-btn' + (S.addCode ? " m-btn-hi" : "") + '" type="submit"' + (S.friendBusy ? " disabled" : "") + ">" + (S.addCode ? "Send request" : "Add friend") + "</button></form>";
    const out = F.out.length ? '<p class="m-small">Waiting for ' + F.out.map((f) => "<b>" + esc(f.tag) + "</b>").join(", ") + " to accept.</p>" : "";
    return head + inb + list + add + out +
      '<div class="m-fr-mine"><span>Your friend code</span><b class="m-led">' + esc(fmtCode(F.code)) + "</b>" + shareBtn("friend", "Send it", true) + "</div>";
  }

  async function loadFriends(force) {            // the list (with their weeks) from the accounts server, a minute at most old
    if (!connectedAcct() || S.friendsBusy) return;
    if (!force && S.friends && Date.now() - S.friendsAt < 60e3) return;
    S.friendsBusy = true;
    try { gotFriends(await api("/api/friends")); S.friendsErr = ""; }
    catch (e) { S.friendsErr = e.message; paintFriends(); }
    S.friendsBusy = false;
  }
  function gotFriends(F) {
    S.friends = F;
    S.friendsAt = Date.now();
    if (S.acct) S.acct.friendsIn = F.inb.length;
    paintFriendDot();
    paintFriends();
  }
  function paintFriends() {                      // the Locker's friends section, alone (the rest of the Locker stays put)
    const el = $("#lk-friends");
    if (el) el.innerHTML = friendsSection();
  }
  function paintFriendDot() {                    // a dot on the Locker tab while a friend request waits
    const b = $("#tab-locker");
    if (b) b.classList.toggle("m-new", !!(S.acct && S.acct.friendsIn > 0));
  }

  async function addFriend() {
    const el = $("#fr-code"), code = String((el && el.value) || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (code.length !== 8) { toast("A friend code is 8 letters, like KXTR-BMPL"); sfx("nope"); if (el) el.focus(); return; }
    S.friendBusy = true;
    paintFriends();
    try {
      const before = S.friends ? S.friends.friends.length : 0, F = await api("/api/friends/add", { code });
      S.addCode = "";
      gotFriends(F);
      const now = F.friends.length > before;
      sfx(now ? "jingle" : "confirm");
      toast(now ? "You're friends now" : "Request sent: you'll be friends once they accept");
    } catch (e) { toast(e.message); sfx("nope"); }
    S.friendBusy = false;
    paintFriends();
  }

  async function answerFriend(id, yes) {
    try {
      gotFriends(await api("/api/friends/answer", { id, yes }));
      sfx(yes ? "jingle" : "tap");
      if (yes) toast("You're friends now");
    } catch (e) { toast(e.message); sfx("nope"); }
  }

  // ---- a friend's page: their player and level, their team, this week's game, the roster
  async function openFriend(id) {
    S.fpage = { id, data: null, err: "", sure: false };
    const el = $("#friend");
    el.hidden = false;
    document.documentElement.classList.add("m-lock");
    paintFriend();
    $(".m-show-card", el).scrollTop = 0;
    $(".m-show-card", el).focus();
    sfx("open");
    try { const d = await api("/api/friends/team", { id }); if (S.fpage && S.fpage.id === id) S.fpage.data = d; }
    catch (e) { if (S.fpage && S.fpage.id === id) S.fpage.err = e.message; }
    paintFriend();
  }

  function closeFriend() {
    const el = $("#friend");
    if (el.hidden) return false;
    el.hidden = true;
    S.fpage = null;
    unlock();
    sfx("close");
    return true;
  }

  function paintFriend() {
    const P = S.fpage;
    if (!P) return;
    const d = P.data, f = (d && d.card) || friendById(P.id) || { id: P.id, tag: "", level: 1, title: "" }, me = S.acct && P.id === S.acct.id;
    $("#friend-title").textContent = me ? "Your team" : f.tag || "Friend";
    let h = '<div class="m-show-body m-fp"><div class="m-fp-head"><div class="m-fp-me">' + friendPlayer(f, "happy") + '</div><div class="m-fp-id">' +
      '<div class="m-badge"><small>LV</small>' + (f.level || 1) + "</div><b>" + esc(f.tag) + "</b><small>" + esc([f.title, f.team ? f.team.lname : ""].filter(Boolean).join(" · ")) + "</small></div></div>";
    if (!d) h += '<p class="m-small">' + (P.err ? esc(P.err) : "Reading their team from ESPN…") + "</p>";
    else {
      const T = d.team, g = d.game, L = d.league, [line, tone] = gameLine(g);
      h += '<div class="m-h"><span>' + esc(T.name) + "</span><b>" + esc(L.name) + "</b></div>" +
        '<div class="m-fp-stats"><span><b>' + esc(T.rec) + "</b><small>Record</small></span><span><b>" + esc(ordinal(T.rank)) + "</b><small>of " + L.size + "</small></span>" +
        (T.streak ? "<span><b>" + esc(T.streak) + "</b><small>Streak</small></span>" : "") + (!L.cats ? "<span><b>" + n0(T.pf) + "</b><small>Points for</small></span>" : "") + "</div>";
      if (g) {
        const pts = (x) => (x.cats ? x.cats.join("-") : fmt1(x.pts));
        h += '<div class="m-h"><span>Week ' + L.period + (g.done ? " · Final" : "") + '</span><b class="' + tone + '">' + esc(line.split(" vs ")[0]) + "</b></div>" +
          '<div class="tc-card m-fp-game"><div class="m-fp-side tc-f1"><span class="m-nm">' + esc(T.name) + "</span><b>" + esc(pts(g)) + "</b></div>" +
          '<span class="m-fp-vs">vs</span><div class="m-fp-side tc-f2"><span class="m-nm">' + esc(g.opp ? g.opp.name : "Bye") + "</span><b>" + esc(g.opp ? pts(g.opp) : "–") + "</b></div></div>";
        const home = f.team && f.team.home, w = curWeek();
        if (home && g.opp && !g.done && pairsOf(w.number).some((p) => p.includes(T.id) && p.includes(g.opp.id))) {
          h += '<div class="m-row-btns m-share-row"><button class="m-btn m-btn-hi" type="button" data-act="fwatch" data-a="' + T.id + '" data-b="' + g.opp.id + '">Watch their game ►</button></div>';
        }
      }
      const groups = [["start", "Starting"], ["bench", "Bench"], ["ir", "Injured reserve"]];
      h += groups.map(([k, label]) => {
        const ps = (T.roster || []).filter((p) => p.slot === k);
        return ps.length ? '<div class="m-h"><span>' + label + "</span><b>" + ps.length + '</b></div><ul class="m-fp-roster">' + ps.map((p) =>
          '<li><span class="m-nm">' + esc(p.name) + "<small>" + esc([p.pos, p.nba].filter(Boolean).join(" · ")) + "</small></span>" +
          (p.hurt ? '<span class="m-fp-hurt">' + esc(p.hurt) + "</span>" : "") + "</li>").join("") + "</ul>" : "";
      }).join("");
    }
    if (!me && S.friends && S.friends.friends.some((x) => x.id === P.id)) {
      h += '<div class="m-row-btns m-fp-foot"><button class="m-btn' + (P.sure ? " m-sure" : "") + '" type="button" data-act="friend-remove">' +
        (P.sure ? "Tap again to remove " + esc(f.tag) : "Remove friend") + "</button></div>";
    }
    $("#friend-body").innerHTML = h + "</div>";
  }

  async function removeFriend() {
    const P = S.fpage;
    if (!P) return;
    if (!P.sure) { P.sure = true; paintFriend(); sfx("confirm"); return; }
    try { gotFriends(await api("/api/friends/remove", { id: P.id })); closeFriend(); toast("Removed from your friends"); }
    catch (e) { toast(e.message); sfx("nope"); }
  }

  // ---- an account whose team plays in another league: its team and its friends (coins, levels and the Shop are this league's)
  function outsiderLocker(a) {
    const f = myCard(), x = a.ext;
    return '<div class="m-xl"><div class="m-xl-me">' + friendPlayer(f, "happy") + '</div><div class="m-xl-id"><b>' + esc(a.tag) + "</b>" +
      "<small>" + esc(x.name) + "</small><small>" + esc(x.lname) + "</small></div></div>" +
      '<div class="m-row-btns m-share-row"><button class="m-btn m-btn-hi" type="button" data-friend="' + esc(a.id) + '">Your team this week ►</button></div>' +
      '<div id="lk-friends">' + friendsSection() + "</div>" +
      '<p class="m-note">You play in ' + esc(x.lname) + ". Here you follow your friends' teams in any league, and " + esc(S.snap.league || "this league") +
      " as a spectator. Coins, levels and the Shop belong to " + esc(S.snap.league || "this league") + "'s teams.</p>" +
      '<div class="m-h"><span>Account</span></div><p class="m-small">Signed in as <b>' + esc(a.user || "") + "</b>. Connected to " + esc(x.name) + " in " + esc(x.lname) + ".</p>" +
      '<div class="m-row-btns"><button class="m-btn" type="button" data-act="signout">Sign out</button>' +
      '<button class="m-btn" type="button" data-act="signout-all">Sign out everywhere</button></div>';
  }

  // ---- connecting a team from another league: its ESPN link (or league ID), then the team, then the abbreviation check
  function espnLink(s) {                         // { league, team } from an ESPN team or league link or an ID typed in; null if neither
    s = String(s || "").trim();
    if (/^\d{3,12}$/.test(s)) return { league: s, team: null };
    try {
      const u = new URL(s), l = u.searchParams.get("leagueId");
      if (l && /^\d{1,12}$/.test(l)) return { league: l, team: +u.searchParams.get("teamId") || null, other: !/basketball|fba/.test(u.pathname + u.hostname) };
    } catch (e) { /* not a link */ }
    return null;
  }

  function otherLeagueStep(L) {                  // the account overlay's: find your league, pick your team
    const teams = (L.teams || []).map((t) => '<button class="m-team' + (t.id === L.want ? " m-pick" : "") + '" type="button" data-xteam="' + t.id + '"><span>' + esc(t.name) +
      "<small>" + esc(t.abbrev) + "</small></span></button>").join("");
    return "<p>Play in another ESPN league? Connect your team from there: your friends will see it, and you'll see theirs. " +
      "(Coins, levels and the Shop are for " + esc(S.snap.league || "this league") + "'s teams.)</p>" +
      '<form class="m-code-form" data-form="xleague"><input id="xl-in" value="' + esc(L.typed || "") + '" placeholder="Your ESPN team link, or the league ID" aria-label="Your ESPN team link or league ID"' +
      ' autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button class="m-btn m-btn-hi" type="submit"' + (L.busy ? " disabled" : "") + ">" +
      (L.busy ? "Finding it…" : "Find my league") + "</button></form>" +
      '<p class="m-small">On espn.com or in the ESPN Fantasy app, open your team and copy its link (it has <b>leagueId=</b> in it). The league must be viewable by the public on ESPN.</p>' +
      (L.msg ? '<p class="m-login-msg m-bad" role="alert">' + esc(L.msg) + "</p>" : "") +
      (teams ? '<div class="m-h"><span>' + esc(L.lname || "Your league") + '</span><b>Which team is yours?</b></div><div class="m-teams">' + teams + "</div>" : "") +
      '<div class="m-row-btns m-login-alt"><button class="m-chip" type="button" data-act="login-restart">Back</button>' +
      '<button class="m-chip" type="button" data-act="signout">Sign out</button></div>';
  }

  async function findLeague() {
    const L = S.login, el = $("#xl-in");
    if (!L || L.busy || !el) return;
    L.typed = el.value;
    const p = espnLink(L.typed);
    if (!p) { L.msg = "Paste your team's link from ESPN (it has leagueId= in it), or type the league ID."; sfx("nope"); renderAcct(); return; }
    if (p.other) { L.msg = "That's not a basketball league: only ESPN fantasy basketball leagues can be connected."; sfx("nope"); renderAcct(); return; }
    Object.assign(L, { busy: true, msg: "", teams: null });
    renderAcct();
    try {
      const r = await api("/api/link/league", { league: p.league });
      Object.assign(L, { league: r.league, lname: r.name, teams: r.teams, want: p.team });
      sfx("confirm");
    } catch (e) { L.msg = e.message; sfx("nope"); }
    L.busy = false;
    renderAcct();
  }

  // ------------------------------------------------------------------------------------------ sharing
  // Bragging rights: a score, the week's scoreboard, the standings, a recap, a trade, your player or a new level
  // becomes a square picture card in the app's pixel style, drawn on a canvas (each player is read off its own CSS
  // layers, so every outfit and body shows as it does in the app), with a caption that brings people in and a link
  // that opens the app at the same thing (#recap-8-1, #watch-9-1-6, #join…; see route()). The phone's share sheet
  // takes the picture to Messages, WhatsApp, Instagram and the rest; X, Facebook, WhatsApp, Reddit and email links
  // carry the caption and the link from a computer; the picture can be saved and the caption copied.
  const HOME = location.origin + location.pathname.replace(/[^/]*$/, "");
  const CARD = 1080, PXF = '"TC Pixel", ui-monospace, Menlo, monospace';
  const CK = { bg: "#13112a", dot: "#1b1838", panel: "#201c44", me: "#2a2456", line: "#4d4685", shade: "#05040d", night: "#0d0b14",
               text: "#f3efe0", muted: "#b3acd6", hi: "#ffcf3f", p1: "#d28e05", p2: "#e24d8b", teal: "#2de2e6", good: "#39ff14",
               bad: "#ff4d5e", floor: "#c98c52", plank: "#b07440", chalk: "#f4efe1" };
  const fmtPts = (v, proj) => (v === null || v === undefined ? "–" : (proj ? "~" : "") + n0(v));
  const slug = () => String(S.snap.league || "fantasy").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "fantasy";

  function shadowsOf(v) {                        // a computed box-shadow: [[colour, x, y]] for each crisp one
    const out = [], one = (p) => {
      const col = (p.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}\b/i) || [])[0];
      if (!col || /inset/.test(p) || /rgba\([^)]*,\s*0(\.0*)?\s*\)/.test(col)) return;
      const n = p.replace(col, "").match(/-?[\d.]+px/g) || [];
      if (n.length >= 2 && !(parseFloat(n[2]) > 0)) out.push([col, parseFloat(n[0]), parseFloat(n[1])]);
    };
    let depth = 0, from = 0;
    for (let i = 0; i < v.length; i++) {
      const c = v[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "," && !depth) { one(v.slice(from, i)); from = i + 1; }
    }
    one(v.slice(from));
    return out;
  }

  const pxCache = new Map();
  function pixelsOf(html) {                      // a .tc-px picture as [[x, y, colour]] in its own pixels, read off its layers
    if (pxCache.has(html)) return pxCache.get(html);
    let host = $("#px-host");
    if (!host) { host = document.createElement("div"); host.id = "px-host"; host.setAttribute("aria-hidden", "true"); document.body.appendChild(host); }
    host.innerHTML = html;
    const root = host.firstElementChild, out = [];
    if (root) {
      const fs = parseFloat(getComputedStyle(host).fontSize) || 20, r0 = root.getBoundingClientRect();
      const brim = root.classList.contains("m-hat") ? parseFloat(root.style.getPropertyValue("--brim")) : NaN;
      for (const el of root.children) {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || cs.boxShadow === "none" || cs.opacity === "0") continue;
        const r = el.getBoundingClientRect(), hair = el.classList.contains("tc-l1");
        for (const [col, dx, dy] of shadowsOf(cs.boxShadow)) {
          const x = Math.round((r.left - r0.left + dx) / fs), y = Math.round((r.top - r0.top + dy) / fs);
          if (!(hair && y <= brim)) out.push([x, y, col]);          // under a hat: the hair below its brim, as the CSS clips it
        }
      }
    }
    host.innerHTML = "";
    if (pxCache.size > 80) pxCache.clear();
    pxCache.set(html, out);
    return out;
  }

  function shareLook(t, mood, bare) {            // a team's player as HTML (bare: no aura, pet or back piece, for a head in a list)
    const w = wearing(t);
    if (!bare || !w) return player(t, mood);
    const on = Object.assign({}, w.on);
    ["aura", "pet", "back"].forEach((k) => delete on[k]);
    return player(t, mood, { on, body: w.body, num: w.num });
  }

  function cPx(g, px, x0, y0, s, rows) {         // pixels at scale s; rows: [from, to) to crop
    for (const [x, y, c] of px) {
      if (rows && (y < rows[0] || y >= rows[1])) continue;
      g.fillStyle = c;
      g.fillRect(x0 + x * s, y0 + (y - (rows ? rows[0] : 0)) * s, s, s);
    }
  }
  function cPlayer(g, t, cx, floor, s, mood) {   // a whole player, centred on cx, standing on the line at y = floor
    cPx(g, pixelsOf(shareLook(t, mood || "happy")), Math.round(cx - 10 * s), floor - 34 * s, s);
  }
  function cHead(g, t, x0, y0, s) {              // head and shoulders, like face(): 17 rows from the top of the hair or hat
    const px = pixelsOf(shareLook(t, "happy", true)).filter((p) => p[0] >= 0 && p[0] < 20);
    const tops = px.filter((p) => p[0] > 1 && p[0] < 18 && p[1] < 14).map((p) => p[1]);
    const top = tops.length ? Math.min(...tops) : 2;
    cPx(g, px, x0, y0, s, [top, top + 17]);
  }

  function cTxt(g, s, x, y, size, color, align, maxW) {   // the pixel font (a font pixel is size/8), a step smaller until it fits
    s = String(s);
    let sz = size;
    g.textAlign = align || "left";
    g.textBaseline = "alphabetic";
    for (;;) {
      g.font = sz + "px " + PXF;
      if (!maxW || sz <= 16 || g.measureText(s).width <= maxW) break;
      sz -= 8;
    }
    g.fillStyle = color;
    g.fillText(s, x, y);
    return sz;
  }
  function cTxtS(g, s, x, y, size, color, align, maxW) {  // with a hard shadow, like the app's headings
    const sz = cTxt(g, s, x + size / 8, y + size / 8, size, CK.shade, align, maxW);
    cTxt(g, s, x, y, sz, color, align, maxW);
  }
  function cBox(g, x, y, w, h, fill, edge) {     // a panel with an edge and a hard shadow, like .tc-card
    g.fillStyle = CK.shade; g.fillRect(x + 8, y + 8, w, h);
    g.fillStyle = edge || CK.line; g.fillRect(x, y, w, h);
    g.fillStyle = fill || CK.panel; g.fillRect(x + 4, y + 4, w - 8, h - 8);
  }
  function cFloor(g, y, h) {                     // a strip of the court: maple boards under a chalk line
    g.fillStyle = CK.floor; g.fillRect(0, y, CARD, h);
    g.fillStyle = CK.plank;
    for (let x = 60; x < CARD; x += 120) g.fillRect(x, y, 4, h);
    g.fillStyle = CK.chalk; g.fillRect(0, y, CARD, 6);
  }
  function cLed(g, s, x, y, size, color, align) { // a scoreboard number, its unlit 8s behind it
    g.textAlign = align || "center";
    g.textBaseline = "alphabetic";
    g.font = size + "px " + PXF;
    g.fillStyle = "rgba(255, 255, 255, .07)";
    g.fillText(s.replace(/\d/g, "8"), x, y);
    g.fillStyle = color;
    g.fillText(s, x, y);
  }
  function cMeter(g, x, y, w, p, label) {        // the win-chance meter: the two sides' colours, the split marked
    const a = Math.max(8, Math.min(w - 8, Math.round(w * p)));
    g.fillStyle = CK.shade; g.fillRect(x + 6, y + 6, w, 32);
    g.fillStyle = CK.p1; g.fillRect(x, y, a, 32);
    g.fillStyle = CK.p2; g.fillRect(x + a, y, w - a, 32);
    g.fillStyle = CK.night; g.fillRect(x + a - 3, y - 6, 6, 44);
    cTxt(g, pct(p), x, y - 18, 32, CK.p1, "left");
    cTxt(g, pct(1 - p), x + w, y - 18, 32, CK.p2, "right");
    if (label) cTxt(g, label.toUpperCase(), x + w / 2, y - 18, 24, CK.muted, "center");
  }
  function cStamp(g, s, x, y, color) {           // the result, stamped on at an angle
    g.save();
    g.translate(x, y);
    g.rotate(-0.1);
    g.font = "64px " + PXF;
    const w = g.measureText(s).width + 56;
    g.fillStyle = color; g.fillRect(-w / 2, -54, w, 88);
    g.fillStyle = CK.bg; g.fillRect(-w / 2 + 8, -46, w - 16, 72);
    cTxt(g, s, 0, 12, 64, color, "center");
    g.restore();
  }

  function cFrame(kicker) {                      // the board: the league up top, the way in down below
    const cv = document.createElement("canvas");
    cv.width = cv.height = CARD;
    const g = cv.getContext("2d");
    g.imageSmoothingEnabled = false;
    g.fillStyle = CK.bg; g.fillRect(0, 0, CARD, CARD);
    g.fillStyle = CK.dot;
    for (let y = 160; y < CARD - 130; y += 40) for (let x = 20; x < CARD; x += 40) g.fillRect(x, y, 4, 4);
    g.fillStyle = CK.night; g.fillRect(0, 0, CARD, 128); g.fillRect(0, CARD - 112, CARD, 112);
    g.fillStyle = CK.hi; g.fillRect(0, 128, CARD, 6); g.fillRect(0, CARD - 118, CARD, 6);
    cTxtS(g, String(S.snap.league || "").toUpperCase(), 48, 88, 48, CK.hi, "left", kicker ? 500 : CARD - 96);
    if (kicker) cTxt(g, kicker.toUpperCase(), CARD - 48, 84, 32, CK.text, "right", 460);
    cTxt(g, "Join us and make fantasy more fun", 48, CARD - 66, 24, CK.muted, "left", CARD - 96);
    cTxt(g, HOME.replace(/^https?:\/\//, "").replace(/\/$/, ""), 48, CARD - 24, 32, CK.teal, "left", CARD - 96);
    return { cv, g };
  }

  // ---- the cards
  function scoreInfo(n, a, b) {                  // a matchup as the Scores tab tells it: points (or projections), the odds, who won
    const w = weekNo(n), state = w ? weekState(w) : "final", r = state === "final" ? resultOf(n, a, b) : null;
    const m = { n, a, b, state, pts: [null, null], p: pWin(n, a, b), won: [false, false], proj: false };
    if (r) {
      const flip = r.home !== a, pre = flip ? r.p_away : r.p_home;
      m.pts = flip ? [r.away_total, r.home_total] : [r.home_total, r.away_total];
      m.won = [r.winner === (flip ? "AWAY" : "HOME"), r.winner === (flip ? "HOME" : "AWAY")];
      m.p = typeof pre === "number" ? pre : null;
    } else if (state === "live") m.pts = [soFar(n, a), soFar(n, b)];
    else if (state === "upcoming") { m.pts = [a, b].map((t) => { const x = projOf(n, t); return x ? x.mean : null; }); m.proj = true; }
    m.when = !w ? "" : state === "final" ? "Final" : state === "live" ? "Day " + (P.daysBetween(w.start, today()) + 1) + " of " + (P.daysBetween(w.start, w.end) + 1) :
      "Tips off " + title(P.dayLabel(w.start));
    return m;
  }

  function scoreCard(m) {                        // one game: both players on the court, the scoreboard over them
    const { cv, g } = cFrame("Week " + m.n + " · " + m.when), cx = [270, 810], col = [CK.p1, CK.p2];
    if (m.state === "live" && S.air) { cBox(g, CARD / 2 - 92, 158, 184, 54, CK.night, CK.bad); cTxt(g, "LIVE", CARD / 2, 198, 32, CK.bad, "center"); }
    [m.a, m.b].forEach((t, k) => {
      cTxtS(g, name(t).toUpperCase(), cx[k], 278, 40, CK.text, "center", 480);
      cTxt(g, [recOf(t), m.won[k] ? "WIN" : ""].filter(Boolean).join(" · "), cx[k], 322, 24, m.won[k] ? CK.good : CK.muted, "center", 480);
      cLed(g, fmtPts(m.pts[k], m.proj), cx[k], 446, 96, m.won[1 - k] ? CK.muted : col[k]);
    });
    cTxt(g, m.proj ? "PROJ" : "VS", CARD / 2, 424, 32, CK.muted, "center");
    const mood = (k) => (m.state === "final" ? (m.won[k] ? "grin" : m.won[1 - k] ? "sad" : "ready") : "happy");
    cFloor(g, 812, 30);
    [m.a, m.b].forEach((t, k) => cPlayer(g, t, cx[k], 818, 10, mood(k)));
    if (m.p !== null) cMeter(g, 150, 900, CARD - 300, m.p, m.state === "final" ? "Before the week" : "Win chance");
    return cv;
  }

  function weekCard(n) {                         // the week's scoreboard: every game, your own first
    const w = weekNo(n), st = w ? weekState(w) : "final";
    const ms = weekPairs(n).map(([a, b]) => scoreInfo(n, a, b));
    const { cv, g } = cFrame("Week " + n + (ms[0] && ms[0].when ? " · " + ms[0].when : ""));
    cTxtS(g, st === "upcoming" ? "THE ODDS" : st === "final" ? "FINAL SCORES" : "SCORES", CARD / 2, 206, 40, CK.hi, "center");
    const top = 236, rh = Math.min(120, Math.floor((CARD - 130 - top) / Math.max(1, ms.length)));
    ms.forEach((m, i) => {
      const y = top + i * rh, h = rh - 18, mine = S.team !== null && m.a === S.team, s = Math.max(2, Math.min(5, Math.floor((h - 12) / 17)));
      cBox(g, 40, y, CARD - 80, h, mine ? CK.me : CK.panel, mine ? CK.hi : CK.line);
      cHead(g, m.a, 56, y + 8, s);
      cHead(g, m.b, CARD - 56 - 20 * s, y + 8, s);
      const nx = 56 + 20 * s + 16, rx = CARD - 56 - 20 * s - 16;
      cTxt(g, name(m.a).toUpperCase(), nx, y + 40, 24, CK.text, "left", 330);
      cTxt(g, name(m.b).toUpperCase(), rx, y + 40, 24, CK.text, "right", 330);
      const sub = (k) => (m.state === "upcoming" && m.p !== null ? pct(k ? 1 - m.p : m.p) : recOf(k ? m.b : m.a));
      cTxt(g, sub(0), nx, y + h - 16, 24, CK.muted, "left");
      cTxt(g, sub(1), rx, y + h - 16, 24, CK.muted, "right");
      const c = (k) => (m.won[k] ? CK.hi : m.won[1 - k] ? CK.muted : k ? CK.p2 : CK.p1);
      cLed(g, fmtPts(m.pts[0], m.proj), CARD / 2 - 26, y + h - 14, 40, c(0), "right");
      cLed(g, fmtPts(m.pts[1], m.proj), CARD / 2 + 26, y + h - 14, 40, c(1), "left");
      cTxt(g, "-", CARD / 2, y + h - 20, 32, CK.muted, "center");
    });
    if (!ms.length) cTxt(g, "NO GAMES THIS WEEK", CARD / 2, 520, 32, CK.muted, "center");
    return cv;
  }

  function tableCard(view) {                     // the standings (or the season forecast), a row a team
    const fc = view === "forecast", rows = (fc ? S.snap.forecast : S.snap.standings) || [];
    const { cv, g } = cFrame(fc ? "Season forecast" : "Standings · week " + curWeek().number);
    const top = 190, rh = Math.min(64, Math.floor((CARD - 140 - top) / Math.max(1, rows.length))), s = Math.max(2, Math.min(3, Math.floor((rh - 8) / 17)));
    cTxt(g, "#", 72, 176, 24, CK.muted, "center");
    cTxt(g, "TEAM", 184, 176, 24, CK.muted, "left");
    cTxt(g, fc ? "WINS" : "W-L", 820, 176, 24, CK.muted, "right");
    cTxt(g, fc ? "1ST" : "+/-", CARD - 60, 176, 24, CK.muted, "right");
    rows.forEach((r, i) => {
      const y = top + i * rh, mine = S.team !== null && r.team_id === S.team, mid = y + Math.round(rh / 2) + 12;
      if (mine || i % 2) { g.fillStyle = mine ? CK.me : "#18153a"; g.fillRect(40, y + 2, CARD - 80, rh - 4); }
      if (mine) { g.fillStyle = CK.hi; g.fillRect(40, y + 2, 6, rh - 4); }
      cTxt(g, String(r.rank), 72, mid, 32, i === 0 ? CK.hi : CK.text, "center");
      cHead(g, r.team_id, 108, y + Math.round((rh - 17 * s) / 2), s);
      cTxt(g, name(r.team_id).toUpperCase(), 184, mid, 24, CK.text, "left", 500);
      if (fc) {
        cTxt(g, fmt1(r.exp_wins), 820, mid, 32, CK.text, "right");
        cTxt(g, pct(r.p_first), CARD - 60, mid, 24, CK.teal, "right");
      } else {
        const v = +r.vs_expected || 0;
        cTxt(g, r.record, 820, mid, 32, CK.text, "right");
        cTxt(g, (v > 0 ? "+" : v < 0 ? "-" : "") + fmt1(Math.abs(v)), CARD - 60, mid, 24, v > 0.4 ? CK.good : v < -0.4 ? CK.bad : CK.muted, "right");
      }
    });
    return cv;
  }

  function recapCard(wk, t) {                    // a week's results screen: the board, the stamp, the top performers, the coins
    const R = recapOf(wk, t), res = RESULT[R.result] || ["Final", "t"], cx = [270, 810];
    const { cv, g } = cFrame("Week " + wk + " recap");
    [[t, R.pts], [R.opp, R.opp_pts]].forEach(([x, pts], k) => {
      cTxtS(g, name(x).toUpperCase(), cx[k], 214, 32, CK.text, "center", 470);
      cTxt(g, recAfter(x, wk), cx[k], 254, 24, CK.muted, "center");
      cLed(g, fmt1(+pts || 0), cx[k], 344, 72, k ? CK.p2 : CK.p1);
    });
    const mood = { W: ["grin", "sad"], L: ["sad", "grin"] }[R.result] || ["ready", "ready"];
    cFloor(g, 652, 26);
    cPlayer(g, t, cx[0], 658, 8, mood[0]);
    cPlayer(g, R.opp, cx[1], 658, 8, mood[1]);
    cStamp(g, res[0].toUpperCase(), CARD / 2, 500, { w: CK.good, l: CK.bad }[res[1]] || CK.hi);
    const top = (R.top || []).slice(0, 3);
    if (top.length) cTxt(g, "TOP PERFORMERS", 48, 726, 24, CK.hi);
    if (typeof R.coins === "number") cTxt(g, "+" + n0(R.coins) + " COINS", CARD - 48, 726, 24, CK.hi, "right");
    top.forEach((p, i) => {
      const y = 742 + i * 70;
      cBox(g, 40, y, CARD - 80, 56, i ? CK.panel : CK.me, i ? CK.line : CK.hi);
      cTxt(g, (i + 1) + ". " + String(p[0]).toUpperCase() + (i ? "" : "  MVP"), 64, y + 40, 24, i ? CK.text : CK.hi, "left", 720);
      cTxt(g, fmt1(+p[3] || 0) + " PTS", CARD - 64, y + 40, 24, CK.teal, "right");
    });
    return cv;
  }

  function tradeCard(tr, idea) {                 // a trade at center court: both players, what each side gets (idea: one that hasn't been made)
    let [a, b] = tr.teams;
    if (b === S.team) [a, b] = [b, a];
    const { cv, g } = cFrame(idea ? "Trade idea" : "Trade · " + md(tr.date)), cx = [270, 810];
    cTxtS(g, idea ? "DEAL?" : "TRADE!", CARD / 2, 268, 112, CK.hi, "center");
    cFloor(g, 690, 26);
    [a, b].forEach((t, k) => {
      cTxt(g, name(t).toUpperCase(), cx[k], 352, 24, k ? CK.p2 : CK.p1, "center", 470);
      cPlayer(g, t, cx[k], 696, 8, "grin");
      const list = tr.got[String(t)] || [], x = k ? 556 : 40;
      cBox(g, x, 738, 484, 200, CK.panel, k ? CK.p2 : CK.p1);
      cTxt(g, "GETS", x + 24, 780, 24, k ? CK.p2 : CK.p1);
      list.slice(0, 3).forEach((p, i) => cTxt(g, String(p[0]), x + 24, 822 + i * 36, 24, CK.text, "left", 436));
      if (list.length > 3) cTxt(g, "+" + (list.length - 3) + " more", x + 460, 780, 24, CK.muted, "right");
    });
    cTxt(g, "►", CARD / 2, 528, 48, CK.p1, "center");          // the swap: one each way
    cTxt(g, "◄", CARD / 2, 596, 48, CK.p2, "center");
    return cv;
  }

  function playerCard(t, a, header) {            // your player in the spotlight, on a pedestal, with its name plate
    const { cv, g } = cFrame(a ? "Level " + a.level + " · " + a.title : name(t));
    g.fillStyle = "rgba(255, 243, 176, .09)";
    g.beginPath(); g.moveTo(CARD / 2 - 80, 134); g.lineTo(CARD / 2 + 80, 134); g.lineTo(CARD / 2 + 300, 800); g.lineTo(CARD / 2 - 300, 800); g.closePath(); g.fill();
    if (header) cTxtS(g, header, CARD / 2, 238, 80, CK.hi, "center", CARD - 96);
    if (a) {
      cBox(g, 72, header ? 284 : 176, 136, 120, CK.hi, CK.shade);
      cTxt(g, "LV", 140, (header ? 284 : 176) + 44, 24, CK.night, "center");
      cTxt(g, String(a.level), 140, (header ? 284 : 176) + 104, 56, CK.night, "center");
    }
    g.fillStyle = CK.chalk; g.fillRect(CARD / 2 - 210, 772, 420, 40);
    g.fillStyle = CK.floor; g.fillRect(CARD / 2 - 202, 778, 404, 28);
    cPlayer(g, t, CARD / 2, 790, 12, "happy");
    cBox(g, 120, 836, CARD - 240, 104, CK.night, CK.hi);
    cTxt(g, String(a ? a.tag : name(t)).toUpperCase(), CARD / 2, 884, 40, CK.hi, "center", CARD - 300);
    const sub = a ? name(t) + " · " + Object.keys(a.ach || {}).length + " of " + (SHOP.achievements || []).length + " trophies" : "Make your own player";
    cTxt(g, sub.toUpperCase(), CARD / 2, 920, 24, CK.muted, "center", CARD - 300);
    return cv;
  }

  function codeCard(code) {                      // your friend code on a card: your player, the code in lights
    const f = myCard(), { cv, g } = cFrame("Add me");
    cTxtS(g, "ADD ME!", CARD / 2, 250, 96, CK.hi, "center");
    g.fillStyle = "rgba(255, 243, 176, .08)";
    g.beginPath(); g.moveTo(CARD / 2 - 70, 280); g.lineTo(CARD / 2 + 70, 280); g.lineTo(CARD / 2 + 250, 700); g.lineTo(CARD / 2 - 250, 700); g.closePath(); g.fill();
    cFloor(g, 690, 26);
    cPx(g, pixelsOf(friendPlayer(f, "grin")), CARD / 2 - 100, 696 - 34 * 10, 10);
    cBox(g, 120, 744, CARD - 240, 196, CK.night, CK.hi);
    cTxt(g, "MY FRIEND CODE", CARD / 2, 792, 24, CK.muted, "center");
    cLed(g, fmtCode(code), CARD / 2, 872, 72, CK.hi);
    cTxt(g, (f.tag + (f.team ? " · " + f.team.name : "")).toUpperCase(), CARD / 2, 918, 24, CK.text, "center", CARD - 300);
    return cv;
  }

  function inviteCard() {                        // the app itself: what it does, and the league's players lined up
    const { cv, g } = cFrame("Join us");
    cTxtS(g, "YOUR LEAGUE,", CARD / 2, 262, 88, CK.hi, "center", CARD - 96);
    cTxtS(g, "PLAYED LIVE", CARD / 2, 370, 88, CK.hi, "center", CARD - 96);
    ["Live scores and win odds", "Weekly recaps and trades", "A pixel player you dress up"].forEach((l, i) =>
      cTxt(g, "► " + l.toUpperCase(), CARD / 2, 466 + i * 54, 32, i === 1 ? CK.text : CK.teal, "center", CARD - 96));
    const teams = S.snap.teams.map((x) => x.id).slice(0, 5);
    cFloor(g, 900, 44);
    teams.forEach((t, i) => cPlayer(g, t, CARD / 2 + (i - (teams.length - 1) / 2) * 196, 906, 6, "grin"));
    return cv;
  }

  // ---- what to share: a card, a caption that brings people in, and the link to the same thing in the app
  function shareSpec(what) {
    const [kind, x, y] = String(what).split(":"), L = S.snap.league || "our league", file = (k) => slug() + "-" + k + ".png";
    if (kind === "score") {
      const g = gameMatchup();
      if (g.a === null || g.b === null) return null;
      const m = scoreInfo(g.w.number, g.a, g.b), c = S.court;
      if (m.state === "live" && c && c.n === m.n && c.a === m.a && c.b === m.b) m.pts = c.score.slice();   // the court's own count
      const line = name(m.a) + " " + fmtPts(m.pts[0], m.proj) + ", " + name(m.b) + " " + fmtPts(m.pts[1], m.proj);
      const head = "Week " + m.n + (m.state === "final" ? ", final: " : m.state === "live" ? ", " + m.when.toLowerCase() + ": " : ", projected: ");
      return { title: "Share the score", what: "score", alt: line, name: file("week-" + m.n + "-score"), url: HOME + "#watch-" + m.n + "-" + m.a + "-" + m.b,
               text: head + line + (m.p !== null && m.state !== "final" ? " (" + pct(m.p) + " to win for " + name(m.a) + ")" : "") + ". Watch it live and make fantasy more fun:",
               draw: () => scoreCard(m) };
    }
    if (kind === "week") {
      const n = +x || curWeek().number, w = weekNo(n), st = w ? weekState(w) : "final", it = st === "upcoming" ? "odds" : "scores";
      return { title: "Share the " + it, what, alt: "Week " + n + " " + it + " in " + L, name: file("week-" + n + "-" + it), url: HOME + "#scores-" + n,
               text: "Week " + n + (st === "final" ? ", the final scores" : st === "live" ? ", the scores so far" : ", the games and the odds") + " in " + L + (/[!?.]$/.test(L) ? " " : ". ") +
                     "See every game and make fantasy more fun:",
               draw: () => weekCard(n) };
    }
    if (kind === "table") {
      const fc = x === "forecast";
      const top = fc ? (S.snap.forecast || []).slice().sort((p, q) => q.p_first - p.p_first).slice(0, 3).map((r) => name(r.team_id) + " " + pct(r.p_first)).join(", ")
                     : (S.snap.standings || []).slice(0, 3).map((r) => r.rank + ". " + name(r.team_id) + " (" + r.record + ")").join(", ");
      return { title: fc ? "Share the forecast" : "Share the standings", what, alt: (fc ? "The season forecast" : "The standings") + " in " + L,
               name: file(fc ? "forecast" : "standings"), url: HOME + "#table",
               text: fc ? "Who finishes first? " + top + ". See the " + L + " forecast and make fantasy more fun:"
                        : "The standings: " + top + ". See who's been lucky in " + L + " and make fantasy more fun:",
               draw: () => tableCard(fc ? "forecast" : "standings") };
    }
    if (kind === "recap") {
      const wk = +x, t = +y, R = recapOf(wk, t);
      if (!R) return null;
      const verb = { W: "beat", L: "lost to", T: "tied" }[R.result] || "played", mvp = (R.top || [])[0];
      const line = name(t) + " " + verb + " " + name(R.opp) + " " + fmt1(+R.pts || 0) + "-" + fmt1(+R.opp_pts || 0);
      return { title: "Share the recap", what, alt: "Week " + wk + " recap: " + line, name: file("week-" + wk + "-recap"), url: HOME + "#recap-" + wk + "-" + t,
               text: "Week " + wk + " recap: " + line + (mvp ? ". MVP: " + mvp[0] + ", " + fmt1(+mvp[3] || 0) + " pts" : "") + ". Watch the recap and make fantasy more fun:",
               draw: () => recapCard(wk, t) };
    }
    if (kind === "trade") {
      const id = String(what).slice(6), tr = tradeById(id);
      if (!tr) return null;
      let [a, b] = tr.teams;
      if (b === S.team) [a, b] = [b, a];
      return { title: "Share the trade", what, alt: "Trade: " + gets(tr, a) + "; " + gets(tr, b), name: file("trade-" + tr.date), url: HOME + "#trade-" + id,
               text: "Trade! " + gets(tr, a) + "; " + gets(tr, b) + ". Watch it at center court and make fantasy more fun:",
               draw: () => tradeCard(tr) };
    }
    if (kind === "deal") {                       // a trade idea from the Team tab: "deal:1:6:123.456:789"
      const d = TEAM.deal(what);
      if (!d) return null;
      const line = d.teams.map((t) => gets(d, t)).join("; ");
      return { title: "Share the trade idea", what, alt: "Trade idea: " + line, name: file("trade-idea"), url: HOME + "#" + d.go,
               text: "What do you think of this trade? " + line + ". See what it does for both teams and make fantasy more fun:",
               draw: () => tradeCard(d, true) };
    }
    if (kind === "player" || kind === "level") {
      const t = S.team, a = API ? S.acct : null;
      if (t === null || (kind === "level" && !a)) return null;
      const who = a ? "level " + a.level + " " + a.title : name(t);
      return { title: kind === "level" ? "Share your level" : "Share your player", what: kind, name: file(kind === "level" ? "level-" + a.level : "my-player"),
               alt: "My player in " + L + (a ? ", " + who : ""), url: HOME + "#join",
               text: kind === "level" ? "Level up! I just reached level " + a.level + ", " + a.title + ". Make your own player in " + L + " and make fantasy more fun:"
                                      : "Meet my player" + (a ? ": " + who + ", " + (a.own || []).length + " things in the closet" : "") + ". Make your own in " + L + " and make fantasy more fun:",
               draw: () => playerCard(t, a, kind === "level" ? "LEVEL UP!" : "") };
    }
    if (kind === "friend") {
      const code = S.friends && S.friends.code;
      if (!code || !connectedAcct()) return null;
      return { title: "Send your friend code", what: kind, name: file("add-me"), alt: "Add me on " + L + ": friend code " + fmtCode(code), url: HOME + "#friend-" + code,
               text: "Add me as a friend on " + L + "'s app with code " + fmtCode(code) + ": we'll see each other's matchups and teams, even in different leagues. Make fantasy more fun:",
               draw: () => codeCard(code) };
    }
    if (kind === "invite") {
      return { title: "Invite friends", what, alt: L + ": live scores, win odds, recaps and a pixel player you dress up", name: file("join-us"), url: HOME + "#join",
               text: "Join " + L + " on our app: live scores, win odds, weekly recaps and a pixel player you dress up. Make fantasy more fun:",
               draw: inviteCard };
    }
    return null;
  }

  const shareBtn = (what, label, chip) => '<button class="' + (chip ? "m-chip" : "m-btn") + ' m-share-btn" type="button" data-share="' + esc(what) + '">' +
    glyph("share", 2) + "<span>" + esc(label) + "</span></button>";
  const shareRow = (what, label) => '<div class="m-row-btns m-share-row">' + shareBtn(what, label) + "</div>";

  function fontReady() {                         // the canvas draws in the pixel font only once it's loaded
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.race([document.fonts.load("32px " + PXF).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  }

  async function openShare(what) {
    const sh = shareSpec(what);
    if (!sh) { toast("Nothing to share here yet"); return; }
    closeShare(true);
    S.share = sh;
    const el = $("#share");
    el.hidden = false;
    document.documentElement.classList.add("m-lock");
    $("#share-title").textContent = sh.title;
    paintShare();
    $(".m-show-card", el).scrollTop = 0;
    $(".m-show-card", el).focus();
    sfx("open");
    try {
      await fontReady();
      const cv = sh.draw();
      sh.blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("no picture"))), "image/png"));
      if (S.share !== sh) return;                // closed (or another one opened) meanwhile
      sh.img = URL.createObjectURL(sh.blob);
      try { sh.file = new File([sh.blob], sh.name, { type: "image/png" }); } catch (e) { sh.file = null; }
      sfx("snap");
    } catch (e) { sh.err = true; }
    if (S.share !== sh) return;
    paintShare();
    if (sh.blob && connectedAcct()) makeLink(sh);
  }

  const linkCache = {};
  async function makeLink(sh) {                  // the card on the accounts server: a short link that unfurls into the picture
    const key = sh.what + ":" + sh.blob.size;
    if (linkCache[key]) { sh.link = linkCache[key]; paintShareRest(); return; }
    sh.linking = true;
    paintShareRest();
    try {
      const png = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(",")[1] || "");
        r.onerror = () => rej(new Error("the picture didn't read"));
        r.readAsDataURL(sh.blob);
      });
      const r = await api("/api/share", { png, title: sh.alt, text: sh.text.replace(/[:\s]+$/, "."), go: sh.url.split("#")[1] || "" });
      sh.link = linkCache[key] = r.url;
    } catch (e) { sh.linkErr = e.message; }
    sh.linking = false;
    if (S.share === sh) paintShareRest();
  }

  const shareUrl = (sh) => sh.link || sh.url;    // the picture's own link once there is one, else the app's
  const canCopyPicture = () => !!(navigator.clipboard && navigator.clipboard.write && window.ClipboardItem);

  function shareLinks(sh) {                      // the caption and the link, for wherever there's no share sheet
    const e = encodeURIComponent, url = shareUrl(sh), all = sh.text + " " + url;
    return [["X", "https://twitter.com/intent/tweet?text=" + e(sh.text) + "&url=" + e(url)],
            ["Facebook", "https://www.facebook.com/sharer/sharer.php?u=" + e(url)],
            ["WhatsApp", "https://wa.me/?text=" + e(all)],
            ["Reddit", "https://www.reddit.com/submit?url=" + e(url) + "&title=" + e(sh.text)],
            ["Email", "mailto:?subject=" + e(sh.alt) + "&body=" + e(sh.text + "\n\n" + url)]];
  }

  function paintShare() {                        // the card, then the rest (the rest repaints alone when the link arrives)
    const sh = S.share;
    if (!sh) return;
    $("#share-body").innerHTML = '<div class="m-show-body m-sh"><figure class="m-sh-fig">' +
      (sh.img ? '<img src="' + sh.img + '" alt="' + esc(sh.alt) + '" width="' + CARD + '" height="' + CARD + '">' :
        '<div class="m-sh-wait">' + (sh.err ? "The picture didn't draw here. The caption and link still go." : "Drawing the card…") + "</div>") +
      "</figure>" + (sh.img && isApple() ? '<p class="m-small m-sh-tip">Or press and hold the picture to save it to Photos.</p>' : "") +
      '<div id="sh-rest"></div></div>';
    paintShareRest();
  }

  function paintShareRest() {
    const sh = S.share, el = $("#sh-rest");
    if (!sh || !el) return;
    const native = typeof navigator.share === "function", pic = !!sh.blob;
    const note = sh.linking ? "Making a link that shows this picture…" :
      sh.link ? "This link shows the picture when it's pasted in Discord, Messages, WhatsApp, X or Facebook, and opens the app right at this." :
      sh.linkErr ? "The picture link didn't work (" + sh.linkErr + "). This link opens the app right at this." :
      API && pic && !(S.acct && S.acct.linked) ? "Sign in and connect your team for links that show the picture. This link opens the app right at this." :
      "The link opens the app right at this" + (sh.url.endsWith("#join") ? ", ready to make an account." : ".");
    el.innerHTML = '<p class="m-sh-text">' + esc(sh.text) + " <span>" + (sh.linking ? "…" : esc(shareUrl(sh))) + "</span></p>" +
      '<div class="m-row-btns m-sh-main">' +
      (native ? '<button class="m-btn m-btn-hi" type="button" data-act="share-native">' + glyph("share", 2) + "Share…</button>" : "") +
      (pic && canCopyPicture() ? '<button class="m-btn' + (native ? "" : " m-btn-hi") + '" type="button" data-act="share-pic">Copy picture</button>' : "") +
      '<button class="m-btn" type="button" data-act="share-copy">Copy link</button>' +
      (pic ? '<button class="m-btn" type="button" data-act="share-save">Save picture</button>' : "") + "</div>" +
      '<div class="m-h"><span>Or post it on</span></div><div class="m-sh-links">' + shareLinks(sh).map(([label, href]) =>
        '<a class="m-chip" href="' + esc(href) + '"' + (href.startsWith("mailto:") ? "" : ' target="_blank" rel="noopener"') + ">" + esc(label) + "</a>").join("") + "</div>" +
      '<p class="m-small m-sh-note" role="status">' + esc(note) + "</p>";
  }

  function shareNative() {                       // the phone's share sheet: the picture when it can take one, the caption and link always
    const sh = S.share;
    if (!sh || typeof navigator.share !== "function") return;
    const data = { title: S.snap.league || "", text: sh.text + " " + shareUrl(sh) };
    if (sh.file && navigator.canShare && navigator.canShare({ files: [sh.file] })) data.files = [sh.file];
    else { data.text = sh.text; data.url = shareUrl(sh); }
    navigator.share(data).then(() => sfx("confirm"), (e) => { if (!e || e.name !== "AbortError") copyShare(); });
  }

  function copyPicture() {                       // the card itself on the clipboard (and the caption, for places that only take text)
    const sh = S.share;
    if (!sh || !sh.blob || !canCopyPicture()) return;
    const text = new Blob([sh.text + " " + shareUrl(sh)], { type: "text/plain" });
    const put = (types) => navigator.clipboard.write([new ClipboardItem(types)]);
    put({ "image/png": sh.blob, "text/plain": text }).catch(() => put({ "image/png": sh.blob }))
      .then(() => { sfx("confirm"); toast("Copied the picture: paste it into a message"); },
            () => toast("This browser won't copy pictures: use Save picture"));
  }

  function copyShare() {                         // the caption and the link (the picture's own link unfurls into it)
    const sh = S.share;
    if (!sh) return;
    const all = sh.text + " " + shareUrl(sh);
    (navigator.clipboard ? navigator.clipboard.writeText(all) : Promise.reject()).then(() => { sfx("confirm"); toast(sh.link ? "Copied: the link shows the picture" : "Copied the caption and link"); },
      () => toast("Couldn't copy here. The link: " + shareUrl(sh)));
  }

  function saveShare() {
    const sh = S.share;
    if (!sh || !sh.img) return;
    const a = document.createElement("a");
    a.href = sh.img;
    a.download = sh.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    sfx("coin");
    toast("Saved " + sh.name);
  }

  function closeShare(quiet) {
    const el = $("#share");
    if (el.hidden) return false;
    el.hidden = true;
    if (S.share && S.share.img) URL.revokeObjectURL(S.share.img);
    S.share = null;
    unlock();
    if (!quiet) sfx("close");
    return true;
  }

  // ---- a shared link, opened: #watch-9-1-6, #scores-9, #recap-8-1, #trade-<id>, #deal-1-6-g123-t456, #join, or a tab's name
  function route() {                             // returns false (nothing), true (a tab), "show" (a recap or trade) or "acct" (signing up)
    const h = decodeURIComponent(location.hash.replace(/^#/, ""));
    if (!h) return false;
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* the link stays: fine */ }
    closeMatch(true);
    TEAM.close(true);
    const go = (tab) => { S.dirty[tab] = true; if (tab === "scores") S.sview = "week"; show(tab); };    // drawn afresh: the week or the game may have changed
    const weekOf = (n) => (weekNo(n) ? n : null);
    let m;
    if ((m = h.match(/^watch-(\d+)-(\d+)-(\d+)$/))) {
      const [n, a, b] = m.slice(1).map(Number);
      if (n === curWeek().number && pairsOf(n).some((p) => p.includes(a) && p.includes(b))) {
        S.watch = S.team !== null && (a === S.team || b === S.team) ? null : { week: n, a, b };   // your own game is just your game
        go("game");
      } else { S.week = weekOf(n); go("scores"); }
      return true;
    }
    if ((m = h.match(/^scores-(\d+)$/))) { S.week = weekOf(+m[1]); go("scores"); return true; }
    if ((m = h.match(/^recap-(\d+)-(\d+)$/))) {
      const wk = +m[1], t = +m[2];
      S.week = weekOf(wk);
      go("scores");
      if (!recapOf(wk, t)) return true;
      openRecap(wk, t);
      return "show";
    }
    if ((m = h.match(/^trade-(.+)$/))) {
      const tr = tradeById(m[1]);
      if (!tr) return false;
      S.week = weekOf(tr.week);
      go("scores");
      openTrade(tr.id);
      return "show";
    }
    if (h.startsWith("deal-")) return TEAM.openLink(h) ? "show" : false;     // a trade idea: who gets whom, and what it does
    if ((m = h.match(/^friend-([A-Za-z]{8})$/))) {    // a friend's code: ready to send them a request
      S.addCode = m[1].toUpperCase();
      if (API && !S.acct && !store.get("session", null)) { S.auth = { mode: "up" }; openAcct(); return "acct"; }
      go("locker");
      setTimeout(() => { const f = $("#locker-friends"); if (f) f.scrollIntoView({ block: "start" }); }, 600);
      return true;
    }
    if (h === "join") {
      if (API && !S.acct && !store.get("session", null)) { S.auth = { mode: "up" }; openAcct(); return "acct"; }
      go("locker");
      return true;
    }
    if (TAB_ORDER.includes(h)) { go(h); return true; }
    return false;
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
        a.ext ? esc(a.ext.name + " · " + a.ext.lname) : esc(a.user) + " · connect your ESPN team") + "</small></span></button>" : "";
    const join = API && !a ? '<div class="m-signin"><p>' + (mode === "pick" ? "Sign in or create your account: a level, coins and an outfit everyone sees, kept from season to season."
      : "Sign in or create your account: your level, coins and outfit, kept from season to season.") +
      '</p><button class="m-btn m-btn-hi" type="button" data-act="signin">Sign in</button></div>' : "";
    body.innerHTML = you + join +
      (mode === "pick" ? "<p>" + (API ? "Or just follow a team (or none) to look around:" : "Pick your team: the Game tab plays your matchup and your team is marked everywhere. You can change it here any time.") + "</p>" : "") +
      (a ? "" : '<div class="m-h"><span>' + (API ? "Follow a team" : "Your team") + '</span></div><div class="m-teams">' + teams +
      '<button class="m-team" type="button" data-team="none" aria-pressed="' + (S.team === null && S.watching) + '"><span>No team: just watching</span></button></div>') +
      (mode === "pick" ? "" : '<div class="m-h"><span>Invite friends</span></div><p class="m-small">Send the league a card and a link: it opens right here, ready to make an account.</p>' +
        shareRow("invite", "Invite friends")) +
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
    unlock();                                      // (sharing from the menu locks the page while the menu's still under it)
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
  const TEAM = window.TCTeam({ S, P, API, $, esc, soft, store, sfx, toast, name, face, glyph, fmt1, signed, pct, title, ordinal, app, espn, espnInfo, leagueTz, today, curWeek,
                               weekState, oppOf, projOf, pWin, shortNames, api, daily, openMenu, shareBtn, tradeRow, unlock, welcome, show });
  const RENDER = { game: renderGame, team: TEAM.render, scores: renderScores, table: renderTable, heat: renderHeat, shop: renderShop, locker: renderLocker };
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
  async function daily(file) {                     // the morning's numbers: snapshot.json, and trade.json for the trade calculator
    const r = await fetch(file, { cache: "no-cache" });
    if (!r.ok) throw new Error("the day's numbers answered " + r.status);
    return r.json();
  }
  async function loadSnap() {
    const s = await daily("snapshot.json");
    const changed = !S.snap || S.snap.as_of !== s.as_of;
    S.snap = s;
    S.snapAt = Date.now();
    if (S.team !== null && !s.team_ids.includes(S.team)) S.team = null;
    return changed;
  }

  let busy = false;
  async function tick(force, woke) {             // every 40 seconds, and on coming back to the app: new points while games are on
    if (!S.snap || (document.hidden && !force)) return;
    TEAM.tick(force, woke);
    if (busy) return;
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
        if (S.match && S.match.state === "live" && S.match.view !== "season") loadMatch(true);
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
      if (!t || TEAM.tap(t)) return;               // (the Team tab's own buttons: team.js)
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
        S.who = null;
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
      if (t.dataset.share) { sfx("tap"); openShare(t.dataset.share); return; }
      if (t.dataset.friend) { openFriend(t.dataset.friend); return; }
      if (t.dataset.fyes || t.dataset.fno) { answerFriend(t.dataset.fyes || t.dataset.fno, !!t.dataset.fyes); return; }
      if (t.dataset.xteam && S.login) { sfx("tap"); linkStart(+t.dataset.xteam, S.login.league); return; }
      if (t.dataset.week) { sfx("tick", { up: +t.dataset.week > weekNow() }); goScores({ sview: "week", week: +t.dataset.week }); return; }
      if (t.dataset.who) { sfx("tick", { up: people().indexOf(+t.dataset.who) > people().indexOf(whoNow()) }); goScores({ sview: "person", who: +t.dataset.who }); return; }
      if (t.dataset.sview) { sfx("tap"); goScores({ sview: t.dataset.sview }); return; }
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
      if (t.dataset.match) { openMatch(t.dataset.match, +t.dataset.walk || null); return; }
      if (t.dataset.mstep && S.match) { stepMatch(+t.dataset.mstep); return; }
      if (t.dataset.mview && S.match) { sfx("tick"); Object.assign(S.match, { view: t.dataset.mview, pick: t.dataset.mview, err: "" }); paintMatch(); loadMatch(); return; }
      if (t.dataset.recap) { const [wk, tm] = t.dataset.recap.split(",").map(Number); closeMatch(true); openRecap(wk, tm); return; }
      if (t.dataset.trade) { openTrade(t.dataset.trade); return; }
      if (t.dataset.replay) { replayTrade(t); return; }
      if (t.dataset.table) { sfx("tap"); S.table = t.dataset.table; renderTable(); return; }
      if (t.dataset.watch) {
        const [a, b] = t.dataset.watch.split(",").map(Number);
        closeMatch(true);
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
      else if (act === "share-close") closeShare();
      else if (act === "friends-load") { S.friendsErr = ""; paintFriends(); loadFriends(true); }
      else if (act === "match-close") closeMatch();
      else if (act === "match-again" && S.match) { sfx("tap"); S.match.err = ""; paintMatch(); loadMatch(true); }
      else if (act === "friend-close") closeFriend();
      else if (act === "friend-remove") removeFriend();
      else if (act === "fwatch") {                 // a friend here: their game on the court
        closeFriend();
        const fa = +t.dataset.a, fb = +t.dataset.b;
        S.watch = S.team !== null && (fa === S.team || fb === S.team) ? null : { week: curWeek().number, a: fa, b: fb };   // against you: your game
        S.dirty.game = true;
        show("game", true);
      }
      else if (act === "login-other") { S.login = { step: "other" }; renderAcct(); sfx("tap"); const i = $("#xl-in"); if (i) i.focus(); }
      else if (act === "share-native") shareNative();
      else if (act === "share-copy") copyShare();
      else if (act === "share-pic") copyPicture();
      else if (act === "share-save") saveShare();
      else if (act === "to-dress") { closeShow(); closeAcct(); show("locker", true); openDress("dress", t.dataset.part); }   // (not data-cat: that's the Shop's shelves)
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
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTop(); });
    backButton();
    window.addEventListener("hashchange", () => { if (S.snap) route(); });       // a shared link tapped while the app is open
    document.addEventListener("input", (e) => TEAM.typed(e.target));
    document.addEventListener("change", (e) => TEAM.picked(e.target));
    document.addEventListener("submit", (e) => {
      if (TEAM.submit(e.target.dataset.form)) e.preventDefault();
      if (e.target.dataset.form === "tag") { e.preventDefault(); saveTag(); }
      if (e.target.dataset.form === "code") { e.preventDefault(); linkWithCode(); }
      if (e.target.dataset.form === "signin") { e.preventDefault(); doSignin(); }
      if (e.target.dataset.form === "signup") { e.preventDefault(); doSignup(); }
      if (e.target.dataset.form === "reset1") { e.preventDefault(); doReset(1); }
      if (e.target.dataset.form === "reset2") { e.preventDefault(); doReset(2); }
      if (e.target.dataset.form === "friend") { e.preventDefault(); addFriend(); }
      if (e.target.dataset.form === "xleague") { e.preventDefault(); findLeague(); }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(false, true); });
    window.addEventListener("online", () => { S.offline = false; tick(true); });
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.install = e; });
    if (window.matchMedia) {
      const mq = matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", applyTheme);
    }
  }

  const closeTop = () => closeShare() || TEAM.back() || closeFriend() || closeMatch() || closeShow() || closeDress() || closeAcct() || closeMenu();

  /* The phone's Back button, or a swipe back, closes what's on top instead of leaving the app. While something covers the
     page the history holds one extra step for Back to use up; closing it any other way takes that step out again. */
  function backButton() {
    const covered = () => COVERS.some((x) => !$(x).hidden);
    let step = false, ours = 0;                  // ours: steps back the app took itself, not the person
    const keep = () => {
      if (covered() === step) return;
      if (step) { step = false; ours++; history.back(); return; }
      try { history.pushState({ over: 1 }, ""); step = true; } catch (e) { /* too many in a row for Safari: Back leaves, this once */ }
    };
    try { history.scrollRestoration = "manual"; } catch (e) { /* fine */ }
    const watch = new MutationObserver(keep);
    COVERS.forEach((x) => watch.observe($(x), { attributes: true, attributeFilter: ["hidden"] }));
    window.addEventListener("popstate", () => {
      if (ours) { ours--; return; }
      const pressed = step && !location.hash;    // (a hash is a link being followed: route() sees to it)
      step = false;
      if (pressed) { closeTop(); keep(); }
    });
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
    const routed = route();                      // a shared link: the game, the scores, a recap, a trade, signing up…
    if (S.team === null && !S.watching && !store.get("session", null)) {
      if (routed === "show") S.afterShow = () => openMenu("pick");             // after the recap or trade they came for
      else if (routed !== "acct") openMenu("pick");
    }
    refreshAccount();
    tick(true);
    setInterval(tick, P.POLL_S * 1000);
  }

  start();
})();
