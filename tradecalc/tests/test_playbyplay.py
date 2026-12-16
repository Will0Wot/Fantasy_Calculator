"""The Matchup court's play-by-play: ESPN's day box scores into possessions, tonight's new points into live
possessions, and the court always ending on ESPN's score."""
import copy
from datetime import date, datetime, timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

from tradecalc import playbyplay as PB
from tradecalc.config import Config, load_config
from tradecalc.tests.conftest import make_player, make_state

TZ = ZoneInfo("America/New_York")
WEEK = SimpleNamespace(number=9, start=date(2026, 12, 14), end=date(2026, 12, 20))
FIRST = date(2026, 10, 20)                     # opening night: Dec 14 is scoring period 56


def entry(pid, name, fp, sp, *, slot=0, jersey="7", game=101, minutes=30, **stats):
    """One roster entry of a day's box score, as ESPN sends it (a projection rides along and must be ignored)."""
    st = {PB.STATS[k]: v for k, v in stats.items()}
    st[PB.STATS["MIN"]] = minutes
    return {"lineupSlotId": slot, "playerPoolEntry": {"player": {
        "id": pid, "fullName": name, "jersey": jersey,
        "stats": [{"scoringPeriodId": sp, "statSourceId": 1, "appliedTotal": 99.0, "stats": {}},
                  {"scoringPeriodId": sp, "statSourceId": 0, "appliedTotal": fp, "externalId": str(game),
                   "stats": st}]}}}


def day(sp, home, away):
    """A day's box score for one matchup: home and away are (team id, entries, ESPN's total or None)."""
    def side(tid, entries, total):
        return {"teamId": tid, "pointsByScoringPeriod": {} if total is None else {str(sp): total},
                "rosterForCurrentScoringPeriod": {"entries": entries}}
    return {"schedule": [{"home": side(*home), "away": side(*away)}]}


def box(pid, fp, game=0, name="Some Player", **stats):
    return PB.Box(pid, name, "", fp, stats, game)


# ------------------------------------------------------------------------------------------ ESPN's box scores
def test_parse_day_counts_only_active_players_who_played():
    raw = day(58, (1, [entry(11, "Victor Wembanyama", 61.0, 58, jersey=1, game=401910104, PTS=39, REB=12),
                       entry(12, "Bench Guy", 25.0, 58, slot=12),
                       entry(13, "Hurt Guy", 9.0, 58, slot=13),
                       entry(14, "Did Not Play", 0.0, 58, minutes=0),
                       entry(15, "Played Yesterday", 30.0, 57)], 61.0),
              (6, [entry(21, "Bad Id", 3.0, 58, game="n/a")], None))
    boxes, totals = PB.parse_day(raw, 58)
    assert [b.pid for b in boxes[1]] == [11] and [b.pid for b in boxes[6]] == [21]
    w = boxes[1][0]
    assert (w.name, w.jersey, w.fp, w.game) == ("Victor Wembanyama", "1", 61.0, 401910104)
    assert w.stats["PTS"] == 39 and w.stats["REB"] == 12 and w.stats["AST"] == 0
    assert boxes[6][0].game == 0
    assert totals == {1: 61.0}                     # no total for team 6 that day: its players' points stand


def test_tipoffs_reads_each_game_once():
    t7 = datetime(2026, 12, 16, 19, tzinfo=TZ)
    g = {"id": 401, "date": t7.timestamp() * 1000, "homeProTeamId": 2, "awayProTeamId": 18}
    raw = {"settings": {"proTeams": [{"id": 2, "abbrev": "bos", "proGamesByScoringPeriod": {"58": [g]}},
                                     {"id": 18, "abbrev": "ny", "proGamesByScoringPeriod": {"58": [g]}},
                                     {"id": 0, "abbrev": "fa"}]}}
    by_id, by_sp = PB.tipoffs(raw, TZ)
    assert by_id == {401: t7}
    assert by_sp == {58: [(t7, "BOS", "NY")]}


