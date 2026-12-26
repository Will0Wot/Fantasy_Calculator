"""Players coming back from an injury, checked on past seasons. Run `tradecalc returns-check` (about a minute).

Four checks, each on every season in SEASONS and each against the version before December 2026:
  games    how often a player plays after an absence. Before: all his missed games lowered his season rate and
           the injury's first-year cut came on top. Now: one absence counts for at most `long_absence_games`,
           and the cut fades as games are missed (availability.counted_games, injury._windows).
  points   how far below his usual level he starts (availability.Comeback), with the constants refitted.
  minutes  how a team's minutes are shared in the simulator (sim/engine.py coach_uses, shorten_bench).
  spots    mock leagues whose managers keep ESPN's roster limit: a team holds an extra player only while someone
           sits in its IR slot (trade/lineup.py roster_spots).
"""
from __future__ import annotations

import copy
from datetime import date, timedelta
from itertools import combinations, product
from types import SimpleNamespace

import numpy as np
import pandas as pd

from tradecalc.model import availability as A
from tradecalc.model.injury import classify, load_profiles
from tradecalc.model.names import norm_name

SEASONS = ("2022-23", "2023-24", "2024-25", "2025-26")
MIN_MISSED, MIN_LEVEL = 3, 20.0       # absences of 3+ team games, by players worth a roster spot
NOT_HURT = r"G ?League|Suspension|Personal|Not With Team|Coach|Rest|Injury ?Management|Load"
LENGTHS = ([2, 4, 7, 14, 24, 99], ["3-4", "5-7", "8-14", "15-24", "25+"])
AHEAD = ([-1, 0, 2, 5, 9, 30], ["that week", "1-2 weeks", "3-5 weeks", "6-9 weeks", "10+ weeks"])


# --- games and points after a return -------------------------------------------------------------

def absences(H, client, cfg, season: str) -> pd.DataFrame:
    """One row per absence that ended: what the app knew that morning (`mu`: his level, `n` of `tp` games
    played, `rate` last season) and what followed (`played`, `day` since the return, `fp` in games he played)."""
    from tradecalc.audit.hist_state import PRESEASON_PROJ, _team_dates, player_table, season_ctx
    from tradecalc.ingest import injury_reports as IR

    ctx, ic = season_ctx(H, client, season), load_profiles()
    dates, last = _team_dates(ctx), A.final_days(max(ctx.games_by_day))
    L = H.logs[H.logs.season == season]
    names = {IR.box_score_key(n): norm_name(n) for n in L.player_name.unique()}
    rep = IR.attach_played(IR.load(season, cfg.path("data/seed")), L)
    rep = rep.assign(key=rep.box_key.map(names))
    why = {k: g for k, g in rep[rep.key.notna() & (rep.reason.astype(str).str.len() > 3)].groupby("key")}
    rows = []
    for k, g in ctx.logs.sort_values("d").groupby("key"):
        level = max([x for x in (ctx.prev_fppg.get(k), ctx.proj_fp.get(k)) if x == x and x is not None], default=0.0)
        if level < MIN_LEVEL:
            continue
        ds, teams, fp, mins = list(g.d), list(g.team), list(g.fp), list(g["min"])
        for i, back in enumerate(ds):
            before, team = ds[i - 1] if i else None, teams[i]
            if i and teams[i - 1] != team:
                continue
            missed = [x for x in dates[team] if x < back and (before is None or x > before)]
            moved = next((x for x, t in zip(ds, teams) if x > back and t != team), date.max)
            after = [x for x in dates[team] if back <= x < moved]
            if len(missed) < MIN_MISSED or len(after) < 5:
                continue
            r = why.get(k)
            r = r[r.report_date.between(missed[0].isoformat(), back.isoformat())].reason if r is not None else ()
            reason = str(r.value_counts().index[0]) if len(r) else ""
            on = {x for x, t in zip(ds, teams) if t == team}
            rows.append(dict(
                season=season, key=k, missed=len(missed), back=back, reason=reason, n=i, tp=sum(x < back for x in dates[team]),
                rate=float(ctx.prev_rate.get(k, 0.85)), espn=ctx.proj_gp.get(k), kind=classify(reason, reason, ic) if reason else None,
                mins=float(np.mean(mins[:i])) if i else PRESEASON_PROJ.get(k, {}).get("MIN"), played=[x in on for x in after],
                day=[(x - back).days for x in after], last=[last.get(x, 1.0) for x in after], fp=fp[i:i + sum(x in on for x in after)]))
    d = pd.DataFrame(rows)
    d = d[~d.reason.str.contains(NOT_HURT, case=False, regex=True)].reset_index(drop=True)
    mu = {}
    for day, g in d.groupby("back"):
        t = player_table(ctx, cfg, day, {k: 1 for k in g.key}).set_index("key").mu
        mu.update({i: float(t.get(k, np.nan)) for i, k in zip(g.index, g.key)})
    return d.assign(mu=pd.Series(mu))


