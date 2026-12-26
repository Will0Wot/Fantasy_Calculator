/* Rosters, pickups, waivers and trades for the phone app's Team tab, worked out from ESPN's public league data.

   Nothing here touches the page or the network. The app (app.js) fetches; this says what to ask ESPN for (ask), turns
   the answers into players, teams and rules, and settles what a move raises: whether it fits the league's rules, what
   it changes this week, how a trade leaves both rosters, which lineup is best on a day, and the ESPN page that makes
   it official (links: ESPN lets no other app make a move, so the last tap is always on ESPN).
   tradecalc/tests/test_moves.py runs all of it under Node.
   Days of the season are ESPN's scoring periods (1 = opening night); times are epoch milliseconds. */
(function (root, make) {
  const node = typeof module === "object" && module.exports;
  const api = make(node ? require("./plays.js") : root.TCPlays);
  if (node) module.exports = api;
  else root.TCMoves = api;
})(typeof self !== "undefined" ? self : this, function (P) {
  "use strict";

  const SPLITS = { season: "00", d7: "01", d15: "02", d30: "03", proj: "10" };   // ESPN's names for a season's averages, before its year
  const SLOT = new Map(P.SLOTS.concat([[P.BE, "BE"], [P.IR, "IR"]]));
  const SIDELINED = new Set(["OUT", "IR", "SUSP"]);          // not playing: no points to expect from them this week
  const CENTER = 5;                                          // ESPN's default position for a center
  const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
  const num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);

  // ------------------------------------------------------------------------------------------ what to ask ESPN for: [query, filter]
  const ask = {
    rules: () => ["view=mPendingTransactions&view=mTeam&view=mSettings&view=mStatus", {}],
    rosters: (teams, sp) => ["view=mRoster" + teams.map((t) => "&rosterForTeamId=" + t).join("") + "&scoringPeriodId=" + sp, {}],
    /* The player list. q: { who: "open" (free agents and waivers) | "waivers" | "all" | [ids], text, slot (an ESPN lineup
       slot, or null), fit (leave out whoever is out), sort: a split above, "own" or "trend", limit, offset, light (no averages) } */
    players(q, season, sp, games) {
      const f = { limit: q.limit || 25, offset: q.offset || 0,
                  filterStatsForTopScoringPeriodIds: { value: games || 1, additionalValue: q.light ? [] : Object.values(SPLITS).map((s) => s + season) } };
      if (Array.isArray(q.who)) f.filterIds = { value: q.who };
      else if (q.who !== "all") f.filterStatus = { value: q.who === "waivers" ? ["WAIVERS"] : ["FREEAGENT", "WAIVERS"] };
      if (q.text) f.filterName = { value: q.text };
      if (q.slot !== null && q.slot !== undefined) f.filterSlotIds = { value: [q.slot] };
      if (q.fit) f.filterInjured = { value: false };
      const by = { sortPriority: 1, sortAsc: false };
      if (q.sort === "own") f.sortPercOwned = by;
      else if (q.sort === "trend") f.sortPercChanged = by;
      else f.sortAppliedStatAverage = { ...by, value: SPLITS[q.sort || "season"] + season };
      return ["view=kona_player_info&scoringPeriodId=" + sp, { players: f }];
    },
    moves: (sp) => ["view=mTransactions2&scoringPeriodId=" + sp, { transactions: { filterType: { value: ["FREEAGENT", "WAIVER"] } } }],
  };

  // ------------------------------------------------------------------------------------------ the ESPN page that finishes a move
  const WEB = "https://fantasy.espn.com/basketball/";
  const links = {
    add: (L, team, id, waivers) => WEB + "rosterfix?leagueId=" + L.league_id + "&seasonId=" + L.season + "&teamId=" + team + "&players=" + id + "&type=" + (waivers ? "claim" : "add"),
    team: (L, team, sp) => WEB + "team?leagueId=" + L.league_id + "&seasonId=" + L.season + "&teamId=" + team + "&fromTeamId=" + team +      // the lineup (of a day), drops, answering a trade
      (sp ? "&scoringPeriodId=" + sp + "&statSplit=singleScoringPeriod" : ""),
    trade: (L, team, other, ids) => WEB + "team/trade?leagueId=" + L.league_id + "&seasonId=" + L.season + "&teamId=" + other + "&fromTeamId=" + team + "&step=1&players=" + ids.join(","),
    review: (L, id, lm) => WEB + "tradereview?leagueId=" + L.league_id + "&seasonId=" + L.season + "&transactionId=" + encodeURIComponent(id) + "&mode=" + (lm ? "LMreview" : "vote"),
    players: (L) => WEB + "players/add?leagueId=" + L.league_id,
  };

  // ------------------------------------------------------------------------------------------ players
  function playerOf(e, season) {                    // from a roster entry's player or the player list: ESPN writes both the same way
    const pl = e.player || {}, by = {}, avg = {}, gp = {}, own = pl.ownership || {};
    for (const s of pl.stats || []) by[s.id] = s;
    for (const k in SPLITS) {
      const s = by[SPLITS[k] + season];
      gp[k] = s ? +(s.stats || {})[P.GP] || 0 : 0;
      avg[k] = gp[k] > 0 ? +s.appliedAverage || 0 : null;     // (ESPN says 0 for someone who hasn't played: that's "not known")
    }
    const elig = pl.eligibleSlots || [];
    return {
      id: +(pl.id || e.id || 0), name: pl.fullName || "?", pro: pl.proTeamId || 0, nba: P.NBA[pl.proTeamId] || "FA", posId: pl.defaultPositionId || 0, elig,
      pos: [0, 1, 2, 3, 4].filter((s) => elig.includes(s)).map((s) => SLOT.get(s)).join("/") || P.POSITIONS[pl.defaultPositionId] || "",
      hurt: P.HURT[pl.injuryStatus] || "", avg, gp,
      status: e.status === "WAIVERS" ? "waivers" : e.status === "ONTEAM" || e.onTeamId > 0 ? "team" : "free", team: e.onTeamId || null,
      clears: e.waiverProcessDate || null, keep: pl.droppable === false, locked: !!e.rosterLocked, set: !!e.lineupLocked, held: !!e.tradeLocked,
      own: num(own.percentOwned, null), trend: num(own.percentChange, null),
    };
  }
  const parsePlayers = (raw, season) => ((raw && raw.players) || []).map((e) => playerOf(e, season));

  function parseTeams(raw, season) {                // { team id: [players, each with the lineup slot he's in] } from mRoster
    const out = {};
    for (const t of (raw && raw.teams) || []) {
      const es = (t.roster || {}).entries;
      if (es) out[t.id] = es.map((e) => ({ ...playerOf(e.playerPoolEntry || {}, season), slot: e.lineupSlotId }));
    }
    return out;
  }

  function parseGames(raw) {                        // one player's last games, the latest first: [{ sp, pts, min, played }]
    const e = ((raw && raw.players) || [])[0], stats = ((e || {}).player || {}).stats || [];
    return stats.filter((s) => s.statSplitTypeId === 5 && s.statSourceId === 0).map((s) => {
      const st = s.stats || {};
      return { sp: s.scoringPeriodId, pts: +s.appliedTotal || 0, min: Math.round(+st[P.STATS.MIN] || 0), played: +st[P.GP] > 0 };
    }).sort((a, b) => b.sp - a.sp);
  }

  // ------------------------------------------------------------------------------------------ the league's rules, and where everyone stands
  function parseRules(raw) {
    const s = (raw && raw.settings) || {}, acq = s.acquisitionSettings || {}, ros = s.rosterSettings || {}, tr = s.tradeSettings || {}, st = (raw && raw.status) || {};
    const R = { sp: (raw && raw.scoringPeriodId) || st.latestScoringPeriod || 1, week: st.currentMatchupPeriod || 1, slots: {}, roster: 0, ir: 0, max: {}, teams: {}, pending: [] };
    R.moves = st.transactionScoringPeriod || R.sp;             // the day a move made now counts from
    for (const [k, n] of Object.entries(ros.lineupSlotCounts || {})) {
      if (!(n > 0)) continue;
      R.slots[k] = n;
      if (+k === P.IR) R.ir += n; else R.roster += n;
    }
    for (const [k, n] of Object.entries(ros.positionLimits || {})) if (n > 0) R.max[k] = n;
    const per = +acq.matchupAcquisitionLimit;
    R.pickups = per > 0 ? { n: per, daily: !!acq.matchupLimitPerScoringPeriod } : null;       // daily: that many for every day of the week
    R.season = acq.acquisitionLimit > 0 ? acq.acquisitionLimit : null;
    R.waivers = /^WAIVERS/.test(acq.acquisitionType || "");
    R.bid = !!acq.isUsingAcquisitionBudget;
    R.trade = { hours: tr.revisionHours || 0, votes: tr.vetoVotesRequired || 0, deadline: tr.deadlineDate || null };
    for (const t of (raw && raw.teams) || []) {
      const c = t.transactionCounter || {}, block = {};
      for (const [id, v] of Object.entries((t.tradeBlock || {}).players || {})) if (v !== "NORMAL") block[id] = v === "UNTOUCHABLE" ? "keep" : "block";
      R.teams[t.id] = { rank: t.waiverRank || null, used: c.matchupAcquisitionTotals || {}, total: c.acquisitions || 0, block };
    }
    for (const x of (raw && raw.pendingTransactions) || []) {          // trades both sides took, waiting out their review
      if (x.type !== "TRADE_ACCEPT" && !(x.type === "TRADE_PROPOSAL" && x.acceptedDate)) continue;
      const items = (x.items || []).filter((i) => i.type === "TRADE" && i.playerId > 0), teams = [...new Set(items.flatMap((i) => [i.fromTeamId, i.toTeamId]))];
      if (teams.length !== 2) continue;
      R.pending.push({ id: x.id, teams, got: Object.fromEntries(teams.map((t) => [t, items.filter((i) => i.toTeamId === t).map((i) => i.playerId)])),
                       at: x.acceptedDate || x.proposedDate || 0, until: x.processDate || (x.acceptedDate ? x.acceptedDate + R.trade.hours * 3600e3 : null) });
    }
    return R;
  }

  const daysOf = (week, first) => Array.from({ length: P.daysBetween(week.start, week.end) + 1 }, (_, i) => P.spOf(week.start, first) + i);   // a week's days

  function pickups(R, team, week) {                 // { used, max, left } for a fantasy week; max null: no limit
    const max = R.pickups ? Math.round(R.pickups.n * (R.pickups.daily ? P.daysBetween(week.start, week.end) + 1 : 1)) : null;
    const used = +((R.teams[team] || {}).used || {})[String(week.number)] || 0;
    return { used, max, left: max === null ? null : Math.max(0, max - used) };
  }

  const startsOn = (R, p, first, tz) => (p.status === "waivers" && p.clears ? Math.max(R.moves, P.spOf(P.today(tz, p.clears), first)) : R.moves);   // the first day he'd play for you

  // ------------------------------------------------------------------------------------------ does it fit the rules? [["bad" | "warn" | "ok", text], ...]

  /* Position limits (this league: at most 4 centers). ESPN doesn't say whether injured reserve counts, so when it's only with
     whoever is there that a team has too many, that's a warning. got: who just came in (not on this team's injured reserve). */
  function limits(R, ps, whose, got) {
    return Object.entries(R.max).flatMap(([k, n]) => {
      const all = ps.filter((p) => p.posId === +k), over = all.filter((p) => p.slot !== P.IR || got.includes(p)).length > n;
      return all.length > n ? [[over ? "bad" : "warn", whose + " have " + all.length + " " + (+k === CENTER ? "centers" : P.POSITIONS[k] + "s") + (over ? "" : ", injured reserve included,") + " and the league allows " + n]] : [];
    });
  }

  function addChecks(R, mine, x, out, o) {          // x: who comes in; out: who's dropped (null: nobody). o: { team, week, clears: how the waiver time reads }
    const list = [], active = mine.filter((p) => p.slot !== P.IR), after = mine.filter((p) => !out || p.id !== out.id).concat([x]);
    const over = after.filter((p) => p.slot !== P.IR).length - R.roster, pick = pickups(R, o.team, o.week), t = R.teams[o.team] || {};
    if (x.status === "team") list.push(["bad", x.name + " is on a team: make a trade offer instead"]);
    if (over > 0) {
      list.push(["bad", !out ? "Your roster is full: pick who to drop" : out.slot === P.IR ? "Dropping " + out.name + " doesn't open a roster spot: that's your injured reserve" :
        "That still leaves you " + over + " over the roster limit"]);
    } else if (!out) list.push(["ok", "You have an open roster spot"]);
    if (out && out.keep) list.push(["bad", "ESPN lets nobody drop " + out.name]);
    list.push(...limits(R, after, "You'd", [x]));
    if (pick.max !== null) {
      list.push(pick.left < 1 ? ["bad", "You've used all " + pick.max + " pickups for week " + o.week.number] :
        ["ok", "Pickup " + (pick.used + 1) + " of " + pick.max + " in week " + o.week.number]);
    }
    if (R.season !== null && t.total >= R.season) list.push(["bad", "You've used all " + R.season + " pickups this season"]);
    if (x.status === "waivers") {
      list.push(["warn", "On waivers until " + (o.clears || "they run") + ". " + (R.bid ? "The highest bid wins." :
        t.rank ? "You're " + t.rank + " of " + Object.keys(R.teams).length + " in line: " + (t.rank === 1 ? "your claim comes first." : "a claim from any team ahead of you comes first.") : "")]);
    }
    if (out && out.locked) list.push(["warn", "ESPN has " + out.name + " locked right now: you may have to wait until tonight's games are over"]);
    const well = active.length !== mine.length && mine.find((p) => p.slot === P.IR && !SIDELINED.has(p.hurt));
    if (well) list.push(["warn", well.name + " is on injured reserve but isn't listed as out: ESPN can refuse pickups until that's fixed"]);
    return list;
  }

  /* How many of the league's active spots some players need: injured reserve takes whoever is there now, or could be (ESPN
     lets in "OUT" and "IR"), up to its size. A player who just came in a trade isn't on yours yet (got). */
  const STASH = new Set(["OUT", "IR"]);
  const stashed = (ps, got) => ps.filter((p) => p.slot === P.IR && !got.includes(p)).length;
  const needs = (R, ps, got) => ps.length - Math.min(R.ir, ps.filter((p) => STASH.has(p.hurt) || (p.slot === P.IR && !got.includes(p))).length);

  function dealChecks(R, A, B, give, get, o) {      // o: { names: [yours, theirs], teams: [ids], now, named: how many you've been told you'd drop, by name }
    const list = [], swap = (ps, less, more) => ps.filter((p) => !less.some((x) => x.id === p.id)).concat(more);
    const a = swap(A, give, get), b = swap(B, get, give);
    if (R.trade.deadline && o.now > R.trade.deadline) list.push(["bad", "The trade deadline has passed"]);
    const room = (ps, got, who, told) => {          // too many for the active spots: someone has to go, or to injured reserve
      const over = needs(R, ps, got) - R.roster;
      if (over > 0) { if (over > (told || 0)) list.push(["warn", who + " have to drop " + (over === 1 ? "a player" : over + " players")]); }
      else if (ps.length - stashed(ps, got) > R.roster) list.push(["warn", who + " have to move someone to injured reserve"]);
    };
    room(a, get, "You'd", o.named);
    room(b, give, o.names[1] + " would");
    list.push(...limits(R, a, "You'd", get), ...limits(R, b, o.names[1] + " would", give));
    const busy = new Set(R.pending.flatMap((x) => Object.values(x.got).flat()));
    for (const p of give.concat(get)) {
      if (busy.has(p.id)) list.push(["bad", p.name + " is in a trade that's under review"]);
      else if (p.held) list.push(["warn", "ESPN has " + p.name + " locked right now"]);
    }
    const block = (R.teams[o.teams[1]] || {}).block || {};
    for (const p of get) if (block[p.id] === "keep") list.push(["warn", o.names[1] + " marked " + p.name + " untouchable on ESPN"]);
    return list;
  }

  // ------------------------------------------------------------------------------------------ what it changes
  const expects = (p, k) => (p.avg[k || "season"] === null || SIDELINED.has(p.hurt) ? 0 : p.avg[k || "season"]);

  /* A pickup's difference this week: each player's games from the day the move counts, times his season average (nobody who's
     out is expected to play). Null when the tip-off times don't reach those days. */
  function swing(tips, days, from, now, x, out) {
    const sps = days.filter((sp) => sp >= from), one = (p) => {
      const g = p ? P.gamesLeft(tips, sps, p.pro, now) : 0;
      return g === null ? null : { games: g, pts: p && !SIDELINED.has(p.hurt) ? g * expects(p) : 0 };
    };
    if (!sps.length) return { in: { games: 0, pts: 0 }, out: { games: 0, pts: 0 }, net: 0 };
    const i = one(x), o = one(out);
    return i && o ? { in: i, out: o, net: i.pts - o.pts } : null;
  }

  function cdf(z) {                                 // the normal curve (Abramowitz and Stegun 7.1.26)
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return (1 + (z < 0 ? -e : e)) / 2;
  }
  function inv(p) {                                 // and back, by halving
    let lo = -6, hi = 6;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (cdf(m) < p) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  const shift = (p, points, sd) => (p === null || p === undefined || !(sd > 0) ? null : cdf(inv(Math.min(0.9999, Math.max(0.0001, p))) + points / sd));   // a win chance with some points more

  /* Both rosters before and after a trade: their season averages added up. An open active spot counts as `fill` (what a free
     agent brings); one player too many costs the least of them. */
  function weigh(R, A, B, give, get, fill) {
    const total = (ps, got) => {
      const over = needs(R, ps, got) - R.roster, avgs = ps.map((p) => p.avg.season || 0).sort((x, y) => y - x);
      return { sum: sum(avgs.slice(0, avgs.length - Math.max(0, over)), (v) => v) + Math.max(0, -over) * (fill || 0), open: Math.max(0, -over), drop: Math.max(0, over) };
    };
    const side = (before, less, more) => {
      const x = total(before, []), y = total(before.filter((p) => !less.some((q) => q.id === p.id)).concat(more), more);
      return { before: x.sum, after: y.sum, diff: y.sum - x.sum, open: Math.max(x.open, y.open), drop: y.drop };
    };
    return [side(A, give, get), side(B, get, give)];
  }

  /* The first day a trade's players count for their new teams. A trade accepted now waits out the league's review (one
     that's in it is over at `until`), and it's too late for a day whose games have begun by then. */
  function tradeDay(R, now, tips, first, tz, until) {
    const at = until || now + R.trade.hours * 3600e3, sp = P.spOf(P.today(tz, at), first), games = tips[String(sp)] || [];
    return games.length && at < Math.min(...games.map((g) => g[0])) ? sp : sp + 1;
  }

  /* Whom team t offers on its trade block. ESPN keeps players there after they've left the team, so who(id), with a
     player's team, says who's still on it. */
  const onBlock = (R, t, who) => Object.entries((R.teams[t] || {}).block || {}).filter(([id, v]) => v === "block" && (who(+id) || {}).team === t).map(([id]) => +id);

  // ------------------------------------------------------------------------------------------ the best lineup for a day
  /* players: a roster; counts: the league's slots; worth(p): the points to expect from him that day (0: he doesn't play).
     Whoever plays gets in, best first, wherever his positions allow (one can push another along to a slot of his own), with
     as few changes as that takes. Locked players stay put. Returns { gain, ins, outs, moves: [{ p, from, to }] }, or null
     when the lineup is as good as it gets. */
  function bestLineup(players, counts, worth) {
    const starts = (p) => p.slot !== P.BE && p.slot !== P.IR, free = players.filter((p) => !p.set && p.slot !== P.IR), spots = [];
    for (const [k, n] of Object.entries(counts)) {
      if (+k === P.BE || +k === P.IR) continue;
      const held = players.filter((p) => p.set && p.slot === +k).length;
      for (let i = held; i < n; i++) spots.push({ slot: +k, who: null });
    }
    const seat = (p, seen) => {                     // a spot for p, others moving along if they can
      const mine = spots.filter((s) => p.elig.includes(s.slot)).sort((a, b) => (b.slot === p.slot) - (a.slot === p.slot) || !!a.who - !!b.who);
      for (const s of mine) {
        if (seen.has(s)) continue;
        seen.add(s);
        if (!s.who || seat(s.who, seen)) { s.who = p; return true; }
      }
      return false;
    };
    const chosen = free.filter((p) => worth(p) > 0).sort((a, b) => worth(b) - worth(a) || starts(b) - starts(a)).filter((p) => seat(p, new Set()));
    // Who plays is settled. Now the seats that change the least: every way to fill the open spots, counting who has to move
    // over and who, without a game, has to give his spot up (spots of a kind are alike, so that's a few hundred to try)
    const kinds = [...new Set(spots.map((s) => s.slot))], idle = free.filter((p) => starts(p) && !chosen.includes(p)), tried = new Map(), at = new Map();
    const change = (i, room) => {                   // seating chosen[i] and those after him, with room[k] spots of kinds[k] open: [changes, his spot, the room after him]
      if (i === chosen.length) return [kinds.reduce((n, k, j) => n + Math.max(0, idle.filter((p) => p.slot === k).length - room[j]), 0)];
      const key = i + ":" + room, p = chosen[i];
      if (!tried.has(key)) {
        let best = [Infinity];
        kinds.forEach((k, j) => {
          if (!room[j] || !p.elig.includes(k)) return;
          const next = room.map((n, x) => (x === j ? n - 1 : n)), n = change(i + 1, next)[0] + (starts(p) && p.slot !== k ? 1 : 0);
          if (n < best[0]) best = [n, k, next];
        });
        tried.set(key, best);
      }
      return tried.get(key);
    };
    let room = kinds.map((k) => spots.filter((s) => s.slot === k).length);
    chosen.forEach((p, i) => { const [, k, next] = change(i, room); at.set(p, k); room = next; });
    idle.forEach((p) => { const j = kinds.indexOf(p.slot); if (room[j] > 0) { room[j]--; at.set(p, p.slot); } });      // no game, but his spot isn't needed: he stays
    const ins = chosen.filter((p) => !starts(p)), outs = free.filter((p) => starts(p) && !at.has(p));
    const moves = [...at].filter(([p, s]) => p.slot !== s).map(([p, s]) => ({ p, from: p.slot, to: s }));
    return ins.length ? { gain: sum(ins, worth) - sum(outs, worth), ins, outs, moves } : null;
  }

  // ------------------------------------------------------------------------------------------ what the league did
  function parseMoves(raw) {                        // a day's pickups, claims and drops, the latest first: [{ at, team, kind, got, lost }]
    const out = [];
    for (const x of (raw && raw.transactions) || []) {
      if (!["FREEAGENT", "WAIVER"].includes(x.type) || !x.status || x.status === "CANCELED" || x.isPending) continue;
      const of = (type) => (x.items || []).filter((i) => i.type === type).map((i) => i.playerId), got = of("ADD"), lost = of("DROP");
      const done = x.status === "EXECUTED";
      if (!got.length && (!lost.length || !done)) continue;
      out.push({ at: x.processDate || x.proposedDate || 0, team: x.teamId, kind: !done ? "missed" : !got.length ? "drop" : x.type === "WAIVER" ? "claim" : "add",
                 got, lost: done ? lost : [] });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  return { SPLITS, SLOT, SIDELINED, ask, links, playerOf, parsePlayers, parseTeams, parseGames, parseRules, daysOf, pickups, startsOn, addChecks, dealChecks,
           expects, swing, cdf, shift, weigh, tradeDay, onBlock, bestLineup, parseMoves };
});