def test_league_totals_are_per_team_and_day():
    matchups = [{"week": 9, "home": 1, "away": 6, "home_points": {56: 30.0, "57": 12.0}, "away_points": {56: 20.5}},
                {"week": 9, "home": 3, "away": 4, "home_points": {56: 99.0}, "away_points": {56: 98.0}},
                {"week": 8, "home": 6, "away": 1, "home_points": {49: 50.0}, "away_points": {49: 40.0}},
                {"week": 9, "home": 7, "away": None, "home_points": {56: 10.0}}]
    assert PB.league_totals(matchups, 9, 1, 6) == {(0, 56): 30.0, (0, 57): 12.0, (1, 56): 20.5}


# ------------------------------------------------------------------------------------------ tonight's games
T7, T10 = datetime(2026, 12, 16, 19, tzinfo=TZ), datetime(2026, 12, 16, 22, tzinfo=TZ)
GAMES = [(T7, "BOS", "NYK"), (T10, "LAL", "PHX")]


@pytest.mark.parametrize("teams,now,expected", [
    ({"NYK"}, T7 - timedelta(minutes=11), False),
    ({"NYK"}, T7 - timedelta(minutes=9), True),
    ({"NYK"}, T7 + timedelta(hours=3, minutes=29), True),
    ({"NYK"}, T7 + timedelta(hours=3, minutes=31), False),
    ({"NYK", "LAL"}, T7 + timedelta(hours=3, minutes=31), True),
    ({"MIA"}, T7, False),
])
def test_on_air(teams, now, expected):
    assert PB.on_air(GAMES, teams, now) is expected


def test_still_to_come():
    assert PB.still_to_come(GAMES, {"NYK"}, T7 - timedelta(hours=7))
    assert not PB.still_to_come(GAMES, {"NYK"}, T7 + timedelta(hours=3, minutes=31))
    assert not PB.still_to_come(GAMES, {"MIA"}, T7)


@pytest.mark.parametrize("games,now,expected", [
    (GAMES, T7 - timedelta(hours=7), "Next tip 7:00 PM EST"),
    (GAMES, T7 + timedelta(hours=1), "1 game on now · next tip 10:00 PM EST"),
    (GAMES, T10 + timedelta(hours=1), "1 game on now"),
    (GAMES, T10 + timedelta(hours=3), "That's all tonight · final numbers come in overnight"),
    ([(T7, "BOS", "NYK"), (T7, "PHX", "MIA")], T7 + timedelta(minutes=5), "2 games on now"),
    ([(T7, "BOS", "MIA")], T7, "No games tonight for these two teams"),
])
def test_tonight_line(games, now, expected):
    assert PB.tonight_line(games, {"NYK", "PHX"}, now) == expected


# ------------------------------------------------------------------------------------------ plays
@pytest.mark.parametrize("pts,stats,kind", [
    (50, {"PTS": 30}, "dunk"),
    (30, {"PTS": 22, "3PM": 4}, "three"),
    (26, {"PTS": 20, "3PM": 2}, "three"),
    (24, {"PTS": 20, "3PM": 2}, "jumper"),
    (20, {"PTS": 8, "REB": 12}, "putback"),
    (22, {"PTS": 15, "REB": 9}, "layup"),
    (20, {"PTS": 15, "BLK": 2}, "layup"),
    (12, {"PTS": 10}, "layup"),
    (5, {"PTS": 4}, "freethrow"),
    (0, {}, "brick"),
    (-3, {"TO": 3}, "turnover"),
])
def test_a_whole_game_becomes_one_play(pts, stats, kind):
    assert PB.kind_of(pts, stats) == kind


