"""Monte Carlo projection engine.

World       as-of snapshot: per-player rates, expected minutes and team rotation; team
            defense, pace and strength; defender impacts. Players are keyed by normalized
            name so ESPN (rosters, injuries, depth charts) and stats.nba.com (box scores) join.
simulate    vectorized simulation of NBA games. For every simulation draw:
              1. who plays: each rotation player's P(plays) (injury model, injury-report
                 status, rest on back-to-backs) -> joint absences on both teams
              2. game shocks shared by everyone in the game: final margin (drives blowout
                 minutes) and pace
              3. minutes: expected minutes + redistribution of absent teammates' minutes
                 (same position counts double) + blowout effect + noise
              4. usage: counting rates scale with the share of team usage that is absent
              5. opponent: per-stat defensive factors, pace, absent opposing defenders
              6. box score: FGA ~ Poisson, 3PA/makes ~ Binomial, FTA ~ NegBin, ... ->
                 points are built from makes, so every stat line is internally consistent
week        fantasy matchup between two rosters: each simulated day, the manager starts
            the best eligible lineup among players who are active (known at lock time),
            then the starters' simulated fantasy points are summed.
"""
from __future__ import annotations

import zlib
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta

import numpy as np
import pandas as pd

from tradecalc.model.availability import OUT_STATUSES
from tradecalc.model.names import norm_name
from tradecalc.sim.context import EWMA_ALPHA
from tradecalc.sim.defense import defender_impacts, estimate_defense
from tradecalc.sim.project import COUNT_STATS, minutes_sd
from tradecalc.sim.rates import RATES, estimate_rates

STATS = list(RATES)
BOX = ["min", "pts", "reb", "ast", "stl", "blk", "tov", "fgm", "fga", "ftm", "fta", "fg3m", "fg3a"]


@dataclass
class World:
    asof: date
    players: pd.DataFrame                 # index key: name, team, pos, age, exp_min, + rate columns
    rotation: dict[str, list[str]]        # NBA team -> player keys expected to play
    defense: object                       # sim.defense.DefenseModel
    net: dict[str, float]                 # team net rating per 100 possessions
    impact: dict[str, float]              # key -> defensive on/off impact (DRtg points)
    params: dict
    scoring: dict
    b2b_days: dict[str, set] = field(default_factory=dict)  # team -> dates that are 2nd night of a B2B
    possession: object = None             # sim.possession PossessionModel: when set, games are simulated
                                          # possession by possession (sim/possession/engine.py)
    comeback: dict = field(default_factory=dict)   # player who is out -> his return (model.availability.Comeback)
    away: dict[str, date] = field(default_factory=dict)   # out for a while already -> the first day he may play

    def on_day(self, team: str, d: date, avail) -> tuple[list[str], np.ndarray, np.ndarray]:
        """(a team's rotation, their expected minutes, their chance to play) on day d. A player who has been
        out for a while isn't part of it until he may be back: his teammates' minutes already reflect his
        absence. Then he gets his usual minutes, eased in (Comeback). The end of the bench doesn't get into
        every game (coach_uses) and plays less when the team is healthy (shorten_bench)."""
        keys = [k for k in self.rotation.get(team, []) if k in self.players.index
                and not (k in self.away and d < self.away[k])]
        em = self.players.loc[keys, "exp_min"].to_numpy(dtype=float)
        p = np.array([avail(k, team, d) for k in keys], dtype=float)
        p = np.where(p < 1, np.minimum(p, coach_uses(em)), p)              # 1: known to have played (a replay)
        if self.comeback:
            em = em * np.array([self.comeback[k].factor(d) if k in self.comeback else 1.0 for k in keys])
        return keys, shorten_bench(em, p, rotation_minutes(self.params)), p


# --- building a world ---------------------------------------------------------------------

def _ewma(series: pd.Series) -> float:
    v = None
    for m in series:
        v = m if v is None else (1 - EWMA_ALPHA) * v + EWMA_ALPHA * m
    return float(v)


def _rates_by_key(H, cur, prev, params, extra_prior: dict | None = None) -> pd.DataFrame:
    rm = estimate_rates(cur, prev, params["rate_k"], H.pos_of)
    names = pd.concat([cur, prev]).groupby("player_id")["player_name"].last()
    r = rm.rates.copy()
    r["key"] = names.reindex(r.index).map(norm_name)
    r = r.dropna(subset=["key"]).drop_duplicates("key").set_index("key")
    r.attrs["league"] = rm.league
    r.attrs["minutes"] = pd.concat([cur, prev]).assign(key=lambda d: d.player_name.map(norm_name)).groupby("key")["min"].sum()
    return r


def _team_strength(tl: pd.DataFrame) -> dict[str, float]:
    g = tl.groupby("team")
    return (100 * (g["pts"].sum() - g["opp_pts"].sum()) / g["poss"].sum()).to_dict()


