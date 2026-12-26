"""Players coming back from an injury, and the roster spot their return costs (Dec 2026).

Two flaws in the live app: it was too pessimistic about players after a long absence (the missed games counted
twice, and the simulator gave an injured star a backup's minutes), and it let a team keep 14 usable players once
the one in its IR slot was back."""
from datetime import date, timedelta
from itertools import product
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from tradecalc.model.availability import Availability, Comeback, absences, counted_games, expected_back
from tradecalc.model.injury import InjuryView, _windows, load_profiles
from tradecalc.model.values import _absence
from tradecalc.sim.engine import (
    BENCH_FIRST, GameSims, coach_uses, fantasy_week, roster_shares, shorten_bench, simulate_games,
)
from tradecalc.sim.possession import forecast
from tradecalc.tests.conftest import make_player, make_state
from tradecalc.tests.test_sim import _world
from tradecalc.trade.evaluate import Trade, apply_trade, evaluate
from tradecalc.trade.lineup import due_back, next_drops, roster_spots, simulate_week, slot_list, still_out
from tradecalc.trade.matchup import week_dist

IC = load_profiles()
D0 = date(2026, 10, 26)
ANY = ["PG", "SG", "SF", "PF", "C"]


# --- his points and minutes after an absence -------------------------------------------------

def test_comeback_starts_low_and_fades():
    long, short = Comeback(D0, 40), Comeback(D0, 3)
    assert long.factor(D0) == pytest.approx(0.70)                  # 30% below after 30+ games
    assert short.factor(D0) == pytest.approx(0.88)                 # 12% below after 3
    f = [long.factor(D0 + timedelta(d)) for d in range(0, 120, 10)]
    assert f == sorted(f) and f[-1] > 0.98
    assert short.factor(D0 + timedelta(10)) > 0.99                 # a short one is over within days
    assert long.factor(D0 - timedelta(5)) == long.factor(D0) and long.factor(None) == 1.0
    assert Comeback(D0, 0).factor(D0) == 1.0


def test_absences_counts_games_missed_in_a_row():
    days = [D0 + timedelta(2 * i) for i in range(10)]
    runs, now = absences({days[0], days[1], days[5], days[8]}, days)
    assert runs == [(3, days[5]), (2, days[8])] and now == 1
    # a game for his old team (not on the new team's calendar) ends an absence too
    runs, now = absences({days[2] + timedelta(1)}, days)
    assert runs == [(3, days[2] + timedelta(1))] and now == 7
    assert absences((), []) == ([], 0)


def test_one_absence_counts_for_a_limited_number_of_games():
    assert counted_games(50, 40, 20) == 30                         # 10 played, 20 of the 40 missed count
    assert counted_games(50, 12, 20) == 50                         # shorter ones count in full


def test_the_injurys_first_year_cut_is_not_added_to_games_already_missed():
    """His games-played rate already shows the games he missed: by `long_absence_games` the profile's cut on
    his chance to play is gone, and in between it fades."""
    e, p = SimpleNamespace(profile="meniscus", returned=D0), IC.profiles["meniscus"]
    cut = [min([m for frm, _, m in _windows(e, p, missed=n, cap=20) if frm == D0], default=1.0) for n in (0, 10, 20, 40)]
    assert cut[0] < cut[1] < cut[2] == cut[3] == 1.0
    assert _windows(e, p, missed=40, cap=20)[-1] == _windows(e, p)[-1]          # the second year is unchanged


def _view(days=None):
    return InjuryView(typical_days=days)


def test_absence_of_a_player_who_is_out():
    games = [D0 + timedelta(2 * i) for i in range(60)]
    missed_by = lambda back: 25 + sum(d < back for d in games)     # noqa: E731
    c, ahead, longest = _absence("OUT", D0 + timedelta(20), _view(), ([], 25), 34.0, D0, IC, missed_by)
    assert c.back == expected_back(D0, D0 + timedelta(20), IC.window) >= D0 + timedelta(20)
    assert c.missed == longest == missed_by(c.back) and ahead == c.missed - 25
    # out for a set number of games (injury overrides): back in the game after them, whatever the date says
    c, ahead, _ = _absence("OUT", D0 + timedelta(20), _view(), ([], 25), 34.0, D0, IC, missed_by, back_on=games[4])
    assert c.back == games[4] and ahead == 4 and c.missed == 29
    assert _absence("OUT_FOR_SEASON", None, _view(), ([], 25), 34.0, D0, IC, missed_by) == (None, 0, 0)