@pytest.mark.parametrize("pts,stats,kind", [
    (2.5, {"BLK": 1, "REB": 1}, "block"),
    (2, {"STL": 1}, "steal"),
    (2, {"AST": 2}, "dime"),
    (1, {"REB": 1}, "board"),
    (1, {}, "freethrow"),
    (4, {"PTS": 3, "3PM": 1, "FGM": 1}, "three"),
    (2, {"PTS": 2, "FTM": 2}, "freethrow"),
    (12, {"PTS": 7, "FGM": 3}, "dunk"),
    (3, {"PTS": 2, "FGM": 1, "REB": 1}, "layup"),
    (2, {"PTS": 2, "FGM": 1}, "jumper"),
    (-1, {"TO": 1}, "turnover"),
    (0, {"PTS": 2, "TO": 2}, "brick"),
])
def test_new_points_become_what_he_just_did(pts, stats, kind):
    assert PB.kind_of(pts, stats, live=True) == kind


def test_stat_line():
    st = {"PTS": 39, "REB": 12, "AST": 5, "3PM": 2, "STL": 1, "BLK": 3, "TO": 4, "MIN": 36}
    assert PB.line_of(st, "dunk") == "39 PTS 12 REB 5 AST"
    assert PB.line_of(st, "three") == "39 PTS 12 REB 2 3PM"
    assert PB.line_of({"PTS": 2, "REB": 1, "FGM": 1}, plus=True) == "+2 PTS +1 REB"
    assert PB.line_of({"PTS": 0.0, "TO": 1}) == ""


def test_short_names():
    assert PB.short("Victor Wembanyama") == "V. Wembanyama"
    assert PB.short("Gary Trent Jr.") == "G. Trent Jr."
    assert PB.short("Nene") == "Nene"


def test_a_day_runs_in_tip_off_order_and_the_teams_take_turns():
    t7, t10 = datetime(2026, 12, 16, 19, tzinfo=TZ), datetime(2026, 12, 16, 22, tzinfo=TZ)
    tips = {101: t7, 102: t10}
    you = [box(1, 30, 101), box(2, 10, 102), PB.Box(PB.CORRECTION, "Stat correction", "", 1.0, {}, 0)]
    them = [box(3, 20, 101), box(4, 5, 101)]
    order = [(team, b.pid) for team, b in PB._order(you, them, tips)]
    # 7 PM first, smaller nights first, turns at the same tip; the late game after; the correction last
    assert order == [(0, 1), (1, 4), (1, 3), (0, 2), (0, PB.CORRECTION)]
    no_tips = [(team, b.fp) for team, b in PB._order([box(1, 30), box(2, 10)], [box(3, 20), box(4, 5)], {})]
    assert no_tips == [(0, 10), (1, 5), (0, 30), (1, 20)]


def test_settle_adds_a_stat_correction_only_when_it_matters():
    games = [box(1, 10.0), box(2, 5.0)]
    assert PB._settle(games, None) == games
    assert PB._settle(games, 15.4) == games
    fixed = PB._settle(games, 14.0)
    assert fixed[-1].pid == PB.CORRECTION and fixed[-1].fp == -1.0
    assert PB._play(2, 0, fixed[-1]).kind == "adjust" and PB._play(2, 0, fixed[-1]).who == "Stat correction"


def _busy(n_days):
    return [(d, [box(100 * d + i, 10 + i, 1) for i in range(5)], [box(200 * d + i, 5 + i, 1) for i in range(5)])
            for d in range(1, n_days + 1)]


def _points(days):
    return round(sum(x.fp for _, a, b in days for x in a + b), 2)


def test_a_busy_week_fits_the_replay_without_losing_a_point():
    days = _busy(3)                                                  # 30 games in three days
    folded = PB._fold(days, PB.MAX_REPLAY)
    assert sum(len(a) + len(b) for _, a, b in folded) <= PB.MAX_REPLAY and _points(folded) == _points(days)
    grouped = [x for _, a, b in folded for x in a + b if x.pid == PB.GROUPED]
    assert grouped and all(x.name == "2 more" for x in grouped)
    kept = [x.fp for _, a, b in folded for x in a if x.pid != PB.GROUPED]
    assert kept[:3] == [14, 13, 12]                                  # the biggest nights keep their own
    assert PB._play(1, 0, grouped[0]).who == "2 more"                # stays as it is
    assert PB._fold(days[:1], PB.MAX_REPLAY) == days[:1]             # a quiet week isn't touched


