"""Weekly recaps for the phone app: every team's best players in each finished week, and the trades.

Both come from ESPN's box score of each day (one request a day for the whole league: who was on which team, in
which slot, and the points of everyone who played):
  - a player's points for a team are what he scored for it from an active slot (bench and IR don't count), so a
    team's players add up to its score, and a player who changes teams mid-week counts for whoever had him
    that day
  - a trade is players changing teams overnight with no free-agent or waiver pickup to explain it (ESPN's
    transactions for the week before); everything two teams swap on the same day is one trade
Days more than FINAL_AFTER days old are final (stat corrections are in by then): what the recaps need from them is
kept in the cache for good, so the daily job fetches only the latest days, and a lost cache costs one request per
day of the season.

Two tables in tracking/<season>/ (CSV, committed by the daily job with the tracker's):
  player_weeks.csv  each player who scored for a team in a finished week: games, points and counting stats
  trades.csv        each player traded: the trade, its week and date (his first day with his new team), the team
                    that got him and the team he left
"""
from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

from tradecalc.db import cache_get, cache_put
from tradecalc.playbyplay import line_of, parse_day, sp_of
from tradecalc.tracking import season_dir

FINAL_AFTER = 2             # days: older days' box scores no longer change
PICKUP_WINDOW = (7, 1)      # a pickup from 7 days before to 1 day after a move explains it (waivers clear on Sundays)
KEEP = {"PTS": "pts", "REB": "reb", "AST": "ast", "STL": "stl", "BLK": "blk", "3PM": "tpm"}
TOP = 5                     # players per team and week in the app
WEEK_COLS = ["week", "team_id", "espn_id", "player", "pro_team", "games", "points", *KEEP.values()]
TRADE_COLS = ["trade", "week", "date", "team_id", "from_team", "espn_id", "player", "pro_team"]


# ------------------------------------------------------------------------------------------ ESPN
def reduce_day(raw: dict, sp: int) -> dict:
    """What the recaps keep of a day's box score (string keys, as JSON keeps them): each team's roster, the games
    that counted ([player, points, {stat: n}]) and everyone's name and NBA team id."""
    boxes, _ = parse_day(raw, sp)
    rosters: dict[str, list[int]] = {}
    names: dict[str, list] = {}
    for m in raw.get("schedule") or []:
        for side in ("home", "away"):
            t = m.get(side)
            if not t:
                continue
            ids = []
            for e in (t.get("rosterForCurrentScoringPeriod") or {}).get("entries") or []:
                pl = (e.get("playerPoolEntry") or {}).get("player") or {}
                pid = int(pl.get("id") or e.get("playerId") or 0)
                if pid:
                    ids.append(pid)
                    names[str(pid)] = [pl.get("fullName") or "?", int(pl.get("proTeamId") or 0)]
            rosters[str(int(t["teamId"]))] = ids
    games = {str(t): [[b.pid, round(b.fp, 2), {k: b.stats[k] for k in KEEP if b.stats.get(k)}] for b in bs]
             for t, bs in boxes.items()}
    return {"rosters": rosters, "games": games, "names": names}


def pickups(raw: dict) -> list[list[int]]:
    """The free-agent and waiver pickups in a day's transactions: [[player, team], ...]."""
    out = []
    for t in raw.get("transactions") or []:
        if t.get("type") in ("FREEAGENT", "WAIVER") and t.get("status") == "EXECUTED":
            for i in t.get("items") or []:
                if i.get("type") == "ADD" and i.get("toTeamId"):
                    out.append([int(i["playerId"]), int(i["toTeamId"])])
    return out


def _cached(client, key: str, final: bool, fetch) -> dict:
    """A day's data from the cache: forever once the day is final, else for the client's usual time."""
    hit = cache_get(client.conn, key, None if final else client.ttl_s)
    if hit is not None and (hit.get("final") or not final):
        return hit
    data = {**fetch(), "final": final}
    cache_put(client.conn, key, data)
    return data


def fetch_day(client, week: int, sp: int, final: bool) -> dict:
    from tradecalc.ingest.league import BASE

    url = f"{BASE.format(season=client.season)}/segments/0/leagues/{client.league_id}"
    return _cached(client, f"recap-day:{client.league_id}:{client.season}:{sp}", final, lambda: reduce_day(
        client._get(url, params=[("view", "mMatchupScore"), ("view", "mScoreboard"), ("scoringPeriodId", sp)],
                    fantasy_filter={"schedule": {"filterMatchupPeriodIds": {"value": [week]}}}, force=True,
                    store=False), sp))


