from datetime import date, timedelta

import pytest

from tradecalc.tests.conftest import make_player, make_state
from tradecalc.trade.matchup import week_dist
from tradecalc.trade.streaming import league_summary, pickups_left, plan, timeline_dist, week_limit

ALL = ["PG", "SG", "SF", "PF", "C"]
ROSTER_10 = {"roster.bench": 0, "roster.ir": 0}        # 10 active spots, so no open spot to fill


def league(fa_week2_games: int, b_week2_games: int = 4, injured_core: bool = False, ir_slots: int = 0,
           b_mu: float = 25, filler_mu: float = 26, filler_week2_games: int = 2, protect: float | None = None):
    """Team 1: 9 core players who play every day + bench player B (b_mu/game, 2 games in week 1).
    Free agent S (22/game) plays 4 games in week 1. Team 2 is a similar opponent. Three more free
    agents (filler_mu/game, idle in week 1) set the level of the waiver wire."""
    from datetime import date

    mon = date(2026, 10, 26)
    days = [mon + timedelta(i) for i in range(14)]
    games = {d: {"CORE"} for d in days}
    for i in (0, 2):
        games[days[i]].add("BBB")
    for i in range(b_week2_games):
        games[days[7 + i]].add("BBB")
    for i in range(4):
        games[days[i]].add("SSS")
    for i in range(fa_week2_games):
        games[days[7 + i]].add("SSS")
    for i in range(filler_week2_games):
        games[days[7 + i]].add("ZZZ")
    ps = [make_player(i, 1, "CORE", ALL, 40) for i in range(1, 10)]
    ps.append(make_player(10, 1, "BBB", ALL, b_mu))
    ps += [make_player(100 + i, 2, "CORE", ALL, 41) for i in range(10)]
    ps.append(make_player(500, 0, "SSS", ALL, 22))
    ps += [make_player(600 + i, 0, "ZZZ", ALL, filler_mu) for i in range(3)]
    if injured_core:
        ps[0].injury_status = "OUT"
        ps[0].avail = type(ps[0].avail)(1.0, out_games=99)
    over = {**ROSTER_10, "roster.ir": ir_slots}
    if protect is not None:
        over["streaming.protect_margin"] = protect
    st = make_state(ps, games, n_weeks=2, opponents={1: {1: 2, 2: 2}, 2: {1: 1, 2: 1}}, cfg_overrides=over)
    return st


def test_timeline_with_one_segment_is_the_week():
    st = league(4)
    w = st.cal.weeks[0]
    M, V = timeline_dist(st, w, [(w.start, st.rosters[1])])
    d = week_dist(st.rosters[1], w, st)
    assert abs(M - d.M) < 1e-9 and abs(V - d.V) < 1e-9


def test_streams_a_free_agent_with_more_games_when_he_is_also_better_later():
    st = league(fa_week2_games=4, b_mu=18, b_week2_games=0)    # S (22/game) beats B (18/game) both weeks
    pl = plan(st, 1, st.cal.weeks[0], max_moves=1)
    assert len(pl.moves) == 1
    m = pl.moves[0]
    assert (m.kind, m.out, m.add, m.day) == ("drop", 10, 500, st.cal.weeks[0].start)
    assert m.gain_pts > 40 and pl.p_after > pl.p_before and m.d_future > 0


def test_waits_to_drop_until_after_the_dropped_players_game_when_that_is_better():
    st = league(fa_week2_games=4, b_week2_games=0)       # B (25/game) plays Monday; S (22) plays Mon-Thu
    m = plan(st, 1, st.cal.weeks[0], max_moves=1).moves[0]
    assert m.add == 500 and m.day == st.cal.weeks[0].start + timedelta(1)     # pick up Tuesday


def test_no_one_week_rental_that_costs_more_later():
    # S plays 4 games this week and none next week; B plays 2 now and 4 next week. The waiver wire is
    # strong enough (fillers 26/game, 7 games next week) that B could be dropped, but not for S.
    st = league(fa_week2_games=0, b_week2_games=4, filler_week2_games=7)
    pl = plan(st, 1, st.cal.weeks[0], max_moves=1)
    assert all(m.add != 500 for m in pl.moves), [(m.kind, m.out, m.add, m.d_week, m.d_future) for m in pl.moves]


def test_injured_player_goes_to_ir_instead_of_dropping_someone():
    st = league(fa_week2_games=4, injured_core=True, ir_slots=1)
    pl = plan(st, 1, st.cal.weeks[0], max_moves=1)
    assert pl.moves and pl.moves[0].kind == "ir" and pl.moves[0].out == 1 and pl.moves[0].add == 500