def build_world_history(H, params: dict, asof: str, season: str, prev: str) -> World:
    """World from game logs only (backtests): rotation = recent appearances with the team."""
    L = H.logs
    cur = L[(L.season == season) & (L.game_date < asof)]
    prv = L[L.season == prev]
    tl = H.team_logs
    tl_cur, tl_prev = tl[(tl.season == season) & (tl.game_date < asof)], tl[tl.season == prev]
    rates = _rates_by_key(H, cur, prv, params)
    rows, rotation = [], defaultdict(list)
    for pid, g in cur.groupby("player_id"):
        team = g["team"].iat[-1]
        tg = tl_cur[tl_cur.team == team]["game_date"].sort_values().tail(10)
        recent = g[g.game_date.isin(set(tg))]
        if len(recent) < min(3, max(1, len(tg) - 1)):          # opening days: teams with < 4 games
            continue
        key = norm_name(g["player_name"].iat[-1])
        exp_min = _ewma(g[g.team == team]["min"]) if (g.team == team).sum() >= 2 else _ewma(g["min"])
        rows.append({"key": key, "name": g["player_name"].iat[-1], "team": team, "nba_id": pid,
                     "pos": H.pos_of(g["player_name"].iat[-1]) or "F", "age": H.age.get((pid, season), np.nan),
                     "exp_min": exp_min})
    P = pd.DataFrame(rows).drop_duplicates("key").set_index("key")
    P = P.join(rates, how="left")
    for s in STATS:
        P[s] = P[s].fillna(P["pos"].map(lambda g_: rates.attrs["league"].get(g_, rates.attrs["league"]["ALL"])[s]))
    for team, sub in P.groupby("team"):
        rotation[team] = sub.sort_values("exp_min", ascending=False).index[:13].tolist()
    dm = estimate_defense(tl_cur, params["def_k"], tl_prev)
    imp = defender_impacts(H.onoff[H.onoff.season == prev]) if len(H.onoff) else pd.Series(dtype=float)
    id2key = P.reset_index().set_index("nba_id")["key"].to_dict()
    impact = {id2key[i]: v for i, v in imp.items() if i in id2key}
    if params.get("_proj_fp"):
        games = cur.assign(key=cur.player_name.map(norm_name)).groupby("key").size().to_dict()
        P = apply_anchor(P, params["_proj_fp"], games, H.scoring, params)
    w = World(date.fromisoformat(asof), P, dict(rotation), dm, _team_strength(tl_cur if len(tl_cur) >= 60 else tl_prev),
              impact, params, H.scoring)
    w.b2b_days = _b2b_days_from_logs(tl[tl.season == season])
    attach_possession(w, season, asof, prev, H.pos_of)
    return w


def attach_possession(w: World, season: str, asof: str | None, prev: str, pos_of) -> None:
    """Use the possession-level simulator for this world when the config says so (engine.mode)."""
    from tradecalc.sim import possession

    if possession.enabled():
        w.possession = possession.model_for(season, asof, pos_of, prev)


def _b2b_days_from_logs(tl) -> dict[str, set]:
    out = defaultdict(set)
    for t, d in zip(tl.team, tl.game_date):
        out[t].add(d)
    res = {}
    for t, ds in out.items():
        days = sorted(date.fromisoformat(x) for x in ds)
        res[t] = {b for a, b in zip(days, days[1:]) if (b - a).days == 1}
    return res


# --- simulating NBA games ----------------------------------------------------------------

def _p_rest(params: dict, age: float, exp_min: float, b2b: bool, coach_rate: float | None = None) -> float:
    r = params["rest"]
    a28 = max((age if age == age else 26.0) - 28, 0)
    load = exp_min / 30
    z = (r["Intercept"] + r["b2b"] * b2b + r["age28"] * a28 + r["b2b:age28"] * b2b * a28
         + r["load"] * load + r["b2b:load"] * b2b * load)
    if b2b and coach_rate:
        lg = params["rest"]["league_b2b_rate"]
        z += np.log(coach_rate / (1 - coach_rate)) - np.log(lg / (1 - lg))
    return float(1 / (1 + np.exp(-z)))


def rest_factor(params, age, exp_min, b2b, coach_rate=None) -> float:
    """Multiplier on a base availability rate for this game: P(no rest | game) / P(no rest | average game).
    Base availability rates already include average rest, so only the B2B contrast is applied."""
    p_game = _p_rest(params, age, exp_min, b2b, coach_rate)
    share_b2b = 0.18
    p_avg = share_b2b * _p_rest(params, age, exp_min, True, coach_rate) + (1 - share_b2b) * _p_rest(params, age, exp_min, False)
    return (1 - p_game) / (1 - p_avg)


@dataclass
class GameSims:
    fp: dict          # (key, date) -> array[n] fantasy points (0 if did not play)
    played: dict      # (key, date) -> bool array[n]
    box_mean: dict    # (key, date) -> {stat: mean over sims where played}


def _nb(rng, mean, r, n):
    mean = np.maximum(mean, 1e-9)
    if r >= 500:
        return rng.poisson(mean)
    p = r / (r + mean)
    return rng.negative_binomial(r, p)


def absence_weeks(rng, n: int, rho: float):
    """Who-plays draws for one simulated week: returns played(keys, p) -> n x len(keys) bool.
    With rho > 0 a player's games share a weekly normal component (Gaussian copula, correlation rho
    between any two of his games), so absences persist within the week as real ones do: a player
    who misses Monday is more likely to miss Wednesday. rho = 0: independent games."""
    from scipy.special import ndtri

    week: dict[str, np.ndarray] = {}

    def played(keys, p):
        p = np.asarray(p, dtype=float)
        if rho <= 0:
            return rng.random((n, len(keys))) < p[None, :]
        for k in keys:
            if k not in week:
                week[k] = rng.standard_normal(n)
        wz = np.stack([week[k] for k in keys], axis=1) if keys else np.zeros((n, 0))
        z = np.sqrt(rho) * wz + np.sqrt(1 - rho) * rng.standard_normal((n, len(keys)))
        return z < ndtri(np.clip(p, 1e-12, 1 - 1e-12))[None, :]
    return played