def fetch_pickups(client, sp: int, final: bool) -> list[list[int]]:
    from tradecalc.ingest.league import BASE

    url = f"{BASE.format(season=client.season)}/segments/0/leagues/{client.league_id}"
    return _cached(client, f"recap-adds:{client.league_id}:{client.season}:{sp}", final, lambda: {"adds": pickups(
        client._get(url, params=[("view", "mTransactions2"), ("scoringPeriodId", sp)], force=True, store=False))}
    )["adds"]


# ------------------------------------------------------------------------------------------ the tables
def player_weeks(days: dict[int, dict], week_of: dict[int, int], done: set[int], pro: dict[int, str]) -> pd.DataFrame:
    """Each player's games, points and stats for each team in each finished week, from the days' box scores."""
    acc: dict[tuple[int, int, int], dict] = {}
    names: dict[int, list] = {}
    for sp in sorted(days):
        day = days[sp]
        names.update({int(k): v for k, v in day.get("names", {}).items()})
        w = week_of.get(sp)
        if w not in done:
            continue
        for t, games in day.get("games", {}).items():
            for pid, fp, st in games:
                a = acc.setdefault((w, int(t), int(pid)), {"games": 0, "points": 0.0, **{k: 0.0 for k in KEEP}})
                a["games"] += 1
                a["points"] += float(fp)
                for k, v in st.items():
                    if k in KEEP:
                        a[k] += float(v)
    rows = []
    for (w, t, pid), a in acc.items():
        nm, pro_id = names.get(pid, ["?", 0])
        rows.append({"week": w, "team_id": t, "espn_id": pid, "player": nm, "pro_team": pro.get(int(pro_id), ""),
                     "games": a["games"], "points": round(a["points"], 1),
                     **{col: int(round(a[k])) for k, col in KEEP.items()}})
    df = pd.DataFrame(rows, columns=WEEK_COLS)
    return df.sort_values(["week", "team_id", "points", "player"], ascending=[True, True, False, True],
                          ignore_index=True)


def find_trades(days: dict[int, dict], adds: dict[int, list], week_of: dict[int, int], first_day: date,
                pro: dict[int, str]) -> pd.DataFrame:
    """Every player traded: on one team one day and on another the next, with no pickup by the new team around
    then. A day ESPN sent no rosters for is skipped (the next day is compared with the one before it)."""
    picked: dict[tuple[int, int], list[int]] = {}
    for sp, lst in adds.items():
        for pid, team in lst:
            picked.setdefault((int(pid), int(team)), []).append(int(sp))
    back, ahead = PICKUP_WINDOW
    moves = []
    prev: dict[int, int] | None = None
    for sp in sorted(days):
        day = days[sp]
        owner = {int(pid): int(t) for t, ids in day.get("rosters", {}).items() for pid in ids}
        if not owner:
            continue
        if prev is not None:
            for pid, team in owner.items():
                old = prev.get(pid)
                if old is None or old == team:
                    continue
                if any(sp - back <= s <= sp + ahead for s in picked.get((pid, team), [])):
                    continue
                nm, pro_id = day.get("names", {}).get(str(pid), ["?", 0])
                moves.append((sp, team, old, pid, nm, pro.get(int(pro_id), "")))
        prev = owner
    rows = []
    for sp, team, old, pid, nm, abbr in moves:
        d = first_day + timedelta(sp - 1)
        a, b = sorted((team, old))
        rows.append({"trade": f"{d.isoformat()}-{a}-{b}", "week": week_of.get(sp), "date": d.isoformat(),
                     "team_id": team, "from_team": old, "espn_id": pid, "player": nm, "pro_team": abbr})
    df = pd.DataFrame(rows, columns=TRADE_COLS)
    return df.sort_values(["date", "trade", "team_id", "player"], ignore_index=True)


def calendar(state) -> tuple[dict[int, int], set[int], list[tuple[int, int, date]]]:
    """(week of each scoring period so far, the finished weeks, [(sp, week, date)] up to today)."""
    real = getattr(state, "real_today", None) or state.today
    first = state.cal.first_day
    week_of, todo = {}, []
    for w in state.cal.weeks:
        d = w.start
        while d <= w.end:
            sp = sp_of(d, first)
            week_of[sp] = w.number
            if d <= real:
                todo.append((sp, w.number, d))
            d += timedelta(1)
    done = {w.number for w in state.cal.weeks if w.end < real}
    return week_of, done, todo