def test_absence_of_a_player_who_is_back():
    none = lambda back: 0                                          # noqa: E731
    back = D0 - timedelta(6)
    c, ahead, longest = _absence("ACTIVE", None, _view(), ([(30, back)], 0), 34.0, D0, IC, none)
    assert (c, ahead, longest) == (Comeback(back, 30), 0, 30)
    old = _absence("ACTIVE", None, _view(), ([(5, D0 - timedelta(60))], 0), 34.0, D0, IC, none)
    assert old == (None, 0, 5)                                     # long over
    # not playing without an injury: a rotation player is hurt, a deep reserve is the coach's choice
    assert _absence("ACTIVE", None, _view(), ([], 12), 30.0, D0, IC, none)[2] == 12
    assert _absence("ACTIVE", None, _view(), ([], 12), 8.0, D0, IC, none)[2] == 0


def test_the_season_estimate_is_eased_in_and_the_simulation_is_not_cut_twice(tmp_path, monkeypatch, week_dates):
    d0, d1 = week_dates[0], week_dates[1]
    pd.DataFrame({"key": ["p1", "p1"], "date": [d0.isoformat(), d1.isoformat()], "fp": [14.0, 16.0]}).to_parquet(
        tmp_path / "proj.parquet")
    monkeypatch.setattr(forecast, "path", lambda season: tmp_path / "proj.parquet")
    p = make_player(1, 1, "AAA", ["PG"], 20)
    p.comeback = Comeback(d0, 30)
    forecast.apply({1: p}, "2026-27", d0, 0.5, key_of=str.lower)
    assert p.mu_by_date[d0] == pytest.approx((14 + 20 * 0.7) / 2)
    assert p.mu_by_date[d1] == pytest.approx((16 + 20 * p.comeback.factor(d1)) / 2)
    assert p.mu_on(week_dates[3]) == pytest.approx(20 * p.comeback.factor(week_dates[3]))    # no simulation that day


# --- minutes in the simulator ----------------------------------------------------------------

def test_part_of_a_healthy_teams_excess_minutes_comes_off_the_end_of_its_bench():
    em = np.array([36.0, 34, 32, 30, 28, 24, 22, 20, 18, 16, 14, 8])            # 282 in all
    p = np.full(12, 0.97)
    full = shorten_bench(em, p, 234.0)
    assert np.all(full[:8] == em[:8]) and np.all(full <= em)
    assert (em * p).sum() - (full * p).sum() == pytest.approx(BENCH_FIRST * ((em * p).sum() - 234))
    assert full[-1] == pytest.approx((1 - BENCH_FIRST) * em[-1])
    assert np.array_equal(shorten_bench(em, np.full(12, 0.80), 234.0), em)      # weeks ahead: somebody will be out
    hurt = np.array([0.0, 0.0] + [0.97] * 10)
    assert np.array_equal(shorten_bench(em, hurt, 234.0), em)                   # two starters out: everyone is needed
    assert len(shorten_bench(np.array([]), np.array([]), 234.0)) == 0


def test_the_end_of_the_bench_sits_out_some_games():
    assert np.all(np.diff(coach_uses(np.arange(4.0, 17))) > 0) and np.all(coach_uses(np.array([18.0, 25, 36])) == 1)
    d, w = date(2026, 11, 2), _world()
    keys, em, p = w.on_day("AAA", d, lambda k, t, x: 0.95)
    assert np.allclose(p, np.minimum(0.95, coach_uses(w.players.loc[keys, "exp_min"].to_numpy()))) and p.min() < 0.95 == p.max()
    _, _, p = w.on_day("AAA", d, lambda k, t, x: 0.3)                           # a chance already lower stays
    assert np.all(p == 0.3)
    _, _, p = w.on_day("AAA", d, lambda k, t, x: 1.0)                           # a replay: he played
    assert np.all(p == 1.0)


