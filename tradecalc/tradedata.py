"""What the phone app's trade calculator works from: the season model's own numbers for every player who matters.

`tradecalc discord` writes discord-bot/data/trade.json next to the snapshot every morning. It holds each player's
chance to play and projected points in every game left (all rosters, plus the best free agents, who fill open spots),
the rosters, and the model's settings. mobile/trade.js does the rest in the phone, with the model's own math:
who starts each night (trade/lineup.py), a week's points and win chance (trade/matchup.py), and who has to be
dropped or added (trade/evaluate.py). tests/test_trade_calc.py holds the two to the same results.

Days are counted from `today` (0), the first day the numbers cover."""
from __future__ import annotations

import json
from pathlib import Path

VERSION = 1
FREE_AGENTS = 150           # the best ones left; a player picked up since the morning is nearly always among them
A_SCALE, M_SCALE = 1000, 10  # chances to play in thousandths, points in tenths: whole numbers keep the file small


def _player(p, state) -> dict:
    games = state.team_game_index.get(p.pro_team, {})
    row = {"n": p.name, "t": p.pro_team, "pos": list(p.positions), "mu": round(p.mu, 2), "sd": round(p.sigma, 2),
           "gp": int(p.n or 0), "ros": round(p.ros_value, 1),
           "a": [round(A_SCALE * p.avail.for_game(j, d)) for d, j in games.items()],
           "m": [round(M_SCALE * p.mu_on(d)) for d in games]}
    if state.ir_eligible(p.espn_id):                     # listed as out: what coming back does to a full roster
        av, day = p.avail, lambda d: (d - state.today).days
        row["out"] = ({"season": 1} if av.out_for_season else
                      {"from": day(av.back_from), "by": day(av.back_by), "rtp": round(av.rtp, 3)} if av.back_by is not None else
                      {"games": int(av.out_games)})
    return row


def trade_data(state, as_of: str = "", n_free: int = FREE_AGENTS) -> dict | None:
    """The file's contents, or None for a league whose lineups the phone's math doesn't cover (weekly lineups,
    a cap on games, no fill-ins from the bench)."""
    cfg = state.cfg
    line, m, ros = cfg["lineup"], cfg["model"], cfg["roster"]
    if line["lock"] == "weekly" or line.get("fill_in") is None or line.get("weekly_games_cap") is not None:
        return None
    week = state.cal.week_of(state.today)
    owned = {i for r in state.rosters.values() for i in r}
    free = sorted((p for p in state.free_agents() if p.espn_id not in owned and p.ros_value > 0),
                  key=lambda p: -p.ros_value)[:n_free]
    ids = sorted(owned | {p.espn_id for p in free})
    return {
        "version": VERSION, "as_of": as_of, "season": cfg["league"].get("nba_season", ""), "today": state.today.isoformat(),
        "scale": {"a": A_SCALE, "m": M_SCALE},
        "model": {"k": m["k"], "tau": m.get("proj_uncertainty", 0.0), "rho": m.get("absence_cluster", 0.0),
                  "shrink": m.get("matchup_shrink", 1.0), "psi": float(line["fill_in"])},
        "slots": [[s, n, list(ros["slot_eligibility"][s])] for s, n in ros["slots"].items() if n],
        "active": state.active_size, "ir": ros["ir"],
        "accept": cfg["trade"]["verdict_accept"], "decline": cfg["trade"]["verdict_decline"],
        "teams": {str(t): {"ids": list(r), "ir": sorted(state.ir.get(t, ()))} for t, r in sorted(state.rosters.items())},
        "bank": {str(t): round(float(state.banked(t, week)[0]), 1) for t in sorted(state.rosters)} if week else {},
        "days": {t: [(d - state.today).days for d in g] for t, g in sorted(state.team_game_index.items())},
        "players": {str(i): _player(state.players[i], state) for i in ids},
    }


def save(data: dict | None, path: Path) -> Path | None:
    """Write the file; without data, take an old one away (the phone falls back to season averages)."""
    if data is None:
        path.unlink(missing_ok=True)
        return None
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return path
