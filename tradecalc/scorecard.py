"""One team's season against the model: each week's frozen projection next to what happened, and where
the difference came from (tracking/<season>/*.csv, written every morning by `tradecalc track`).

A player's gap splits exactly into two parts:
  games    his projected points per game x (games he played - games he was expected to play)
           (an injury, a rest day, or a player listed out who played anyway)
  scoring  (his points per game - his projection per game) x games he played
           (a hot or cold week)
A team's gap also includes what the player lines can't see: games that didn't count (bench), and
players picked up or dropped during the week.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def latest_names(m: pd.DataFrame) -> dict[int, str]:
    """team id -> the team's most recent name (teams get renamed during a season)."""
    if m.empty:
        return {}
    last = m.sort_values("as_of").groupby("team_id")["team"].last()
    return {int(k): v for k, v in last.items()}


def _pre(m: pd.DataFrame) -> pd.DataFrame:
    return m[m.kind == "pre-week"] if "kind" in m else m


def team_weeks(t: dict, team_id: int) -> pd.DataFrame:
    """One row per week the team has a pre-week prediction: projection, range, win chance, opponent and
    (once the week is over) the result, the gap and whether it was an upset."""
    m = t["matchups"]
    if m.empty:
        return pd.DataFrame()
    pre = _pre(m)
    names = latest_names(m)
    mine = pre[pre.team_id == team_id].sort_values("week").copy()
    if mine.empty:
        return pd.DataFrame()
    opp = pre[["week", "team_id", "proj_points", "proj_sd"]].rename(
        columns={"team_id": "opp_id", "proj_points": "opp_proj", "proj_sd": "opp_sd"})
    mine = mine.merge(opp, on=["week", "opp_id"], how="left")
    mine["opp"] = mine.opp_id.map(names).fillna(mine.get("opp"))
    has = mine["won"].notna() if "won" in mine else pd.Series(False, index=mine.index)
    mine["graded"] = has
    mine["diff"] = np.where(has, mine.get("actual_points", np.nan) - mine.proj_points, np.nan)
    mine["z"] = mine["diff"] / mine.proj_sd.where(mine.proj_sd > 0)
    mine["result"] = np.select([~has, mine.get("won", 0) == 1, mine.get("won", 0) == 0.5], ["", "W", "T"], "L")
    fav = mine.win_prob > 0.5
    mine["upset"] = has & (((mine.result == "W") & (mine.win_prob < 0.5)) | ((mine.result == "L") & fav))
    cols = ["week", "week_start", "week_end", "opp_id", "opp", "proj_points", "proj_sd", "win_prob", "opp_proj",
            "actual_points", "opp_actual_points", "won", "result", "graded", "diff", "z", "upset", "model"]
    return mine[[c for c in cols if c in mine]].reset_index(drop=True)


def week_players(t: dict, team_id: int, week: int) -> pd.DataFrame:
    """The team's players that week (the roster the morning the week started): projection, what he did,
    and his gap split into games and scoring."""
    p = t["players"]
    if p.empty:
        return pd.DataFrame()
    q = p[(p.team_id == team_id) & (p.week == week)].copy()
    if q.empty:
        return q
    graded = "games_played" in q and q.games_played.notna().any()
    if not graded:
        for c in ("games_played", "actual_points", "actual_fppg"):
            q[c] = np.nan
    g = q.games_played.fillna(0)
    q["diff"] = q.actual_points - q.proj_points
    q["from_games"] = q.proj_fppg * (g - q.proj_games)
    q["from_scoring"] = np.where(g > 0, (q.actual_fppg - q.proj_fppg) * g, 0.0)
    q["why"] = [why(r) for r in q.itertuples()]
    return q.sort_values("diff", ascending=False, key=lambda s: s.fillna(0)).reset_index(drop=True)


def why(r) -> str:
    """A few words on a player's week, e.g. 'played 2 games while listed out', '44.0 a game (22.2 projected)'."""
    if pd.isna(getattr(r, "games_played", np.nan)):
        return ""
    g, exp = int(r.games_played), float(r.proj_games)
    parts = []
    status = str(getattr(r, "status", "") or "").upper()
    if status in ("OUT", "INJURY_RESERVE", "SUSPENSION") and g > 0:
        parts.append(f"played {g} game{'s' if g != 1 else ''} while listed out")
    elif g == 0 and exp >= 0.5:
        parts.append("didn't play")
    elif exp - g >= 0.75:
        parts.append(f"played {g} of about {exp:.0f} expected games")
    elif g - exp >= 0.75:
        parts.append(f"played {g} games, about {exp:.0f} expected")
    if g > 0 and pd.notna(r.actual_fppg) and pd.notna(r.proj_fppg):
        d = float(r.actual_fppg) - float(r.proj_fppg)
        if abs(d) >= max(4.0, 0.15 * float(r.proj_fppg)):
            parts.append(f"{r.actual_fppg:.1f} a game ({r.proj_fppg:.1f} projected)")
    return "; ".join(parts)


