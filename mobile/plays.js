/* The week's head-to-head as a basketball game: tradecalc/playbyplay.py in JavaScript, for the phone app.

   The same rules and the same numbers as the website's court: every game one of a team's active players plays
   is a possession worth his fantasy points, the days already played come from ESPN's box scores (one a day),
   and while games are on each player's new points since the last look become a new possession.
   tradecalc/tests/test_mobile.py runs both versions on the same box scores and checks they agree play by play.

   Nothing here touches the page or the network: the app fetches, this turns what came back into plays.
   Dates are "YYYY-MM-DD" strings (the league's calendar days); times are epoch milliseconds. */
(function (root, make) {
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TCPlays = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const POLL_S = 40;                                // how often to look for new points while games are on
  const BENCH = new Set([12, 13]);                  // ESPN lineup slots whose points don't count
  const STATS = { PTS: "0", REB: "6", AST: "3", STL: "2", BLK: "1", "3PM": "17", FGM: "13", FTM: "15", TO: "11",
                  MIN: "40" };
  const SHOWN = ["PTS", "REB", "AST", "3PM", "STL", "BLK"];
  const MAX_REPLAY = 26;
  const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
  const BEFORE_TIP = 10 * MIN, AFTER_TIP = 3.5 * HOUR, GAME_LEN = 2.5 * HOUR;
  const WEEKDAY = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const GROUPED = -1, CORRECTION = -2, DAY_TOTAL = -3;   // possessions that aren't one player's game

  const r2 = (x) => Math.round(x * 100) / 100;
  const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
  const fmtG = (v) => String(+(+v).toPrecision(6));    // Python's "{:g}" for the numbers a stat line holds

  // ------------------------------------------------------------------------------------------ the calendar
  const utc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const addDays = (d, n) => isoOf(utc(d) + n * DAY);
  const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
  const spOf = (d, firstDay) => daysBetween(firstDay, d) + 1;   // ESPN's scoring period (1 = opening night)

  function dayLabel(d) {                                        // "WED DEC 16"
    const t = new Date(utc(d));
    return WEEKDAY[(t.getUTCDay() + 6) % 7] + " " + MONTHS[t.getUTCMonth()] + " " + t.getUTCDate();
  }

  function today(tz, now) {                                     // the league's date (Eastern) right now
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date(now === undefined ? Date.now() : now));
  }

  // ------------------------------------------------------------------------------------------ ESPN
  function gameId(x) {
    if (typeof x === "number") return Math.trunc(x);
    const s = String(x || "").trim();
    return /^[-+]?\d+$/.test(s) ? parseInt(s, 10) : 0;
  }

  /* One day's box score for a matchup: each team's active players who played (bench and IR don't count), each
     team's total for the day when ESPN gives one, and the NBA teams of everyone on both rosters. */
  function parseDay(raw, sp) {
    const boxes = {}, totals = {}, pro = new Set();
    for (const m of (raw && raw.schedule) || []) {
      for (const side of ["home", "away"]) {
        const t = m[side];
        if (!t) continue;
        const tid = parseInt(t.teamId, 10);
        const bySp = t.pointsByScoringPeriod || {};
        if (Object.prototype.hasOwnProperty.call(bySp, String(sp))) totals[tid] = +bySp[String(sp)] || 0;
        const games = [];
        for (const e of (t.rosterForCurrentScoringPeriod || {}).entries || []) {
          const ppe = e.playerPoolEntry || {}, pl = ppe.player || {};
          if (pl.proTeamId) pro.add(pl.proTeamId);
          if (BENCH.has(e.lineupSlotId)) continue;
          const st = (pl.stats || []).find((s) => s.scoringPeriodId === sp && s.statSourceId === 0);
          if (!st) continue;                                    // no game that day
          const rs = st.stats || {};
          const fp = +("appliedTotal" in st ? st.appliedTotal : ppe.appliedStatTotal) || 0;
          if (!rs[STATS.MIN] && !fp) continue;                  // on the roster, didn't get in
          const stats = {};
          for (const k in STATS) stats[k] = +rs[STATS[k]] || 0;
          games.push({ pid: parseInt(pl.id || 0, 10) || 0, name: pl.fullName || "?", jersey: String(pl.jersey || ""),
                       fp, stats, game: gameId(st.externalId) });
        }
        boxes[tid] = games;
      }
    }
    return { boxes, totals, pro: [...pro] };
  }

  /* Each team's points per scoring period from ESPN's scores for the week (view mMatchupScore): the fallback
     when a day's box score won't load, and every matchup's live total. */
  function parseScores(raw) {
    const out = {};
    for (const m of (raw && raw.schedule) || []) {
      for (const side of ["home", "away"]) {
        const t = m[side];
        if (!t) continue;
        const live = t.totalPointsLive, total = live === undefined || live === null ? t.totalPoints : live;
        out[parseInt(t.teamId, 10)] = { total: +total || 0, days: t.pointsByScoringPeriod || {} };
      }
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------ both teams' players
  const NBA = ["", "ATL", "BOS", "NO", "CHI", "CLE", "DAL", "DEN", "DET", "GS", "HOU", "IND", "LAC", "LAL", "MIA", "MIL", "MIN", "BKN",
               "NY", "ORL", "PHI", "PHX", "POR", "SAC", "SA", "OKC", "UTAH", "WSH", "TOR", "MEM", "CHA"];   // by ESPN's team id
  const POSITIONS = ["", "PG", "SG", "SF", "PF", "C"];
  const HURT = { OUT: "OUT", DAY_TO_DAY: "DTD", QUESTIONABLE: "Q", DOUBTFUL: "D", SUSPENSION: "SUSP", INJURY_RESERVE: "IR" };
  const SLOTS = [[0, "PG"], [1, "SG"], [2, "SF"], [3, "PF"], [4, "C"], [5, "G"], [6, "F"], [7, "SG/SF"], [8, "G/F"], [9, "PF/C"],
                 [10, "F/C"], [11, "UTIL"]];        // the lineup, in ESPN's order
  const BE = 12, IR = 13, GP = "42";                // (GP: ESPN's stat for games played)

  function playerOf(e) {                            // a roster entry's player
    const pl = (e.playerPoolEntry || {}).player || {};
    return { id: parseInt(pl.id || e.playerId || 0, 10) || 0, name: pl.fullName || "?", pro: pl.proTeamId || 0, nba: NBA[pl.proTeamId] || "",
             pos: POSITIONS[pl.defaultPositionId] || "", hurt: HURT[pl.injuryStatus] || "" };
  }

  /* A matchup's two teams (views mMatchupScore and mScoreboard, for one scoring period): { team id: { total, players } }.
     slot: the player's place in that day's lineup (null: scored for the team this week, but isn't on it any more); day: points
     that day (null: no box score); week: points that counted for the team this week (null: no game of theirs has counted). */
  function parseMatchup(raw, sp) {
    const out = {};
    for (const m of (raw && raw.schedule) || []) {
      for (const side of ["home", "away"]) {
        const t = m[side];
        if (!t) continue;
        const by = new Map();
        const get = (e) => {
          const p = playerOf(e);
          if (!by.has(p.id)) by.set(p.id, { ...p, slot: null, day: null, week: null });
          return by.get(p.id);
        };
        for (const e of (t.rosterForCurrentScoringPeriod || {}).entries || []) {
          const ppe = e.playerPoolEntry || {}, p = get(e);
          const st = ((ppe.player || {}).stats || []).find((x) => x.scoringPeriodId === sp && x.statSourceId === 0);
          p.slot = e.lineupSlotId;
          if (st) p.day = +("appliedTotal" in st ? st.appliedTotal : ppe.appliedStatTotal) || 0;
        }
        for (const e of (t.rosterForMatchupPeriod || {}).entries || []) get(e).week = +(e.playerPoolEntry || {}).appliedStatTotal || 0;
        const live = t.totalPointsLive;
        out[parseInt(t.teamId, 10)] = { total: +(live === undefined || live === null ? t.totalPoints : live) || 0, players: [...by.values()] };
      }
    }
    return out;
  }

  // Rosters as they are now (view mRoster), each player with their fantasy points a game this season (avg; null before a first game).
  function parseRosters(raw, season) {
    const out = {}, id = "00" + season;             // ESPN's name for the season so far
    for (const t of (raw && raw.teams) || []) {
      const es = (t.roster || {}).entries;
      if (!es) continue;
      out[parseInt(t.id, 10)] = { players: es.map((e) => {
        const st = (((e.playerPoolEntry || {}).player || {}).stats || []).find((x) => x.id === id);
        return { ...playerOf(e), slot: e.lineupSlotId, avg: st && +(st.stats || {})[GP] > 0 ? +st.appliedAverage || 0 : null };
      }) };
    }
    return out;
  }

  /* Two teams' players face to face: [{ key, rows: [[label, a, b], ...] }], where a or b is null when a side has nobody there.
     "today": that day's lineups slot by slot (key start, bench, ir). "week", "season": best against best (key all), by the week's
     points or the season's average; whoever has none comes last, those on injured reserve at the very end. */
  function faceoff(view, a, b) {
    const num = (v) => (v === null || v === undefined ? -1e6 : v);
    const pair = (x, y, label) => Array.from({ length: Math.max(x.length, y.length) }, (_, i) => [label(i), x[i] || null, y[i] || null]);
    const by = (k) => (p, q) => num(q[k]) - num(p[k]) || (p.slot === IR) - (q.slot === IR) || p.name.localeCompare(q.name);
    if (view !== "today") {
      const k = view === "week" ? "week" : "avg";
      return [{ key: "all", rows: pair(a.slice().sort(by(k)), b.slice().sort(by(k)), (i) => String(i + 1)) }];
    }
    const at = (ps, slot) => ps.filter((p) => p.slot === slot).sort(by("day"));
    const start = [];
    for (const [slot, name] of SLOTS) start.push(...pair(at(a, slot), at(b, slot), () => name));
    return [{ key: "start", rows: start }, { key: "bench", rows: pair(at(a, BE), at(b, BE), () => "BE") },
            { key: "ir", rows: pair(at(a, IR), at(b, IR), () => "IR") }].filter((g) => g.rows.length);
  }

  // An NBA team's game among one day's ([tip, home, away, id], ...), or null.
  const gameOf = (games, pro) => (games || []).find((g) => pro && (g[1] === pro || g[2] === pro)) || null;

  /* An NBA team's games on these days (tips: { scoring period: that day's games }) that haven't tipped off by `now` (0: all of
     them); null when the tip-off times don't reach these days. */
  function gamesLeft(tips, sps, pro, now) {
    if (!sps.some((sp) => tips[String(sp)])) return null;
    return sum(sps, (sp) => { const g = gameOf(tips[String(sp)], pro); return g && g[0] > now ? 1 : 0; });
  }

  // ------------------------------------------------------------------------------------------ tip-offs
  // games: [[tip, home NBA team id, away NBA team id, game id], ...] for one day; teams: a Set of NBA team ids.
  const tipsOf = (games, teams) => games.filter((g) => !teams || teams.has(g[1]) || teams.has(g[2]))
    .map((g) => g[0]).sort((a, b) => a - b);

  function onAir(games, teams, now) {             // a game starts within 10 minutes or started under 3½ hours ago
    const t = tipsOf(games, teams);
    return t.length > 0 && t[0] - BEFORE_TIP <= now && now <= t[t.length - 1] + AFTER_TIP;
  }

  function stillToCome(games, teams, now) {
    const t = tipsOf(games, teams);
    return t.length > 0 && now <= t[t.length - 1] + AFTER_TIP;
  }

  function clock(ms, tz) {                         // "7:00 PM EST"
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true,
                                                     timeZoneName: "short" }).formatToParts(new Date(ms));
    const get = (k) => (parts.find((p) => p.type === k) || {}).value || "";
    return (get("hour") + ":" + get("minute") + " " + get("dayPeriod").toUpperCase() + " " + get("timeZoneName")).trim();
  }

  function tonightLine(games, teams, now, tz) {
    const t = tipsOf(games, teams);
    if (!t.length) return "No games tonight for these two teams";
    const on = t.filter((x) => x <= now && now <= x + GAME_LEN).length;
    const nxt = t.find((x) => x > now);
    if (on) return on + " game" + (on > 1 ? "s" : "") + " on now" + (nxt ? " · next tip " + clock(nxt, tz) : "");
    if (nxt) return "Next tip " + clock(nxt, tz);
    return "That's all tonight · final numbers come in overnight";
  }

  const tipTable = (days) => {                     // game id -> tip-off, from one or more days of games
    const out = {};
    for (const games of days) for (const g of games || []) out[g[3]] = g[0];
    return out;
  };

  // ------------------------------------------------------------------------------------------ the season
  /* One team's every week, from the day's snapshot: who it plays, its chance to win (for a week that's been played, the
     chance it had going in), how it went ("W", "L" or "T"; "" until the result is in) and the final score, its own first.
     A week without a game has opp: null. */
  function season(snap, t) {
    const ids = snap.team_ids || [], num = (p) => (typeof p === "number" ? p : null);
    return (snap.weeks || []).map(({ number: n }) => {
      const r = ((snap.results || {})[n] || []).find((x) => x.home === t || x.away === t);
      if (r) {
        const home = r.home === t, won = r.winner === (home ? "HOME" : "AWAY"), lost = r.winner === (home ? "AWAY" : "HOME");
        return { n, opp: home ? r.away : r.home, p: num(home ? r.p_home : r.p_away), res: won ? "W" : lost ? "L" : "T",
                 pts: home ? [r.home_total, r.away_total] : [r.away_total, r.home_total] };
      }
      const g = ((snap.schedule || {})[n] || []).find((x) => x.includes(t)), other = g ? (g[0] === t ? g[1] : g[0]) : null;
      const row = ((snap.odds || {})[n] || [])[ids.indexOf(t)];
      return { n, opp: other === undefined ? null : other, p: row && other != null ? num(row[ids.indexOf(other)]) : null, res: "", pts: null };
    });
  }

  /* A name for a crowded table: a team's first word ("Luca's"), with the next when it's under four letters ("No Ant"). A
     first word that several teams share ("Team Smith", "Team Jones") says nothing, so theirs start at the second. */
  function briefs(teams) {
    const words = (t) => String(t.name).trim().split(/\s+/), first = (t) => words(t)[0].toLowerCase(), out = {};
    for (const t of teams) {
      let w = words(t);
      if (w.length > 1 && teams.some((x) => x.id !== t.id && first(x) === first(t))) w = w.slice(1);
      out[t.id] = w.length > 1 && w[0].length < 4 ? w[0] + " " + w[1] : w[0];
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------ plays
  function short(name) {                           // "Victor Wembanyama" -> "V. Wembanyama"
    const parts = String(name).trim().split(/\s+/).filter(Boolean);
    return parts.length < 2 ? name : parts[0][0] + ". " + parts.slice(1).join(" ");
  }

  function lineOf(stats, kind, plus) {             // "39 PTS 12 REB 2 3PM", at most three stats
    const have = {};
    for (const k of SHOWN) { const v = stats[k] || 0; if (v > 0) have[k] = v; }
    const pick = [];
    if ("PTS" in have) pick.push("PTS");
    if (kind === "three" && "3PM" in have) pick.push("3PM");
    const rest = Object.keys(have).filter((k) => !pick.includes(k))
      .sort((a, b) => have[b] - have[a] || SHOWN.indexOf(a) - SHOWN.indexOf(b));
    pick.push(...rest.slice(0, Math.max(0, 3 - pick.length)));
    return pick.sort((a, b) => SHOWN.indexOf(a) - SHOWN.indexOf(b))
      .map((k) => (plus ? "+" : "") + fmtG(have[k]) + " " + k).join(" ");
  }

  function kindOf(pts, stats, live) {
    const g = (k) => stats[k] || 0;
    if (pts < 0) return "turnover";
    if (pts === 0) return "brick";
    if (live) {
      if (g("PTS") <= 0) {
        for (const [s, k] of [["BLK", "block"], ["STL", "steal"], ["AST", "dime"], ["REB", "board"]]) if (g(s) > 0) return k;
        return "freethrow";
      }
      if (g("3PM") > 0) return "three";
      if (g("FTM") > 0 && g("FGM") <= 0) return "freethrow";
      if (g("PTS") >= 6 && pts >= 10) return "dunk";
      return g("REB") > 0 || g("BLK") > 0 ? "layup" : "jumper";
    }
    if (pts < 10) return "freethrow";
    if (pts >= 45) return "dunk";
    if (g("3PM") >= 3 || (pts >= 25 && g("3PM") >= 2)) return "three";
    if (g("REB") >= 10 && g("PTS") < 15) return "putback";
    if (g("REB") >= 8 || g("BLK") >= 2) return "layup";
    return pts >= 18 ? "jumper" : "layup";
  }

  function play(day, team, b, n, delta, tonight) {
    const kind = b.pid === CORRECTION ? "adjust" : kindOf(b.fp, b.stats, !!delta);
    return { id: day + "." + team + "." + b.pid + "." + (n || 0), day, team, who: b.pid < 0 ? b.name : short(b.name),
             jersey: b.jersey, pts: r2(b.fp), line: lineOf(b.stats, kind, !!delta), kind, live: !!tonight };
  }

  function order(a, b, tips) {                     // tip-off order, smaller nights of a slot first, teams alternating
    const tip = (x) => (x.pid === CORRECTION ? Infinity : tips[x.game] || 0);
    const by = (x, y) => (tip(x) - tip(y)) || (x.fp - y.fp);
    const qa = [...a].sort(by), qb = [...b].sort(by), out = [];
    let last = 1;
    while (qa.length || qb.length) {
      let pick;
      if (qa.length && qb.length) {
        const ta = tip(qa[0]), tb = tip(qb[0]);
        pick = ta < tb ? 0 : tb < ta ? 1 : 1 - last;
      } else pick = qa.length ? 0 : 1;
      out.push([pick, (pick === 0 ? qa : qb).shift()]);
      last = pick;
    }
    return out;
  }

  function group(games, keep) {                    // the `keep` biggest nights and the rest as one ("4 more")
    if (games.length <= keep) return games;
    const ranked = [...games].sort((x, y) => y.fp - x.fp), rest = ranked.slice(keep);
    return ranked.slice(0, keep).concat([{ pid: GROUPED, name: rest.length + " more", jersey: "",
                                           fp: r2(sum(rest, (x) => x.fp)), stats: {},
                                           game: Math.max(...rest.map((x) => x.game)) }]);
  }

  function fold(days, limit) {
    const n = (k) => sum(days, ([, a, b]) => sum([a, b], (g) => Math.min(g.length, k) + (g.length > k ? 1 : 0)));
    if (n(1e6) <= limit) return days;
    let keep = 1;
    for (let k = 1; k < 30; k++) if (n(k) <= limit) keep = k;
    return days.map(([d, a, b]) => [d, group(a, keep), group(b, keep)]);
  }

  function settle(games, total) {                  // a stat correction, so the court ends on ESPN's score
    if (total === undefined || total === null) return games;
    const diff = r2(total - sum(games, (x) => x.fp));
    return Math.abs(diff) >= 0.5
      ? games.concat([{ pid: CORRECTION, name: "Stat correction", jersey: "", fp: diff, stats: {}, game: 0 }]) : games;
  }

  const newTonight = (key) => ({ key, seen: {}, plays: [], count: {}, looked: false });

  /* A possession for every player whose points changed since the last look (his whole game so far on the
     first look), added to tonight's; returns all of tonight's possessions. */
  function tonightPlays(T, boxes, you, them, day, tips) {
    const changed = [[], []], first = {};
    [[0, you], [1, them]].forEach(([team, tid]) => {
      for (const b of boxes[tid] || []) {
        const k = team + ":" + b.pid;
        const [fp0, st0] = T.seen[k] || [0, {}];
        if (Math.abs(b.fp - fp0) < 0.05) continue;
        const st = {};
        for (const s in b.stats) st[s] = b.stats[s] - (st0[s] || 0);
        changed[team].push({ pid: b.pid, name: b.name, jersey: b.jersey, fp: r2(b.fp - fp0), stats: st, game: b.game });
        first[k] = !(k in T.seen);
        T.seen[k] = [b.fp, Object.assign({}, b.stats)];
      }
    });
    for (const [team, b] of order(changed[0], changed[1], tips)) {
      const k = team + ":" + b.pid, n = T.count[k] || 0;
      T.count[k] = n + 1;
      T.plays.push(play(day, team, b, n, !(first[k] && !T.looked), true));
    }
    T.looked = true;
    return T.plays;
  }

  /* The week's possessions up to now (playbyplay.week_feed). week: {number, start, end}; getDay(sp): that day's
     parseDay() or null when it didn't load (the day then falls back to each team's total from o.totals,
     {"0:<sp>": points, "1:<sp>": points}); o.tonight: today's newTonight() while the week is on; o.todayDay:
     today's parseDay() when the app just looked (null: no new look). */
  function weekFeed(week, firstDay, day0, you, them, getDay, o) {
    o = o || {};
    const tips = o.tips || {}, totals = o.totals || {};
    const dates = Array.from({ length: daysBetween(week.start, week.end) + 1 }, (_, i) => addDays(week.start, i));
    const labels = dates.map(dayLabel);
    if (day0 < week.start) return { status: "pregame", plays: [], score: [0, 0], dayNow: null, labels, source: "espn" };
    const status = day0 > week.end ? "final" : "live";
    const played = [];
    let source = "espn";
    for (let i = 0; i < dates.length && dates[i] < day0; i++) {
      const sp = spOf(dates[i], firstDay), d = getDay(sp);
      let a, b;
      if (d) {
        a = settle(d.boxes[you] || [], d.totals[you]);
        b = settle(d.boxes[them] || [], d.totals[them]);
      } else {
        source = "totals";
        const one = (t) => (t ? [{ pid: DAY_TOTAL, name: "Day total", jersey: "", fp: t, stats: {}, game: 0 }] : []);
        a = one(totals["0:" + sp]);
        b = one(totals["1:" + sp]);
      }
      played.push([i + 1, a, b]);
    }
    const plays = [];
    for (const [i, a, b] of fold(played, MAX_REPLAY)) for (const [team, x] of order(a, b, tips)) plays.push(play(i, team, x));
    let dayNow = null;
    if (status === "live") {
      dayNow = daysBetween(week.start, day0) + 1;
      if (o.tonight) {
        if (o.todayDay) tonightPlays(o.tonight, o.todayDay.boxes, you, them, dayNow, tips);
        plays.push(...o.tonight.plays);
      }
    }
    const score = [r2(sum(plays.filter((p) => p.team === 0), (p) => p.pts)), r2(sum(plays.filter((p) => p.team === 1), (p) => p.pts))];
    return { status, plays, score, dayNow, labels, source };
  }

  return { POLL_S, STATS, MAX_REPLAY, GROUPED, CORRECTION, DAY_TOTAL, NBA, POSITIONS, HURT, SLOTS, BE, IR, GP, addDays, daysBetween, spOf, dayLabel, today,
           parseDay, parseScores, parseMatchup, parseRosters, faceoff, season, briefs, gameOf, gamesLeft, onAir, stillToCome, tonightLine, clock, tipTable, short, lineOf, kindOf, play,
           order, group, fold, settle, newTonight, tonightPlays, weekFeed };
});
