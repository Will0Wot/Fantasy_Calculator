/* The Team tab: what an owner does in ESPN's app, here. Your roster and the lineup of any day of the coming week, every
   player (free agents, waivers, everyone), adds, waiver claims, drops, trades and the league's moves.

   It all comes live from ESPN's public league data; moves.js reads it and settles the rules. ESPN lets no other app make a
   move, so the last step of each one is on ESPN: the app opens ESPN's page with the player already picked, says what's
   left to tap, and sees in the public data when it's done. A trade can be agreed here first: offers go from one team's
   account to another's (the accounts server's /api/trades), then the one who offered proposes it on ESPN.

   Every trade goes through the trade calculator: its effect on the win chance of each week left, and why, from the season
   model's own numbers (trade.json, trade.js) with both rosters as ESPN has them now.

   app.js makes it, TCTeam(its helpers), and passes on taps (tap), typing (typed), menus (picked) and its timer (tick). */
window.TCTeam = function (A) {
  "use strict";
  const { S, P, API, $, esc, soft, store, sfx, toast, name, face, glyph, fmt1, signed, pct, title, ordinal } = A, M = window.TCMoves, W = window.TCTrade, MIN = 60e3;
  const SEGS = [["roster", "Roster"], ["players", "Players"], ["trades", "Trades"], ["moves", "Moves"]];
  const WHO = [["open", "Available"], ["waivers", "Waivers"], ["all", "Everyone"], ["watch", "Watching"]];
  const SPOTS = [[null, "All"], [0, "PG"], [1, "SG"], [2, "SF"], [3, "PF"], [4, "C"]];
  const SORTS = [["season", "Season average"], ["d7", "Last 7 days"], ["d15", "Last 15 days"], ["d30", "Last 30 days"], ["own", "Most rostered"], ["trend", "Trending up"]];
  const PAGE = 25, NOTE = 140, SIDE = 6;           // players a page; an offer's note; players a side
  const T = { seg: "roster", team: null, sp: null, checking: false, q: { who: "open", slot: null, fit: false, sort: "season", text: "" }, list: null,
              err: "", offErr: "", gen: 0, html: {}, stack: [], out: 0, settled: 0, settling: false, typing: 0, busy: false, sure: "", was: "", known: null, calc: null, noCalc: false, odds: null };

  // ------------------------------------------------------------------------------------------ the league, the day, the week
  const L = () => A.espnInfo(), tips = () => A.app().tips || {};
  const todaySp = () => P.spOf(A.today(), L().first_day), dateOf = (sp) => P.addDays(L().first_day, sp - 1);
  const weekAt = (sp) => S.snap.weeks.find((w) => w.start <= dateOf(sp) && dateOf(sp) <= w.end) || A.curWeek();
  const known = (sp) => { const k = Object.keys(tips()).map(Number); return k.length > 0 && sp >= Math.min(...k) && sp <= Math.max(...k); };     // the tip-off times reach that day
  const gameOn = (p, sp) => P.gameOf(tips()[String(sp)] || [], p.pro);
  function left(p, from) {                         // games still to come in the week day `from` is in (default: today); null when the tip-off times don't say
    const sp = from || todaySp(), w = weekAt(sp);
    return A.weekState(w) === "final" ? null : P.gamesLeft(tips(), M.daysOf(w, L().first_day).filter((d) => d >= sp), p.pro, Date.now());
  }
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const when = (ms) => new Date(ms).toLocaleDateString([], { weekday: "short" }) + " " + clock(ms);
  const longDay = (sp) => title(P.dayLabel(dateOf(sp)));                                  // "Tue Dec 22"
  const dayName = (sp) => (sp === todaySp() ? "Today" : longDay(sp));
  const lastDay = (ms) => new Date(ms - 60e3).toLocaleDateString([], { month: "short", day: "numeric" });      // a deadline at midnight: the day before it is the last
  const closes = (ms) => { const d = new Date(ms); return lastDay(ms) + ", until " + clock(d.getHours() || d.getMinutes() ? ms : ms - 60e3); };
  const f1 = (v) => (v === null || v === undefined ? "–" : v.toFixed(1));
  const gap = (a, b) => { const d = +f1(a) - +f1(b); return (d > 0.05 ? "+" : d < -0.05 ? "-" : "") + f1(Math.abs(d)); };   // the difference between two numbers as they're shown
  const me = () => S.team, count = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
  const home = () => !!(API && S.acct && S.acct.linked && S.acct.team !== null && S.acct.team !== undefined);      // an account that plays in this league: it can send offers

  // ------------------------------------------------------------------------------------------ what ESPN said, kept a while
  const kept = new Map(), folks = new Map();       // what was asked -> { at, data, wait }; every player seen, by id
  const had = (key) => (kept.get(key) || {}).data; // the last answer, however old (shown while a new one comes)
  function get(key, ms, load, force) {
    const hit = kept.get(key) || {};
    if (hit.wait) return hit.wait;
    if (hit.data !== undefined && !force && Date.now() - hit.at < ms) return Promise.resolve(hit.data);
    const wait = load().then((data) => { kept.set(key, { at: Date.now(), data }); return data; }, (e) => { kept.set(key, { at: hit.at || 0, data: hit.data }); throw e; });
    kept.set(key, { ...hit, wait });
    return wait;
  }
  const stale = (...starts) => { for (const [k, v] of kept) if (starts.some((s) => k.startsWith(s))) v.at = 0; };
  const ask = (q) => A.espn(q[0], q[1]);
  const meet = (ps, light) => { ps.forEach((p) => folks.set(p.id, light ? { ...p, light } : p)); return ps; };
  const rules = (force) => get("rules", MIN, () => ask(M.ask.rules()).then(M.parseRules), force);
  const rkey = (t, sp) => "ros:" + t + ":" + (sp || todaySp());
  const roster = (t, sp, force) => get(rkey(t, sp), 2 * MIN, async () => {
    const ps = M.parseTeams(await ask(M.ask.rosters([t], sp || todaySp())), L().season)[t];
    if (!ps) throw new Error("ESPN didn't send that team");
    return meet(ps);
  }, force);
  const search = async (q, games) => meet(M.parsePlayers(await ask(M.ask.players(q, L().season, todaySp(), games)), L().season), q.light);
  async function need(ids, light) {                // players known only by id (a trade, a move): who they are (light: without their averages)
    const miss = [...new Set(ids)].filter((id) => !folks.has(id) || (!light && folks.get(id).light));
    if (miss.length) await search({ who: miss, sort: "own", limit: miss.length, light });
  }
  const filler = () => get("fill", 30 * MIN, async () => {     // what an open spot is worth: a good free agent's average
    const top = (await search({ who: "open", sort: "season", fit: true, limit: 12 })).filter((p) => p.gp.season >= 5).slice(0, 5);
    return top.length ? top.reduce((s, p) => s + p.avg.season, 0) / top.length : 0;
  });
  const calc = () => get("calc:" + S.snap.as_of, Infinity, async () => {      // the season model's numbers for every player, for the trade calculator
    const C = W.model(await A.daily("trade.json"));
    if (C.season !== S.snap.season) throw new Error("trade.json is about another season");
    return C;
  }).then((C) => { T.calc = C; T.noCalc = false; }, () => { T.noCalc = !T.calc; });          // (without them, a trade is weighed on season averages)
  const offers = (force, ms) => (home() ? get("offers", ms || MIN, () => A.api("/api/trades").then((o) => { gotOffers(o); return o; }), force) : Promise.resolve(null));

  // ------------------------------------------------------------------------------------------ drawing
  function put(id, html) {                         // a part of the page, only when it changed (what you're on, and how far a row is scrolled, stay)
    if (T.html[id] === html) return false;
    const el = $(id), on = document.activeElement;
    if (!el) { delete T.html[id]; return false; }
    T.html[id] = html;
    const a = on && el.contains(on) ? Array.from(on.attributes).find((x) => x.name === "id" || x.name.startsWith("data-")) : null;
    const rows = () => Array.from(el.querySelectorAll(".m-cats")), xs = rows().map((x) => x.scrollLeft);
    el.innerHTML = html;
    rows().forEach((x, i) => { if (xs[i]) x.scrollLeft = xs[i]; });
    const back = a && el.querySelector("[" + a.name + '="' + CSS.escape(a.value) + '"]');
    if (back) back.focus({ preventScroll: true });
    return true;
  }
  function fill(id, text, fresh) {                 // a box you type in: its text isn't part of the drawing, so it's never typed over
    const i = $(id);
    if (i && (fresh || document.activeElement !== i) && i.value !== text) i.value = text;
  }
  const seg = () => '<div class="m-seg m-tm-seg" role="group" aria-label="Team">' + SEGS.map(([k, t]) =>
    '<button type="button" data-tseg="' + k + '" aria-pressed="' + (T.seg === k) + '">' + t + (k === "trades" && waiting() ? ' <i class="m-tm-n">' + waiting() + "</i>" : "") + "</button>").join("") + "</div>";
  const options = (list, on) => list.map(([v, t]) => '<option value="' + esc(v) + '"' + (v === on ? " selected" : "") + ">" + esc(t) + "</option>").join("");
  const oops = () => (navigator.onLine === false ? "You're offline, and this comes straight from ESPN." : "ESPN didn't answer. Try again in a moment.");
  const wait = (msg) => '<div class="m-empty"><p>' + esc(T.err || msg) + "</p>" + (T.err ? '<button class="m-btn" type="button" data-tact="again">Try again</button>' : "") + "</div>";
  const tag = (p) => (p.hurt ? ' <i class="m-mt-tag m-mt-hurt">' + esc(p.hurt) + "</i>" : "");
  const about = (p) => [p.nba, p.pos].filter(Boolean).join(" · ");
  const nm = (p, more) => '<span class="m-nm">' + esc(p.name) + "<small>" + esc(about(p)) + tag(p) + (more || "") + "</small></span>";
  const head = (t, b) => '<div class="m-h"><span>' + t + "</span>" + (b ? "<b>" + b + "</b>" : "") + "</div>";
  const checks = (list) => (list.length ? '<ul class="m-ck">' + list.map(([k, t]) => '<li class="m-ck-' + k + '"><i aria-hidden="true">' + { bad: "×", warn: "!", ok: "✓" }[k] + "</i><span>" + esc(t) + "</span></li>").join("") + "</ul>" : "");
  const espnBtn = (href, label, kind, plain) => '<a class="m-btn' + (plain ? "" : " m-btn-hi") + '" href="' + esc(href) + '" target="_blank" rel="noopener" data-tgo="' + (kind || "") + '">' + esc(label) + " ↗</a>";
  const steps = (list) => '<ol class="m-steps">' + list.map((x) => "<li>" + x + "</li>").join("") + "</ol>";
  const row = (s) => '<div class="m-row-btns">' + s + "</div>";
  const small = (s) => (s ? '<p class="m-small">' + esc(s) + "</p>" : "");

  function render() {
    T.html = Object.fromEntries(Object.entries(T.html).filter(([k]) => k.startsWith("#play")));
    $("#panel-team").innerHTML = '<div id="tm-seg"></div><div id="tm-doing"></div><div id="tm-body"></div>';
    paint();
    load();
  }
  function paint() {
    if (!$("#tm-body")) return;
    if (T.team === me()) T.team = null;
    put("#tm-seg", seg());
    if (!L()) { put("#tm-body", '<p class="m-empty">Rosters and players arrive with the next morning update.</p>'); return; }
    if (T.sp && T.sp <= todaySp()) T.sp = null;    // (a new day began)
    put("#tm-doing", doingHtml());
    const fresh = put("#tm-body", { roster: rosterHtml, players: playersHtml, trades: tradesHtml, moves: movesHtml }[T.seg]());
    if (T.seg !== "players") return;
    if (fresh) delete T.html["#tm-list"];
    fill("#tm-q", T.q.text, fresh);
    put("#tm-list", listHtml());
  }

  async function load(force) {                     // what the part on show needs, then it's drawn again
    if (!L()) return;
    const gen = ++T.gen, t = T.team || me();
    try {
      if (T.seg === "roster") await Promise.all([rules(force), roster(t === null ? S.snap.teams[0].id : t, T.sp, force)]);
      else if (T.seg === "players") {
        const Q = T.list, ok = Q && Q.key === listKey() && (Q.wait || Q.ps.length > PAGE || Date.now() - Q.at < 5 * MIN);       // (a list paged further stays put)
        await Promise.all([rules(force), ok && !force ? null : loadList()]);
      } else if (T.seg === "trades") {
        const [R] = await Promise.all([rules(force), offers(force).then(() => { T.offErr = ""; }, (e) => { T.offErr = e.message; })]);
        paint();                                   // the offers don't wait for the names of players in other teams' trades
        await need([...R.pending.flatMap((x) => Object.values(x.got).flat()), ...Object.values(R.teams).flatMap((x) => blocked(x))]);
        seenAnswers();
      } else await Promise.all([rules(force), loadMoves(force)]);
      if (gen === T.gen) T.err = "";
    } catch (e) { if (gen === T.gen) T.err = oops(); }
    if (gen === T.gen && S.tab === "team") paint();
  }
  const blocked = (x) => Object.keys(x.block).filter((id) => x.block[id] === "block").map(Number);

  // ------------------------------------------------------------------------------------------ Roster
  function rosterHtml() {
    const teams = S.snap.teams, t = T.team || me() || teams[0].id, mine = t === me(), sp = T.sp || todaySp(), R = had("rules"), ps = had(rkey(t, sp));
    const pick = teams.slice().sort((a, b) => (b.id === me()) - (a.id === me()) || a.name.localeCompare(b.name)).map((x) => [x.id, x.name + (x.id === me() ? " (you)" : "")]);
    const who = '<label class="m-field m-tm-pick"><span>Team</span><select id="tm-team">' + options(pick, t) + "</select></label>";
    if (!R || !ps) return who + (R ? standing(R, t) : "") + dayStrip(R, t, sp) + wait("Reading " + (mine ? "your team" : name(t)) + " from ESPN…");
    return who + standing(R, t) + dayStrip(R, t, sp) +
      (mine ? lineupHtml(R, ps, sp) : me() !== null ? '<div class="m-row-btns m-tm-with"><button class="m-btn m-btn-hi" type="button" data-tdeal="' + t + '">' + glyph("swap", 2) + "Trade with them</button></div>" : "") +
      groups(R, ps, sp, t) + '<p class="m-note">Fantasy points a game this season, and under it the games left this week. Tap a player for more' + (mine ? ", or to trade or drop them.</p>" : ".</p>");
  }

  function standing(R, t) {                        // a team's place in the waiver line, its pickups, the trade deadline
    const x = R.teams[t] || {}, w = A.curWeek(), u = M.pickups(R, t, w), d = R.trade.deadline, cell = (v, l) => "<span><b>" + esc(v) + "</b><small>" + esc(l) + "</small></span>";
    return '<div class="m-fp-stats m-tm-stats">' + (x.rank ? cell(ordinal(x.rank), "Waiver line") : "") + cell(u.max === null ? String(u.used) : u.used + " of " + u.max, "Week " + w.number + " pickups") +
      (d ? cell(d < Date.now() ? "Over" : lastDay(d), "Last trades") : "") + "</div>";
  }

  const strip = () => Array.from({ length: 7 }, (_, i) => todaySp() + i).filter((d) => d === todaySp() || known(d));       // today and the six days after
  function dayStrip(R, t, sp) {                    // each day with how many of the team play, marked when the lineup can be better
    return '<div class="m-days" role="group" aria-label="Day">' + strip().map((d) => {
      const ps = had(rkey(t, d)) || had(rkey(t, sp)) || [], up = ps.filter((p) => p.slot !== P.IR && !M.SIDELINED.has(p.hurt) && gameOn(p, d)).length;
      const fix = t === me() && R && had(rkey(t, d)) && known(d) && plan(R, had(rkey(t, d)), d), [y, m, day] = dateOf(d).split("-").map(Number);
      const wd = d === todaySp() ? "Today" : new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
      return '<button type="button" data-tday="' + d + '" aria-pressed="' + (d === sp) + '" aria-label="' + esc(dayName(d) + (ps.length ? ", " + up + " playing" : "") + (fix ? ", the lineup can be better" : "")) + '"' + (fix ? ' class="m-day-fix"' : "") +
        "><small>" + wd + "</small><b>" + day + "</b><i>" + (known(d) && ps.length ? up + glyph("game", 1) : "") + "</i></button>";
    }).join("") + "</div>";
  }

  function plan(R, ps, sp) {                       // the best lineup for a day against the one that's set (M.bestLineup); null: it's in
    const now = Date.now(), on = ps.map((p) => { const g = gameOn(p, sp); return g && g[0] <= now ? { ...p, set: true } : p; });      // the game's on: that player is locked in
    return M.bestLineup(on, R.slots, (p) => (gameOn(p, sp) && !M.SIDELINED.has(p.hurt) ? p.avg.season || p.avg.proj || 0.1 : 0));
  }
  const slotName = (s) => M.SLOT.get(s) || "";
  const gameText = (p, sp) => { const g = gameOn(p, sp); return g ? (g[1] === p.pro ? "vs " + P.NBA[g[2]] : "@ " + P.NBA[g[1]]) : ""; };

  function lineupHtml(R, ps, sp) {                 // is the best lineup in? What to change, and where
    if (!known(sp)) return "";
    const now = sp === todaySp(), b = plan(R, ps, sp), day = longDay(sp).split(" ")[0];
    const spare = now && ps.filter((p) => p.slot === P.IR).length < R.ir ? ps.find((p) => p.slot !== P.IR && (p.hurt === "OUT" || p.hurt === "IR")) : null;      // (ESPN takes only those two on injured reserve)
    const well = now ? ps.find((p) => p.slot === P.IR && !M.SIDELINED.has(p.hurt)) : null;
    const line = (k, word, p, more) => '<li><i class="m-lu-' + k + '" aria-hidden="true">' + { in: "▲", out: "▼", to: "►" }[k] + "</i><span>" + word + " <b>" + esc(p.name) + "</b><small>" + esc(more) + "</small></span></li>";
    const to = new Map(b ? b.moves.map((m) => [m.p, m.to]) : []), avg = (p) => f1(p.avg.season) + " a game";
    const why = (p) => (M.SIDELINED.has(p.hurt) ? "listed as out" : gameOn(p, sp) ? gameText(p, sp) + " · " + avg(p) : "no game");
    return '<div class="m-lu' + (b ? "" : " m-lu-ok") + '"><b class="m-lu-t">' + (b ? "<span>You can do better " + (now ? "today" : "on " + esc(day)) + '</span><span class="tc-good">+' + fmt1(b.gain) + " pts</span>" : "<span>✓ Your best lineup is in " + (now ? "today" : "for " + esc(day)) + "</span>") + "</b>" +
      (b ? "<ul>" + b.ins.map((p) => line("in", "Start", p, "at " + slotName(to.get(p)) + " · " + gameText(p, sp) + " · " + avg(p))).join("") + b.outs.map((p) => line("out", "Sit", p, why(p))).join("") +
        b.moves.filter((m) => m.from !== P.BE && m.from !== P.IR).map((m) => line("to", "Move", m.p, slotName(m.from) + " to " + slotName(m.to))).join("") + "</ul>" : "") +
      (spare ? small(spare.name + " is out and your injured reserve has room: move them there and you can add someone without dropping anyone.") : "") +
      (well ? small(well.name + " isn't listed as out any more: ESPN can hold up your moves until they leave injured reserve.") : "") +
      row((b || spare || well ? espnBtn(M.links.team(L(), me(), now ? null : sp), b ? "Set it on ESPN" : "My team on ESPN", "lineup") : "") +
        '<button class="m-btn" type="button" data-tact="week"' + (T.checking ? " disabled" : "") + ">" + (T.checking ? "Checking…" : "Check the week") + "</button>") + "</div>";
  }
  async function checkWeek() {                     // every day's lineup of the coming week, from ESPN: the strip marks the ones to fix
    const t = me(), days = strip().filter(known);
    T.checking = true;
    paint();
    try { await Promise.all(days.map((d) => roster(t, d, true))); }
    catch (e) { T.checking = false; paint(); toast(oops()); sfx("nope"); return; }
    T.checking = false;
    const R = had("rules"), fix = days.filter((d) => plan(R, had(rkey(t, d)), d));
    if (S.tab === "team") paint();
    toast(fix.length ? (fix.length === 1 ? dayName(fix[0]) + " can be better: tap it above" : count(fix.length, "day") + " can be better: they're marked above") : "Your best lineup is in all week");
    sfx(fix.length ? "notice" : "jingle");
  }

  function groups(R, ps, sp, t) {                  // the lineup as ESPN has it for that day: starting (empty spots too), bench, injured reserve
    const block = (R.teams[t] || {}).block || {};
    const line = (p) => {
      const g = gameOn(p, sp), n = left(p), mark = { block: ' <i class="m-mt-tag m-tag-hi">On the block</i>', keep: ' <i class="m-mt-tag">Untouchable</i>' }[block[p.id]] || "";
      return '<li><button class="m-ro" type="button" data-tp="' + p.id + '"><span class="m-ro-s">' + slotName(p.slot) + "</span>" + nm(p, mark) +
        '<span class="m-ro-g">' + (g ? esc(gameText(p, sp)) + "<small>" + (g[0] > Date.now() ? clock(g[0]) : "started") + "</small>" : "<small>No game</small>") + "</span>" +
        '<span class="m-ro-a">' + f1(p.avg.season) + "<small>" + (n === null ? "" : n + " left") + "</small></span></button></li>";
    };
    const on = (s) => ps.filter((p) => p.slot === s), start = P.SLOTS.flatMap(([s]) => on(s).map(line).concat(
      Array.from({ length: Math.max(0, (R.slots[s] || 0) - on(s).length) }, () => '<li class="m-ro m-ro-none"><span class="m-ro-s">' + slotName(s) + "</span><span>Empty</span></li>")));
    const part = (label, rows, n) => (rows.length ? head(label, n) + '<ul class="m-ros">' + rows.join("") + "</ul>" : "");
    return part("Starting", start) + part("Bench", on(P.BE).map(line), on(P.BE).length) + part("Injured reserve", on(P.IR).map(line), on(P.IR).length);
  }

  // ------------------------------------------------------------------------------------------ Players
  const watchKey = () => "watch." + L().season, watched = () => store.get(watchKey(), []);
  function playersHtml() {
    const chip = (attr, v, label, on) => '<button class="m-chip" type="button" data-' + attr + '="' + v + '" aria-pressed="' + on + '">' + label + "</button>";
    return '<form class="m-find" data-form="find" role="search">' + glyph("search", 2) + '<input id="tm-q" type="search" placeholder="Find a player" aria-label="Find a player" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></form>' +
      '<div class="m-cats" role="group" aria-label="Which players">' + WHO.map(([k, t]) => chip("twho", k, t, T.q.who === k)).join("") + "</div>" +
      '<div class="m-cats" role="group" aria-label="Position">' + SPOTS.map(([k, t]) => chip("tspot", k === null ? "" : k, t, T.q.slot === k)).join("") + chip("tfit", T.q.fit ? 0 : 1, "Healthy", T.q.fit) + "</div>" +
      '<label class="m-field m-tm-pick"><span>Sort</span><select id="tm-sort">' + options(SORTS, T.q.sort) + '</select></label><div id="tm-list"></div>';
  }

  const listKey = () => JSON.stringify(T.q) + (T.q.who === "watch" ? watched().join() : "");
  async function loadList(more) {                  // a page of players (the newest question wins; the old answer stays, dimmed, until it's in)
    const key = listKey(), was = T.list || { ps: [] }, next = more && was.key === key, q = { ...T.q, limit: PAGE, offset: next ? was.ps.length : 0 };
    if (q.who === "watch") Object.assign(q, { who: watched(), limit: 100 });
    const Q = T.list = { key, ps: was.ps, done: false, wait: true, err: false, at: Date.now(), old: was.key !== key };
    try {
      const ps = Array.isArray(q.who) && !q.who.length ? [] : await search(q), seen = new Set(next ? Q.ps.map((p) => p.id) : []);
      Object.assign(Q, { ps: (next ? Q.ps : []).concat(ps.filter((p) => !seen.has(p.id))), done: ps.length < q.limit || Array.isArray(q.who), wait: false, old: false });
    } catch (e) {
      Object.assign(Q, { wait: false, err: true });
      if (T.list !== Q || next) return;
      T.list = null;
      throw e;
    }
  }
  function find() {                                // the question changed: ask again
    T.err = "";
    load();
    paint();
  }

  function shown(p) {                              // the number the list is sorted by, and one more under it
    const own = p.own === null ? "" : Math.round(p.own) + "%", k = T.q.sort;
    if (k === "own") return [own || "–", f1(p.avg.season)];
    if (k === "trend") return [p.trend === null ? "–" : signed(p.trend), own];
    return [f1(p.avg[k]), own];
  }
  const place = (p) => (p.status === "waivers" ? "Waivers, " + (p.clears ? when(p.clears) : "soon") : p.status === "team" ? (p.team === me() ? "Your team" : name(p.team)) : "");

  function listHtml() {
    const Q = T.list, all = T.q.text && T.q.who !== "all";
    if (!Q || (Q.wait && !Q.ps.length)) return wait("Asking ESPN…");
    if (!Q.ps.length) {
      return '<div class="m-empty"><p>' + (T.q.who === "watch" && !T.q.text ? "Nobody yet. Open a player and tap Watch to follow them here." : all ? "Nobody by that name here." : "Nobody like that. Try another name or position.") + "</p>" +
        (all ? '<button class="m-btn" type="button" data-twho="all">Look at everyone</button>' : "") + "</div>";
    }
    const lab = { own: "Rostered", trend: "This week" }[T.q.sort] || { season: "Season", d7: "Last 7", d15: "Last 15", d30: "Last 30" }[T.q.sort];
    const rows = Q.ps.map((p) => {
      const [a, b] = shown(p), n = left(p), free = p.status === "free", at = place(p);
      const act = p.status !== "team" ? '<button class="m-chip m-pr-x' + (free ? " m-chip-hi" : "") + '" type="button" data-tadd="' + p.id + '" aria-label="' + esc((free ? "Add " : "Claim ") + p.name) + '">' + glyph("plus", 2) + "</button>" :
        p.team !== me() ? '<button class="m-chip m-pr-x" type="button" data-tdeal="' + p.team + ":" + p.id + '" aria-label="' + esc("Trade for " + p.name) + '">' + glyph("swap", 2) + "</button>" : '<span class="m-pr-x"></span>';
      return '<li class="m-pr"><button class="m-pr-b" type="button" data-tp="' + p.id + '">' + nm(p, at ? '<span class="m-pr-at">' + esc(at) + "</span>" : "") + '<span class="m-pr-g">' + (n === null ? "" : n) + "</span>" +
        '<span class="m-ro-a">' + esc(a) + "<small>" + esc(b) + "</small></span></button>" + (me() === null ? "" : act) + "</li>";
    }).join("");
    return '<div class="m-pr-head' + (me() === null ? " m-pr-look" : "") + '"><span>Player</span><span>Left</span><span>' + lab + '</span></div><ul class="m-ros' + (Q.old ? " m-old" : "") + '">' + rows + "</ul>" +
      (Q.done ? "" : '<div class="m-row-btns m-more"><button class="m-btn" type="button" data-tact="more"' + (Q.wait ? " disabled" : "") + ">" + (Q.wait ? "Asking ESPN…" : Q.err ? "ESPN didn't answer: try again" : "Show more") + "</button></div>") +
      '<p class="m-note">Fantasy points a game, live from ESPN; under it, how many leagues have the player (or the average). <b>Left</b>: games still to come this week. A filled plus is a free agent, an empty one is on waivers: you put in a claim.</p>';
  }

  // ------------------------------------------------------------------------------------------ the sheet: a player, a move, a trade
  // One sheet with a stack of screens (a player, then adding them), each { kind, ... }; Back goes one down.
  const top = () => T.stack[T.stack.length - 1] || null;
  function open(V, instead) {
    const el = $("#play");
    if (instead) T.stack.pop();
    T.stack.push(V);
    T.sure = "";
    sfx(el.hidden ? "open" : "whoosh");
    el.hidden = false;
    document.documentElement.classList.add("m-lock");
    paintSheet();
    $(".m-show-card", el).scrollTop = 0;
    $(".m-show-card", el).focus();
    loadSheet(V);
  }
  function close(quiet) {
    const el = $("#play"), from = T.stack[0];
    if (el.hidden) return false;
    el.hidden = true;
    T.stack = [];
    delete T.html["#play-body"];
    $("#play-body").innerHTML = "";
    A.unlock();
    const btn = from && from.kind === "player" ? $('#panel-team [data-tp="' + from.id + '"]') : null;
    if (btn) btn.focus({ preventScroll: true });
    if (!quiet) { sfx("close"); A.welcome(); }
    return true;
  }
  function back() {
    if (T.stack.length < 2) return close();
    T.stack.pop();
    T.sure = "";
    sfx("tap");
    paintSheet();
    $("#play .m-show-card").scrollTop = 0;
    loadSheet(top());
    return true;
  }
  const VIEW = { player: playerHtml, add: addHtml, drop: dropHtml, pick: pickHtml, deal: dealHtml };
  const TITLE = { player: () => "Player", add: (V) => (V.claim ? "Waiver claim" : "Add a player"), drop: () => "Drop a player", pick: (V) => (V.re ? "Counter offer" : "Trade calculator"),
                  deal: (V) => (V.offer ? "Trade offer" : V.idea ? "Trade idea" : V.re ? "Counter offer" : "Your trade") };
  function paintSheet() {
    const V = top();
    if (!V) return;
    const fresh = put("#play-body", '<div class="m-show-body m-pl">' + VIEW[V.kind](V) + "</div>");
    fill("#deal-note", V.note || "", fresh);
    $("#play-title").textContent = TITLE[V.kind](V);
    $("#play-back").hidden = T.stack.length < 2;
  }
  async function loadSheet(V, force) {
    try {
      const jobs = [rules(force)];
      if (V.kind === "player") {
        jobs.push(get("one:" + V.id, 2 * MIN, async () => {
          const raw = await ask(M.ask.players({ who: [V.id], sort: "own" }, L().season, todaySp(), 10));
          meet(M.parsePlayers(raw, L().season));
          return M.parseGames(raw);
        }, force));
      } else if (V.kind === "add" || V.kind === "drop") jobs.push(roster(me(), null, force), need([V.id]));
      else jobs.push(calc(), filler().catch(() => 0), offers(force, V.offer ? 10e3 : MIN).catch(() => null), ...[V.a, V.b].filter((t) => t !== null).map((t) => roster(t, null, force)));
      await Promise.all(jobs);
      if (V.kind === "deal") await need([...V.give, ...V.get]);
      V.err = "";
    } catch (e) { V.err = oops(); }
    if (top() === V) paintSheet();
  }
  const sheetWait = (V, msg) => '<div class="m-empty"><p>' + esc(V.err || msg) + "</p>" + (V.err ? '<button class="m-btn" type="button" data-tact="sheet-again">Try again</button>' : "") + "</div>";
  const intro = (p, line) => '<div class="m-pl-h"><b class="m-pl-n">' + esc(p.name) + "</b><p>" + esc(about(p)) + tag(p) + '</p><p class="m-pl-at">' + esc(line) + "</p></div>";

  // ---- a player: the averages, this week's games, the last ten
  function playerHtml(V) {
    const p = folks.get(V.id), G = had("one:" + V.id), sp = todaySp();
    if (!p) return sheetWait(V, "Asking ESPN…");
    const w = A.curWeek(), days = A.weekState(w) === "final" ? [] : M.daysOf(w, L().first_day).filter((d) => d >= sp), next = days.filter((d) => { const g = gameOn(p, d); return g && g[0] > Date.now(); });
    const cell = (v, l, n) => "<span><b>" + f1(v) + "</b><small>" + l + (n ? "<br>" + count(n, "game") : "") + "</small></span>";
    const mine = p.status === "team" && p.team === me(), star = watched().includes(p.id), swap = glyph("swap", 2);
    const act = me() === null ? '<button class="m-btn" type="button" data-menu="pick">Pick your team to make moves</button>' :
      mine ? '<button class="m-btn m-btn-hi" type="button" data-tdeal=":' + p.id + '">' + swap + 'Trade</button><button class="m-btn" type="button" data-tdrop="' + p.id + '">Drop</button>' :
        p.status === "team" ? '<button class="m-btn m-btn-hi" type="button" data-tdeal="' + p.team + ":" + p.id + '">' + swap + "Offer a trade</button>" :
          '<button class="m-btn m-btn-hi" type="button" data-tadd="' + p.id + '">' + glyph("plus", 2) + (p.status === "waivers" ? "Put in a claim" : "Add to my team") + "</button>";
    const best = Math.max(1, p.avg.season || 0, ...(G || []).map((g) => g.pts)), pc = (v) => ((100 * Math.max(0, v)) / best).toFixed(1) + "%";
    const games = !G ? small(V.err || "The last games are coming…") : !G.length ? small("No games yet this season.") :
      '<ol class="m-gl">' + G.slice(0, 10).map((g) => "<li><span>" + esc(longDay(g.sp)) + "<small>" + (g.played ? g.min + " min" : "") + "</small></span>" +
        (g.played ? '<i class="m-gl-b"' + (p.avg.season ? ' style="--avg:' + pc(p.avg.season) + '"' : "") + '><i style="width:' + pc(g.pts) + '"></i></i><b>' + fmt1(g.pts) + "</b>" : "<em>Didn't play</em>") + "</li>").join("") + "</ol>" +
      (p.avg.season ? small("The line across the bars is the season average.") : "");
    const facts = [p.avg.proj ? "ESPN projects " + f1(p.avg.proj) + " a game" : "", p.own === null ? "" : Math.round(p.own) + "% of ESPN leagues have " + p.name.split(" ").pop() + (p.trend ? " (" + signed(p.trend) + " this week)" : "")];
    return intro(p, p.status === "free" ? "Free agent" : p.status === "waivers" ? "On waivers until " + (p.clears ? when(p.clears) : "they run") : mine ? "On your team" : "On " + name(p.team)) +
      '<div class="m-row-btns m-pl-act">' + act + '<button class="m-btn" type="button" data-twatch="' + p.id + '" aria-pressed="' + star + '">' + (star ? "★ Watching" : "☆ Watch") + "</button></div>" +
      '<div class="m-fp-stats m-pl-stats">' + cell(p.avg.season, "Season", p.gp.season) + cell(p.avg.d30, "Last 30", p.gp.d30) + cell(p.avg.d15, "Last 15", p.gp.d15) + cell(p.avg.d7, "Last 7", p.gp.d7) + "</div>" +
      small(facts.filter(Boolean).join(" · ")) +
      (days.length && known(sp) ? head("Left this week", count(next.length, "game")) + (next.length ? '<ul class="m-nx">' + next.map((d) => "<li><b>" + esc(dayName(d)) + "</b><span>" + esc(gameText(p, d)) + "</span><small>" + clock(gameOn(p, d)[0]) + "</small></li>").join("") + "</ul>" :
        small("No more games this week.")) : "") + head("Last games", "Fantasy points") + games;
  }

  // ---- adding someone: who goes, what it changes, then ESPN
  function swapHtml(x, out, s) {                   // what a pickup (or a drop) is worth this week
    const side = (p, g, k) => (p ? '<li class="m-sw-' + k + '"><i aria-hidden="true">' + { in: "+", out: "−" }[k] + '</i><span class="m-nm">' + esc(p.name) + "<small>" + (M.SIDELINED.has(p.hurt) ? "listed as out" : count(g.games, "game") + " × " + f1(p.avg.season)) + "</small></span><b>" + f1(g.pts) + "</b></li>" : "");
    return '<ul class="m-sw">' + side(x, s.in, "in") + side(out, s.out, "out") + '<li class="m-sw-net"><i></i><span class="m-nm">The difference</span><b class="' + (s.net > 0.5 ? "tc-good" : s.net < -0.5 ? "tc-bad" : "") + '">' + gap(x ? s.in.pts : 0, out ? s.out.pts : 0) + "</b></li></ul>";
  }
  function effectHtml(x, out, from) {              // the points it's worth in the week it counts for, and what they do to your odds
    const w = weekAt(from), n = w.number, s = M.swing(tips(), M.daysOf(w, L().first_day), from, Date.now(), x, out), opp = A.oppOf(n, me());
    if (!s) return "";
    const a = A.projOf(n, me()), b = opp === null ? null : A.projOf(n, opp), p0 = opp === null ? null : A.pWin(n, me(), opp), p1 = a && b ? M.shift(p0, s.net, Math.hypot(a.sd, b.sd)) : null;
    const odds = p1 === null ? "" : pct(p0) === pct(p1) ? "Your chance against " + name(opp) + " stays about " + pct(p0) + ". " : "Your chance against " + name(opp) + ": " + pct(p0) + " this morning, about " + pct(p1) + " with this. ";
    return head("What it changes", "Week " + n) + swapHtml(x, out, s) + small(odds + "Counted from " + (from === todaySp() ? "today" : longDay(from)) + ", as if they start every game.");
  }

  function addHtml(V) {
    const x = folks.get(V.id), R = had("rules"), mine = had(rkey(me()));
    if (!x || !R || !mine) return sheetWait(V, "Reading your team from ESPN…");
    V.claim = x.status === "waivers";
    const from = M.startsOn(R, x, L().first_day, A.leagueTz()), room = mine.filter((p) => p.slot !== P.IR).length < R.roster, out = V.out ? mine.find((p) => p.id === V.out) : null, chosen = !!out || (V.out === 0 && room);
    const nobody = '<span class="m-nm">Nobody<small>You have an open spot</small></span>';
    const pick = (p) => '<li><button class="m-pk-p" type="button" data-tout="' + p.id + '" aria-pressed="' + (V.out === p.id) + '"' + (p.keep ? " disabled" : "") + ">" + nm(p, (p.slot === P.IR ? " · injured reserve" : "") + (p.keep ? " · can't be dropped" : "")) +
      '<span class="m-pr-g">' + (left(p, from) === null ? "" : left(p, from) + " left") + "</span><b>" + f1(p.avg.season) + "</b></button></li>";
    const h = intro(x, f1(x.avg.season) + " a game · " + (left(x, from) === null ? "" : left(x, from) + " left · ") + (V.claim ? "on waivers until " + (x.clears ? when(x.clears) : "they run") : "free agent"));
    if (!chosen) {
      const list = mine.slice().sort((a, b) => a.keep - b.keep || (a.avg.season || 0) - (b.avg.season || 0));
      return h + head("Who goes?", room ? "" : "Your roster is full") + '<ul class="m-ros m-pk-l">' + (room ? '<li><button class="m-pk-p" type="button" data-tout="0" aria-pressed="false">' + nobody + "</button></li>" : "") + list.map(pick).join("") + "</ul>" +
        small("Lowest season average first, with the games each has left " + (weekAt(from) === A.curWeek() ? "this week." : "that week."));
    }
    const w = weekAt(from), cs = M.addChecks(R, mine, x, out, { team: me(), week: w, clears: x.clears ? when(x.clears) : "" });
    return h + head("Who goes?", '<button class="m-chip" type="button" data-tout="">Change</button>') + '<ul class="m-ros m-pk-l">' + (out ? pick(out) : '<li class="m-pk-p">' + nobody + "</li>") + "</ul>" + effectHtml(x, out, from) + head("The rules") + checks(cs) +
      (cs.some((c) => c[0] === "bad") ? small("ESPN won't take this as it is. Change who goes, or pick another player.") :
        head(V.claim ? "Put the claim in on ESPN" : "Finish on ESPN") + steps(["ESPN opens with <b>" + esc(x.name) + "</b> picked (it may ask you to sign in).", out ? "Pick <b>" + esc(out.name) + "</b> to drop, then Continue." : "Tap Continue.",
          "Confirm. This app sees it by itself " + (V.claim ? "once waivers have run." : "a moment later.")]) + row(espnBtn(M.links.add(L(), me(), x.id, V.claim), V.claim ? "Claim on ESPN" : "Add on ESPN", "add")) + small("ESPN lets no other app make moves, so the last tap is there."));
  }

  function dropHtml(V) {                           // letting someone go
    const mine = had(rkey(me())), R = had("rules"), p = mine && mine.find((q) => q.id === V.id);
    if (!R || !mine) return sheetWait(V, "Reading your team from ESPN…");
    if (!p) return '<p class="m-empty">Not on your team any more.</p>';
    return intro(p, f1(p.avg.season) + " a game · on your team") + effectHtml(null, p, R.moves) + head("The rules") +
      checks([...(p.keep ? [["bad", "ESPN lets nobody drop " + p.name]] : []), ...(p.locked ? [["warn", "ESPN has " + p.name + " locked right now: you may have to wait until tonight's games are over"]] : []),
              ["warn", R.waivers ? p.name + " goes on waivers, so any team can put in a claim" : "Any team can add " + p.name + " right away"]]) +
      (p.keep ? "" : head("Finish on ESPN") + steps(["ESPN opens on your team.", "Find <b>" + esc(p.name) + "</b>, choose Drop and confirm."]) + row(espnBtn(M.links.team(L(), me()), "Drop on ESPN", "drop")) + small("Want someone in that spot? Open the player you want and tap Add: you pick who goes there."));
  }

  // ------------------------------------------------------------------------------------------ trades: picking, weighing, offering
  // A trade is { a, b, give, get }: team a gives `give` and gets `get` from team b. a is you, unless it's someone else's idea.
  function startDeal(b, give, get) {
    if (me() === null) { close(true); A.openMenu("pick"); return; }
    open({ kind: "pick", a: me(), b: b || null, give, get, note: "" });
  }

  function pickHtml(V) {                           // both rosters side by side: tap who goes each way
    const R = had("rules"), mine = had(rkey(V.a)), theirs = V.b === null ? null : had(rkey(V.b)), others = S.snap.teams.filter((t) => t.id !== V.a).sort((x, y) => x.name.localeCompare(y.name)).map((t) => [t.id, t.name]);
    const sel = '<label class="m-field m-tm-pick"><span>With</span><select id="deal-team">' + (V.b === null ? '<option value="" selected>Pick a team</option>' : "") + options(others, V.b) + "</select></label>";
    if (V.b === null) return sel + small("Pick a team to see its players next to yours. Whoever its owner put on the trade block is marked.");
    if (!R || !mine || !theirs) return sel + sheetWait(V, "Reading both teams from ESPN…");
    const col = (ps, ids, attr, t) => {
      const names = A.shortNames(ps), block = (R.teams[t] || {}).block || {};
      return '<ul class="m-pk-col">' + ps.slice().sort((x, y) => (y.avg.season || 0) - (x.avg.season || 0)).map((p) => '<li><button class="m-pk-p" type="button" data-' + attr + '="' + p.id + '" aria-pressed="' + ids.includes(p.id) + '"><span class="m-nm">' + esc(names.get(p.id)) +
        "<small>" + esc(about(p)) + tag(p) + ({ block: ' <i class="m-mt-tag m-tag-hi">Block</i>', keep: ' <i class="m-mt-tag">Keep</i>' }[block[p.id]] || "") + "</small></span><b>" + f1(p.avg.season) + "</b></button></li>").join("") + "</ul>";
    };
    const sum = (ps, ids) => ps.filter((p) => ids.includes(p.id)).reduce((s, p) => s + (p.avg.season || 0), 0), ready = V.give.length > 0 && V.get.length > 0, r = ready ? odds(V) : null, size = V.give.length + " for " + V.get.length;
    const says = r && r.a.weeks.length ? '<span class="m-pk-' + W.verdict(r.a)[0] + '"><b>' + winsText(r.a) + "</b><small>" + size + " · " + W.verdict(r.a)[1].toLowerCase() + "</small></span>" :
      "<span><b>" + size + "</b><small>" + (ready ? f1(sum(mine, V.give)) + " for " + f1(sum(theirs, V.get)) + " a game" : "Tap players on both sides") + "</small></span>";
    return sel + '<div class="m-pk"><div class="tc-f1"><h3>You give</h3>' + col(mine, V.give, "tgive", V.a) + '</div><div class="tc-f2"><h3>You get</h3>' + col(theirs, V.get, "tget", V.b) + "</div></div>" +
      '<div class="m-pk-bar">' + says + '<button class="m-btn m-btn-hi" type="button" data-tact="review"' + (ready ? "" : " disabled") + ">" + (r ? "See the odds ►" : "Review ►") + "</button></div>";
  }

  const person = (id, o) => folks.get(id) || ((o ? [...o.give, ...o.get] : []).find((p) => p.id === id)) || { id, name: "Player " + id, pos: "", nba: "", avg: {}, hurt: "" };
  const code = (V) => ["deal", V.a, V.b, V.give.join("."), V.get.join(".")].join(":");      // how sharing names it
  const same = (p, q) => p.length === q.length && p.every((id) => q.includes(id));
  const onEspn = (R, V) => R.pending.find((x) => x.teams.includes(V.a) && x.teams.includes(V.b) && same(x.got[V.b] || [], V.give) && same(x.got[V.a] || [], V.get));
  const offerOf = (id) => ((had("offers") || {}).offers || []).find((x) => x.id === id) || null;
  const ago = (ms) => { const h = Math.floor((Date.now() - ms) / 36e5); return h < 1 ? "just now" : h < 24 ? count(h, "hour") + " ago" : count(Math.floor(h / 24), "day") + " ago"; };

  // ---- the trade calculator (trade.js): what a trade does to each week still to play, and why
  function odds(V) {                               // null: the model's numbers or a roster aren't here, or someone in it has changed teams
    const C = T.calc, R = had("rules"), mine = had(rkey(V.a)), theirs = V.b === null ? null : had(rkey(V.b)), on = (ps) => ({ ids: ps.map((p) => p.id), ir: ps.filter((p) => p.slot === P.IR).map((p) => p.id) });
    if (!C || T.noCalc || !R || !mine || !theirs) return null;
    const rosters = { [V.a]: on(mine), [V.b]: on(theirs) }, up = onEspn(R, V), sp = M.tradeDay(R, Date.now(), tips(), L().first_day, A.leagueTz(), up && up.until), key = JSON.stringify([V.a, V.b, V.give, V.get, sp, rosters, C.as_of]);
    if (!V.give.length || !V.get.length || !V.give.every((id) => rosters[V.a].ids.includes(id)) || !V.get.every((id) => rosters[V.b].ids.includes(id))) return null;
    if (!T.odds || T.odds.key !== key) {
      try {
        mine.concat(theirs).forEach(C.meet);
        const x = { a: V.a, b: V.b, give: V.give, get: V.get, from: dateOf(sp), weeks: S.snap.weeks.filter((w) => A.weekState(w) !== "final"), opp: A.oppOf, rosters };
        T.odds = { key, r: { ...C.weigh(x), C, x, sp, review: up } };
      } catch (e) { console.error("The trade calculator:", e); T.noCalc = true; return null; }                // the rest of the screen still works
    }
    return T.odds.r;
  }
  const winsText = (side) => { const d = W.wins(side); return Math.abs(d) < 0.05 ? "No change" : (d > 0 ? "+" : "-") + f1(Math.abs(d)) + " wins"; };

  function oddsHtml(V, r, offered) {
    const x = r.a, n = x.weeks.length, yours = V.a === me(), [tone, word] = W.verdict(x), pts = Math.round(x.pts[1] - x.pts[0]), of = (p) => Math.round(100 * p), sign = (d) => (d > 0 ? "+" : d < 0 ? "-" : "") + Math.abs(d), hue = (d) => (d > 0 ? ' class="tc-good"' : d < 0 ? ' class="tc-bad"' : "");
    const at = "Counted from " + longDay(r.sp) + (r.review ? ", when its review on ESPN is over." : had("rules").trade.hours ? ": a trade accepted now waits " + had("rules").trade.hours + " hours for the league." : ".");
    if (!n) return small("There's no week left for this trade to change. " + at);
    const row = (w) => { const d = of(w.p1) - of(w.p0); return '<tr><th scope="row">' + w.n + "</th><td>" + soft(name(w.opp)) + "</td><td>" + pct(w.p0) + "</td><td><b>" + pct(w.p1) + "</b></td><td" + hue(d) + ">" + sign(d) + "</td></tr>"; };
    const all = [...had(rkey(V.a)), ...had(rkey(V.b))], fresh = all.filter((p) => r.C.get(p.id).guess).map((p) => p.name);
    const hurt = all.filter((p) => [...V.give, ...V.get].includes(p.id) && M.SIDELINED.has(p.hurt) && !r.C.get(p.id).out).map((p) => p.name);
    return '<div class="m-vd m-vd-' + tone + '"><p>' + esc(word + " for " + (yours ? "you" : name(V.a))) + "</p><b>" + winsText(x) + "</b><small>" + f1(x.wins[0]) + " → " + f1(x.wins[1]) + " wins over the " + (n > 1 ? n + " weeks" : "week") + " left, with about " +
      (pts ? Math.abs(pts) + (pts > 0 ? " more" : " fewer") : "the same") + " points a week</small></div>" +
      head((yours ? "Your" : "Their") + " win chance", "Week by week") + '<div class="m-tw"><table aria-label="Win chance in each week left, now and after the trade"><thead><tr><th scope="col">Wk</th><th scope="col">Against</th><th scope="col">Now</th><th scope="col">After</th><th scope="col">Change</th></tr></thead><tbody>' + x.weeks.map(row).join("") +
      '</tbody><tfoot><tr><th scope="row"></th><td>Wins to expect</td><td>' + f1(x.wins[0]) + "</td><td><b>" + f1(x.wins[1]) + "</b></td><td" + hue(W.wins(x)) + ">" + winsText(x).replace(" wins", "").replace("No change", "0") + "</td></tr></tfoot></table></div>" +
      head("Why") + '<ul class="m-wy">' + W.why(r.C, r, r.x, { yours, them: name(V.b), offered }).map(([k, t]) => '<li class="m-wy-' + k + '"><i aria-hidden="true">' + { up: "+", down: "-", them: glyph("swap", 2) }[k] + "</i><span>" + esc(t) + "</span></li>").join("") + "</ul>" +
      small(at + " Projections from " + W.md(r.C.as_of) + ", with both rosters as they are now." + (fresh.length ? " New since then, so counted at the season average: " + (fresh.length > 4 ? fresh.length + " players" : fresh.join(", ")) + "." : "") +
        (hurt.length ? " ESPN has since listed " + hurt.join(" and ") + " as out: the next morning's projections will count that." : ""));
  }

  function dealHtml(V) {                           // the whole trade: both sides, what it does to each roster, and what you can do about it
    const R = had("rules"), mine = had(rkey(V.a)), theirs = had(rkey(V.b)), o = V.offer ? offerOf(V.offer) : null, yours = V.a === me();
    const label = [yours ? "You give" : name(V.a) + " gives", yours ? "You get" : name(V.a) + " gets"];
    const side = (ids, k) => '<div class="m-de-s tc-f' + (k + 1) + '"><h3>' + esc(label[k]) + "</h3><ul>" + ids.map((id) => { const p = person(id, o); return '<li><button type="button" data-tp="' + p.id + '">' + nm(p) + "<b>" + f1((p.avg || {}).season) + "</b></button></li>"; }).join("") + "</ul></div>";
    const h = '<p class="m-de-w">' + face(V.a) + "<span>" + esc(name(V.a)) + "<small>and</small>" + esc(name(V.b)) + "</span>" + face(V.b) + '</p><div class="m-de">' + side(V.give, 0) + side(V.get, 1) + "</div>" +
      (o && o.note ? '<blockquote class="m-de-n">' + esc(o.note) + "<small>" + esc(name(o.from)) + "</small></blockquote>" : "");
    if (!R || !mine || !theirs) return h + sheetWait(V, "Reading both teams from ESPN…");
    const give = mine.filter((p) => V.give.includes(p.id)), get = theirs.filter((p) => V.get.includes(p.id)), whole = give.length === V.give.length && get.length === V.get.length, live = !o || o.state === "open" || o.state === "accepted";
    const gone = [...V.give.filter((id) => !give.some((p) => p.id === id)).map((id) => [id, V.a]), ...V.get.filter((id) => !get.some((p) => p.id === id)).map((id) => [id, V.b])];
    const free = had("fill") || 0, [x, y] = M.weigh(R, mine, theirs, give, get, free), line = (t, s) => "<li><span>" + esc(t === me() ? "Your roster" : name(t)) + "<small>" + f1(s.before) + " → " + f1(s.after) + '</small></span><b class="' + (s.diff > 0.05 ? "tc-good" : s.diff < -0.05 ? "tc-bad" : "") + '">' + gap(s.after, s.before) + "</b></li>";
    const r = whole && live ? odds(V) : null, does = !whole || !live ? "" : r ? oddsHtml(V, r, !!o && (o.from !== me() || o.state === "accepted")) : !T.calc && !T.noCalc ? small("Working out the odds…") : head("What it does", "Points a game") + '<ul class="m-ve">' + line(V.a, x) + line(V.b, y) + "</ul>" + small("Each roster's season averages added up." + (x.open > 0 || y.open > 0 ? " A spot left open counts as a good free agent (" + f1(free) + ")." : "") + (x.drop || y.drop ? " One player too many costs the lowest average." : ""));
    const cs = !live ? [] : whole ? M.dealChecks(R, mine, theirs, give, get, { names: ["You", name(V.b)], teams: [V.a, V.b], now: Date.now(), named: r && r.a.weeks.length ? r.a.drop.length : 0 }).filter((c) => c[0] !== "bad" || !onEspn(R, V)) :
      gone.map(([id, t]) => ["bad", person(id, o).name + " isn't on " + (t === me() ? "your team" : name(t)) + " any more"]);
    return h + (o ? offerState(R, o, V) : "") + does + (yours || !whole ? checks(cs) : "") + dealActs(R, V, o, cs.some((c) => c[0] === "bad"));
  }

  function offerState(R, o, V) {                   // where an offer stands, in a sentence
    const mine = o.from === me(), them = name(mine ? o.to : o.from), up = onEspn(R, V);
    const s = up ? "It's on ESPN, under review until " + when(up.until) + "." : {
      open: mine ? "Waiting for " + them + "'s answer. It runs out " + new Date(o.at + 7 * 864e5).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }) + "." : them + " sent you this " + ago(o.at) + ".",
      accepted: mine ? them + " said yes! Now make it official on ESPN." : "You said yes. " + them + " proposes it on ESPN next, and you accept it there.",
      declined: mine ? them + " turned it down." : "You turned it down.", countered: mine ? them + " countered with an offer of their own." : "You countered.",
      cancelled: o.agreed ? "You both said yes, then it was called off." : "It was taken back.", expired: "It ran out: an offer stands for a week.", gone: (o.gone || "Someone in it") + " has changed teams, so this one's off.", done: "Done: it went through on ESPN." }[o.state] || "";
    return '<p class="m-de-st m-de-' + esc(up ? "review" : o.state) + '">' + esc(s) + "</p>";
  }
  function voteBtn(R, x) {                         // a trade under review: the commissioner rules on it, the teams outside it vote (ESPN's own links)
    const lm = !!(S.acct && S.acct.commissioner), can = lm || (me() !== null && !x.teams.includes(me()) && R.trade.votes > 0);
    return can ? espnBtn(M.links.review(L(), x.id, lm), lm ? "Approve or veto" : "Vote on it", "", true) : "";
  }

  function dealActs(R, V, o, bad) {
    const them = name(V.b), up = onEspn(R, V), share = A.shareBtn(code(V), "Share it"), names = (ids) => ids.map((id) => "<b>" + esc(person(id, o).name) + "</b>").join(", ");
    const btn = (act, label, cls, off) => '<button class="m-btn' + (cls || "") + (T.sure === act ? " m-sure" : "") + '" type="button" data-tact="' + act + '"' + (T.busy || off ? " disabled" : "") + ">" + (T.sure === act ? "Tap again: " + label.toLowerCase() : label) + "</button>";
    const propose = head("Propose it on ESPN") + steps(["ESPN opens on " + esc(them) + " with " + names(V.get) + " ticked (it may ask you to sign in).", "Tap Continue, then tick yours: " + names(V.give) + ".",
      "Send it. " + esc(them) + " accepts it on ESPN" + (R.trade.hours ? ", then the league has " + R.trade.hours + " hours to look it over." : ".")]) + row(espnBtn(M.links.trade(L(), V.a, V.b, V.get), "Propose on ESPN", "trade"));
    if (up) return row(voteBtn(R, up) + share);
    if (V.a !== me()) return row(share);
    if (o) {
      const mine = o.from === me();
      if (o.state === "open" && mine) return row(share + btn("take-back", "Take it back")) + small("They see it the next time they open the app. Share it to tell them now.");
      if (o.state === "open") return row(btn("yes", "Accept", " m-btn-hi", bad) + btn("no", "Decline") + btn("counter", "Counter")) + small("Accepting here tells " + them + " you agree. The trade itself is made on ESPN after that.");
      if (o.state === "accepted") {
        return (mine ? propose : head("Next, on ESPN") + steps([esc(them) + " proposes it on ESPN.", "You'll find it on your team's page there: accept it."]) + row(espnBtn(M.links.team(L(), me()), "My team on ESPN"))) + row(btn("take-back", "Call it off"));
      }
      return row(["declined", "expired", "cancelled"].includes(o.state) && !bad ? btn("change", "Make a new offer") : share);
    }
    if (bad) return small("ESPN won't take this trade as it is.") + row(btn("change", "Change it") + share);
    const can = home() && S.acct.team === V.a, there = ((had("offers") || {}).teams || []).includes(V.b);
    if (can && there) {
      return head("Offer it in the app") + '<label class="m-field"><span>A note (optional)</span><input id="deal-note" maxlength="' + NOTE + '" placeholder="You need a center…" autocomplete="off" enterkeyhint="done"></label>' +
        row(btn("send", V.re ? "Send the counter" : "Send the offer", " m-btn-hi") + share) + small("They can accept, decline or counter it here. Once you both agree, you propose it on ESPN.") + (V.straight ? propose : row(btn("straight", "Or straight to ESPN")));
    }
    return (!API ? "" : small(can ? them + " has no account in the app yet, so share it with them or propose it on ESPN." : "Sign in and connect your team to send offers in the app.")) +
      row((API && !can ? '<button class="m-btn" type="button" data-act="signin">Sign in</button>' : "") + share) + propose;
  }

  // ---- offers, through the accounts server
  const waiting = () => (home() && S.acct.offers ? S.acct.offers.in : 0);
  const seenKey = () => "offers.seen." + S.snap.season;
  function gotOffers(o) {                          // fresh from the server: the count, the dot, and word of a new one
    if (!S.acct) return;
    const t = S.acct.team, inb = o.offers.filter((x) => x.to === t && x.state === "open"), ans = o.offers.filter((x) => x.from === t && ["accepted", "declined"].includes(x.state)).map((x) => x.ans || 0);
    const fresh = T.known ? inb.filter((x) => !T.known.has(x.id)) : [];
    T.known = new Set(o.offers.map((x) => x.id));
    S.acct.offers = { in: inb.length, ans: Math.max(0, ...ans) };
    if (fresh.length) { toast(name(fresh[0].from) + " sent you a trade offer"); sfx("notice"); }
    dot();
  }
  function seenAnswers() { if (home() && S.acct.offers && S.tab === "team") { store.set(seenKey(), Math.max(store.get(seenKey(), 0), S.acct.offers.ans)); dot(); } }
  const answered = () => home() && !!S.acct.offers && S.acct.offers.ans > store.get(seenKey(), 0);
  function dot() {                                 // on the tab, and a card on the Game tab: an offer to answer, or an answer you haven't seen
    const n = waiting(), from = [...new Set(((had("offers") || {}).offers || []).filter((x) => x.to === me() && x.state === "open").map((x) => x.from))];
    const card = (k, v, go) => '<button class="m-alert" type="button" data-tact="offers"><span class="m-alert-k">' + k + '</span><span class="m-recap-v">' + esc(v) + '</span><span class="m-go">' + go + " ►</span></button>";
    $("#tab-team").classList.toggle("m-new", n > 0 || answered());
    put("#tm-alert", n ? card(n === 1 ? "Trade offer!" : n + " trade offers!", (from.length === 1 ? name(from[0]) + " wants" : n === 1 ? "Someone wants" : "Other teams want") + " to trade with you", "Answer") :
      answered() ? card("They answered!", "There's news about a trade you offered", "Look") : "");
    if ($("#tm-seg")) put("#tm-seg", seg());
  }
  const alert = () => { delete T.html["#tm-alert"]; dot(); };       // the Game tab was drawn again

  async function post(path, body, done) {          // an answer to the server, then the lists it sends back
    if (T.busy) return;
    T.busy = true;
    paintSheet();
    let r = null;
    try {
      r = await A.api("/api/trades/" + path, body);
      kept.set("offers", { at: Date.now(), data: r });
      gotOffers(r);
    } catch (e) { toast(e.message.charAt(0).toUpperCase() + e.message.slice(1)); sfx("nope"); }
    T.busy = false;
    T.sure = "";
    if (r) done(r); else offers(true).catch(() => {}).then(paintSheet);
    paintSheet();
    paint();
  }
  const ids = (ps) => ps.map((p) => p.id);
  const dealOf = (o) => { const mine = o.from === me(); return { kind: "deal", a: me(), b: mine ? o.to : o.from, give: ids(mine ? o.give : o.get), get: ids(mine ? o.get : o.give), note: "", offer: o.id }; };

  function offerRow(o) {
    const mine = o.from === me(), them = mine ? o.to : o.from, list = (ps) => ps.map((p) => p.name).join(", "), R = had("rules"), up = R && o.state === "accepted" && onEspn(R, dealOf(o));
    const [word, tone] = up ? ["In review", "tc-good"] : { open: mine ? ["Waiting", "tc-dim"] : ["Answer ►", ""], accepted: mine ? ["Finish ►", ""] : ["Agreed", "tc-good"], declined: ["Declined", "tc-bad"], countered: ["Countered", "tc-dim"],
      cancelled: [o.agreed ? "Called off" : "Taken back", "tc-dim"], expired: ["Ran out", "tc-dim"], gone: ["Off", "tc-dim"], done: ["Done ✓", "tc-good"] }[o.state] || ["", ""];
    return '<li><button class="m-trade-row" type="button" data-toffer="' + esc(o.id) + '">' + face(them, o.state === "accepted" || o.state === "done" ? "grin" : "ready") + '<span class="m-nm">' + esc(name(them)) + "<small>You get " + esc(list(mine ? o.get : o.give)) +
      "</small><small>You give " + esc(list(mine ? o.give : o.get)) + '</small></span><span class="m-go ' + tone + '">' + word + "</span></button></li>";
  }

  function tradesHtml() {
    const R = had("rules"), O = home() ? had("offers") : null, over = R && R.trade.deadline && R.trade.deadline < Date.now(), part = (label, rows, n) => (rows.length ? head(label, n) + '<ul class="m-trades">' + rows.join("") + "</ul>" : "");
    const banner = (msg, btn) => '<div class="m-banner"><span>' + msg + "</span>" + btn + "</div>";
    let h = me() === null ? banner("Pick your team to build a trade.", '<button class="m-chip" type="button" data-menu="pick">Pick a team</button>') :
      over ? small("The trade deadline has passed: no more trades this season.") : '<div class="m-row-btns m-tm-with"><button class="m-btn m-btn-hi" type="button" data-tdeal="">' + glyph("swap", 2) + "Trade calculator</button></div>" +
        small("Pick players from two teams to see what the trade does to your win chance every week, and why. Then offer it, if you like it.");
    if (me() !== null && API && !home()) h += banner("Sign in to send trade offers to other teams right here, and to get theirs.", '<button class="m-chip" type="button" data-act="signin">Sign in</button>');
    let old = "";
    if (home() && !O) h += small(T.offErr ? "Your offers didn't load: " + T.offErr : "Reading your offers…");
    if (O) {
      const t = me(), of = (f) => O.offers.filter(f).map(offerRow);
      h += part("Waiting for you", of((o) => o.to === t && o.state === "open"), waiting()) + part("Agreed", of((o) => o.state === "accepted")) + part("You offered", of((o) => o.from === t && o.state === "open")) + (O.offers.length ? "" : small("No offers yet. Yours and theirs show up here: accept, decline or counter, then finish on ESPN."));
      old = part("Earlier offers", of((o) => !["open", "accepted"].includes(o.state)).slice(0, 6));
    }
    if (!R) return h + wait("Reading the league's trades from ESPN…");
    const got = (x, t) => "<p><b>" + esc(name(t)) + "</b> gets " + esc(x.got[t].every((id) => folks.has(id)) ? x.got[t].map((id) => folks.get(id).name).join(", ") : "…") + "</p>";
    h += part("Under review on ESPN", R.pending.map((x) => '<li class="m-rv">' + x.teams.map((t) => got(x, t)).join("") + "<div><small>" + esc((x.until ? "Goes through " + when(x.until) : "Waiting on ESPN") + (R.trade.votes ? ", unless " + R.trade.votes + " teams vote it down" : "")) + "</small>" + voteBtn(R, x) + "</div></li>"));
    const block = Object.keys(R.teams).map((t) => [+t, M.onBlock(R, +t, (id) => folks.get(id))]).filter(([, list]) => list.length);
    h += head("On the trade block", block.length ? "" : "Nobody right now") + (block.length ? '<ul class="m-trades">' + block.map(([t, list]) => '<li class="m-bl">' + face(t) + "<div><b>" + esc(name(t)) + (t === me() ? " (you)" : "") + "</b>" + list.map((id) =>
      '<button class="m-chip" type="button" data-tp="' + id + '">' + esc(folks.get(id).name) + " <small>" + f1(folks.get(id).avg.season) + "</small></button>").join("") + "</div></li>").join("") + "</ul>" : "");
    return h + old + part("Made this season", (A.app().trades || []).slice().sort((x, y) => (x.date < y.date ? 1 : -1)).slice(0, 4).map(A.tradeRow)) +
      '<p class="m-note">Owners put players on the block, or mark them untouchable, on ESPN. A trade both teams accept there waits ' + R.trade.hours + " hours before it goes through" + (R.trade.deadline && !over ? "; the last day to trade is " + closes(R.trade.deadline) : "") + ".</p>";
  }

  // ------------------------------------------------------------------------------------------ Moves
  const lastDays = () => Array.from({ length: 7 }, (_, i) => todaySp() - i).filter((d) => d > 0);
  async function loadMoves(force) {                // the last seven days, a request a day (a day that's over is kept)
    const t = todaySp(), all = await Promise.all(lastDays().map((d) => get("mv:" + d, d >= t - 1 ? 2 * MIN : 60 * MIN, () => ask(M.ask.moves(d)).then(M.parseMoves), force && d >= t - 1)));
    if (S.tab === "team" && T.seg === "moves") paint();
    await need(all.flat().flatMap((m) => [...m.got, ...m.lost]), true);
  }
  function movesHtml() {
    const R = had("rules"), t = todaySp(), days = lastDays(), got = days.map((d) => had("mv:" + d));
    if (!R) return wait("Reading the league's moves from ESPN…");
    const w = A.curWeek(), line = Object.entries(R.teams).filter(([, x]) => x.rank).sort((a, b) => a[1].rank - b[1].rank);
    const order = line.length ? head("Waiver order", "Pickups, week " + w.number) + '<ol class="m-wo">' + line.map(([id, x]) => { const u = M.pickups(R, +id, w); return '<li' + (+id === me() ? ' class="tc-me"' : "") + "><i>" + x.rank + "</i><span>" + esc(name(+id)) + "</span><b>" + u.used + (u.max === null ? "" : "/" + u.max) + "</b></li>"; }).join("") + "</ol>" +
      '<p class="m-note">' + (R.bid ? "Claims go to the highest bid; this order breaks a tie." : "Two teams claim the same player? The one higher up gets the player, then goes to the back of the line.") + "</p>" : "";
    if (got.every((x) => !x)) return order + wait("Reading the league's moves from ESPN…");
    const who = (id, k) => '<button class="m-mv-p m-mv-' + k + '" type="button" data-tp="' + id + '"><i aria-hidden="true">' + { in: "+", out: "−", no: "×" }[k] + "</i><span>" + esc((folks.get(id) || { name: "…" }).name) + (folks.has(id) ? " <small>" + esc(about(folks.get(id))) + "</small>" : "") + "</span></button>";
    const word = { add: "Free agent", claim: "Waiver claim", drop: "Dropped", missed: "Missed the claim" }, trades = A.app().trades || [];
    const feed = days.map((d, i) => {
      const ms = got[i] || [], trs = trades.filter((tr) => tr.date === dateOf(d));
      return ms.length || trs.length ? head(d === t ? "Today" : d === t - 1 ? "Yesterday" : longDay(d)) + '<ul class="m-trades m-mv">' + trs.map(A.tradeRow).join("") + ms.map((m) => '<li class="m-mv-r' + (m.team === me() ? " tc-me" : "") + '">' + face(m.team, m.kind === "missed" ? "sad" : "ready") +
        "<div><b>" + esc(name(m.team)) + "</b><small>" + word[m.kind] + " · " + clock(m.at) + "</small>" + m.got.map((id) => who(id, m.kind === "missed" ? "no" : "in")).join("") + m.lost.map((id) => who(id, "out")).join("") + "</div></li>").join("") + "</ul>" : "";
    }).join("");
    return order + (feed || (got.every(Boolean) ? '<p class="m-empty">No moves in the last week.</p>' : ""));
  }

  // ------------------------------------------------------------------------------------------ moves on their way: started here, finished on ESPN
  // Kept on the phone until ESPN's public data shows it happened: [{ kind, id, name, out, outName, at, clears }], a trade's [{ kind, b, give, get, at }]
  const doKey = () => "doing." + L().season + "." + me(), doing = () => (L() && me() !== null ? store.get(doKey(), []) : []);
  const setDoing = (list) => { store.set(doKey(), list); if ($("#tm-doing")) put("#tm-doing", doingHtml()); };
  function begin(kind) {                           // the button that opens ESPN was tapped
    const V = top(), at = Date.now(), p = V && V.id ? folks.get(V.id) : null, out = V && V.out ? folks.get(V.out) : null;
    T.out = at;
    const x = kind === "add" && p ? { kind: V.claim ? "claim" : "add", id: p.id, name: p.name, out: out ? out.id : null, outName: out ? out.name : "", at, clears: V.claim ? p.clears : null } :
      kind === "drop" && p ? { kind, id: p.id, name: p.name, at } : kind === "trade" && V ? { kind, b: V.b, give: V.give, get: V.get, at } : null;
    if (!x) return;
    const key = (d) => [d.kind, d.id || "", d.b || "", (d.give || []).join(), (d.get || []).join()].join(":");
    setDoing([x, ...doing().filter((d) => key(d) !== key(x))].slice(0, 8));
  }
  function doingHtml() {
    const now = Date.now();
    return doing().map((d, i) => {
      const claim = d.kind === "claim", swap = d.outName ? " for " + d.outName : "", what = { add: "Adding " + d.name + swap, claim: "Claiming " + d.name + swap, drop: "Dropping " + d.name, trade: "A trade with " + name(d.b) }[d.kind];
      const say = claim && d.clears && now < d.clears ? "ESPN decides " + when(d.clears) + ", if you put the claim in." : claim ? "Waivers have run: looking on ESPN…" : d.gone ? "Its review on ESPN is over: checking how it ended…" : d.review ? "On ESPN, under review until " + when(d.review) + "." :
        d.kind === "trade" ? "Waiting to see it on ESPN: they have to accept it there." : "Waiting to see it on ESPN…";
      return '<div class="m-banner m-do"><span><b>' + esc(what) + "</b><small>" + esc(say) + '</small></span><button class="m-chip" type="button" data-tforget="' + i + '" aria-label="' + esc("Forget it: " + what) + '">×</button></div>';
    }).join("");
  }

  async function settle() {                        // have they happened? (a few KB of ESPN's public data, only while something's on its way)
    const now = Date.now(), t = me(), id = (d) => d.kind + d.at, slow = now - T.settled > 5 * MIN;
    const due = doing().filter((d) => (d.kind !== "claim" || !d.clears || now > d.clears) && (now - d.at < 20 * MIN || slow));
    if (!due.length || T.settling) return;
    T.settling = true;
    T.settled = now;
    try {
      const who = [...new Set(due.flatMap((d) => (d.kind === "trade" ? [...d.give, ...d.get] : [d.id])))];
      const [ps, R] = await Promise.all([search({ who, sort: "own", limit: who.length }), due.some((d) => d.kind === "trade") ? rules(true) : null]), at = new Map(ps.map((p) => [p.id, p.team]));
      const says = [], made = [], free = new Set(ps.filter((p) => p.status === "free").map((p) => p.id));
      let lost = 0, noted = false;
      const miss = (s) => { lost++; return s; };
      const stay = doing().flatMap((d) => {
        if (!due.some((x) => id(x) === id(d)) || me() !== t) return [d];
        const on = at.get(d.id);
        let say = "";
        if (d.kind === "trade") {
          const up = onEspn(R, { a: t, b: d.b, give: d.give, get: d.get });
          if (d.give.every((x) => at.get(x) === d.b) && d.get.every((x) => at.get(x) === t)) say = "Your trade with " + name(d.b) + " went through";
          else if (up && !d.review) { says.push("Your trade is on ESPN, under review until " + when(up.until)); return [{ ...d, review: up.until }]; }
          else if (d.review && !up !== !!d.gone) { noted = true; return [{ ...d, gone: up ? 0 : now }]; }      // not under review any more, and nobody has moved: the rosters get half an hour to follow
          else if (d.gone && now - d.gone > 30 * MIN) say = miss("Your trade with " + name(d.b) + " was called off on ESPN");
        } else if (d.kind === "drop") { if (at.has(d.id) && on !== t) say = d.name + " is off your team"; }
        else if (on === t) say = d.name + " is on your team";
        else if (on) say = miss(d.name + " went to " + name(on));
        else if (d.kind === "claim" && free.has(d.id)) say = miss("Nobody got " + d.name + " off waivers: free to add now");
        if (say) { says.push(say); made.push(d.id); return []; }
        const hours = { add: 24, drop: 24, claim: 36 + (d.clears ? Math.max(0, d.clears - d.at) / 36e5 : 24), trade: 24 * 8 }[d.kind];
        return now - d.at < hours * 36e5 ? [d] : [];       // (after that it's given up on: it wasn't made)
      });
      if (says.length || noted || stay.length !== doing().length) setDoing(stay);
      if (says.length) {
        toast(says.join(" · "));
        sfx(!made.length ? "confirm" : lost === made.length ? "nope" : "jingle");
        stale("ros:", "rules", "mv:", "one:", "offers");
        if (T.list) T.list.at = 0;
        if (S.tab === "team") load();
        if (top() && top().kind !== "player" && made.includes(top().id || 0)) close(true);        // its sheet has nothing left to say
        else if (top()) loadSheet(top());
      }
    } catch (e) { /* next time */ }
    T.settling = false;
  }

  function tick(force, woke) {                     // the app's timer, and coming back to it (from ESPN, usually)
    const back = !!T.out && Date.now() - T.out > 3000;
    if (!L()) return;
    if (woke) stale("offers");
    if (back) { T.out = 0; T.settled = 0; stale("ros:", "rules"); }
    settle();
    if (S.tab === "team") load(force); else offers(false, 5 * MIN).catch(() => {});
    if (top() && (back || top().offer)) loadSheet(top());
  }

  // ------------------------------------------------------------------------------------------ links to a trade, and sharing one
  function deal(what) {                            // "deal:1:6:123.456:789" -> what Share draws: { teams, got: { team: [[name, positions]] }, go }
    const [, a, b, g, t] = String(what).split(":"), nums = (s) => String(s || "").split(".").filter(Boolean).map(Number), give = nums(g), get = nums(t);
    const list = (x) => x.map((id) => { const p = person(id); return [p.name, p.pos]; });
    return give.length && get.length ? { teams: [+a, +b], got: { [a]: list(get), [b]: list(give) }, go: ["deal", a, b, ...give.map((id) => "g" + id), ...get.map((id) => "t" + id)].join("-") } : null;
  }
  const turned = (V) => (V.b === me() ? { ...V, a: V.b, b: V.a, give: V.get, get: V.give } : V);      // seen from your side, when you're in it
  function openLink(h) {                           // #deal-1-6-g123-g456-t789
    const m = h.match(/^deal-(\d+)-(\d+)((?:-[gt]\d+)+)$/), team = (t) => S.snap.teams.some((x) => x.id === t);
    if (!m || !team(+m[1]) || !team(+m[2]) || m[1] === m[2]) return false;
    const nums = (k) => m[3].split("-").filter((x) => x.startsWith(k)).map((x) => +x.slice(1)).slice(0, SIDE), give = nums("g"), get = nums("t");
    if (!give.length || !get.length || !L()) return false;
    T.seg = "trades";
    S.dirty.team = true;
    A.show("team");
    open(turned({ kind: "deal", idea: true, a: +m[1], b: +m[2], give, get, note: "" }));
    return true;
  }
  function who() {                                 // the account, or the team you follow, may have changed
    const now = home() + ":" + me();
    if (now !== T.was) {
      T.was = now;
      T.known = null;
      kept.delete("offers");
      const V = top();
      if (V && V.offer && !home()) close(true);
      else if (V && V.idea) { Object.assign(V, turned(V)); paintSheet(); loadSheet(V); }
    }
    dot();
  }

  // ------------------------------------------------------------------------------------------ taps and typing (app.js passes them on)
  function flip(list, id) {                        // picked, or not any more
    if (list.includes(id)) return list.filter((x) => x !== id);
    if (list.length < SIDE) return [...list, id];
    toast(SIDE + " players a side is the most");
    return list;
  }
  function tap(t) {                                // true: it was one of this tab's own
    const d = t.dataset, V = top(), again = () => { T.err = ""; paint(); load(); };
    if (V && (d.menu || d.act === "signin")) { close(true); return false; }        // (the menu and signing in open under the sheet)
    if (d.tseg) { if (T.seg !== d.tseg) { sfx("tick"); T.seg = d.tseg; again(); } }
    else if (d.tday) { sfx("tick"); T.sp = +d.tday === todaySp() ? null : +d.tday; again(); }
    else if (d.tp) open({ kind: "player", id: +d.tp });
    else if (d.tadd) open({ kind: "add", id: +d.tadd, out: null });
    else if (d.tdrop) open({ kind: "drop", id: +d.tdrop });
    else if (d.tdeal !== undefined) {              // "": from scratch; "6": with team 6; "6:123": for their player 123; ":123": giving yours
      const [b, id] = d.tdeal.split(":").map((x) => (x ? +x : null));
      startDeal(b, !b && id ? [id] : [], b && id ? [id] : []);
    }
    else if (d.twho) { sfx("tick"); T.q.who = d.twho; find(); }
    else if (d.tspot !== undefined) { sfx("tick"); T.q.slot = d.tspot === "" ? null : +d.tspot; find(); }
    else if (d.tfit) { sfx("tick"); T.q.fit = d.tfit === "1"; find(); }
    else if (d.twatch) {
      const id = +d.twatch, on = !watched().includes(id);
      store.set(watchKey(), on ? [...watched(), id].slice(-60) : watched().filter((x) => x !== id));
      sfx(on ? "confirm" : "tap");
      paintSheet();
      if (S.tab === "team" && T.seg === "players" && T.q.who === "watch") find();
    }
    else if (d.tout !== undefined && V) { sfx("tick"); V.out = d.tout === "" ? null : +d.tout; paintSheet(); $("#play .m-show-card").scrollTop = 0; }
    else if (d.tgive && V) { sfx("tick"); V.give = flip(V.give, +d.tgive); paintSheet(); }
    else if (d.tget && V) { sfx("tick"); V.get = flip(V.get, +d.tget); paintSheet(); }
    else if (d.toffer) { const o = offerOf(d.toffer); if (o) open(dealOf(o)); }
    else if (d.tforget) { sfx("tap"); setDoing(doing().filter((_, i) => i !== +d.tforget)); }
    else if (d.tgo !== undefined) begin(d.tgo);    // (the link itself opens ESPN)
    else if (d.tact) act(d.tact, V);
    else return false;
    return true;
  }
  function act(a, V) {
    if (a === "again") { sfx("tap"); T.err = ""; T.list = null; paint(); load(true); }
    else if (a === "more" && T.list && !T.list.wait) { sfx("tap"); const job = loadList(true); paint(); job.catch(() => {}).then(paint); }
    else if (a === "week") { sfx("tap"); checkWeek(); }
    else if (a === "offers") { sfx("tap"); T.seg = "trades"; S.dirty.team = true; A.show("team"); }
    else if (a === "back") back();
    else if (a === "close") close();
    else if (!V) return;
    else if (a === "sheet-again") { sfx("tap"); V.err = ""; paintSheet(); loadSheet(V, true); }
    else if (a === "review") open({ ...V, kind: "deal" });
    else if (a === "straight") { sfx("tap"); V.straight = true; paintSheet(); }
    else if (a === "change" || a === "counter") {  // back to picking, with what's there (a counter answers the offer it came from)
      const under = T.stack[T.stack.length - 2];
      if (!V.offer && under && under.kind === "pick") back();
      else open({ kind: "pick", a: V.a, b: V.b, give: V.give, get: V.get, note: "", re: a === "counter" ? V.offer : undefined }, true);
    }
    else if (a === "send") post("send", { to: V.b, give: V.give, get: V.get, note: V.note, re: V.re }, (r) => { sfx("jingle"); toast("Sent to " + name(V.b)); T.stack = [{ ...V, idea: false, offer: r.id }]; $("#play .m-show-card").scrollTop = 0; });
    else if (a === "yes") post("answer", { id: V.offer, yes: true }, () => { sfx("jingle"); toast("Agreed! " + name(V.b) + " proposes it on ESPN next"); });
    else if (a === "no" || a === "take-back") {
      if (T.sure !== a) { T.sure = a; sfx("confirm"); paintSheet(); return; }
      post(a === "no" ? "answer" : "cancel", a === "no" ? { id: V.offer, yes: false } : { id: V.offer }, () => sfx("tap"));
    }
  }
  function typed(el) {                             // the note, or a name to find (asked for once the typing stops)
    if (el.id === "deal-note" && top()) top().note = el.value.slice(0, NOTE);
    if (el.id !== "tm-q" || el.value.trim() === T.q.text) return;
    T.q.text = el.value.trim();
    clearTimeout(T.typing);
    T.typing = setTimeout(find, 350);
  }
  function picked(el) {
    const V = top();
    if (el.id === "tm-team") { sfx("tick"); T.team = +el.value === me() ? null : +el.value; T.err = ""; paint(); load(); }
    else if (el.id === "tm-sort") { sfx("tick"); T.q.sort = el.value; find(); }
    else if (el.id === "deal-team" && V) { sfx("tick"); V.b = el.value ? +el.value : null; V.get = []; paintSheet(); loadSheet(V); }
  }
  function submit(form) {                          // Enter in the search box: now, not in a moment
    if (form !== "find") return false;
    const i = $("#tm-q");
    clearTimeout(T.typing);
    T.q.text = i.value.trim();
    i.blur();
    find();
    return true;
  }

  return { render, tick, tap, typed, picked, submit, close, back: () => !$("#play").hidden && back(), deal, openLink, who, alert };
};