def week_story(week_row: pd.Series, players: pd.DataFrame) -> dict:
    """The team's gap that week, split: games, scoring, and lineup & roster moves (the rest)."""
    total = float(week_row["diff"]) if pd.notna(week_row.get("diff")) else np.nan
    if players.empty or pd.isna(total):
        return {"total": total, "games": np.nan, "scoring": np.nan, "lineup": np.nan}
    games, scoring = float(players.from_games.sum()), float(players.from_scoring.sum())
    return {"total": total, "games": games, "scoring": scoring, "lineup": total - games - scoring}


def outliers(players: pd.DataFrame, n: int = 3) -> tuple[pd.DataFrame, pd.DataFrame]:
    """(biggest positive gaps, biggest negative gaps), at most n each, only gaps of 10+ points."""
    q = players[players["diff"].notna()]
    up = q[q["diff"] >= 10].nlargest(n, "diff")
    down = q[q["diff"] <= -10].nsmallest(n, "diff")
    return up, down


def season_players(t: dict, team_id: int) -> pd.DataFrame:
    """Player x week gaps for the team over the graded weeks, long format: week, player, diff, ..."""
    p = t["players"]
    if p.empty or "games_played" not in p:
        return pd.DataFrame()
    q = p[(p.team_id == team_id) & p.games_played.notna()].copy()
    if q.empty:
        return q
    q["diff"] = q.actual_points - q.proj_points
    q["from_games"] = q.proj_fppg * (q.games_played - q.proj_games)
    q["from_scoring"] = np.where(q.games_played > 0, (q.actual_fppg - q.proj_fppg) * q.games_played, 0.0)
    return q[["week", "player", "pro_team", "proj_points", "actual_points", "diff", "from_games", "from_scoring",
              "proj_games", "games_played"]].reset_index(drop=True)


def season_summary(weeks: pd.DataFrame) -> dict:
    """Headline numbers over the graded weeks."""
    g = weeks[weeks.graded] if len(weeks) else weeks
    if g.empty:
        return {"weeks": 0}
    w, l_, ti = int((g.result == "W").sum()), int((g.result == "L").sum()), int((g.result == "T").sum())
    ew = int((g.win_prob > 0.5).sum())
    el = int((g.win_prob < 0.5).sum())
    best, worst = g.loc[g["diff"].idxmax()], g.loc[g["diff"].idxmin()]
    return {"weeks": len(g), "record": f"{w}-{l_}" + (f"-{ti}" if ti else ""), "wins": w + 0.5 * ti,
            "exp_record": f"{ew}-{el}", "exp_wins": ew + 0.5 * int((g.win_prob == 0.5).sum()),
            "chance_wins": float(g.win_prob.sum()), "proj": float(g.proj_points.sum()),
            "actual": float(g.actual_points.sum()), "diff": float(g["diff"].sum()),
            "beat": int((g["diff"] > 0).sum()), "upsets_for": int((g.upset & (g.result == "W")).sum()),
            "upsets_against": int((g.upset & (g.result == "L")).sum()),
            "best": (int(best.week), float(best["diff"])), "worst": (int(worst.week), float(worst["diff"]))}


def league_table(t: dict) -> pd.DataFrame:
    """Every team over the graded weeks: points above projection (total and per week), wins vs the record it
    was projected to have."""
    m = t["matchups"]
    if m.empty or "won" not in m:
        return pd.DataFrame()
    pre = _pre(m)
    g = pre[pre.won.notna()]
    if g.empty:
        return pd.DataFrame()
    names = latest_names(m)
    out = g.groupby("team_id").agg(weeks=("week", "nunique"), proj=("proj_points", "sum"),
                                   actual=("actual_points", "sum"), wins=("won", "sum"),
                                   chance_wins=("win_prob", "sum")).reset_index()
    out["team"] = out.team_id.map(names)
    out["diff"] = out.actual - out.proj
    out["diff_per_week"] = out["diff"] / out.weeks
    out["wins_vs_chance"] = out.wins - out.chance_wins
    return out.sort_values("diff", ascending=False).reset_index(drop=True)


def in_week_path(t: dict, team_id: int, week: int) -> pd.DataFrame:
    """The team's win chance as the week went: the pre-week prediction, then each morning's update."""
    m = t["matchups"]
    if m.empty:
        return pd.DataFrame()
    q = m[(m.team_id == team_id) & (m.week == week)].sort_values("as_of")
    return q[["as_of", "kind", "win_prob", "banked_points", "proj_points"]].reset_index(drop=True)