def simulate_games(world: World, games: list[tuple[date, str, str]], avail, n: int = 10000,
                   seed: int | None = 0, interest: set[str] | None = None, rho: float = 0.0) -> GameSims:
    """games: (date, home NBA team, away NBA team). avail(key, team, date) -> P(plays).
    interest: keys to return samples for (default: everyone simulated).
    rho: within-week persistence of absences (absence_weeks); 0 = independent games."""
    if getattr(world, "possession", None) is not None:
        from tradecalc.sim.possession.engine import simulate_games as possession_games

        return possession_games(world, games, avail, world.possession, n=n, seed=seed, interest=interest, rho=rho)
    rng = np.random.default_rng(seed)
    pr, P = world.params, world.players
    played_draw = absence_weeks(rng, n, rho)
    # Weekly form / rate-estimate error: one multiplier per player per simulation, shared by all
    # of his games in this call, so a player's games within a week are correlated.
    form_sd = pr.get("form_sd", 0.0)
    form: dict[str, np.ndarray] = {}

    def form_of(k):
        if k not in form:
            form[k] = np.maximum(rng.normal(1.0, form_sd, n), 0.2) if form_sd else np.ones(n)
        return form[k]

    mp, ub, disp = pr["minutes"], pr["usage_beta"], pr["dispersion"]
    dm = world.defense
    fp_out, played_out, box_out = {}, {}, {}
    w = world.scoring
    for d, home, away in games:
        teams = (home, away)
        exp_pace = {t: dm.pace.get(t, dm.league_pace) for t in teams}
        game_pace = exp_pace[home] + exp_pace[away] - dm.league_pace
        pace_shock = rng.normal(1.0, pr["pace_sd"], n)
        exp_margin = ((world.net.get(home, 0) - world.net.get(away, 0)) / 100 * game_pace + pr.get("home_edge", 1.5))
        margin = rng.normal(exp_margin, pr["margin_sd"], n)                    # home perspective
        blow = np.maximum(np.abs(margin) - mp.get("blowout_threshold", 12), 0)
        plays, info = {}, {}
        for t in teams:
            keys, em, p = world.on_day(t, d, avail)
            plays[t] = played_draw(keys, p)
            info[t] = (keys, P.loc[keys], em)
        for t in teams:
            o = away if t == home else home
            keys, sub, em = info[t]
            if not keys:
                continue
            pl = plays[t]
            absent = ~pl
            # usage: share of team expected usage that is absent, per sim and stat
            miss = {}
            for s in ["fga", "fta", "tov", "ast", "reb", "stl", "blk", "fg3a"]:
                base = (sub["fg3a_share"] * sub["fga"]).to_numpy() if s == "fg3a" else sub[s].to_numpy()
                wts = base * em
                tot = wts.sum()
                miss[s] = (absent * wts[None, :]).sum(axis=1) / tot if tot > 0 else np.zeros(n)
            pos = sub["pos"].to_numpy()
            # opponent's absent defenders -> efficiency multiplier
            okeys, _, oem = info[o]
            if okeys:
                oimp = np.array([world.impact.get(k, 0.0) for k in okeys]) * oem / 48
                eff = 1 + ((~plays[o]) * oimp[None, :]).sum(axis=1) / dm.league_drtg
            else:
                eff = np.ones(n)
            def_f = dm.factors.loc[o].to_dict() if o in dm.factors.index else {}
            pace_ratio = game_pace / exp_pace[t] * pace_shock
            b2b = d in world.b2b_days.get(t, set())
            M = draw_minutes(em, pos, pl, b2b, blow, pr, rng, n)
            rate_cal = pr.get("rate_calibration", 1.0)
            for j, k in enumerate(keys):
                if interest is not None and k not in interest:
                    continue
                row = sub.iloc[j]
                scale = row["scale"] if "scale" in row.index and row["scale"] == row["scale"] else 1.0
                box = _sample_box(rng, row, M[:, j], miss, ub, def_f, pace_ratio * rate_cal * form_of(k) * scale, eff, disp, n)
                fp = sum(wt * box[s.lower()] for s, wt in w.items())
                m = pl[:, j]
                fp_out[(k, d)] = fp
                played_out[(k, d)] = m
                box_out[(k, d)] = {s: float(box[s][m].mean()) if m.any() else 0.0 for s in BOX}
                box_out[(k, d)]["fp"] = float(fp[m].mean()) if m.any() else 0.0
    return GameSims(fp_out, played_out, box_out)


def draw_minutes(em: np.ndarray, pos: np.ndarray, pl: np.ndarray, b2b: bool, blow: np.ndarray, pr: dict,
                 rng, n: int) -> np.ndarray:
    """Minutes for every rotation player in every simulation (n x players): expected minutes plus
    the fitted effects of absent teammates (same / other position group), back-to-backs and
    blowouts, with noise; players who sit get 0; then the team is scaled to ~240 minutes."""
    mp = pr["minutes"]
    absent = ~pl
    abs_by_pos = {g: (absent[:, pos == g] * em[pos == g][None, :]).sum(axis=1) for g in ("G", "F", "C")}
    abs_total = sum(abs_by_pos.values())
    M = np.zeros((n, len(em)))
    for j in range(len(em)):
        g_ = pos[j]
        same, other = abs_by_pos[g_], abs_total - abs_by_pos[g_]
        mhat = (em[j] + mp["const"] + mp["abs_min_same"] * same + mp["abs_min_other"] * other + mp["b2b"] * b2b)
        if em[j] >= 30:
            mhat = mhat + mp["blow_star"] * blow
        elif em[j] < 20:
            mhat = mhat + mp["blow_bench"] * blow
        M[:, j] = np.clip(rng.normal(mhat, minutes_sd(em[j], mp)), 0, 48) * pl[:, j]
    target = rotation_minutes(pr)
    tot = M.sum(axis=1, keepdims=True)
    return np.clip(M * np.where(tot > 0, target / np.maximum(tot, 1e-9), 0), 0, 48)


def rotation_minutes(params: dict) -> float:
    """The minutes a team's rotation plays in a game (~234 of 241: the rest is garbage time)."""
    return params.get("team_minutes", 241.0) * params.get("rotation_minutes_share", 0.97)


def coach_uses(exp_min: np.ndarray) -> np.ndarray:
    """How often a healthy player with these usual minutes gets into the game: a coach leaves the end of his bench
    out of many. 1 from 17 minutes on. Fitted on four seasons (docs/model_audit.md §13)."""
    return np.clip(0.36 + 0.0375 * exp_min, 0, 1)


