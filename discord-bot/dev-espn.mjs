// A pretend ESPN for dev.mjs: a league with invented players whose public views (rosters, free agents, waivers, rules,
// moves, trades under review) are shaped like ESPN's, and move(), which does on it what an owner does on ESPN, so the phone
// app's Team tab and trade offers can be tried from start to finish without touching a real league. The players' averages,
// games and lineups come from their ids, so they stay the same from one start to the next.
const FIRST = ["Ace", "Bo", "Cruz", "Dex", "Eli", "Finn", "Gus", "Hugo", "Ike", "Jett", "Kai", "Leo", "Mack", "Nico", "Otis", "Pax", "Quinn", "Rory", "Silas", "Tate"];
const LAST = ["Abara", "Bexley", "Castellan", "Dunmore", "Eastwick", "Fairbanks", "Galloway", "Hollis", "Ironwood", "Jessup", "Kingsley", "Lockhart", "Merriweather",
              "Northcott", "Okafor-Reyes", "Pemberton", "Quillfeather", "Rutherford", "Stonebridge", "Thackeray", "Underhill", "Vandermeer", "Whitlock"];
const KINDS = [[1, [0, 5, 11]], [2, [0, 1, 5, 7, 11]], [3, [1, 2, 5, 6, 7, 8, 11]], [4, [2, 3, 6, 8, 9, 11]], [5, [3, 4, 9, 10, 11]], [2, [1, 5, 7, 11]], [5, [4, 10, 11]], [3, [2, 6, 7, 8, 11]]];
const START = [0, 1, 2, 3, 4, 5, 6, 11, 11, 11, 12, 12, 12, 13], FITS = [0, 1, 2, 3, 4, 0, 3, 2, 5, 6, 1, 3, 7, 2], COUNTS = { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 0, 11: 3, 12: 3, 13: 1 };
const DAY = 86400e3, SPLITS = ["00", "01", "02", "03", "10"], FREE = 1000;
const mix = (n, k) => { let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(k + 7, 0xc2b2ae35); h ^= h >>> 13; h = Math.imul(h, 0x27d4eb2f); return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32; };
const r1 = (v) => Math.round(v * 10) / 10;

