"""Heat check: streaks and the players' states, the standings order, last week's high and low scores, this
week's chances; and the court's HTML."""
from datetime import timedelta

import pytest

from tradecalc import heatcheck as HC
from tradecalc.tests.conftest import make_player, make_state


@pytest.mark.parametrize("results,expected", [
    ([], ("idle", "READY", "ready")),
    (["W"], ("idle", "WON LAST WEEK", "happy")),
    (["L", "W", "W"], ("hot", "HOT HAND", "happy")),
    (list("WWWWW"), ("fire", "ON FIRE", "grin")),
    (["W", "L", "L"], ("rain", "UNDER A CLOUD", "sad")),
    (list("LLLL"), ("storm", "IN A SLUMP", "cry")),
    (["L", "L", "W"], ("idle", "BOUNCED BACK", "happy")),
    (list("WWWWL"), ("idle", "STREAK SNAPPED", "ready")),
    (["W", "L"], ("idle", "LOST LAST WEEK", "ready")),
    (["W", "W", "T"], ("idle", "TIED LAST WEEK", "ready")),
])
def test_classify(results, expected):
    assert HC.classify(results) == expected


def test_streak_of():
    assert HC.streak_of(list("LWLWWWWL")) == ("L", 1)
    assert HC.streak_of(list("LLLWWWWW")) == ("W", 5)
    assert HC.streak_of([]) == ("", 0)


def _m(week, home, away, hp, ap):
    return {"week": week, "home": home, "away": away, "home_total": hp, "away_total": ap, "winner": "UNDECIDED"}


@pytest.fixture
def league(week_dates):
    """Four teams, three weeks over, week 4 on. Team 1 won all three; 2 and 4 tied in week 2."""
    st = make_state([make_player(t, t, "AAA", ["PG"], 20) for t in range(1, 5)], {d: {"AAA"} for d in week_dates},
                    n_weeks=4)
    st.today = week_dates[0] + timedelta(days=21)
    st.league.matchups = [_m(1, 1, 2, 900, 800), _m(1, 3, 4, 700, 750),
                          _m(2, 1, 3, 950, 600), _m(2, 2, 4, 820, 820),
                          _m(3, 1, 4, 1000, 500), _m(3, 2, 3, 400, 640),
                          _m(4, 1, 2, 0, 0), _m(4, 3, 4, 0, 0)]
    return st


def test_team_forms_rank_streaks_and_last_weeks_scores(league):
    forms = HC.team_forms(league, live=False)
    by = {f.team_id: f for f in forms}
    assert [f.team_id for f in forms] == [1, 4, 3, 2]          # wins (a tie is half), then points
    assert [f.rank for f in forms] == [1, 2, 3, 4]
    assert by[1].results == ["W", "W", "W"] and (by[1].streak, by[1].state, by[1].label) == ("W3", "fire", "ON FIRE")
    assert (by[3].streak, by[3].label) == ("W1", "BOUNCED BACK")
    assert by[2].record == "0-2-1" and by[2].wins == 0.5 and by[4].record == "1-1-1"
    assert by[1].hi_score and by[1].last_pts == 1000 and by[2].brick and not by[3].brick
    assert by[1].p_week is None                                  # live=False
    hl = HC.headline(forms)
    assert hl["leader"] is by[1] and hl["hottest"] is by[1] and hl["coldest"] is None and hl["high"] is by[1]


def test_nobody_leads_before_a_week_is_over(league):
    league.today = league.cal.weeks[0].start
    forms = HC.team_forms(league, live=False)
    assert all(f.state == "idle" and f.label == "READY" and not f.results for f in forms)
    assert HC.headline(forms) == {"leader": None, "hottest": None, "coldest": None, "high": None}


def test_this_weeks_chances_add_up(week_dates):
    ps = [make_player(i, 1, "AAA", ["PG", "SG", "SF", "PF", "C"], 30 - i) for i in range(1, 14)]
    ps += [make_player(i, 2, "BBB", ["PG", "SG", "SF", "PF", "C"], 70 - i) for i in range(21, 34)]   # 49 down to 37
    st = make_state(ps, {d: {"AAA", "BBB"} for d in week_dates[:3]}, opponents={1: {1: 2}, 2: {1: 1}})
    a, b = sorted(HC.team_forms(st), key=lambda f: f.team_id)
    assert (a.week, a.opp, b.opp) == (1, 2, 1)
    assert a.p_week == pytest.approx(1 - b.p_week) and b.p_week > 0.5           # team 2 is much stronger


def test_court_draws_every_team_with_its_weather(league):
    from tradecalc.ui import arcade as A
    from tradecalc.ui import court
    from tradecalc.ui import sprites as S

    forms = HC.team_forms(league, live=False)
    forms[2].name = "<script>alert(1)</script>"
    forms[3].results, forms[3].streak, forms[3].state, forms[3].face = ["L", "L", "L"], "L3", "storm", "cry"
    ids = [f.team_id for f in forms]
    h = court.court(forms, {t: S.look(f"k:{t}") for t in ids}, {t: A.team_kit(t, ids) for t in ids}, 24, me=4)
    cards = h.split('<div class="tc-hc-card')[1:]
    assert len(cards) == 4 and "<script>" not in h and "&lt;script&gt;" in h
    assert "tc-fire" in cards[0] and "tc-crown" in cards[0] and all("tc-crown" not in c for c in cards[1:])
    assert "1P" in cards[1] and "tc-me" in cards[1] and "1P" not in cards[0]
    assert "tc-cloud" in cards[3] and "tc-bolt" in cards[3] and "tc-rest" in cards[3]
    assert "High score 1,000" in cards[0] and "Brick 400" in cards[3]
    assert 'aria-label="1. ' in cards[0] and "on fire (W3)" in cards[0]
    assert cards[0].count("<i") >= 24                            # the season strip has a slot for every week
    assert "tc-legend" in court.legend()


def test_season_strip_marks_the_week_being_played():
    from tradecalc.ui import court

    f = HC.Form(1, "A", results=["W", "L", "T"], week=4)
    strip = court.season_strip(f, 6)
    assert strip.count("<i") == 6 and "--n:6" in strip
    assert strip.index("tc-w") < strip.index("tc-l") < strip.index("tc-t") < strip.index("tc-now")