def games_check(d: pd.DataFrame, cfg) -> pd.DataFrame:
    """Share of later games played, as predicted before / now and real, with the log loss of each (x1000)."""
    m, ic = cfg["model"], load_profiles()
    cal, top, cap = m["availability_calibration"], m["availability_cap"], ic.long_absence_games
    rows = []
    for r in d.itertuples():
        p = ic.profiles.get(r.kind) or ic.profiles["other"]
        left = max(1 - r.missed / cap, 0.0)
        for k, (tp, fade) in {"before": (r.tp, 1.0), "now": (A.counted_games(r.tp, r.missed, cap), left)}.items():
            mins, espn = (None if x is None or x != x else x for x in (r.mins, r.espn))
            base = A.espn_games_blend(min(A.calibrated_rate(r.rate, r.n, max(tp, r.n), cal, mins), top), espn, r.tp, top)
            for y, day, last in list(zip(r.played, r.day, r.last))[1:]:
                q = base * (p.year1["avail"] * (p.ramp if day < p.ramp_days else 1.0)) ** fade * last
                rows.append((r.season, r.missed, k, float(y), q))
    g = pd.DataFrame(rows, columns=["season", "missed", "rule", "real", "p"])
    q = g.p.clip(0.02, 0.98)
    g["loss"] = -1000 * (g.real * np.log(q) + (1 - g.real) * np.log(1 - q))
    out = [("missed " + str(k), x) for k, x in g.groupby(pd.cut(g.missed, LENGTHS[0], labels=LENGTHS[1]), observed=True)]
    out += [(f"15+ missed, {s}", x) for s, x in g[g.missed >= 15].groupby("season")]
    return pd.DataFrame([{"": n, "real": x.real.mean(), **{f"{c} {k}": x[x.rule == k][v].mean() for c, v in (("chance", "p"), ("log loss", "loss"))
                                                          for k in ("before", "now")}} for n, x in out])


def _played(d: pd.DataFrame) -> pd.DataFrame:
    rows = [(r.season, r.missed, day, fp, r.mu) for r in d.itertuples() if r.mu == r.mu
            for day, fp in zip([x for x, y in zip(r.day, r.played) if y], r.fp)]
    return pd.DataFrame(rows, columns=["season", "missed", "day", "fp", "mu"])


def points_check(d: pd.DataFrame) -> tuple[pd.DataFrame, tuple]:
    """(squared error of his points with no dip, today's curve and one refitted without that season; the
    constants refitted on every season: DIP, DIP_LONG, share of the time out it takes)."""
    g = _played(d)
    missed, day, w = g.missed.to_numpy(float), g.day.to_numpy(float), 1 / g.mu.to_numpy()

    def curve(a, b, k):
        return 1 - (a + b * np.minimum(missed, A.DIP_GAMES) / A.DIP_GAMES) * np.exp(-day / (k * 2.13 * missed))

    def loss(f, use):
        return float((w[use] * (g.fp[use] - g.mu[use] * f[use]) ** 2).sum() / w[use].sum() / 30)

    grid = {p: curve(*p) for p in product((0.05, 0.10, 0.15), (0, 0.1, 0.15, 0.2, 0.25, 0.3), (0.15, 0.2, 0.3, 0.4, 0.5))}
    now, rows = curve(A.DIP, A.DIP_LONG, A.DIP_DAYS / 2.13), []
    for s in sorted(g.season.unique()):
        test = (g.season == s).to_numpy()
        fit = min(grid, key=lambda p: loss(grid[p], ~test))
        rows.append({"season": s, "no dip": loss(np.ones(len(g)), test), "in the app": loss(now, test), "refitted without it": loss(grid[fit], test)})
    return pd.DataFrame(rows), min(grid, key=lambda p: loss(grid[p], np.ones(len(g), bool)))