def test_dropping_a_player_better_than_the_waiver_wire_counts_the_rival_who_claims_him():
    # B scores 50 a game but is hurt now: dropping him adds points this week, but he's better than any
    # free agent, so the rival with first waiver priority (team 2, our week-2 opponent) claims him.
    # (The guardrail would never drop him; it's switched off to test the claim on its own.)
    st = league(fa_week2_games=4, b_mu=50, protect=99)
    st.league.teams[2].waiver_rank = 1
    b = st.players[10]
    b.avail = type(b.avail)(0.3, out_games=3)
    b.ros_value = 200.0                                  # above every free agent (fillers: 26 x 2 = 52)
    weak = st.players[109]                              # team 2 has a weak player B would replace
    weak.mu, weak.ros_value = 5.0, 5.0 * 14
    pl = plan(st, 1, st.cal.weeks[0], max_moves=1)
    m = next(m for m in pl.drop_costs if m.out == 10)
    assert m.claim.p == 1.0 and m.claim.team == 2 and m.claim.weeks == [2] and m.claim.cost < 0
    assert abs(m.total - (m.d_week + m.d_future + m.claim.cost)) < 1e-12   # the rival pickup lowers the total


def test_nobody_claims_a_player_no_better_than_the_free_agents():
    st = league(fa_week2_games=4, b_mu=18, b_week2_games=0)
    m = plan(st, 1, st.cal.weeks[0], max_moves=1).moves[0]
    assert m.out == 10 and m.claim.p == 0 and m.claim.cost == 0


def test_no_claim_when_no_rival_would_want_him():
    # same player, but every rival player is worth more than him: nobody would claim him
    st = league(fa_week2_games=4, b_mu=50, protect=99)
    b = st.players[10]
    b.avail = type(b.avail)(0.3, out_games=3)
    b.ros_value = 200.0
    m = next(m for m in plan(st, 1, st.cal.weeks[0], max_moves=1).drop_costs if m.out == 10)
    assert m.claim.team is None and m.claim.cost == 0


def test_never_drops_a_player_clearly_better_than_every_free_agent():
    """Would anyone drop a star for a streamer? B scores 50 a game (free agents: 26), is out for this
    week's games, and dropping him would add points now. He's kept, and the plan says why."""
    st = league(fa_week2_games=4, b_mu=50)
    b = st.players[10]
    b.injury_status = "OUT"
    b.avail = type(b.avail)(0.9, out_games=3)
    pl = plan(st, 1, st.cal.weeks[0], max_moves=1)
    assert all(m.out != 10 for m in pl.moves + pl.drop_costs)
    kept = dict(pl.kept)
    assert set(kept) == {10} and "when healthy" in kept[10] and "trade him" in kept[10]
    # the healthy 40-a-game core players are protected too, just not worth a note
    assert all(m.out not in range(1, 10) for m in pl.drop_costs)


def test_a_player_done_for_the_season_can_be_dropped():
    st = league(fa_week2_games=4, b_mu=50)
    b = st.players[10]
    b.injury_status = "OUT_FOR_SEASON"
    b.avail = type(b.avail)(0.9, out_for_season=True)
    pl = plan(st, 1, st.cal.weeks[0], max_moves=1)
    assert 10 not in dict(pl.kept) and any(m.out == 10 for m in pl.drop_costs)


def test_rival_with_a_free_ir_slot_stashes_a_dropped_injured_player():
    """An injured player who doesn't beat anyone on a rival's active roster *now* is still claimed by a
    rival with an open IR slot: stashing him costs nothing, and he's better than the free agents."""
    st = league(fa_week2_games=4, b_mu=30, protect=99, ir_slots=1)
    st.league.teams[2].waiver_rank = 1
    b = st.players[10]
    b.injury_status = "OUT"
    b.avail = type(b.avail)(0.9, out_games=3)
    b.ros_value = 40.0                                   # below every rival player's: no roster claim
    pl = plan(st, 1, st.cal.weeks[0], max_moves=1)
    m = next(m for m in pl.drop_costs if m.out == 10)
    assert m.claim.team == 2 and m.claim.p == 1.0 and m.claim.cost <= 0


# ------------------------------------------------------------------------------ the league's pickup limit
def busy_league(days_off=(), pickups=None, **streaming):
    """Both teams have a player with no games, and on each of the first six days a different free agent plays his only
    one: one more pickup always helps. days_off: days of week 1 (0 = Monday) with no NBA games at all."""
    mon = date(2026, 10, 26)
    games = {mon + timedelta(i): {"CORE"} | ({f"F{i}"} if i < 6 else set()) for i in range(14) if i not in days_off}
    ps = [make_player(100 * t + i, t, "CORE", ALL, 40) for t in (1, 2) for i in range(9)]
    ps += [make_player(100 * t + 9, t, "IDLE", ALL, 20) for t in (1, 2)]
    ps += [make_player(500 + i, 0, f"F{i}", ALL, 30) for i in range(6)]
    st = make_state(ps, games, n_weeks=2, opponents={1: {1: 2, 2: 2}, 2: {1: 1, 2: 1}},
                    cfg_overrides={**ROSTER_10, **{f"streaming.{k}": v for k, v in streaming.items()}})
    for t, made in (pickups or {}).items():
        st.league.teams[t].pickups = made
    return st