def shorten_bench(exp_min: np.ndarray, p: np.ndarray, total: float) -> np.ndarray:
    """Expected minutes when these players have chance p to play: if the minutes they'd play add up to more than
    a team has, BENCH_FIRST of the excess comes off the bottom of the rotation. The rest comes off everyone alike
    (draw_minutes). That gave the closest minutes and fantasy points on four seasons (docs/model_audit.md §13)."""
    order = np.argsort(-exp_min, kind="stable")
    m, q = exp_min[order], p[order]
    share = m * q
    below = np.cumsum(share[::-1])[::-1] - share
    cut = np.clip(max(share.sum() - total, 0.0) - below, 0, share)
    out = np.empty_like(exp_min)
    out[order] = m - BENCH_FIRST * np.divide(cut, q, out=np.zeros_like(share), where=q > 0)
    return out


def trim_rotation(exp_min: np.ndarray, total: float) -> np.ndarray:
    """If a team's expected minutes add up to more than `total`, remove the excess from the
    bottom of the rotation first (the way a coach shortens the bench)."""
    order = np.argsort(-exp_min)
    m = exp_min[order]
    excess = max(m.sum() - total, 0.0)
    below = np.cumsum(m[::-1])[::-1] - m
    m = m - np.clip(excess - below, 0, m)
    out = np.empty_like(exp_min)
    out[order] = m
    return out


def _sample_box(rng, row, mins, miss, ub, def_f, pace_ratio, eff, disp, n):
    lam = {}
    for s in COUNT_STATS:
        u = 1 + ub.get(s, 0.0) * miss[s]
        lam[s] = row[s] * mins * u * def_f.get(s, 1.0) * pace_ratio
    share = np.clip(row["fg3a_share"] * (1 + ub.get("fg3a", 0) * miss["fg3a"]) / (1 + ub.get("fga", 0) * miss["fga"])
                    * def_f.get("fg3a_share", 1.0), 0, 0.95)
    fga = _nb(rng, lam["fga"], disp.get("fga", 1000), n)
    fg3a = rng.binomial(fga, share)
    fg2a = fga - fg3a
    p2 = np.clip(row["fg2"] * def_f.get("fg2", 1.0) * eff, 0, 0.99)
    p3 = np.clip(row["fg3"] * def_f.get("fg3", 1.0) * eff, 0, 0.99)
    fg2m, fg3m = rng.binomial(fg2a, p2), rng.binomial(fg3a, p3)
    fta = _nb(rng, lam["fta"], disp.get("fta", 1000), n)
    ftm = rng.binomial(fta, np.clip(row["ft"] * def_f.get("ft", 1.0), 0, 0.99))
    out = {"min": mins, "fga": fga, "fgm": fg2m + fg3m, "fg3a": fg3a, "fg3m": fg3m, "fta": fta, "ftm": ftm,
           "pts": 2 * fg2m + 3 * fg3m + ftm}
    for s in ["reb", "ast", "stl", "blk", "tov"]:
        out[s] = _nb(rng, lam[s], disp.get(s, 1000), n)
    return out


# --- fantasy week --------------------------------------------------------------------------

@dataclass
class MatchupResult:
    p_win: float
    p_tie: float
    totals: dict           # team label -> array[n] weekly fantasy points (incl. banked points)
    players: pd.DataFrame  # per player: team, games, P(active), E[starts], E[FP/game], E[FP to team]
    banked: dict = field(default_factory=dict)   # team label -> points already scored this week
    days: list = field(default_factory=list)     # days simulated


def fantasy_week(sims: GameSims, rosters: dict[str, list[str]], days: list[date], slots: list[str],
                 elig: dict[str, list[str]], slot_elig: dict, n: int, tie_value: float = 0.5,
                 names: dict | None = None, teams_of: dict | None = None, spots: dict | None = None) -> MatchupResult:
    """rosters: label -> player keys. elig: key -> ESPN positions. Daily lineup per simulation:
    best eligible starters among players active that day, ranked by expected FP (manager knows
    who is active at lock time, not how they will score). spots: (key, day) -> the chance he still has his
    roster spot (roster_shares); a simulation that drops him drops him for good."""
    from tradecalc.trade.lineup import best_lineup, eligibility_matrix

    totals = {}
    rows = []
    # the same draw every week, so a player dropped on a day stays dropped
    draw = {k: np.random.default_rng(zlib.crc32(k.encode())).random(n) for k in {k for k, _ in spots or {}}}
    for label, keys in rosters.items():
        tot = np.zeros(n)
        starts = defaultdict(lambda: np.zeros(n))
        contrib = defaultdict(lambda: np.zeros(n))
        E = eligibility_matrix([tuple(elig.get(k, ("PG", "SG", "SF", "PF", "C"))) for k in keys], slots, slot_elig)
        for d in days:
            idx = [i for i, k in enumerate(keys) if (k, d) in sims.fp]
            if not idx:
                continue
            act = np.stack([sims.played[(keys[i], d)] & (draw[keys[i]] < spots[(keys[i], d)])
                            if spots and (keys[i], d) in spots else sims.played[(keys[i], d)] for i in idx], axis=1)  # n x m
            fpm = np.stack([sims.fp[(keys[i], d)] for i in idx], axis=1)
            prio = np.array([sims.box_mean[(keys[i], d)]["fp"] for i in idx])
            sub_e = E[idx]
            # one lineup decision per distinct availability pattern
            pat = np.packbits(act, axis=1)
            uniq, inv = np.unique(pat, axis=0, return_inverse=True)
            start_mask = np.zeros_like(act)
            for u in range(len(uniq)):
                rows_u = np.flatnonzero(inv.ravel() == u)
                a0 = act[rows_u[0]]
                st = best_lineup(np.where(a0, prio, 0.0), sub_e)
                start_mask[rows_u] = st[None, :]
            gained = (fpm * start_mask).sum(axis=1)
            tot += gained
            for c, i in enumerate(idx):
                starts[keys[i]] += start_mask[:, c]
                contrib[keys[i]] += fpm[:, c] * start_mask[:, c]
        totals[label] = tot
        for k in keys:
            gs = [d for d in days if (k, d) in sims.fp]
            act_rate = np.mean([sims.played[(k, d)].mean() for d in gs]) if gs else 0.0
            fpg = np.mean([sims.box_mean[(k, d)]["fp"] for d in gs]) if gs else 0.0
            rows.append({"fantasy_team": label, "key": k, "player": (names or {}).get(k, k),
                         "nba_team": (teams_of or {}).get(k, ""), "games": len(gs), "p_active": act_rate,
                         "exp_starts": float(starts[k].mean()) if gs else 0.0, "fp_per_game": fpg,
                         "exp_fp_to_team": float(contrib[k].mean()) if gs else 0.0})
    labels = list(rosters)
    if len(labels) == 2:  # head-to-head: P(first team wins), P(tie)
        ta, tb = totals[labels[0]], totals[labels[1]]
        return MatchupResult(float((ta > tb).mean()), float((ta == tb).mean()), totals, pd.DataFrame(rows))
    return MatchupResult(float("nan"), float("nan"), totals, pd.DataFrame(rows))


