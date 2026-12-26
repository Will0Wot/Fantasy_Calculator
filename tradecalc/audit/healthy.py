"""How often do healthy players really play? Fits and checks the numbers in model/availability.py:
`healthy_factor` (a healthy player's next games are safer than his season rate) and `final_days` (teams rest
healthy players in the season's last days). Run `tradecalc healthy-fit` once a season's reports are in.

The data: every day of a past season, the 170 best players the model knew about (a 12-team league's
rosters) who weren't on the NBA's official report that afternoon and hadn't missed more than two games in
a row, and whether each of them played in each of his team's later games. That afternoon's report stands
in for ESPN's list, which past seasons don't have. In October to December 2026, players ESPN listed as
active played their next game 97.3% of the time; those not on the afternoon report, 97.6% (weeks 2-9 of
past seasons). The evening before's report is too old: 95.0%.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date

import numpy as np
import pandas as pd

from tradecalc.audit.hist_state import _team_dates, player_table, season_ctx
from tradecalc.ingest import injury_reports as IR
from tradecalc.model import availability as A
from tradecalc.model.names import norm_name

SEASONS = ("2022-23", "2023-24", "2024-25", "2025-26")
TOP, MAX_STREAK, AHEAD = 170, 2, 45
NOW = (A.HEALTHY_NEXT, A.HEALTHY_GAP, A.HEALTHY_DECAY, A.FINAL_DAY, A.DAYS_BEFORE)
FIRST_VERSION = (0.37, 0.63 * 0.65, 0.65, 0.0, 0.0)      # until December 2026
WINDOWS = {"this week": (0, 6), "next week": (7, 13), "4-8 weeks out": (28, 60)}


def afternoon_reports(season: str, logs: pd.DataFrame, seed_dir) -> dict:
    """{team: {report day: {game day: {player on the report}}}} from the official 5 PM reports."""
    rep = IR.attach_played(IR.load(season, seed_dir), logs)
    rep = rep[rep.team_abbr.notna() & rep.game_date.map(lambda x: isinstance(x, str))]
    names = {IR.box_score_key(n): norm_name(n) for n in logs.player_name.unique()}
    out: dict = defaultdict(lambda: defaultdict(lambda: defaultdict(set)))
    for team, day, game, key in zip(rep.team_abbr, rep.report_date, rep.game_date, rep.box_key):
        out[team][date.fromisoformat(day)][date.fromisoformat(game[:10])].add(names.get(key))
    return out


def on_report(reports: dict, team: str, day: date) -> set:
    """The players on the team's newest report by the afternoon of `day`. A game already played is
    left out when the same report covers one still to come."""
    days = [r for r in reports.get(team, {}) if r <= day]
    if not days:
        return set()
    games = reports[team][max(days)]
    ahead = [g for g in games if g >= day]
    return set().union(*(games[g] for g in (ahead or games)))


def healthy_days(H, client, cfg, season: str, seed_dir) -> pd.DataFrame:
    """One row per healthy player, day and later team game: `miss` (he sat), `base` (his season rate that
    day), `j` (games from now), `ahead` (days from now), `left` (days from that game to the season's last)."""
    ctx = season_ctx(H, client, season)
    reports = afternoon_reports(season, H.logs[H.logs.season == season], seed_dir)
    played = set(zip(ctx.logs.key, ctx.logs.d))
    dates = _team_dates(ctx)
    ordinal = {t: np.array([d.toordinal() for d in ds]) for t, ds in dates.items()}
    sat: dict = {}
    parts, meta = [], []
    for number, week in enumerate(ctx.weeks, start=1):
        for day in week.days():
            out = {t: on_report(reports, t, day) for t in dates}
            for r in player_table(ctx, cfg, day, {}).nlargest(TOP, "mu").itertuples():
                if r.n == 0 or r.streak > MAX_STREAK or r.key in out[r.team]:
                    continue
                if (r.key, r.team) not in sat:
                    sat[r.key, r.team] = np.array([(r.key, d) not in played for d in dates[r.team]])
                i = np.searchsorted(ordinal[r.team], day.toordinal())
                games = ordinal[r.team][i:i + AHEAD]
                if len(games):
                    parts.append((sat[r.key, r.team][i:i + AHEAD], games, np.arange(len(games))))
                    meta.append((number, day.weekday(), day.toordinal(), r.base, len(games)))
    size = [m[4] for m in meta]
    d = pd.DataFrame({"season": season, "miss": np.concatenate([p[0] for p in parts]).astype(float),
                      "game": np.concatenate([p[1] for p in parts]), "j": np.concatenate([p[2] for p in parts])})
    for i, name in enumerate(("week", "weekday", "day", "base")):
        d[name] = np.repeat([m[i] for m in meta], size)
    d["ahead"] = d.game - d.day
    d["left"] = max(ctx.games_by_day).toordinal() - d.game
    return d


def chance(d: pd.DataFrame, p) -> np.ndarray:
    """P(plays) as model/availability.py computes it, for any five numbers (same order as NOW)."""
    j, left = d.j.to_numpy(float), d.left.to_numpy()
    lost = np.where(left == 0, p[3], np.where(left <= A.N_BEFORE, p[4], 0.0))
    factor = np.where(j == 0, p[0], 1 - p[1] * p[2] ** np.maximum(j - 1, 0))
    return 1 - (1 - d.base.to_numpy(float) * (1 - lost)) * factor


def fit(d: pd.DataFrame) -> np.ndarray:
    """The five numbers that make the next two weeks' games in `d` likeliest."""
    from scipy.optimize import minimize

    g = d[d.ahead <= 13]
    g = g.assign(l=g.left.clip(upper=A.N_BEFORE + 1), b=(g.base * 25).round()).groupby(["j", "l", "b"], as_index=False)
    g = g.agg(n=("miss", "size"), miss=("miss", "sum"), base=("base", "mean"), left=("left", "min"))

    def loss(p):
        q = np.clip(1 - chance(g, p), 1e-4, 1 - 1e-4)
        return -(g.miss * np.log(q) + (g.n - g.miss) * np.log(1 - q)).sum() / g.n.sum()

    return minimize(loss, NOW, method="Nelder-Mead", options={"maxiter": 4000, "xatol": 5e-4, "fatol": 1e-9}).x


def check(d: pd.DataFrame) -> pd.DataFrame:
    """Seen from each Monday from week 2: how far off the chances are (squared error x 1000), and played
    minus predicted in points, for the numbers in the app, the first version's, and numbers fitted on
    earlier seasons only. Far-off games stay too high on purpose: players lost for months are mostly
    replaced by their managers, so counting them out would make teams' totals too low (docs/model_audit.md)."""
    monday = d[(d.weekday == 0) & (d.week >= 2)]
    rows = []
    for season in sorted(d.season.unique()):
        earlier = d[d.season < season]
        q = monday[monday.season == season]
        for label, p in (("first version", FIRST_VERSION), ("in the app", NOW),
                         ("fitted on earlier seasons", fit(earlier) if len(earlier) else None)):
            if p is None:
                continue
            row = {"season": season, "numbers": label}
            for name, (lo, hi) in WINDOWS.items():
                x = q[q.ahead.between(lo, hi)]
                gap = 1 - x.miss - chance(x, p)
                row |= {f"{name}: error": (gap ** 2).mean() * 1000, f"{name}: gap": gap.mean() * 100}
            rows.append(row)
    return pd.DataFrame(rows)


def one_season(season: str) -> pd.DataFrame:
    """healthy_days for one season with its own database connection, so seasons can run side by side."""
    from tradecalc.audit.data import audit_history
    from tradecalc.cli import _client, _ctx

    cfg, conn = _ctx()
    client = _client(cfg, conn)
    return healthy_days(audit_history(conn, cfg, client), client, cfg, season, cfg.path("data/seed"))