def test_a_player_out_for_long_joins_the_rotation_when_he_may_be_back():
    d = date(2026, 11, 2)
    w = _world()
    alone, _, _ = w.on_day("AAA", d, lambda k, t, x: 1.0)
    w.away, w.comeback = {"AAA0": d + timedelta(7)}, {"AAA0": Comeback(d + timedelta(7), 30)}
    keys, em, p = w.on_day("AAA", d, lambda k, t, x: 1.0)
    assert "AAA0" in alone and "AAA0" not in keys and len(keys) == len(em) == len(p) == 9
    keys, em, _ = w.on_day("AAA", d + timedelta(7), lambda k, t, x: 1.0)
    assert em[keys.index("AAA0")] == pytest.approx(34 * 0.70)                   # his minutes, eased in
    keys, em, _ = w.on_day("AAA", d + timedelta(120), lambda k, t, x: 1.0)
    assert em[keys.index("AAA0")] == pytest.approx(34, abs=0.6)
    s = simulate_games(w, [(d, "AAA", "BBB"), (d + timedelta(7), "AAA", "BBB")], lambda k, t, x: 1.0, n=400, seed=1)
    assert ("AAA0", d) not in s.fp and ("AAA0", d + timedelta(7)) in s.fp


# --- roster spots ----------------------------------------------------------------------------