# --- live world (current season, ESPN rosters / depth charts / injuries) -------------------

STARTER_FLOOR = 26.0                         # listed starters get at least this many minutes
BACKUP_CAPS = {2: 30.0, 3: 22.0, 4: 12.0}     # depth 2 (6th man) / 3 / 4+ at most this many
DEPTH_MINUTES = {1: 31.6, 2: 22.0, 3: 13.5}   # by position depth; replaced by params["depth_minutes"] ranks
BENCH_FIRST = 0.3                            # of a full team's excess minutes, the share its last men give up first
LONG_AWAY = 8                                # team games missed in a row before his team's minutes show his absence
PROJ_KEYS = {"fga": "FGA", "fta": "FTA", "reb": "REB", "ast": "AST", "stl": "STL", "blk": "BLK", "tov": "TOV"}


def _depth_prior(params: dict) -> dict[int, float]:
    dm = {int(k): v for k, v in params.get("depth_minutes", {}).items()}
    if not dm:
        return DEPTH_MINUTES
    avg = lambda rs: float(np.mean([dm[r] for r in rs if r in dm]))  # noqa: E731
    return {1: avg(range(1, 6)), 2: avg(range(6, 11)), 3: avg(range(11, 16)), 4: 4.0}


def _rates_from_projection(proj: dict) -> dict | None:
    m = proj.get("MIN") or 0
    if not m or m <= 0:
        return None
    fga, fg3a = proj.get("FGA", 0), proj.get("FG3A", 0)
    fgm, fg3m = proj.get("FGM", 0), proj.get("FG3M", 0)
    fta, ftm = proj.get("FTA", 0), proj.get("FTM", 0)
    r = {s: proj.get(c, 0) / m for s, c in PROJ_KEYS.items()}
    r["fg3a_share"] = fg3a / fga if fga else 0.35
    r["fg2"] = (fgm - fg3m) / (fga - fg3a) if fga > fg3a else 0.5
    r["fg3"] = fg3m / fg3a if fg3a else 0.35
    r["ft"] = ftm / fta if fta else 0.75
    return r