@pytest.mark.parametrize("per_week,days_off,limit", [
    (7, (), 7), (7, (3,), 6), (7, (1, 3), 5),                 # 1 for each day with games
    (4, (), 4), (4, (3,), 3), (3.5, (), 4),                   # ESPN rounds: 4 x 6/7 = 3.4, and a half goes up
    (7, range(7), 7),                                         # a week not on the NBA schedule yet: every day counts
])
def test_the_limit_follows_the_days_with_nba_games(per_week, days_off, limit):
    st = busy_league(days_off, moves_per_week=per_week)
    assert week_limit(st, st.cal.weeks[0]) == limit


def test_plans_a_pickup_for_every_day_one_helps():
    st = busy_league()
    pl = plan(st, 1, st.cal.weeks[0])
    assert [m.day for m in pl.moves] == st.cal.weeks[0].days()[:6] and [m.add for m in pl.moves] == list(range(500, 506))


@pytest.mark.parametrize("made,days_off,left", [(0, (), 7), (4, (), 3), (4, (5,), 2), (6, (), 1), (7, (), 0), (9, (), 0)])
@pytest.mark.parametrize("asked", [None, 1, 2, 7])
def test_a_plan_never_uses_more_pickups_than_the_team_has_left(made, days_off, left, asked):
    st = busy_league(days_off, pickups={1: {1: made}})
    this, following = st.cal.weeks
    assert pickups_left(st, 1, this) == left and pickups_left(st, 1, following) == 7       # a new week, a new count
    helpful = 6 - len(days_off)
    assert len(plan(st, 1, this, max_moves=asked).moves) == min(left, helpful, asked or 7)


def test_every_team_is_planned_with_the_pickups_it_has_left():
    st = busy_league(pickups={1: {1: 7}, 2: {1: 3}})
    t = league_summary(st, st.cal.weeks[0]).set_index("Team")["Plan"]
    assert t["Team1"] == "no pickups left" and t["Team2"].count("add ") == 4


@pytest.mark.parametrize("unlimited", [False, True])
def test_a_limit_for_the_whole_week_works_as_before(unlimited):
    """One number for every week, or no limit: the plan goes up to the number asked for, whatever was used or allowed."""
    st = busy_league(days_off=(5,), pickups={1: {1: 9}}, moves_per_week=2, moves_scaled=False, moves_unlimited=unlimited)
    w = st.cal.weeks[0]
    assert pickups_left(st, 1, w) is None
    assert [len(plan(st, 1, w, max_moves=n).moves) for n in (None, 1, 3)] == [2, 1, 3]


def tab(state):
    """The Streaming tab on its own, for team 1."""
    from streamlit.testing.v1 import AppTest

    def page(state):
        import streamlit as st

        from tradecalc import streaming_page

        streaming_page.render(st, state, 1, [1, 2], {1: "One", 2: "Two"})

    at = AppTest.from_function(page, kwargs={"state": state}, default_timeout=60).run()
    assert not at.exception, [e.value for e in at.exception]
    return at


def planned(at) -> int:
    return sum(m.value.startswith("- **") for m in at.markdown)


def test_the_tab_plans_what_is_left_this_week():
    at = tab(busy_league(pickups={1: {1: 4}}))
    n = at.number_input[0]
    assert (n.min, n.max, n.value, n.disabled) == (1, 3, 3, False) and "limit: 7 in week 1" in n.help
    assert "Pickups: 4 of 7 used." in at.caption[0].value and planned(at) == 3
    at.number_input[0].set_value(2).run()                               # planning fewer is fine
    assert planned(at) == 2
    at.selectbox[1].select_index(1).run()                               # next week: all 7 again
    assert at.number_input[0].value == 7 and "Pickups: 0 of 7 used." in at.caption[0].value


def test_the_tab_with_no_pickups_left():
    at = tab(busy_league(days_off=(5,), pickups={1: {1: 6}}))
    n = at.number_input[0]
    assert (n.value, n.disabled) == (0, True) and planned(at) == 0
    assert [i.value for i in at.info] == ["No pickups left: this team has used all 6 for week 1."] and not at.success
    at.toggle[0].set_value(True).run()                                  # the other teams still have theirs
    plans = at.dataframe[-1].value.set_index("Team")["Plan"]
    assert plans["Team1"] == "no pickups left" and plans["Team2"].count("add ") == 5


@pytest.mark.parametrize("streaming,value,text", [
    ({"moves_per_week": 2, "moves_scaled": False}, 2, "Your league's limit: 2 per matchup."),
    ({"moves_per_week": 4, "moves_scaled": False, "moves_unlimited": True}, 4,
     "Your league has no weekly pickup limit; planning up to 4.")])
def test_the_tab_in_other_leagues_is_as_before(streaming, value, text):
    at = tab(busy_league(pickups={1: {1: 5}}, **streaming))
    n = at.number_input[0]
    assert (n.min, n.max, n.value, n.disabled, n.help) == (1, 4, value, False, text)
    assert "Pickups" not in at.caption[0].value and planned(at) == value
