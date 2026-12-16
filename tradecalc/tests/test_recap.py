"""Weekly recaps and trades for the phone app: from ESPN's day box scores to the snapshot's recaps."""
from datetime import date, timedelta
from types import SimpleNamespace

import pandas as pd
import pytest

from tradecalc import recap, tracking
from tradecalc.db import connect
from tradecalc.playbyplay import STATS
from tradecalc.tests.conftest import make_player, make_state

PRO = {1: "ATL", 2: "BOS", 3: "NO"}
FIRST = date(2026, 10, 26)


def entry(pid, name, slot, pro=1, fp=None, stats=None, sp=1, minutes=30):
    """A roster entry as ESPN sends it in a day's box score."""
    pl = {"id": pid, "fullName": name, "proTeamId": pro, "jersey": "7", "stats": []}
    if fp is not None:
        st = {"0": 0, "40": minutes}
        st.update({STATS[k]: v for k, v in (stats or {}).items()})
        pl["stats"].append({"scoringPeriodId": sp, "statSourceId": 0, "appliedTotal": fp, "stats": st})
    return {"playerId": pid, "lineupSlotId": slot, "playerPoolEntry": {"player": pl}}


def raw_day(sp, teams):
    """teams: {team: [entry, ...]}, paired off into matchups in order."""
    ids = list(teams)
    sched = []
    for a, b in zip(ids[::2], ids[1::2]):
        sched.append({"home": {"teamId": a, "rosterForCurrentScoringPeriod": {"entries": teams[a]}},
                      "away": {"teamId": b, "rosterForCurrentScoringPeriod": {"entries": teams[b]}}})
    return {"schedule": sched}


def day(rosters, games=None, names=None):
    """A day as the recaps keep it (string keys, as the cache's JSON does)."""
    return {"rosters": {str(t): ids for t, ids in rosters.items()},
            "games": {str(t): g for t, g in (games or {}).items()},
            "names": {str(p): v for p, v in (names or {}).items()}}


def test_reduce_day_keeps_rosters_and_only_the_games_that_counted():
    raw = raw_day(3, {
        1: [entry(11, "Starter", 0, fp=40.5, stats={"PTS": 30, "REB": 8, "3PM": 2}, sp=3),
            entry(12, "Benched", 12, fp=25.0, stats={"PTS": 20}, sp=3),          # bench points don't count
            entry(13, "Rested", 1, pro=2)],                                        # no game that day
        2: [entry(21, "Injured", 13, pro=3, fp=10.0, sp=3),                        # IR doesn't count either
            entry(22, "DNP", 2, pro=3, fp=0.0, sp=3, minutes=0)],                  # on the floor 0 minutes
    })
    d = recap.reduce_day(raw, 3)
    assert d["rosters"] == {"1": [11, 12, 13], "2": [21, 22]}
    assert d["games"] == {"1": [[11, 40.5, {"PTS": 30.0, "REB": 8.0, "3PM": 2.0}]], "2": []}
    assert d["names"]["13"] == ["Rested", 2] and d["names"]["21"] == ["Injured", 3]


def test_pickups_are_executed_free_agent_and_waiver_adds_only():
    raw = {"transactions": [
        {"type": "FREEAGENT", "status": "EXECUTED", "items": [{"type": "ADD", "playerId": 5, "toTeamId": 2},
                                                             {"type": "DROP", "playerId": 6, "fromTeamId": 2}]},
        {"type": "WAIVER", "status": "EXECUTED", "items": [{"type": "ADD", "playerId": 7, "toTeamId": 3}]},
        {"type": "WAIVER", "status": "FAILED_INVALIDPLAYERSOURCE", "items": [{"type": "ADD", "playerId": 8,
                                                                              "toTeamId": 3}]},
        {"type": "TRADE_ACCEPT", "status": "EXECUTED", "items": []},
    ]}
    assert recap.pickups(raw) == [[5, 2], [7, 3]]


def test_player_weeks_add_up_each_team_and_week_and_skip_weeks_not_over():
    names = {11: ["Ace", 1], 21: ["Bolt", 2]}
    days = {
        1: day({1: [11], 2: [21]}, {1: [[11, 30.0, {"PTS": 20, "REB": 5}]], 2: [[21, 12.5, {"AST": 6}]]}, names),
        2: day({1: [11], 2: [21]}, {1: [[11, 20.0, {"PTS": 15, "STL": 2}]]}, names),
        8: day({1: [11], 2: [21]}, {1: [[11, 99.0, {"PTS": 50}]]}, names),                # week 2: not over
    }
    week_of = {sp: 1 if sp <= 7 else 2 for sp in range(1, 15)}
    df = recap.player_weeks(days, week_of, {1}, PRO)
    assert list(df.columns) == recap.WEEK_COLS
    ace = df[df.espn_id == 11].iloc[0]
    assert (ace.week, ace.team_id, ace.player, ace.pro_team, ace.games, ace.points) == (1, 1, "Ace", "ATL", 2, 50.0)
    assert (ace.pts, ace.reb, ace.stl, ace.ast) == (35, 5, 2, 0)
    assert df[df.espn_id == 21].iloc[0].points == 12.5 and len(df) == 2