def build_world_live(H, params: dict, state, depth: pd.DataFrame, coaches: pd.DataFrame | None,
                     season: str, prev: str) -> World:
    """World for the live league as of state.today.

    Expected minutes blend three views, then this season's games take over (weight n/(n+3)):
      - last season's minutes (last 20 games), if he is on the same team; if last season was
        cut short (under 55% of the games he played the season before, e.g. an injury), his
        minutes from that healthier season instead
      - his ESPN depth-chart slot (typical minutes for that depth)
      - ESPN's projected minutes
    Then the current depth chart sets the role: a listed starter gets at least starter
    minutes (STARTER_FLOOR) and backups are capped by depth slot (BACKUP_CAPS), so the
    simulation uses each team's starting lineup as it stands now. ESPN lists injured players
    last, so a player who is out keeps his healthy minutes for the day he's back (World.on_day).
    A new head coach rescales starters' minutes by the coaches' rotation concentration.
    Rates come from box scores; players with under 100 NBA minutes use ESPN's projection.
    """
    from tradecalc.teams import to_nba

    today = state.today.isoformat()
    L = H.logs
    cur = L[(L.season == season) & (L.game_date < today)]
    prv = L[L.season == prev]
    rates = _rates_by_key(H, cur, prv, params)
    lg_rates = rates.attrs["league"]
    nba_minutes = rates.attrs["minutes"]
    depth_min = _depth_prior(params)

    from tradecalc.sim.history import prev_season as _prev_season

    prv2 = L[L.season == _prev_season(prev)]
    g1 = prv.groupby("player_id").size()
    g2 = prv2.groupby("player_id").size()
    mpg2 = prv2.groupby("player_id")["min"].mean()
    short_last = {pid for pid, n2 in g2.items() if n2 >= 30 and g1.get(pid, 0) < 0.55 * n2}
    last20 = prv.sort_values("game_date").groupby("player_id").tail(20)
    last_team = prv.sort_values("game_date").groupby("player_id")["team"].last()
    prev_mpg = last20.groupby("player_id")["min"].mean()
    pid_by_key = pd.concat([prv, cur]).assign(key=lambda d: d.player_name.map(norm_name)).groupby("key")["player_id"].last()

    coach_now, coach_before = {}, {}
    if coaches is not None and len(coaches):
        cmap = coaches.set_index(["team", "season"])["coach"].to_dict()
        coach_now = {t: cmap.get((t, season)) for t in coaches.team.unique()}
        coach_before = {t: cmap.get((t, prev)) for t in coaches.team.unique()}
    cpar, clg = params.get("coach", {}), params.get("coach_league", {})

    # depth chart: key -> (team, best depth)
    dpt = {}
    for r in depth.itertuples():
        k = norm_name(r.name)
        t = to_nba(r.team)
        if k not in dpt or r.depth < dpt[k][1]:
            dpt[k] = (t, int(r.depth))

    espn = {norm_name(p.name): p for p in state.players.values()}
    keys = set(dpt) | {k for k, p in espn.items() if p.pro_team and p.pro_team != "FA"}
    tl_now = H.team_logs[(H.team_logs.season == season) & (H.team_logs.game_date < today)]
    team_dates = {t: g_["game_date"].tolist() for t, g_ in tl_now.groupby("team")}
    rows, comeback, away = [], {}, {}
    for k in sorted(keys):  # sorted: set order changes between runs (hash seed), ties must not
        p = espn.get(k)
        team = to_nba(p.pro_team) if p is not None and p.pro_team not in ("", "FA") else dpt.get(k, (None,))[0]
        if not team:
            continue
        pid = pid_by_key.get(k)
        views = []
        if pid in short_last:                       # last season cut short: use his healthier season
            views.append(float(mpg2[pid]))
        elif pid is not None and pid in prev_mpg.index and last_team.get(pid) == team:
            views.append(float(prev_mpg[pid]))
        if k in dpt:
            views.append(depth_min.get(min(dpt[k][1], 4), 4.0))
        proj = (state.league.players.get(p.espn_id).projection if p is not None and p.espn_id in state.league.players else {}) or {}
        if proj.get("MIN"):
            views.append(float(proj["MIN"]))
        if pid is not None and pid in prev_mpg.index and not views:
            views.append(float(prev_mpg[pid]) * 0.8)
        if not views:
            continue
        # Minutes when healthy: the same views without today's depth chart, which lists injured
        # players last. Used for an injured player's value once he's back (model/values.py).
        depth_view = depth_min.get(min(dpt[k][1], 4), 4.0) if k in dpt else None
        healthy_views = list(views)
        if depth_view is not None and len(views) > 1:
            healthy_views.remove(depth_view)
        prior = float(np.mean(views))
        healthy = float(np.mean(healthy_views))
        cn, cb = coach_now.get(team), coach_before.get(team)
        if cn and cb and cn != cb and prior >= 28 and cn in cpar and cb in cpar:
            coach = cpar[cn].get("top5_share", clg.get("top5_share", 1)) / cpar[cb].get("top5_share", clg.get("top5_share", 1))
            prior *= coach
            healthy *= coach
        out = p is not None and p.injury_status in OUT_STATUSES
        # current depth chart sets the role (only when it lists him on this team)
        if out:
            prior = healthy
        elif k in dpt and dpt[k][0] == team:
            d_ = dpt[k][1]
            prior = max(prior, STARTER_FLOOR) if d_ == 1 else min(prior, BACKUP_CAPS.get(d_, BACKUP_CAPS[4]))
        elif k not in dpt:
            prior = min(prior, BACKUP_CAPS[4])
        g = cur[(cur.player_name.map(norm_name) == k) & (cur.team == team)] if len(cur) else cur
        n = len(g)
        exp_min = prior if n == 0 else (n * _ewma(g["min"]) + 3 * prior) / (n + 3)
        pos = None
        if p is not None and p.positions:
            ps = [x for x in p.positions if x in ("PG", "SG", "SF", "PF", "C")]
            pos = "C" if "C" in ps else ("G" if ps and ps[0] in ("PG", "SG") else "F")
        pos = pos or H.pos_of(k) or "F"
        row = {"key": k, "name": p.name if p is not None else k, "team": team, "nba_id": pid, "pos": pos,
               "age": H.age.get((pid, prev), np.nan) + 1 if pid is not None else np.nan, "exp_min": exp_min,
               "healthy_min": healthy, "espn_id": p.espn_id if p is not None else None,
               "depth": dpt.get(k, (None, None))[1]}
        if out:
            c = getattr(p, "comeback", None)
            if c is not None:
                comeback[k] = c
            days = team_dates.get(team, [])
            if sum(x > (g["game_date"].max() if n else "") for x in days) >= LONG_AWAY or p.avail.out_for_season:
                away[k] = date.max if p.avail.out_for_season else p.avail.back_from or (c.back if c is not None else state.today)
        if k in rates.index and nba_minutes.get(k, 0) >= 100:
            row.update(rates.loc[k, STATS].to_dict())
        else:
            pr = _rates_from_projection(proj) if proj else None
            row.update(pr or lg_rates.get(pos, lg_rates["ALL"]))
        rows.append(row)
    P = pd.DataFrame(rows).drop_duplicates("key").set_index("key")
    # Preseason priors (depth chart, projections) over-allocate bench minutes; trim each team's
    # top 13 to the total that real rotations carry (fitted from past seasons).
    total = params.get("rotation_exp_min_sum", 282.0)
    here = P[~P.index.isin(list(away))]
    for t, sub in here.groupby("team"):
        top = sub.sort_values("exp_min", ascending=False).index[:13]
        P.loc[top, "exp_min"] = trim_rotation(P.loc[top, "exp_min"].to_numpy(dtype=float), total)
    rotation = {t: sub[sub.exp_min >= 6].sort_values("exp_min", ascending=False).index[:13].tolist()
                for t, sub in P.loc[here.index].groupby("team")}
    for k, first in away.items():                 # joins his team's rotation on the day he may be back
        if first < date.max and P.exp_min[k] >= 6:
            rotation.setdefault(P.team[k], []).append(k)
    from tradecalc.model.scoring import fantasy_points

    proj_fp = {norm_name(p.name): fantasy_points(lp.projection, H.scoring)
               for p in state.players.values() if (lp := state.league.players.get(p.espn_id)) is not None
               and lp.projection.get("GP")}
    cur_games = cur.assign(key=cur.player_name.map(norm_name)).groupby("key").size().to_dict() if len(cur) else {}
    P = apply_anchor(P, proj_fp, cur_games, H.scoring, params)
    tl = H.team_logs
    tl_cur, tl_prev = tl[(tl.season == season) & (tl.game_date < today)], tl[tl.season == prev]
    dm = estimate_defense(tl_cur, params["def_k"], tl_prev)
    imp = defender_impacts(H.onoff[H.onoff.season == prev]) if len(H.onoff) else pd.Series(dtype=float)
    id2key = P.dropna(subset=["nba_id"]).reset_index().set_index("nba_id")["key"].to_dict()
    impact = {id2key[i]: v for i, v in imp.items() if i in id2key}
    net = _team_strength(tl_cur if len(tl_cur) >= 300 else tl_prev)
    w = World(state.today, P, rotation, dm, net, impact, params, H.scoring, comeback=comeback, away=away)
    w.depth = depth.assign(team=depth["team"].map(to_nba))      # for showing current starters
    # back-to-backs from the ESPN schedule
    by_team = defaultdict(set)
    for g_ in state.league.pro_games:
        for t in (g_["home"], g_["away"]):
            by_team[to_nba(t)].add(g_["date"])
    w.b2b_days = {t: {b for a, b in zip(sorted(ds), sorted(ds)[1:]) if (b - a).days == 1} for t, ds in by_team.items()}
    attach_possession(w, season, state.today.isoformat(), prev, lambda k: H.pos_of(k))
    return w


