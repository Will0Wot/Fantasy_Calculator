/* The trade calculator's numbers: what a trade does to a team's chance to win each week still to play, and why.

   It works from the season model's own numbers for every player (trade.json, written each morning by
   tradecalc/tradedata.py): their chance to play and their projected points in every game left. The math is the model's,
   ported: who starts each night, with the bench filling in, and who loses their roster spot once an injured player is
   back (trade/lineup.py), a week's points and win chance (trade/matchup.py), and who has to be dropped or added
   (trade/evaluate.py). tradecalc/tests/test_trade_calc.py holds the two to the same results.
   Nothing here touches the page or the network. Days count from the file's own day (0). */
(function (root, make) {
  const node = typeof module === "object" && module.exports;
  const api = make(node ? require("./plays.js") : root.TCPlays, node ? require("./moves.js") : root.TCMoves);
  if (node) module.exports = api;
  else root.TCTrade = api;
})(typeof self !== "undefined" ? self : this, function (P, M) {
  "use strict";

  const VERSION = 1, NOBODY = { who: [], day: null, back: null };
  const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0), byId = (a, b) => a - b;

  function model(D) {
    if (!D || D.version !== VERSION) throw new Error("trade.json is from another version of the app");
    const spots = D.slots.flatMap(([, n, pos]) => Array.from({ length: n }, () => pos)), who = new Map(), most = new Map(), weeks = new Map(), dayOf = (iso) => P.daysBetween(D.today, iso);
    const add = (id, p, games) => who.set(id, { id, name: p.name, mu: p.mu, sd: p.sd, gp: p.gp, ros: p.ros, out: p.out || null, days: D.days[p.team] || [], games,
      seats: spots.reduce((s, pos, i) => (p.pos.some((x) => pos.includes(x)) ? s | (1 << i) : s), 0) });
    for (const [id, p] of Object.entries(D.players)) {
      add(+id, { name: p.n, team: p.t, pos: p.pos, mu: p.mu, sd: p.sd, gp: p.gp, ros: p.ros, out: p.out }, new Map((D.days[p.t] || []).map((d, i) => [d, [p.a[i] / D.scale.a, p.m[i] / D.scale.m]])));
    }
    const get = (id) => who.get(id);

    /* Someone on a roster the file doesn't have (added since the morning, and not among the best free agents then): their
       season average, in four of five of their team's games. p: a player as moves.js reads them. */
    function meet(p) {
      if (who.has(p.id)) return;
      const mu = p.avg.season || p.avg.proj || 0, days = D.days[p.nba] || [], a = M.SIDELINED.has(p.hurt) ? 0 : 0.8;
      add(p.id, { name: p.name, team: p.nba, pos: String(p.pos).split("/"), mu, sd: 0.45 * mu, gp: p.gp.season || 0, ros: a * mu * days.length, out: M.SIDELINED.has(p.hurt) ? { season: 1 } : null }, new Map(days.map((d) => [d, [a, mu]])));
      get(p.id).guess = true;
    }

    // ---------------------------------------------------------------------------------------- roster spots (trade/lineup.py)
    function due(p) {                              // the day they're expected back (Infinity: not this season)
      const o = p.out;
      if (o.season) return Infinity;
      if (o.by !== undefined) return o.from + Math.floor((o.by - o.from) / 2);
      return o.games < p.days.length ? p.days[o.games] : Infinity;
    }
    function away(p, d) {                          // the chance that they aren't back by day d
      const o = p.out;
      if (o.season) return 1;
      if (o.by !== undefined) return 1 - (d < o.from ? 0 : d >= o.by ? o.rtp : (o.rtp * (d - o.from + 1)) / (o.by - o.from + 1));
      return o.games && p.days.filter((x) => x <= d).length <= o.games ? 1 : 0;
    }
    /* A team holds more than its active roster only while someone sits in injured reserve. Who goes once they're back (the
       least valuable from that day on, the first to go first), the day, and whose return it is. */
    function nextDrops(ids) {
      const extra = ids.length - D.active;
      if (extra <= 0) return NOBODY;
      const hurt = ids.map(get).filter((p) => p.out).sort((x, y) => due(y) - due(x)), soon = extra > Math.min(extra, D.ir) || hurt.length < extra, day = soon ? 0 : due(hurt[extra - 1]);
      if (day === Infinity) return NOBODY;
      const worth = (id) => { let s = 0; for (const [d, [a, m]] of get(id).games) if (d >= day) s += a * m; return s; };
      return { who: ids.map((id) => [worth(id), id]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).slice(0, extra).map((x) => x[1]), day, back: soon ? null : hurt[extra - 1].id };
    }
    function spotsOf(ids) {                        // (id, day) -> the chance they still have their spot; null: nobody has to go
      const list = nextDrops(ids).who, hurt = ids.filter((id) => get(id).out);
      if (!list.length) return null;
      return (id, d) => {
        const m = list.indexOf(id), need = list.length - m;      // how many others must be on injured reserve for them to stay
        if (m < 0) return 1;
        if (need > D.ir) return 0;
        let dist = Array.from({ length: need + 1 }, (_, k) => (k ? 0 : 1));                 // the chance that k others are still out (the last: that many or more)
        for (const o of hurt) {
          if (list.indexOf(o) >= 0 && list.indexOf(o) <= m) continue;                       // themselves, or someone who has to go first
          const x = away(get(o), d);
          dist = dist.map((v, k) => v * (1 - x) + (k ? dist[k - 1] * x : 0) + (k === need ? v * x : 0));
        }
        return dist[need];
      };
    }

    // ---------------------------------------------------------------------------------------- a week (trade/lineup.py, trade/matchup.py)
    function usable(masks) {                       // the most of these players who can start at once
      const key = masks.slice().sort(byId).join();
      if (!most.has(key)) {
        const held = spots.map(() => -1);
        const seat = (i, seen) => spots.some((_, s) => {
          if (!(masks[i] & (1 << s)) || seen.has(s)) return false;
          seen.add(s);
          if (held[s] >= 0 && !seat(held[s], seen)) return false;
          held[s] = i;
          return true;
        });
        most.set(key, masks.filter((_, i) => seat(i, new Set())).length);
      }
      return most.get(key);
    }

    /* One night. on: [{ i, a, m }], who has a game, their chance to play and their points. Everyone starts unless there are more
       of them than spots; then the best go first, and someone lower starts when enough of those above are out. X holds,
       for each number of spots taken so far, its chance and the first two moments of the points scored. */
    function night(on, ps, T) {
      const S = usable(on.map((x) => ps[x.i].seats)), psi = D.model.psi;
      if (on.length <= S) {
        for (const x of on) { T.free[x.i]++; T.plays[x.i] += x.a; T.pts[x.i] += x.a * x.m; T.swing += x.m * x.m * x.a * (1 - x.a); }
        return;
      }
      let X = Array.from({ length: S + 1 }, (_, k) => [k ? 0 : 1, 0, 0]);
      for (const { i, a, m } of on.slice().sort((x, y) => y.m - x.m || x.i - y.i)) {
        const r = 1 - psi * (1 - a);               // looks available before tip-off
        let f = 0;
        for (let k = 0; k < S; k++) f += X[k][0];
        T.free[i] += f; T.plays[i] += a * f; T.pts[i] += a * f * m;
        const N = X.map(([p, e, v]) => [p * (1 - r), e * (1 - r), v * (1 - r)]);
        X.forEach(([p, e, v], k) => {
          const in_ = k < S ? a : 0, up = N[Math.min(k + 1, S)];
          up[0] += p * r;
          up[1] += e * r + m * in_ * p;
          up[2] += v * r + 2 * m * in_ * e + m * m * in_ * p;
        });
        X = N;
      }
      const e = sum(X, (x) => x[1]);
      T.swing += Math.max(0, sum(X, (x) => x[2]) - e * e);
    }

    /* A team's week: its expected points (M), their variance (V) and each player's share of them. parts: who is on the team
       on which days, [{ ids, from, to }] (a trade can come through in the middle of a week). */
    function week(parts, w) {
      const first = Math.max(0, dayOf(w.start)), last = dayOf(w.end), some = parts.filter((p) => p.from <= last && p.to >= first), key = w.number + ":" + some.map((p) => p.ids.slice().sort(byId) + "@" + Math.max(first, p.from)).join("/");
      if (weeks.has(key)) return weeks.get(key);
      const ids = [...new Set(some.flatMap((p) => p.ids))].sort(byId), ps = ids.map(get), zero = () => ids.map(() => 0), T = { pts: zero(), plays: zero(), free: zero(), swing: 0 };
      for (const part of some) {
        const mine = new Set(part.ids), spot = spotsOf(part.ids);
        for (let d = Math.max(first, part.from); d <= Math.min(last, part.to); d++) {
          const on = [];
          ps.forEach((p, i) => {
            const g = mine.has(p.id) ? p.games.get(d) : null, a = g ? g[0] * (spot ? spot(p.id, d) : 1) : 0;
            if (a > 0) on.push({ i, a, m: g[1] });
          });
          if (on.length) night(on, ps, T);
        }
      }
      // how sure those points are: a night's luck, the players' real level (shared by all their games), and absences that come in runs
      const { k, tau, rho } = D.model, bench = ps.map((p) => p.mu).sort((x, y) => y - x)[spots.length] || 0;
      let V = T.swing;
      ps.forEach((p, i) => {
        const g = T.free[i], a = g > 0 ? T.plays[i] / g : 0, over = Math.max(p.mu - bench, 0);
        V += p.sd * p.sd * T.plays[i] + tau * tau * T.pts[i] * T.pts[i] * (k / (k + p.gp)) + rho * over * over * g * Math.max(g - 1, 0) * a * (1 - a);
      });
      const out = { M: sum(T.pts, (x) => x), V, pts: new Map(ids.map((id, i) => [id, T.pts[i]])) };
      weeks.set(key, out);
      return out;
    }
    const chance = (x, y) => { const s = Math.sqrt(x.V + y.V), d = x.M - y.M; return s > 0 ? M.cdf((D.model.shrink * d) / s) : d > 0 ? 1 : d < 0 ? 0 : 0.5; };

    // ---------------------------------------------------------------------------------------- the trade (trade/evaluate.py)
    const active = (r) => r.ids.filter((id) => !r.ir.includes(id));
    function fillUp(r, free) {                     // open spots go to the best free agents; returns who
      const more = [];
      while (active(r).length < D.active && free.length) { const p = free.shift(); r.ids.push(p.id); more.push(p.id); }
      return more;
    }
    function rostersNow(live) {                    // this morning's rosters, or fresher ones, with no open spots
      const R = Object.fromEntries(Object.entries({ ...D.teams, ...live }).map(([t, r]) => [t, { ids: r.ids.slice(), ir: r.ir.slice() }]));
      const free = freeAgents(R);
      for (const r of Object.values(R)) fillUp(r, free);
      return R;
    }
    function freeAgents(R) {
      const taken = new Set(Object.values(R).flatMap((r) => r.ids));
      return [...who.values()].filter((p) => !taken.has(p.id) && !p.guess).sort((x, y) => y.ros - x.ros);
    }
    /* Both rosters after the trade: whoever comes in injured goes to a free injured-reserve spot, and a team that would have
       to drop someone puts an injured player of its own there first; then the least valuable go, and open spots are filled. */
    function swap(R, a, b, give, take) {
      const next = { ...R, [a]: { ids: R[a].ids.filter((id) => !give.includes(id)).concat(take), ir: [] }, [b]: { ids: R[b].ids.filter((id) => !take.includes(id)).concat(give), ir: [] } }, free = freeAgents(next), moves = {};
      for (const [t, got] of [[a, take], [b, give]]) {
        const r = next[t], ir = R[t].ir.filter((id) => r.ids.includes(id));
        for (const id of got) if (ir.length < D.ir && get(id).out) ir.push(id);
        const hurt = r.ids.filter((id) => !ir.includes(id) && get(id).out).sort((x, y) => { const d = due(get(y)) - due(get(x)); return d || 0; });
        while (hurt.length && ir.length < D.ir && r.ids.length - ir.length > D.active) ir.push(hurt.shift());
        r.ir = ir;
        const drop = active(r).sort((x, y) => get(x).ros - get(y).ros).slice(0, Math.max(0, active(r).length - D.active));
        r.ids = r.ids.filter((id) => !drop.includes(id));
        moves[t] = { drop, add: fillUp(r, free) };
      }
      return [next, moves];
    }

    /* The whole trade. T: { a, b, give, get, from (the date it counts from), weeks (the snapshot's, still to play),
       opp(week number, team), rosters: { team: { ids, ir } } fresher than the file's }. Returns { from, a, b }, a side
       being { weeks: [{ n, opp, p0, p1 }], wins: [before, after], pts: [before, after] (a week), by: { player: [before, after] }
       (their points a week in the lineup), drop, add, later }. */
    function weigh(T) {
      const from = Math.max(0, dayOf(T.from)), left = T.weeks.filter((w) => dayOf(w.end) >= from), before = rostersNow(T.rosters || {}), [after, moves] = swap(before, T.a, T.b, T.give, T.get);
      const team = (t, w, done) => week(done && (t === T.a || t === T.b) ? [{ ids: before[t].ids, from: -Infinity, to: from - 1 }, { ids: after[t].ids, from, to: Infinity }] : [{ ids: before[t].ids, from: -Infinity, to: Infinity }], w);
      const side = (t) => {
        const rows = [], by = {}, pts = [0, 0];
        for (const w of left) {
          const o = T.opp(w.number, t), now = dayOf(w.start) <= 0, bank = (x) => (now ? +D.bank[x] || 0 : 0);
          if (o === null || o === undefined) continue;
          const p = [false, true].map((done, i) => {
            const x = team(t, w, done), y = team(o, w, done);
            pts[i] += x.M;
            for (const [id, v] of x.pts) (by[id] = by[id] || [0, 0])[i] += v;
            return chance({ M: x.M + bank(t), V: x.V }, { M: y.M + bank(o), V: y.V });
          });
          rows.push({ n: w.number, opp: o, p0: p[0], p1: p[1] });
        }
        const n = Math.max(1, rows.length), was = nextDrops(before[t].ids), will = nextDrops(after[t].ids);
        for (const id in by) by[id] = by[id].map((v) => v / n);
        return { weeks: rows, wins: [sum(rows, (x) => x.p0), sum(rows, (x) => x.p1)], pts: pts.map((v) => v / n), by, ...moves[t], later: will.who.length && String(will.who) !== String(was.who) ? will : NOBODY };
      };
      return { from, a: side(T.a), b: side(T.b) };
    }

    return { get, meet, due, week, chance, nextDrops, spotsOf, rostersNow, swap, weigh, date: (day) => P.addDays(D.today, day), today: D.today, as_of: D.as_of, season: D.season };
  }

  // ------------------------------------------------------------------------------------------ in words
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const md = (iso) => MONTHS[+iso.slice(5, 7) - 1] + " " + +iso.slice(8, 10), whole = (v) => Math.round(v).toLocaleString("en-US");
  const list = (xs) => (xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);
  function last(name) {                            // "Jimmy Butler III" -> "Butler", "Tristan da Silva" -> "da Silva"
    const xs = String(name).split(" ");
    while (xs.length > 2 && /^(jr|sr|ii|iii|iv|v)\.?$/i.test(xs[xs.length - 1])) xs.pop();
    let i = xs.length - 1;
    while (i > 1 && /^[a-z]/.test(xs[i - 1])) i--;
    return i > 0 ? xs.slice(i).join(" ") : String(name);
  }
  const wins = (side) => +side.wins[1].toFixed(1) - +side.wins[0].toFixed(1);        // the difference between the two as they're shown

  const GOOD = 0.3, SOME = 0.1;                    // wins over the rest of the season
  function verdict(side) {                         // ["up" | "even" | "down", how it reads]
    const d = side.wins[1] - side.wins[0];
    return d >= GOOD ? ["up", "Good trade"] : d >= SOME ? ["up", "A small gain"] : d > -SOME ? ["even", "About even"] : d > -GOOD ? ["down", "A small loss"] : ["down", "Bad trade"];
  }

  /* Why, in up to three lines: [["up" | "down" | "them", text]]. r: weigh()'s answer; T: what it was asked;
     o: { yours: whether side a is the reader, them: side b's name, offered: b already offered it }. The points add up:
     what comes in, less what goes, less what the roster moves cost, is the difference in a week's points. */
  function why(C, r, T, o) {
    const x = r.a, you = o.yours ? { d: "You'd", your: "your" } : { d: "They'd", your: "their" }, all = [...T.give, ...T.get, ...x.drop, ...x.add, ...x.later.who, ...(x.later.back ? [x.later.back] : [])], lasts = [...new Set(all)].map((id) => last(C.get(id).name));
    const nm = (id) => { const s = last(C.get(id).name); return lasts.filter((n) => n === s).length > 1 ? C.get(id).name : s; };
    const pts = (ids, i) => sum(ids, (id) => (x.by[id] || [0, 0])[i]), net = x.pts[1] - x.pts[0], came = pts(T.get, 1), went = pts(T.give, 0), rest = net - came + went, one = T.give.length === 1 && T.get.length === 1;
    const gone = (id) => { const p = C.get(id), d = p.out ? C.due(p) : 0; return d === Infinity ? "out for the season" : d > r.from + 5 ? "out until about " + md(C.date(d)) : ""; };
    const games = (id) => { let n = 0; for (const [d, [a]] of C.get(id).games) if (d >= r.from) n += a; return Math.round(n); };
    const form = (id) => (one ? " (" + C.get(id).mu.toFixed(1) + " a game, about " + games(id) + " more game" + (games(id) === 1 ? "" : "s") + ")" : "");
    const tell = (ids, end) => (ids.length === 1 && gone(ids[0]) ? nm(ids[0]) + form(ids[0]) + ", who's " + gone(ids[0]) + end : list(ids.map((id) => nm(id) + form(id) + (gone(id) ? " (" + gone(id) + ")" : ""))));
    const lines = [[came >= went ? "up" : "down", tell(T.get, ",") + " would bring about " + whole(came) + " points a week to " + you.your + " lineup. " + you.d + " give up about " + whole(went) + " from " + tell(T.give, "") + "."]];

    const roster = [], { who, day, back } = x.later, extra = pts(x.add, 1), others = rest - extra, when = back ? " (about " + md(C.date(day)) + ")" : "";
    const cover = back && !x.drop.length && who.length === x.add.length && who.every((id) => x.add.includes(id)), moves = !cover && x.drop.length + who.length > 0;      // cover: whoever is added only fills in until then
    if (x.add.length) roster.push("This counts on adding " + list(x.add.map((id) => C.get(id).name)) + " to the open spot" + (x.add.length > 1 ? "s" : "") + (cover ? " until " + nm(back) + " is back" + when : "") + (extra >= 5 ? ", about " + whole(extra) + " points a week" : "") + ".");
    if (moves) {
      const then = who.length ? list(who.map(nm)) + (back ? (who.length === 1 && who[0] === back ? " once healthy" : " once " + nm(back) + " is back") + when : "") : "", stay = T.get.filter((id) => !x.drop.includes(id) && !who.includes(id));
      roster.push(you.d + " have to drop " + (x.drop.length ? list(x.drop.map(nm)) + (then ? ", then " + then : "") : then) + (stay.length && stay.length < T.get.length ? ", so " + you.d.toLowerCase() + " only keep " + list(stay.map(nm)) + " from this trade" : "") + ".");
    }
    if (Math.abs(others) >= 5) roster.push(others < 0 ? (moves ? "That, and fewer starts for the rest of the team, costs about " : "The rest of the team would start less, which costs about ") + whole(-others) + " points a week." :
      "The rest of the team would start more, worth about " + whole(others) + " points a week.");
    if (roster.length) lines.push([rest < 0 || (moves && !x.add.length) ? "down" : "up", roster.join(" ")]);

    const d = r.b.wins[1] - r.b.wins[0], n = Math.abs(wins(r.b)).toFixed(1), say = o.offered ? ["", "", ""] : [", so they may say no", ", so they could go either way", ", so they have a reason to say yes"];
    lines.push(["them", d <= -SOME ? "It costs " + o.them + " about " + n + " wins" + say[0] + "." : d < SOME ? "It's about even for " + o.them + say[1] + "." : "It helps " + o.them + (x.wins[1] - x.wins[0] >= SOME ? " too" : "") + ", by about " + n + " wins" + say[2] + "."]);
    return lines;
  }

  return { model, verdict, wins, why, last, md };
});