def test_a_player_who_changes_teams_mid_week_counts_for_whoever_had_him():
    days = {1: day({1: [11]}, {1: [[11, 30.0, {}]]}, {11: ["Ace", 1]}),
            2: day({2: [11]}, {2: [[11, 25.0, {}]]}, {11: ["Ace", 1]})}
    df = recap.player_weeks(days, {1: 1, 2: 1}, {1}, PRO)
    assert sorted(zip(df.team_id, df.points)) == [(1, 30.0), (2, 25.0)]


def test_trades_are_overnight_moves_without_a_pickup_and_one_trade_per_day_and_pair():
    names = {11: ["Ace", 1], 12: ["Bench", 1], 21: ["Bolt", 2], 22: ["Cog", 2], 31: ["Dart", 3], 40: ["Free", 3]}
    days = {
        1: day({1: [11, 12], 2: [21, 22], 3: [31]}, names=names),
        2: day({}, names=names),                                     # ESPN sent no rosters: skipped
        3: day({1: [21, 22], 2: [11, 12], 3: [31]}, names=names),    # 1 and 2 swap two for two
        4: day({1: [21, 22], 2: [11, 12], 3: [31, 40]}, names=names),  # 40 is a free agent pickup
        5: day({1: [21, 22, 40], 2: [11, 12], 3: [31]}, names=names),  # 40 goes 3 -> 1: no pickup by 1, a trade
        6: day({1: [21, 22], 2: [11, 12], 3: [31, 40]}, names=names),  # ... and back, picked up off waivers by 3
    }
    adds = {4: [[40, 3]], 6: [[40, 3]]}
    week_of = {sp: 1 for sp in range(1, 8)}
    df = recap.find_trades(days, adds, week_of, FIRST, PRO)
    assert list(df.columns) == recap.TRADE_COLS
    swap = df[df.trade == "2026-10-28-1-2"]                         # sp 3 is Oct 28
    assert sorted(zip(swap.player, swap.team_id, swap.from_team)) == [
        ("Ace", 2, 1), ("Bench", 2, 1), ("Bolt", 1, 2), ("Cog", 1, 2)]
    assert set(swap.date) == {"2026-10-28"} and set(swap.week) == {1}
    other = df[df.trade != "2026-10-28-1-2"]
    assert list(zip(other.trade, other.player, other.team_id)) == [("2026-10-30-1-3", "Free", 1)]


def test_a_pickup_a_few_days_before_the_move_still_explains_it():
    names = {40: ["Free", 3]}
    days = {1: day({1: [11], 3: [40]}, names=names), 2: day({1: [11, 40], 3: []}, names=names)}
    week = {1: 1, 2: 1}
    assert recap.find_trades(days, {}, week, FIRST, PRO).player.tolist() == ["Free"]   # nobody picked him up
    assert recap.find_trades(days, {1: [[40, 1]]}, week, FIRST, PRO).empty               # a waiver claim
    too_early = {sp: day({1: [11], 3: [40]}, names=names) for sp in range(1, 10)}
    too_early[10] = day({1: [11, 40], 3: []}, names=names)
    assert len(recap.find_trades(too_early, {1: [[40, 1]]}, {sp: 1 for sp in range(1, 11)}, FIRST, PRO)) == 1


def test_days_are_cached_for_good_once_final(tmp_path):
    conn = connect(tmp_path / "c.sqlite")
    client = SimpleNamespace(conn=conn, ttl_s=3600)
    calls = []

    def fetch():
        calls.append(1)
        return {"n": len(calls)}

    assert recap._cached(client, "k", False, fetch) == {"n": 1, "final": False}
    assert recap._cached(client, "k", False, fetch)["n"] == 1          # fresh enough: no new request
    assert recap._cached(client, "k", True, fetch) == {"n": 2, "final": True}   # final now: fetched once more
    client.ttl_s = 0
    assert recap._cached(client, "k", True, fetch)["n"] == 2           # and kept however old it gets
    assert len(calls) == 2


def test_tables_round_trip_through_the_tracking_folder(tmp_path, monkeypatch):
    monkeypatch.setattr(tracking, "ROOT", tmp_path)
    assert all(df.empty for df in recap.load("S").values())
    days = {1: day({1: [11]}, {1: [[11, 30.0, {"PTS": 22}]]}, {11: ["Ace", 1]})}
    tables = {"player_weeks": recap.player_weeks(days, {1: 1}, {1}, PRO),
              "trades": recap.find_trades(days, {}, {1: 1}, FIRST, PRO)}
    recap.save("S", tables)
    back = recap.load("S")
    assert back["player_weeks"].to_dict("records") == tables["player_weeks"].to_dict("records")
    assert back["trades"].empty and list(back["trades"].columns) == recap.TRADE_COLS