def update(state, season: str, client, log=print) -> dict[str, pd.DataFrame]:
    """Fetch the days not seen yet, rebuild both tables and save them (the daily job runs this)."""
    real = getattr(state, "real_today", None) or state.today
    week_of, done, todo = calendar(state)
    days, adds = {}, {}
    for sp, week, d in todo:
        final = (real - d).days > FINAL_AFTER
        days[sp] = fetch_day(client, week, sp, final)
        adds[sp] = fetch_pickups(client, sp, final)
    pro = dict(getattr(state.league, "pro_teams", None) or {})
    tables = {"player_weeks": player_weeks(days, week_of, done, pro),
              "trades": find_trades(days, adds, week_of, state.cal.first_day, pro)}
    save(season, tables)
    n_trades = tables["trades"].trade.nunique() if len(tables["trades"]) else 0
    log(f"recaps: {len(days)} days, {len(done)} finished weeks, {len(tables['player_weeks'])} player weeks, "
        f"{n_trades} trades")
    return tables


def load(season: str) -> dict[str, pd.DataFrame]:
    d = season_dir(season)
    cols = {"player_weeks": WEEK_COLS, "trades": TRADE_COLS}
    return {k: pd.read_csv(d / f"{k}.csv") if (d / f"{k}.csv").exists() else pd.DataFrame(columns=cols[k])
            for k in cols}


def save(season: str, tables: dict[str, pd.DataFrame]) -> None:
    d = season_dir(season)
    d.mkdir(parents=True, exist_ok=True)
    for k, df in tables.items():
        df.to_csv(d / f"{k}.csv", index=False)


# ------------------------------------------------------------------------------------------ the app
def for_app(state, tables: dict[str, pd.DataFrame], coins: dict | None = None) -> tuple[dict, list]:
    """The snapshot's recaps and trades.
    recaps: {week: {team: {"opp", "pts", "opp_pts", "result" (W/L/T), "top": [[name, NBA team, games, points,
             stat line], ...], "coins", "trades": [trade ids]}}} for each finished week
    trades: [{"id", "week", "date", "teams": [a, b], "got": {team: [[name, NBA team], ...]}}], oldest first"""
    from tradecalc.trade.standings import result_of

    pw, tr = tables.get("player_weeks"), tables.get("trades")
    done = {w.number for w in state.cal.weeks if w.end < state.today}      # as the snapshot's results
    trades = []
    if tr is not None and len(tr):
        for tid, g in tr.groupby("trade", sort=False):
            teams = sorted({int(x) for x in g.team_id} | {int(x) for x in g.from_team})
            got = {str(t): [[r.player, r.pro_team if isinstance(r.pro_team, str) else ""]
                            for r in g[g.team_id == t].itertuples()] for t in teams}
            trades.append({"id": str(tid), "week": int(g.week.iloc[0]), "date": str(g.date.iloc[0]), "teams": teams,
                           "got": got})
        trades.sort(key=lambda x: (x["date"], x["id"]))
    by_week_team: dict[tuple[int, int], list[str]] = {}
    for x in trades:
        for t in x["teams"]:
            by_week_team.setdefault((x["week"], t), []).append(x["id"])
    top: dict[tuple[int, int], list] = {}
    if pw is not None and len(pw):
        for (w, t), g in pw.groupby(["week", "team_id"]):
            g = g.sort_values(["points", "player"], ascending=[False, True]).head(TOP)
            top[(int(w), int(t))] = [
                [r.player, r.pro_team if isinstance(r.pro_team, str) else "", int(r.games), round(float(r.points), 1),
                 line_of({k: float(getattr(r, col)) for k, col in KEEP.items()})] for r in g.itertuples()]
    coin_weeks = {}
    for t, c in (coins or {}).items():
        for w, n, _ in c.get("weeks", []):
            coin_weeks[(int(w), int(t))] = n
    recaps: dict[str, dict] = {}
    for m in getattr(state.league, "matchups", []):
        w = m["week"]
        if w not in done or m.get("away") is None:
            continue
        r = result_of(m)
        if r is None:
            continue
        for me, them, side in ((m["home"], m["away"], "HOME"), (m["away"], m["home"], "AWAY")):
            mine = float(m["home_total"] if side == "HOME" else m["away_total"])
            theirs = float(m["away_total"] if side == "HOME" else m["home_total"])
            recaps.setdefault(str(w), {})[str(me)] = {
                "opp": them, "pts": round(mine, 1), "opp_pts": round(theirs, 1),
                "result": "W" if r == side else "T" if r == "TIE" else "L",
                "top": top.get((w, me), []), "coins": coin_weeks.get((w, me)),
                "trades": by_week_team.get((w, me), [])}
    return recaps, trades