# --- minutes in the simulator --------------------------------------------------------------------

def minutes(H, params: dict, season: str, n: int = 250) -> pd.DataFrame:
    """One row per player and week (a Monday every 9 days): the minutes he played and the simulator's, sharing
    a team's minutes as before (long-absent players took part of the bench's share, and every healthy player got
    into every game) and as now."""
    from tradecalc.sim import engine as E
    from tradecalc.sim.history import prev_season

    L = H.logs[(H.logs.season == season) & (H.logs["min"] > 0)]
    L = L.assign(key=L.player_name.map(norm_name))
    real = {(k, d): m for k, d, m in zip(L.key, L.game_date, L["min"])}
    apps = {k: sorted(g) for k, g in L.groupby("key").game_date}
    tl = H.team_logs[H.team_logs.season == season]
    dates = {t: sorted(g) for t, g in tl.groupby("team").game_date}
    chance = {0: (0.95, 0.93, 0.91, 0.90), 1: (0.52, 0.62, 0.66, 0.70), 2: (0.35, 0.47, 0.54, 0.60)}   # by games missed so far
    rng, rows, first = np.random.default_rng(5), [], date.fromisoformat(min(tl.game_date))
    attach, E.attach_possession = E.attach_possession, lambda *a, **k: None      # minutes only
    try:
        for day in (first + timedelta(days=x) for x in range(28, 172, 9)):
            a, end = day.isoformat(), (day + timedelta(days=7)).isoformat()
            w = E.build_world_history(H, params, a, season, prev_season(season))
            for t, keys in w.rotation.items():
                past = [d for d in dates[t] if d < a]
                em, pos = w.players.loc[keys, "exp_min"].to_numpy(float), w.players.loc[keys, "pos"].to_numpy()
                missed = [sum(x > max((y for y in apps.get(k, ()) if y < a), default="") for x in past) for k in keys]
                mine = L[(L.team == t) & (L.game_date < a) & ~L.key.isin(keys)].groupby("key")["min"].agg(["mean", "size"])
                gone = int(((mine["mean"] >= 20) & (mine["size"] >= 3)).sum())
                for j, d in enumerate([d for d in dates[t] if a <= d < end][:4]):
                    p = np.array([chance[m][j] if m < 3 else 0.30 for m in missed])
                    luck, used = rng.random((n, len(keys))), np.minimum(p, E.coach_uses(em))
                    for rule, e, q in (("before", E.trim_rotation(em, params.get("rotation_exp_min_sum", 282.0) - 12.0 * gone), p),
                                       ("now", E.shorten_bench(em, used, E.rotation_minutes(params)), used)):
                        plays = luck < q
                        M = E.draw_minutes(e, pos, plays, d in w.b2b_days.get(t, set()), np.zeros(n), params, rng, n)
                        rows += [(season, a, k, rule, em[i], gone, real[k, d], M[:, i].sum() / max(plays[:, i].sum(), 1))
                                 for i, k in enumerate(keys) if (k, d) in real]
    finally:
        E.attach_possession = attach
    d = pd.DataFrame(rows, columns=["season", "week", "key", "rule", "usual", "gone", "real", "sim"])
    return d.groupby(["season", "week", "key", "rule"], as_index=False)[["usual", "gone", "real", "sim"]].mean()


def minutes_check(d: pd.DataFrame) -> pd.DataFrame:
    """Average miss in minutes per player and week, before and now."""
    size = pd.cut(d.usual, [0, 12, 22, 30, 48], labels=["under 12 minutes", "12-22", "22-30", "30+"])
    reg = d[d.usual >= 22]
    out = [(str(k), x) for k, x in d.groupby(size, observed=True)] + [(f"22+, {s}", x) for s, x in reg.groupby("season")]
    return pd.DataFrame([{"": k, "real": x.real.mean(), **{f"{c} {r}": f(x[x.rule == r]) for c, f in (
        ("average", lambda y: y.sim.mean()), ("miss", lambda y: (y.sim - y.real).abs().mean())) for r in ("before", "now")}} for k, x in out])


