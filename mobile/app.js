/* The phone app (tradecalc/mobile.py builds it; see docs/design.md, "The phone app").

   Four tabs over one day's snapshot (snapshot.json: the Discord bot's numbers, rebuilt every morning) and
   ESPN's live scores, read straight from the phone:
     Game    your matchup as the live court (court.js, the website's court) and its projected final
     Scores  every matchup of a week: live, final or ahead
     Table   standings with expected records, and the season forecast
     Heat    every team as its pixel player, on fire or under a cloud
   While NBA games are on, the app looks at ESPN every 40 seconds (plays.js turns the box scores into
   possessions); finished days are kept on the phone. Text reaches the page through esc() or textContent. */
(() => {
  "use strict";
  const P = window.TCPlays;
  const ART = __ART__;
  const SITE = __SITE__;
  const VERSION = document.documentElement.getAttribute("data-v") || "dev";
  const MIN = 60e3;
  const API = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/";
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
    snap: null, snapAt: 0, team: store.get("team", null), tab: "game", watch: null, week: null,
    table: "standings", scores: {}, courts: {}, gameGen: 0, dirty: {}, air: false, offline: false, install: null,
  };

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
      const r = await fetch(API + E.season + "/segments/0/leagues/" + E.league_id + "?" + qs,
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
  const lookOf = (t, i) => ((app().looks || {})[String(t)] || [])[i || 0] || ["crop", 2, 0, 0, "23"];
  const kitOf = (t) => (app().kits || {})[String(t)] || ["#00a3ad", "#00737a", "#f4efe1", "#f4efe1", "#5b2a86", "#ffffff"];

  function baller(look, face, kit) {
    const [hair, skin, hc, shades, number] = look;
    const sk = ART.skins[skin] || ART.skins[2], num = String(number);
    const style = "width:" + ART.size[0] + "em;height:" + ART.size[1] + "em;--sk:" + sk[0] + ";--skd:" + sk[1] +
      ";--hr:" + (ART.hair[hc] || ART.hair[0]) + ";--j:" + kit[0] + ";--jd:" + kit[1] + ";--jt:" + kit[2] + ";--sh:" + kit[3] +
      ";--she:" + kit[4] + ";--hb:" + (kit[5] || "#ffffff");
    const digits = [...num].map((ch, i) => '<i class="tc-n tc-n' + (num.length === 2 ? i + 1 : 0) + " tc-d" + esc(ch) + '"></i>').join("");
    const f = ART.faces.includes(face) ? face : "ready";
    return '<span class="tc-px tc-bl tc-h-' + esc(hair) + " tc-m-" + f + '" style="' + esc(style) + '" aria-hidden="true">' +
      '<i class="tc-l0"></i><i class="tc-l1"></i><i class="tc-l2"></i>' + (shades ? '<i class="tc-l3"></i>' : "") + digits + "</span>";
  }

  function face(t, mood) {                       // the player's head and shoulders, for lists
    const look = lookOf(t, 0), top = Math.max(0, (ART.hairTop[look[0]] || 4) - 1);
    return '<span class="m-face" aria-hidden="true">' + baller(look, mood || "ready", kitOf(t)).replace('style="', 'style="top:-' + top + "em;") + "</span>";
  }

  // ------------------------------------------------------------------------------------------ Game
  function gameMatchup() {
    const w = curWeek();
    if (S.watch && S.watch.week === w.number) return { w, a: S.watch.a, b: S.watch.b, mine: false };
    if (S.team === null) return { w, a: null, b: null, mine: true };
    return { w, a: S.team, b: oppOf(w.number, S.team), mine: true };
  }

  function renderGame() {
    const el = $("#panel-game"), g = gameMatchup();
    S.gameGen++;
    if (g.a === null) {
      el.innerHTML = '<div class="m-empty"><p>Pick your team to see your game.</p><button class="m-btn m-btn-hi" type="button" data-menu="pick">Pick your team</button></div>';
      return;
    }
    if (g.b === null) {
      el.innerHTML = '<div class="m-empty"><p>' + esc(name(g.a)) + " has no game in week " + g.w.number + ".</p></div>";
      return;
    }
    const watch = g.mine ? "" : '<div class="m-watch"><span>Watching <b>' + esc(name(g.a)) + "</b> vs <b>" + esc(name(g.b)) +
      '</b></span><button class="m-chip" type="button" data-act="mine">My game</button></div>';
    el.innerHTML = installBanner() + watch + '<div id="court-slot"><div class="tc-card m-empty">Warming up the court…</div></div>' +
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
             teams: [{ name: name(g.a), looks: (app().looks || {})[String(g.a)] || [] },
                     { name: name(g.b), looks: (app().looks || {})[String(g.b)] || [] }] };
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
      (state === "live" ? '<p class="m-note">Scores are live from ESPN; win chances are from this morning\'s projection.</p>' : "");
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
    const t = f.team_id, look = lookOf(t, 0), top = ART.hairTop[look[0]] === undefined ? 4 : ART.hairTop[look[0]];
    let scene = "";
    if (f.state === "fire") scene += '<span class="tc-px tc-fire"><i></i></span>';
    else if (f.state === "hot") scene += '<span class="tc-px tc-embers"><i></i></span>';
    scene += baller(look, f.face, kitOf(t));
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

  function openMenu(mode) {
    const theme = store.get("theme", "auto"), body = $("#sheet-body");
    $("#sheet-title").textContent = mode === "pick" ? "Who are you?" : "Menu";
    const teams = S.snap.teams.slice().sort((a, b) => a.name.localeCompare(b.name)).map((t) =>
      '<button class="m-team" type="button" data-team="' + t.id + '" aria-pressed="' + (t.id === S.team) + '">' + face(t.id) + "<span>" + esc(t.name) + "</span></button>").join("");
    body.innerHTML =
      (mode === "pick" ? "<p>Pick your team: the Game tab plays your matchup and your team is marked everywhere. You can change it here any time.</p>" : "") +
      '<div class="m-h"><span>Your team</span></div><div class="m-teams">' + teams + "</div>" +
      '<div class="m-h"><span>Theme</span></div><div class="m-seg" role="group" aria-label="Theme">' +
      [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([k, t]) => '<button type="button" data-theme="' + k + '" aria-pressed="' + (theme === k) + '">' + t + "</button>").join("") + "</div>" +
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
    if (sheet.dataset.mode === "pick" && S.team === null) return;      // a team first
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
  const RENDER = { game: renderGame, scores: renderScores, table: renderTable, heat: renderHeat };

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
  }

  function rerenderAll() {
    for (const t of Object.keys(RENDER)) {
      if (t === S.tab) RENDER[t]();
      else S.dirty[t] = true;
    }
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
        try { if (await loadSnap()) rerenderAll(); } catch (e) { /* keep today's */ }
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
      if (await loadSnap()) rerenderAll();
      S.offline = false;
    } catch (e) { S.offline = true; toast("No connection: showing what's saved"); }
    await tick(true);
    b.classList.remove("m-spin");
  }

  // ------------------------------------------------------------------------------------------ taps
  function wire() {
    document.addEventListener("click", (e) => {
      const t = e.target.closest("button, a");
      if (!t) return;
      if (t.classList.contains("m-tab")) { show(t.dataset.tab, true); return; }
      if (t.id === "menu-btn") { openMenu(); return; }
      if (t.id === "sync") { sync(); return; }
      if (t.hasAttribute("data-close")) { closeMenu(); return; }
      if (t.dataset.menu) { openMenu(t.dataset.menu); return; }
      if (t.dataset.team) {
        S.team = +t.dataset.team;
        S.watch = null;
        store.set("team", S.team);
        $$(".m-team").forEach((x) => x.setAttribute("aria-pressed", String(x === t)));
        if ($("#sheet").dataset.mode === "pick") closeMenu();
        rerenderAll();
        return;
      }
      if (t.dataset.theme) {
        store.set("theme", t.dataset.theme);
        $$("[data-theme]").forEach((x) => x.setAttribute("aria-pressed", String(x === t)));
        applyTheme();
        return;
      }
      if (t.dataset.week) { S.week = +t.dataset.week; renderScores(); return; }
      if (t.dataset.table) { S.table = t.dataset.table; renderTable(); return; }
      if (t.dataset.watch) {
        const [a, b] = t.dataset.watch.split(",").map(Number);
        S.watch = a === S.team || b === S.team ? null : { week: curWeek().number, a, b };
        S.dirty.game = true;
        show("game", true);
        return;
      }
      const act = t.dataset.act;
      if (act === "mine") { S.watch = null; renderGame(); }
      else if (act === "no-tip") { store.set("noInstallTip", true); const b = t.closest(".m-banner"); if (b) b.remove(); }
      else if (act === "install" && S.install) { S.install.prompt(); S.install = null; }
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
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
    pruneDays(curWeek().number);
    paintSub();
    show("game");
    if (S.team === null) openMenu("pick");
    tick(true);
    setInterval(tick, P.POLL_S * 1000);
  }

  start();
})();