def live_avail(world: World, state, coaches_now: dict[str, str] | None = None):
    """P(plays): injury model + injury report (LeagueState availability) x back-to-back rest."""
    by_espn = {p.espn_id: p for p in state.players.values()}
    cpar = world.params.get("coach", {})

    def avail(k, team, d):
        row = world.players.loc[k] if k in world.players.index else None
        b2b = d in world.b2b_days.get(team, set())
        coach = (coaches_now or {}).get(team)
        crate = cpar.get(coach, {}).get("b2b_rest") if coach else None
        age = row["age"] if row is not None else 26.0
        em = row["exp_min"] if row is not None else 15.0
        rf = rest_factor(world.params, age, em, b2b, crate)
        if row is not None and row.get("espn_id") in by_espn:
            ps = by_espn[row["espn_id"]]
            j = 0
            if state.cal.team_plays(ps.pro_team, d):
                j = state.team_game_index.get(ps.pro_team, {}).get(d)
                if j is None:
                    return 0.0
            return float(np.clip(ps.avail.for_game(j, d, rest=rf), 0, 1))
        return float(np.clip(0.85 * rf, 0, 1))
    return avail


def roster_shares(state, days: list[date]) -> dict:
    """{(player key, day): chance he still has his roster spot} for every team, only where it's under 1
    (trade/lineup.py roster_spots: someone has to go when a player comes back from IR)."""
    from tradecalc.trade.lineup import roster_spots

    out = {}
    for ids in state.rosters.values():
        s = roster_spots(list(ids), days, state)
        if s is not None:
            out.update({(norm_name(state.players[ids[i]].name), days[t]): float(s[i, t])
                        for i, t in zip(*np.nonzero(s < 1))})
    return out


def run_matchup(world: World, state, team_a: int, team_b: int, week, n: int = 10000, seed: int | None = 0,
                coaches_now: dict | None = None) -> tuple[MatchupResult, GameSims]:
    """Monte Carlo of fantasy teams team_a vs team_b for one fantasy week (remaining days only
    if the week is in progress)."""
    from tradecalc.teams import to_nba
    from tradecalc.trade.lineup import slot_list

    cfg = state.cfg
    days = [d for d in week.days() if d >= state.today]
    games = [(g["date"], to_nba(g["home"]), to_nba(g["away"])) for g in state.league.pro_games if g["date"] in set(days)]
    rosters, elig, names, teams_of = {}, {}, {}, {}
    key_of = {i: norm_name(state.players[i].name) for t in (team_a, team_b) for i in state.rosters[t]}
    for t in (team_a, team_b):
        keys = []
        for i in state.rosters[t]:
            k = key_of[i]
            if k not in world.players.index:
                continue
            ps = state.players[i]
            keys.append(k)
            elig[k] = tuple(ps.positions) or ("SF", "PF")
            names[k] = ps.name
            teams_of[k] = ps.pro_team
        rosters[state.team_name(t)] = keys
    # make sure every rostered player is simulated even if outside his team's top-13 rotation
    for k in elig:
        t = world.players.loc[k, "team"]
        if k not in world.rotation.get(t, []):
            world.rotation.setdefault(t, []).append(k)
    involved = {world.players.loc[k, "team"] for k in elig}              # only games with rostered players
    games = [g for g in games if g[1] in involved or g[2] in involved]
    rho = float(cfg.get("engine", {}).get("absence_rho", 0.0))       # absences persist within the week
    sims = simulate_games(world, games, live_avail(world, state, coaches_now), n=n, seed=seed, interest=set(elig),
                          rho=rho)
    res = fantasy_week(sims, rosters, days, slot_list(cfg), elig, cfg["roster"]["slot_eligibility"], n,
                       cfg["league"]["tie_value"], names, teams_of, spots=roster_shares(state, days))
    # Days already played this week: add each team's actual points, then re-score the matchup.
    for t in (team_a, team_b):
        lab = state.team_name(t)
        res.banked[lab] = state.banked(t, week)[0]
        res.totals[lab] = res.totals[lab] + res.banked[lab]
    la, lb = state.team_name(team_a), state.team_name(team_b)
    res.p_win = float((res.totals[la] > res.totals[lb]).mean())
    res.p_tie = float((res.totals[la] == res.totals[lb]).mean())
    res.days = days
    return res, sims