def test_every_team_keeps_its_biggest_night_of_each_day():
    days = _busy(7)                                                  # 70 games: each day's star and "4 more"
    folded = PB._fold(days, PB.MAX_REPLAY)
    assert [len(a) + len(b) for _, a, b in folded] == [4] * 7 and _points(folded) == _points(days)
    assert all(a[0].fp == 14 and b[0].fp == 9 for _, a, b in folded)


def test_tonight_adds_only_whats_new():
    tn = PB.Tonight("k")
    first = {1: [PB.Box(11, "Ann Lee", "5", 20.0, {"PTS": 15, "REB": 4, "FGM": 6}, 101)], 6: []}
    plays = PB.tonight_plays(tn, first, 1, 6, 3, {})
    assert [(p.id, p.pts, p.kind, p.live) for p in plays] == [("3.0.11.0", 20.0, "jumper", True)]
    assert plays[0].line == "15 PTS 4 REB"                           # his whole game so far, on the first look
    assert PB.tonight_plays(tn, first, 1, 6, 3, {}) == plays           # nothing new, nothing added
    later = {1: [PB.Box(11, "Ann Lee", "5", 24.5, {"PTS": 18, "REB": 5, "FGM": 6, "FTM": 3, "3PM": 0}, 101)],
             6: [PB.Box(21, "Bo Diaz", "", -1.0, {"TO": 1}, 102)]}
    plays = PB.tonight_plays(tn, later, 1, 6, 3, {})
    assert [(p.id, p.pts, p.kind) for p in plays[1:]] == [("3.0.11.1", 4.5, "freethrow"), ("3.1.21.0", -1.0, "turnover")]
    assert plays[1].line == "+3 PTS +1 REB"                          # what's new, not the whole game
    assert round(sum(p.pts for p in plays if p.team == 0), 2) == 24.5


def _feed_days():
    return {56: day(56, (1, [entry(11, "Ann Lee", 30.0, 56, PTS=24, REB=6)], 30.0),
                    (6, [entry(21, "Bo Diaz", 20.0, 56, PTS=18)], 20.5)),
            57: day(57, (1, [entry(11, "Ann Lee", 12.0, 57, PTS=10)], 12.0), (6, [], 0.0)),
            58: day(58, (1, [entry(11, "Ann Lee", 8.0, 58, PTS=8)], None), (6, [], None))}


def test_the_week_so_far_ends_on_espns_score():
    days, calls = _feed_days(), []

    def fetch(sp, ttl):
        calls.append((sp, ttl))
        return days[sp]

    tn = PB.Tonight("k")
    f = PB.week_feed(WEEK, FIRST, date(2026, 12, 16), 1, 6, fetch, tonight=tn)
    assert (f.status, f.day_now, f.source) == ("live", 3, "espn")
    assert calls == [(56, None), (57, 600), (58, PB.POLL_S - 5)]       # yesterday is looked at again after 10 min
    assert [p.id for p in f.plays] == ["1.0.11.0", "1.1.21.0", "1.1.-2.0", "2.0.11.0", "3.0.11.0"]
    assert f.score == (50.0, 20.5)                                   # ESPN's 20.5, with its stat correction
    assert [p.live for p in f.plays] == [False] * 4 + [True]
    assert f.labels[0] == "MON DEC 14" and len(f.labels) == 7

    days[58] = day(58, (1, [entry(11, "Ann Lee", 11.0, 58, PTS=11, FGM=4, **{"3PM": 1})], None), (6, [], None))
    calls.clear()
    f = PB.week_feed(WEEK, FIRST, date(2026, 12, 16), 1, 6, fetch, tonight=tn)
    assert f.plays[-1].id == "3.0.11.1" and f.plays[-1].kind == "three" and f.score == (53.0, 20.5)

    calls.clear()                                                    # games not on: don't look at tonight again
    f = PB.week_feed(WEEK, FIRST, date(2026, 12, 16), 1, 6, fetch, tonight=tn, look_now=False)
    assert 58 not in [sp for sp, _ in calls] and f.score == (53.0, 20.5)

    f = PB.week_feed(WEEK, FIRST, date(2026, 12, 16), 1, 6, fetch, tonight=None)   # a pretend date
    assert f.score == (42.0, 20.5) and not any(p.live for p in f.plays)