# --- roster spots --------------------------------------------------------------------------------

def spots(H, client, cfg, season: str, leagues: int = 3) -> pd.DataFrame:
    """Mock leagues drafted in weeks 5, 8, 11 and 14: 13 healthy players a team, and ten of the twelve also hold
    one who is out. Every later week projected with and without the rule, and what the team scored when its
    manager kept the limit (each Monday: the best injured player to IR, back off it when he plays again,
    the least valuable dropped, open spots filled with the best free agent). Out: missed 2+ games in a row."""
    from tradecalc.audit.hist_state import GROUP_POS, HistCal, _team_dates, player_table, season_ctx
    from tradecalc.model.values import LeagueState, PlayerState
    from tradecalc.model.variance import shrunk_sigma
    from tradecalc.sim.forecast_test import greedy_lineup
    from tradecalc.trade.matchup import week_dist

    ctx, m = season_ctx(H, client, season), cfg["model"]
    dates, last_days = _team_dates(ctx), A.final_days(max(ctx.games_by_day))
    no_rule = copy.deepcopy(dict(cfg))
    no_rule["roster"]["bench"] += 1                 # room for all 14: nobody ever has to go
    rng, rows, tables = np.random.default_rng(11), [], {}

    def table(day):
        if day not in tables:
            t = player_table(ctx, cfg, day, {})
            tables[day] = t.assign(out=t.streak >= 2, sigma=shrunk_sigma(t.mu, t.sd, t.n, m["k"], m["cv_typical"])).set_index("key")
        return tables[day]

    def manage(teams, ir, day):
        t = table(day)
        mu, out = (lambda k: float(t.mu.get(k, 0.0))), (lambda k: bool(t.out.get(k, True)))
        owned = {k for x in teams for k in x} | set(ir)
        free = [k for k in t[~t.out & (t.n > 0)].nlargest(300, "mu").index if k not in owned]
        for i in rng.permutation(12):
            team = teams[i]
            if ir[i] and not out(ir[i]):
                team.append(ir[i])
                ir[i] = None
            hurt = max((k for k in team if out(k)), key=mu, default=None)
            if ir[i] is None and hurt:
                ir[i] = hurt
                team.remove(hurt)
            while len(team) > 13:
                team.remove(min(team, key=mu))
            while len(team) < 13:
                team.append(free.pop(0))

    def score(team, week):
        total = 0.0
        for d in week.days():
            on = [k for k in team if k in ctx.day_data.get(d, ())]
            if on:
                fp, first = (np.array([ctx.day_data[d][k][x] for k in on]) for x in (0, 1))
                total += fp[greedy_lineup(np.ones((1, len(on)), bool), first, [ctx.pos_of(k) for k in on])[0]].sum()
        return total

    for c0, league in product((4, 7, 10, 13), range(leagues)):
        day, t = ctx.weeks[c0].start, table(ctx.weeks[c0].start)
        pool, teams = list(t[~t.out & (t.n > 0)].nlargest(230, "mu").index), [[] for _ in range(12)]
        for r in range(13):
            for i in (range(12) if r % 2 == 0 else reversed(range(12))):
                teams[i].append(pool.pop(int(rng.choice(3, p=[0.6, 0.25, 0.15]))))
        hurt, ir = list(t[t.out & (t.n > 0) & (t.streak <= 40)].nlargest(12, "mu").index), [None] * 12
        for i in rng.permutation(12)[:10]:
            ir[i] = hurt.pop(int(rng.integers(min(3, len(hurt)))))
        held = [x + [k] * bool(k) for x, k in zip(teams, ir)]
        idx = {k: i for i, k in enumerate(k for x in held for k in x)}
        players = {}
        for k, i in idx.items():
            r = t.loc[k]
            back = {"back_from": day, "back_by": day + timedelta(days=int(max(7, 3.6 * min(r.streak, 30))))}
            players[i] = PlayerState(i, k, r.team, GROUP_POS[ctx.pos_of(k)], 1, "OUT" if r.out else "ACTIVE", float(r.mu), float(r.sigma),
                                     A.Availability(float(r.base), final_days=last_days, **(back if r.out else {"healthy_now": True})), n=int(r.n))
        games = {x: {d: j for j, d in enumerate(y for y in ds if y >= day)} for x, ds in dates.items()}
        st = {k: LeagueState(c, SimpleNamespace(teams={}, matchups=[], players={}, settings={}), HistCal(ctx.weeks, ctx.games_by_day, {}),
                             day, players, {}, {}, games, {}, real_today=day) for k, c in (("before", no_rule), ("now", cfg))}
        stash = [bool(x) for x in ir]
        for c, week in enumerate(ctx.weeks[c0:]):
            if c:
                manage(teams, ir, week.start)
            w = SimpleNamespace(number=c0 + c + 1, start=week.start, end=week.end, days=week.days)
            for i in range(12):
                x = {k: week_dist([idx[p] for p in held[i]], w, s, day) for k, s in st.items()}
                rows.append((season, c0, league, c, i, stash[i], score(teams[i], week), *(v for k in st for v in (x[k].M, x[k].V))))
    return pd.DataFrame(rows, columns=["season", "start", "league", "ahead", "team", "stash", "real", "M before", "V before", "M now", "V now"])