def league_state():
    """Four teams, two weeks; week 1 is over, week 2 isn't."""
    games = {FIRST + timedelta(i): {"AAA", "BBB"} for i in range(14)}
    ps = [make_player(10 * t, t, "AAA", ["PG"], 30) for t in range(1, 5)]
    st = make_state(ps, games, n_weeks=2)
    st.today = date(2026, 11, 3)
    st.league.matchups = [
        {"week": 1, "home": 1, "away": 2, "home_total": 1100.0, "away_total": 1000.0, "winner": "HOME"},
        {"week": 1, "home": 3, "away": 4, "home_total": 900.0, "away_total": 900.0, "winner": "TIE"},
        {"week": 2, "home": 1, "away": 3, "home_total": 300.0, "away_total": 200.0, "winner": "UNDECIDED"},
    ]
    return st


def test_for_app_gives_every_team_its_recap_with_top_players_coins_and_trades():
    st = league_state()
    rows = [{"week": 1, "team_id": 1, "espn_id": 100 + i, "player": f"P{i}", "pro_team": "ATL", "games": 3,
             "points": 50.0 - i, "pts": 20, "reb": 5, "ast": 4, "stl": 1, "blk": 0, "tpm": 2} for i in range(7)]
    rows.append({"week": 2, "team_id": 1, "espn_id": 200, "player": "Later", "pro_team": float("nan"), "games": 1,
                 "points": 80.0, "pts": 40, "reb": 0, "ast": 0, "stl": 0, "blk": 0, "tpm": 0})
    trades = pd.DataFrame([
        {"trade": "2026-10-29-1-2", "week": 1, "date": "2026-10-29", "team_id": 1, "from_team": 2, "espn_id": 5,
         "player": "Got", "pro_team": "BOS"},
        {"trade": "2026-10-29-1-2", "week": 1, "date": "2026-10-29", "team_id": 2, "from_team": 1, "espn_id": 6,
         "player": "Gave", "pro_team": float("nan")},
    ], columns=recap.TRADE_COLS)
    coins = {"1": {"total": 125, "weeks": [[1, 125, [["Win", 80]]]]}, "2": {"total": 20, "weeks": [[1, 20, []]]}}
    recaps, tr = recap.for_app(st, {"player_weeks": pd.DataFrame(rows, columns=recap.WEEK_COLS),
                                    "trades": trades}, coins)
    assert set(recaps) == {"1"} and set(recaps["1"]) == {"1", "2", "3", "4"}       # week 2 isn't over
    me = recaps["1"]["1"]
    assert (me["opp"], me["pts"], me["opp_pts"], me["result"], me["coins"]) == (2, 1100.0, 1000.0, "W", 125)
    assert [p[0] for p in me["top"]] == ["P0", "P1", "P2", "P3", "P4"]              # the best five
    assert me["top"][0] == ["P0", "ATL", 3, 50.0, "20 PTS 5 REB 4 AST"]
    assert recaps["1"]["2"]["result"] == "L" and recaps["1"]["3"]["result"] == "T" == recaps["1"]["4"]["result"]
    assert recaps["1"]["3"]["top"] == [] and recaps["1"]["3"]["coins"] is None
    assert me["trades"] == ["2026-10-29-1-2"] == recaps["1"]["2"]["trades"] and recaps["1"]["3"]["trades"] == []
    assert tr == [{"id": "2026-10-29-1-2", "week": 1, "date": "2026-10-29", "teams": [1, 2],
                   "got": {"1": [["Got", "BOS"]], "2": [["Gave", ""]]}}]


def test_for_app_with_no_tables_yet():
    recaps, tr = recap.for_app(league_state(), {})
    assert tr == [] and recaps["1"]["1"]["top"] == [] and recaps["1"]["1"]["trades"] == []


def test_calendar_maps_every_day_to_its_week_and_lists_the_days_so_far():
    st = league_state()
    st.real_today = date(2026, 11, 3)
    week_of, done, todo = recap.calendar(st)
    assert week_of[1] == 1 and week_of[7] == 1 and week_of[8] == 2 and len(week_of) == 14
    assert done == {1} and [sp for sp, _, _ in todo] == list(range(1, 10))
    assert todo[-1] == (9, 2, date(2026, 11, 3))


@pytest.mark.parametrize("missing", ["rosters", "games", "names"])
def test_a_day_missing_a_part_does_not_break_the_tables(missing):
    d = day({1: [11]}, {1: [[11, 30.0, {}]]}, {11: ["Ace", 1]})
    del d[missing]
    recap.player_weeks({1: d}, {1: 1}, {1}, PRO)
    recap.find_trades({1: d, 2: d}, {}, {1: 1, 2: 1}, FIRST, PRO)