def test_before_and_after_the_week():
    def fetch(sp, ttl):
        raise AssertionError("no box scores before the week starts")

    f = PB.week_feed(WEEK, FIRST, date(2026, 12, 13), 1, 6, fetch, tonight=PB.Tonight("k"))
    assert (f.status, f.plays, f.score, f.day_now) == ("pregame", [], (0.0, 0.0), None)

    days, calls = _feed_days(), []

    def fetch2(sp, ttl):
        calls.append(sp)
        return days.get(sp) or day(sp, (1, [], 0.0), (6, [], 0.0))

    f = PB.week_feed(WEEK, FIRST, date(2026, 12, 21), 1, 6, fetch2, tonight=PB.Tonight("k"))
    assert f.status == "final" and f.day_now is None and calls == list(range(56, 63))
    assert f.score == (50.0, 20.5) and not any(p.live for p in f.plays)


def test_a_day_espn_wont_send_falls_back_to_the_team_totals():
    days = _feed_days()

    def fetch(sp, ttl):
        if sp == 57:
            raise OSError("ESPN is down")
        return days[sp]

    f = PB.week_feed(WEEK, FIRST, date(2026, 12, 17), 1, 6, fetch, totals={(0, 57): 12.0, (1, 57): 3.0})
    assert f.source == "totals"
    day2 = [(p.id, p.who, p.pts) for p in f.plays if p.day == 2]
    assert day2 == [("2.0.-3.0", "Day total", 12.0), ("2.1.-3.0", "Day total", 3.0)]
    assert f.score == (50.0, 23.5)


# ------------------------------------------------------------------------------------------ the app's glue
@pytest.fixture
def league(tmp_path):
    st = make_state([make_player(1, 1, "BOS", ["PG"], 20), make_player(2, 2, "NYK", ["SG"], 20)], {})
    st.today = st.cal.weeks[0].start + timedelta(2)
    st.league.matchups = [{"week": 1, "home": 1, "away": 2, "home_points": {1: 50.0, 2: 40.0},
                           "away_points": {"1": 30.0, "2": 45.5}}]
    cfg = Config(copy.deepcopy(dict(load_config())))
    cfg["data"] = dict(cfg["data"], cache_db=str(tmp_path / "cache.db"))
    return st, cfg


def test_look_without_box_scores_plays_each_days_total(league):
    st, cfg = league
    ref, store = SimpleNamespace(key="other:1", platform="other", league_id="1"), {}
    now = datetime.combine(st.today, datetime.min.time(), TZ) + timedelta(hours=12)
    court = PB.look(ref, cfg, None, st, st.cal.weeks[0], 1, 2, store, pretend=False, now=now)
    assert court.feed.source == "totals" and court.feed.score == (90.0, 75.5)
    assert court.poll_s is None and court.on_air is False               # nothing to poll without box scores
    assert court.tonight_line == "No games tonight for these two teams"
    assert list(store) == [f"other:1:1:1:2:{st.today.isoformat()}"]

    st.today += timedelta(1)                                         # the next day: yesterday's Tonight goes
    PB.look(ref, cfg, None, st, st.cal.weeks[0], 1, 2, store, pretend=False, now=now + timedelta(1))
    assert list(store) == [f"other:1:1:1:2:{st.today.isoformat()}"]

    court = PB.look(ref, cfg, None, st, st.cal.weeks[0], 1, 2, {}, pretend=True, now=now)
    assert court.tonight_line == "" and court.poll_s is None