def spots_check(d: pd.DataFrame, shrink: float) -> tuple[pd.DataFrame, pd.DataFrame]:
    """(points too high per week, by how far ahead, for teams with and without an injured player held; the squared
    error of the win chances when one kind of team meets the other, by season, and what the holder was given)."""
    from scipy.stats import norm

    g = d.groupby([pd.cut(d.ahead, AHEAD[0], labels=AHEAD[1]), "stash"], observed=True)
    high = pd.DataFrame({k: g["M " + k].mean() - g.real.mean() for k in ("before", "now")}).unstack()
    high.columns = [f"{k}, {'one held' if s else 'nobody held'}" for k, s in high.columns]
    rows = []
    for (season, *_), x in d.sort_values("team").groupby(["season", "start", "league", "ahead"]):
        x = x.to_dict("records")
        for a, b in combinations(x, 2):
            if a["stash"] != b["stash"]:
                a, b = (a, b) if a["stash"] else (b, a)
                won = 0.5 * ((a["real"] > b["real"]) + (a["real"] >= b["real"]))
                rows.append((season, won, *(norm.cdf(shrink * (a["M " + k] - b["M " + k]) / np.sqrt(a["V " + k] + b["V " + k])) for k in ("before", "now"))))
    r = pd.DataFrame(rows, columns=["season", "won", "before", "now"])
    r = pd.concat([r, r.assign(season="all")])
    return high.reset_index(names="projected"), pd.DataFrame([{"season": s, "holder won": x.won.mean(), **{f"{n} {k}": f(x[k], x.won) for n, f in (
        ("chance", lambda p, y: p.mean()), ("error", lambda p, y: ((p - y) ** 2).mean())) for k in ("before", "now")}} for s, x in r.groupby("season")])


def one_season(season: str) -> dict[str, pd.DataFrame]:
    """Every check's rows for one season (a process each)."""
    from tradecalc.audit.data import audit_history
    from tradecalc.cli import _client, _ctx
    from tradecalc.sim.params import load_params

    cfg, conn = _ctx()
    client = _client(cfg, conn)
    H = audit_history(conn, cfg, client)
    return {"absences": absences(H, client, cfg, season), "minutes": minutes(H, load_params(), season),
            "spots": spots(H, client, cfg, season)}


def report(parts: list[dict], cfg) -> list[tuple[str, pd.DataFrame]]:
    """The tables, with their titles."""
    d = {k: pd.concat([p[k] for p in parts], ignore_index=True) for k in parts[0]}
    points, fit = points_check(d["absences"])
    high, wins = spots_check(d["spots"], float(cfg["model"].get("matchup_shrink", 1.0)))
    return [(f"Games after a return ({len(d['absences']):,} absences)", games_check(d["absences"], cfg)),
            (f"Points after a return: squared error (refitted on every season: {fit}; in the app: "
             f"({A.DIP}, {A.DIP_LONG}, {A.DIP_DAYS / 2.13:.1f}))", points),
            ("Minutes in the simulator, next 7 days", minutes_check(d["minutes"])),
            ("Roster spots: projected minus scored, points a week", high),
            ("Roster spots: a team holding an injured player against one that doesn't", wins)]