def _team(week_dates, n=14, hurt=(), weeks=8, **over):
    """One team of n players who play every other day; `hurt`: {player: games he's still out}."""
    days = {week_dates[0] + timedelta(2 * i): {"AAA", "ZZZ"} for i in range(7 * weeks // 2 + 1)}
    ps = [make_player(i, 1, "AAA", ANY, 40 - i, a=0.9, out_games=dict(hurt).get(i, 0)) for i in range(1, n + 1)]
    for p in ps:
        if p.espn_id in dict(hurt):
            p.injury_status = "OUT"
    st = make_state(ps, days, n_weeks=weeks, cfg_overrides=over)
    return st, sorted(days)


def test_no_rule_within_the_active_roster(week_dates):
    st, days = _team(week_dates, n=13, hurt={2: 3})
    assert roster_spots(st.rosters[1], days, st) is None and next_drops(st.rosters[1], st) == ([], None)


def test_somebody_goes_when_the_injured_player_is_back(week_dates):
    st, days = _team(week_dates, hurt={2: 3})
    r = st.rosters[1]
    assert st.active_size == 13 and next_drops(r, st) == ([14], days[3])        # the least valuable of the 14
    s = roster_spots(r, days, st)
    assert s[r.index(14)].tolist() == [1, 1, 1] + [0] * (len(days) - 3)         # his spot, until player 2 is back
    assert np.all(np.delete(s, r.index(14), axis=0) == 1)
    # someone else still out: he takes the IR slot, so nobody goes until he is back too
    st, days = _team(week_dates, hurt={2: 3, 5: 5})
    assert roster_spots(r, days, st)[r.index(14)].tolist() == [1] * 5 + [0] * (len(days) - 5)
    assert next_drops(r, st) == ([14], days[5])
    # nobody out at all: 14 healthy players is one too many right away
    st, days = _team(week_dates)
    assert roster_spots(r, days, st)[r.index(14)].sum() == 0 and next_drops(r, st)[1] == st.today


def test_out_for_the_season_keeps_the_ir_slot(week_dates):
    st, days = _team(week_dates, hurt={2: 3})
    st.players[2].avail = Availability(0.9, out_for_season=True)
    r = st.rosters[1]
    assert next_drops(r, st) == ([], None) and roster_spots(r, days, st) is None
    assert still_out(st.players[2], days[-1], st) == 1.0 and due_back(st.players[2], st) == date.max


def test_two_too_many_and_one_ir_slot(week_dates):
    st, days = _team(week_dates, n=15, hurt={2: 3})
    r = st.rosters[1]
    s = roster_spots(r, days, st)
    assert s[r.index(15)].sum() == 0                                            # one has to go today,
    assert s[r.index(14)].tolist() == [1, 1, 1] + [0] * (len(days) - 3)         # the next when player 2 is back
    # the first to go is hurt himself: he can't hold the IR slot for the other one after he's gone
    st, days = _team(week_dates, n=15, hurt={15: 99})
    s = roster_spots(r, days, st)
    assert s[r.index(15)].sum() == 0 and s[r.index(14)].sum() == 0


def test_chance_of_keeping_the_spot_matches_counting_every_case(week_dates):
    st, days = _team(week_dates, hurt={2: 1, 4: 1, 6: 1})
    q = {2: 4, 4: 8, 6: 12}
    for i, n in q.items():                                                      # back somewhere in a window of n days
        st.players[i].avail = Availability(0.9, back_from=days[0], back_by=days[0] + timedelta(n), rtp=0.9)
    s = roster_spots(st.rosters[1], days, st)[st.rosters[1].index(14)]
    for k, d in enumerate(days):
        out = [still_out(st.players[i], d, st) for i in q]
        want = sum(np.prod([o if x else 1 - o for o, x in zip(out, case)]) for case in product((0, 1), repeat=3) if any(case))
        assert s[k] == pytest.approx(want)
    assert np.all(np.diff(s) <= 1e-12) and 0 < s[-1] < 1


def test_the_dropped_players_games_leave_the_projection(week_dates):
    st, days = _team(week_dates, hurt={2: 3})
    r, (w1, w2) = st.rosters[1], st.cal.weeks[:2]
    without = [i for i in r if i != 14]
    assert week_dist(r, w1, st).M >= week_dist(without, w1, st).M
    assert week_dist(r, w2, st).M == pytest.approx(week_dist(without, w2, st).M)
    assert simulate_week(r, w2, st).q_day[r.index(14)].sum() == 0


def test_value_of_a_drop_counts_from_the_day_he_goes(week_dates):
    """A star who misses most of the season but is back by then isn't the one to drop: his missed games are over."""
    st, days = _team(week_dates, hurt={1: 20})
    star, last = st.players[1], st.players[14]
    worth = lambda p, k: p.mu * p.avail.base * sum(j >= k for j in range(len(days)))   # noqa: E731
    assert worth(star, 20) < worth(last, 0) and worth(star, 20) > worth(last, 20)
    assert next_drops(st.rosters[1], st) == ([14], days[20])


# --- trades and the simulators follow the same rule -------------------------------------------

def _trade_state(week_dates):
    days = {week_dates[0] + timedelta(2 * i): {"AAA", "ZZZ"} for i in range(8)}
    ps = [make_player(i, 1, "AAA", ANY, 40 - i, a=0.9) for i in range(1, 15)]
    ps += [make_player(100 + i, 2, "ZZZ", ANY, 40 - i, a=0.9) for i in range(1, 14)]
    ps += [make_player(200 + i, 0, "ZZZ", ANY, 10 - i, a=0.9) for i in range(1, 6)]
    for i, n in ((1, 6), (3, 3)):
        ps[i - 1].avail, ps[i - 1].injury_status = Availability(0.9, out_games=n), "OUT"
    st = make_state(ps, days, n_weeks=2, opponents={1: {1: 2, 2: 2}, 2: {1: 1, 2: 1}})
    st.ir = {1: {1}, 2: set()}
    return st, sorted(days)


def test_trade_moves_your_own_injured_player_to_the_open_ir_slot(week_dates):
    """Edwards (on IR) for three players, with Peterson hurt on the active roster: Peterson takes the IR slot, so
    two go now and the third when he is back."""
    st, days = _trade_state(week_dates)
    tr = Trade(1, 2, give=(1,), get=(103, 104, 105))
    new, moves = apply_trade(tr, st.rosters, st)
    assert len(moves[1][0]) == 2 and 3 in new[1] and len(new[1]) == 14
    later, day = next_drops(new[1], st)
    assert len(later) == 1 and day == days[3]
    r = evaluate(tr, st)
    assert any("once IR has to be emptied" in d and st.players[later[0]].name in d for d in r.drivers)


def test_simulator_drops_him_for_good(week_dates):
    st, days = _team(week_dates, hurt={2: 1})
    st.players[2].avail = Availability(0.9, back_from=days[0], back_by=days[-1])
    for i in range(1, 15):
        st.players[i].name = f"Player {i}"
    sh = roster_shares(st, days)
    assert set(k for k, _ in sh) == {"player 14"} and all(0 <= v < 1 for v in sh.values())
    n, keys = 4000, [f"player {i}" for i in range(1, 15)]
    # everyone plays every day and only player 14 is worth starting, so his starts show who still has him
    sims = GameSims({(k, d): np.full(n, 1.0 if k == "player 14" else 0.0) for k in keys for d in days},
                    {(k, d): np.ones(n, bool) for k in keys for d in days},
                    {(k, d): {"fp": 50.0 if k == "player 14" else 1.0} for k in keys for d in days})
    slots = slot_list(st.cfg)
    out = [fantasy_week(sims, {"A": keys}, [d], slots, {k: ANY for k in keys}, st.cfg["roster"]["slot_eligibility"], n,
                        spots=sh).totals["A"] for d in days]
    for d, t in zip(days, out):
        assert t.mean() == pytest.approx(sh.get(("player 14", d), 1.0), abs=0.03)
    assert all(np.all(b <= a) for a, b in zip(out, out[1:]))                    # once dropped, never back