def role_of(exp_min: float, depth) -> str:
    """Starter: first on the depth chart or 28+ projected minutes; Rotation: 18+; else Bench."""
    if (depth == depth and depth == 1) or exp_min >= 28:
        return "Starter"
    return "Rotation" if exp_min >= 18 else "Bench"


def minutes_projection(world: World) -> pd.DataFrame:
    """Per player (key = normalized name): projected minutes, fantasy points per game implied by
    those minutes and his per-minute production, and his role. `fppg_healthy` is the same at the
    minutes he plays when healthy (an injured player sits at the bottom of today's depth chart)."""
    from tradecalc.sim.project import expected_box, fantasy

    cal = world.params.get("rate_calibration", 1.0)
    rows = []
    for k, r in world.players.iterrows():
        rates = {s: r[s] for s in STATS}
        mult = cal * float(r.get("scale", 1.0) or 1.0)
        fp = fantasy(expected_box(float(r["exp_min"]), rates), world.scoring) * mult
        healthy = r.get("healthy_min")
        healthy = float(r["exp_min"]) if healthy is None or healthy != healthy else float(healthy)
        fp_healthy = fantasy(expected_box(healthy, rates), world.scoring) * mult
        depth = r.get("depth")
        rows.append({"key": k, "minutes": float(r["exp_min"]), "fppg_min": fp, "healthy_min": healthy,
                     "fppg_healthy": fp_healthy, "depth": depth, "role": role_of(float(r["exp_min"]), depth)})
    return pd.DataFrame(rows).set_index("key")


# --- season layer: luck that persists across weeks (season forecasts) ------------------------

SEASON_LAYER = {
    # measured on 2023-24 .. 2025-26 box scores (rotation players): ~18% of games lost to
    # absences of 5+ games, ~1.2 such absences a season, mean length ~12 games (~3.5 weeks)
    "long_share": 0.175,
    "spell_weeks": 3.5,
    # season-long form: lognormal sd, shrinking with games already played (fitted in
    # sim/forecast_test.py on 2024-25 mock leagues; 0.30 before the audit fixed the preseason
    # backtest world, whose missing injured players had needed the extra spread)
    "talent_sd": 0.20,
    "talent_k": 20,
}


class SeasonLayer:
    """Per simulated season: a form multiplier per player and a weekly in/out state from a
    two-state injury process (healthy <-> long absence)."""

    def __init__(self, keys: list[str], n_weeks: int, n: int, rng, games_played: dict | None = None,
                 cfg: dict | None = None):
        c = dict(SEASON_LAYER, **(cfg or {}))
        self.idx = {k: i for i, k in enumerate(keys)}
        K = len(keys)
        gp = np.array([(games_played or {}).get(k, 0) for k in keys], dtype=float)
        sd = c["talent_sd"] * np.sqrt(c["talent_k"] / (c["talent_k"] + gp))
        self.talent = np.exp(rng.normal(0, 1, (n, K)) * sd[None, :] - sd[None, :] ** 2 / 2)
        pi, L = c["long_share"], c["spell_weeks"]
        stay = 1 - 1 / L
        start = pi * (1 - stay) / (1 - pi)
        self.on = np.ones((n, n_weeks, K), dtype=bool)
        out = rng.random((n, K)) < pi * 0          # everyone starts healthy (known injuries are in availability)
        for w in range(n_weeks):
            u = rng.random((n, K))
            out = np.where(out, u < stay, u < start)
            self.on[:, w, :] = ~out
        self.short_scale = 1 / (1 - pi)          # per-game availability outside long absences

    def apply(self, sims: "GameSims", week_index: int):
        """Scale a week's simulated fantasy points by form and remove games inside absences."""
        for (k, d), fp in sims.fp.items():
            i = self.idx.get(k)
            if i is None:
                continue
            on = self.on[:, week_index, i]
            sims.fp[(k, d)] = fp * self.talent[:, i] * on
            sims.played[(k, d)] = sims.played[(k, d)] & on


# --- ESPN preseason anchor (added by the model audit) ---------------------------------------

def anchor_scale(fp_engine: float, fp_espn: float | None, games: int, anchor: dict | None) -> float:
    """Multiplier on a player's counting stats so his fantasy points per game move toward ESPN's
    preseason projection: target = (1 - w) * engine + w * ESPN, w = weight * G / (G + games).
    The audit found the engine's own preseason view (last season + minutes) ordered teams worse
    than ESPN's projections; the anchor fades as this season's games come in."""
    if not anchor or fp_espn is None or fp_espn != fp_espn or fp_engine <= 1:
        return 1.0
    w = anchor["weight"] * anchor["games"] / (anchor["games"] + games)
    return float(np.clip(((1 - w) * fp_engine + w * fp_espn) / fp_engine, 0.6, 1.6))


def apply_anchor(P: pd.DataFrame, proj_fp: dict, games: dict, scoring: dict, params: dict) -> pd.DataFrame:
    """Add a 'scale' column (see anchor_scale) to a World's player table."""
    from tradecalc.config import load_config
    from tradecalc.sim.project import expected_box, fantasy

    anchor = params.get("espn_anchor") or load_config()["model"].get("espn_anchor")
    if not anchor or not anchor.get("weight"):
        return P.assign(scale=1.0)
    cal = params.get("rate_calibration", 1.0)
    scales = []
    for k, r in P.iterrows():
        fp = fantasy(expected_box(float(r["exp_min"]), {s: r[s] for s in STATS}), scoring) * cal
        scales.append(anchor_scale(fp, proj_fp.get(k), int(games.get(k, 0)), anchor))
    P = P.copy()
    P["scale"] = scales
    return P