export function pretendLeague({ id, name, season, teams, period, firstDay, size = 14 }) {
  const today = () => Math.round((Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date())) - Date.parse(firstDay)) / DAY) + 1;
  const players = new Map(), log = [], pending = [], claims = [];
  let nextId = FREE, tx = 0;

  function make(team, i) {                       // i: his place on the roster (null: a free agent)
    const pid = nextId++, slot = team ? START[i] : null, kind = KINDS[team ? FITS[i] : Math.floor(mix(pid, 1) * KINDS.length)];
    const avg = team ? 14 + 34 * mix(pid, 2) : 6 + 24 * mix(pid, 2) ** 1.6;
    players.set(pid, { id: pid, name: FIRST[(pid * 7) % FIRST.length] + " " + LAST[(pid * 5) % LAST.length], pro: 1 + Math.floor(mix(pid, 3) * 30), pos: kind[0], elig: [...kind[1], 12, 13],
                       avg, own: team ? 45 + 54 * mix(pid, 4) : 40 * mix(pid, 4) ** 2, trend: 8 * mix(pid, 5) - 4, droppable: true, team, slot, clears: null,
                       hurt: slot === 13 ? "OUT" : ["OUT", "DAY_TO_DAY", "QUESTIONABLE"][Math.floor(mix(pid, 6) * 12)] || "ACTIVE" });
  }
  for (const t of teams) for (let i = 0; i < size; i++) make(t.id, i);
  for (let i = 0; i < 90; i++) make(0, null);
  const soon = () => { const d = new Date(); d.setUTCHours(8, 0, 0, 0); return +d <= Date.now() ? +d + DAY : +d; };          // waivers run at 3 AM Eastern
  [...players.values()].filter((p) => !p.team).slice(0, 5).forEach((p) => { p.clears = soon(); });
  const best = [...players.values()].filter((p) => p.team).sort((a, b) => b.avg - a.avg)[0];
  if (best) best.droppable = false;

  const rank = new Map(teams.map((t, i) => [t.id, teams.length - i])), used = {}, block = {};
  teams.forEach((t) => { used[t.id] = Math.floor(mix(t.id, 9) * 5); block[t.id] = {}; });
  teams.slice(1, 4).forEach((t, i) => { const own = [...players.values()].filter((p) => p.team === t.id); block[t.id] = { [own[i + 1].id]: "ON_THE_BLOCK", [own[i + 4].id]: "ON_THE_BLOCK", [own[0].id]: "UNTOUCHABLE" }; });
  const left = teams.length > 1 && [...players.values()].find((p) => p.team === teams[0].id);
  if (left) block[teams[1].id][left.id] = "ON_THE_BLOCK";      // ESPN keeps players on a team's block after they've left it

  function stats(p, games) {                     // a season's splits, and his last few days
    const out = SPLITS.map((k, i) => {
      const n = p.avg < 7.5 ? 0 : [26, 3, 7, 13, 26][i], v = n ? r1(p.avg * (0.8 + 0.4 * mix(p.id, 20 + i) * (i ? 1 : 0.5) + (i ? 0 : 0.1))) : 0;
      return { id: k + season, appliedAverage: v, appliedTotal: r1(v * n), statSplitTypeId: i < 4 ? i : 0, statSourceId: i === 4 ? 1 : 0, scoringPeriodId: 0, seasonId: season, stats: n ? { 42: n, 40: 30 * n } : {} };
    });
    for (let i = 0; i < games; i++) {
      const sp = today() - 1 - i * 2, dnp = mix(p.id, 40 + i) < 0.1;
      if (sp > 0 && p.avg >= 7.5) {
        out.push({ id: "05" + sp, scoringPeriodId: sp, statSplitTypeId: 5, statSourceId: 0, seasonId: season, appliedTotal: dnp ? 0 : r1(p.avg * (0.4 + 1.2 * mix(p.id, 60 + i))),
                   stats: dnp ? {} : { 40: Math.round(18 + 20 * mix(p.id, 80 + i)), 42: 1 } });
      }
    }
    return out;
  }
  const inTrade = (pid) => pending.some((x) => x.items.some((i) => i.playerId === pid));
  const poolEntry = (p, games) => ({
    id: p.id, onTeamId: p.team, status: p.team ? "ONTEAM" : p.clears ? "WAIVERS" : "FREEAGENT", ...(p.clears && !p.team ? { waiverProcessDate: p.clears } : {}),
    lineupLocked: false, rosterLocked: false, tradeLocked: inTrade(p.id),
    player: { id: p.id, fullName: p.name, proTeamId: p.pro, defaultPositionId: p.pos, eligibleSlots: p.elig, injuryStatus: p.hurt, injured: p.hurt !== "ACTIVE", droppable: p.droppable,
              ownership: { percentOwned: p.own, percentChange: p.trend }, stats: stats(p, games) },
  });
  const roster = (t) => [...players.values()].filter((p) => p.team === t).map((p) => ({ lineupSlotId: p.slot, playerId: p.id, injuryStatus: "NORMAL", playerPoolEntry: poolEntry(p, 0) }));

  function pool(f) {                             // kona_player_info's filters, and what ESPN refuses
    const sort = Object.keys(f).filter((k) => k.startsWith("sort")), value = (k) => (f[k] || {}).value, splits = value("filterStatsForTopScoringPeriodIds");
    if ((f.limit && !sort.length) || splits === 0 || (f.filterName && typeof value("filterName") !== "string")) return null;
    const split = (p, key) => (stats(p, 0).find((s) => s.id === key) || {}).appliedAverage || 0, by = f.sortAppliedStatAverage;
    const list = [...players.values()].map((p) => [p, poolEntry(p, splits || 0)]).filter(([p, e]) =>
      (!f.filterIds || value("filterIds").includes(p.id)) && (!f.filterStatus || value("filterStatus").includes(e.status)) &&
      (!f.filterSlotIds || p.elig.some((s) => value("filterSlotIds").includes(s))) && (!f.filterInjured || (p.hurt === "OUT") === value("filterInjured")) &&
      (!f.filterName || p.name.toLowerCase().includes(value("filterName").toLowerCase())));
    list.sort(([a], [b]) => (f.sortPercOwned ? b.own - a.own : f.sortPercChanged ? b.trend - a.trend : by ? split(b, by.value) - split(a, by.value) : a.id - b.id));
    return { players: list.slice(f.offset || 0, (f.offset || 0) + (f.limit || 1000)).map(([, e]) => e) };
  }

  const pts = (t) => r1(400 + 300 * mix(t, 11));
  function view(url, filter) {                   // everything the views in this request answer
    const views = url.searchParams.getAll("view"), sp = Number(url.searchParams.get("scoringPeriodId")) || today(), has = (v) => views.includes(v);
    if (has("kona_player_info")) return pool((filter || {}).players || {});
    const only = url.searchParams.getAll("rosterForTeamId").map(Number);
    if (has("mTransactions2")) return { scoringPeriodId: sp, transactions: log.filter((x) => x.scoringPeriodId === sp) };
    return {
      id: Number(id), seasonId: season, scoringPeriodId: today(),
      settings: { name, size: teams.length, scoringSettings: { scoringType: "H2H_POINTS" },
                  acquisitionSettings: { acquisitionLimit: -1, acquisitionType: "WAIVERS_TRADITIONAL", isUsingAcquisitionBudget: false, matchupAcquisitionLimit: 1, matchupLimitPerScoringPeriod: true, waiverHours: 24 },
                  rosterSettings: { lineupSlotCounts: COUNTS, positionLimits: { 1: -1, 2: -1, 3: -1, 4: -1, 5: 4 } },
                  tradeSettings: { revisionHours: 24, vetoVotesRequired: 4, deadlineDate: Date.parse(firstDay) + 122 * DAY } },
      status: { currentMatchupPeriod: period, latestScoringPeriod: today(), transactionScoringPeriod: today() },
      teams: teams.map((t, i) => ({
        id: t.id, name: t.name, abbrev: t.abbrev, primaryOwner: t.owner, owners: [t.owner], playoffSeed: t.seed || i + 1, waiverRank: rank.get(t.id),
        record: { overall: { wins: t.w, losses: t.l, ties: 0, pointsFor: t.pf, streakType: t.w >= t.l ? "WIN" : "LOSS", streakLength: 1 + (t.id % 3) } },
        transactionCounter: { acquisitions: 20 + used[t.id], matchupAcquisitionTotals: { [period]: used[t.id] } }, tradeBlock: { players: block[t.id] },
        ...(has("mRoster") && (!only.length || only.includes(t.id)) ? { roster: { entries: roster(t.id) } } : {}),
      })),
      pendingTransactions: has("mPendingTransactions") ? pending : undefined,
      schedule: teams.filter((_, i) => i % 2 === 0).map((t, i) => {
        const o = teams[i * 2 + 1], side = (x) => ({ teamId: x.id, totalPoints: pts(x.id), totalPointsLive: pts(x.id) });
        return { matchupPeriodId: period, home: side(t), away: o ? side(o) : null, winner: "UNDECIDED" };
      }),
    };
  }

  // ---- what owners do on ESPN
  const row = (type, status, team, items, at = Date.now()) => ({ id: "dev-" + ++tx, type, status, teamId: team, scoringPeriodId: today(), proposedDate: at, processDate: at, isPending: false, items });
  const item = (type, playerId, fromTeamId, toTeamId) => ({ type, playerId, fromTeamId, toTeamId });
  const drop = (p) => { Object.assign(p, { team: 0, slot: null, clears: soon() }); };
  function pickUp(team, add, out, type) {
    if (out) drop(out);
    Object.assign(add, { team, slot: 12, clears: null });
    used[team]++;
    log.push(row(type, "EXECUTED", team, [item("ADD", add.id, 0, team), ...(out ? [item("DROP", out.id, team, 0)] : [])]));
  }
  function swap(x) {
    for (const i of x.items) Object.assign(players.get(i.playerId), { team: i.toTeamId, slot: 12 });
    for (const t of new Set(x.items.map((i) => i.toTeamId))) {       // one player too many: the least of the bench goes
      const own = [...players.values()].filter((p) => p.team === t && p.slot !== 13);
      while (own.length > 13) { const least = own.sort((a, b) => a.avg - b.avg).shift(); drop(least); }
    }
    log.push({ id: "dev-" + ++tx, type: "TRADE_ACCEPT", teamId: x.teamId, scoringPeriodId: today(), proposedDate: Date.now(), processDate: Date.now(), items: [], relatedTransactionId: x.id });
  }

  /* { team, add, drop } picks a free agent up; { team, claim, drop } puts a claim in; { team, drop }; { trade: { from, to, give, get }, now } makes
     a trade that both took (now: without the review); { run: true } is the night: waivers run and reviews end; { veto: true } votes down
     whatever is under review; { slots: { player: slot } } */
  function move(m) {
    const p = (pid) => { const x = players.get(Number(pid)); if (!x) throw new Error("no player " + pid); return x; };
    if (m.trade) {
      const { from, to, give, get } = m.trade, x = row("TRADE_ACCEPT", undefined, to, [...give.map((g) => item("TRADE", g, from, to)), ...get.map((g) => item("TRADE", g, to, from))]);
      Object.assign(x, { isPending: true, acceptedDate: Date.now(), processDate: Date.now() + DAY });
      if (m.now) swap(x); else pending.push(x);
    } else if (m.run) {
      for (const c of claims.splice(0).sort((a, b) => rank.get(a.team) - rank.get(b.team))) {
        const add = p(c.add), out = c.drop ? p(c.drop) : null;
        if (add.team) { log.push(row("WAIVER", "FAILED_PLAYERALREADYADDED", c.team, [item("ADD", add.id, 0, c.team)])); continue; }
        pickUp(c.team, add, out, "WAIVER");
        for (const [t, r] of rank) if (r > rank.get(c.team)) rank.set(t, r - 1);
        rank.set(c.team, teams.length);
      }
      for (const x of players.values()) if (!x.team) x.clears = null;
      pending.splice(0).forEach(swap);
    } else if (m.veto) pending.splice(0);
    else if (m.slots) {
      for (const [pid, slot] of Object.entries(m.slots)) p(pid).slot = slot;
    } else if (m.claim) claims.push({ team: m.team, add: m.claim, drop: m.drop });
    else if (m.add) pickUp(m.team, p(m.add), m.drop ? p(m.drop) : null, "FREEAGENT");
    else if (m.drop) { drop(p(m.drop)); log.push(row("FREEAGENT", "EXECUTED", m.team, [item("DROP", Number(m.drop), m.team, 0)])); }
  }
  // a few moves already made today and yesterday, and one trade under review
  const free = [...players.values()].filter((p) => !p.team && !p.clears);
  teams.slice(2, 6).forEach((t, i) => {
    const out = [...players.values()].find((p) => p.team === t.id && p.slot === 12);
    move({ team: t.id, add: free[i].id, drop: out.id });
    Object.assign(log[log.length - 1], { scoringPeriodId: today() - (i % 3), processDate: Date.now() - (i % 3) * DAY - i * 3600e3 });
  });
  if (teams.length > 5) {
    const [a, b] = [teams[4].id, teams[5].id], of = (t) => [...players.values()].filter((p) => p.team === t && p.slot < 12).map((p) => p.id);
    move({ trade: { from: a, to: b, give: of(a).slice(0, 2), get: of(b).slice(0, 1) } });
  }
  return { view, move, players, state: () => ({ claims, pending: pending.length, rosters: Object.fromEntries(teams.map((t) => [t.id, roster(t.id).map((e) => [e.playerId, players.get(e.playerId).name, e.lineupSlotId])])) }) };
}
