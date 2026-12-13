"""Team scorecard: weeks vs projection, a player's gap split into games and scoring, outliers, league table."""
import pandas as pd
import pytest

from tradecalc import scorecard as SC


def _tables():
    m = pd.DataFrame([
        # week 1: team 1 (renamed later) a 40% underdog who won; team 2 the 60% favorite who lost
        dict(week=1, kind="pre-week", as_of="2026-10-20", team_id=1, team="Old Name", opp_id=2, opp="B",
             proj_points=1000.0, proj_sd=100.0, win_prob=0.4, actual_points=1150.0, opp_actual_points=1100.0, won=1.0),
        dict(week=1, kind="pre-week", as_of="2026-10-20", team_id=2, team="B", opp_id=1, opp="Old Name",
             proj_points=1080.0, proj_sd=100.0, win_prob=0.6, actual_points=1100.0, opp_actual_points=1150.0, won=0.0),
        dict(week=1, kind="in-week", as_of="2026-10-22", team_id=1, team="Old Name", opp_id=2, opp="B",
             proj_points=1100.0, proj_sd=60.0, win_prob=0.55, banked_points=400.0, actual_points=1150.0,
             opp_actual_points=1100.0, won=1.0),
        # week 2: team 1 a 70% favorite who lost by scoring under projection; not an upset for team 2's sake below
        dict(week=2, kind="pre-week", as_of="2026-10-26", team_id=1, team="New Name", opp_id=2, opp="B",
             proj_points=1200.0, proj_sd=100.0, win_prob=0.7, actual_points=1050.0, opp_actual_points=1120.0, won=0.0),
        dict(week=2, kind="pre-week", as_of="2026-10-26", team_id=2, team="B", opp_id=1, opp="New Name",
             proj_points=1100.0, proj_sd=100.0, win_prob=0.3, actual_points=1120.0, opp_actual_points=1050.0, won=1.0),
        # week 3 not played yet
        dict(week=3, kind="pre-week", as_of="2026-11-02", team_id=1, team="New Name", opp_id=2, opp="B",
             proj_points=1150.0, proj_sd=100.0, win_prob=0.5, actual_points=None, opp_actual_points=None, won=None),
    ])
    p = pd.DataFrame([
        # listed out, played anyway: the whole gap is games
        dict(week=1, team_id=1, player="Star", pro_team="SAS", status="OUT", proj_fppg=60.0, proj_games=0.5,
             proj_points=30.0, games_played=2, actual_points=124.0, actual_fppg=62.0),
        # hot shooting week
        dict(week=1, team_id=1, player="Shooter", pro_team="OKC", status="ACTIVE", proj_fppg=22.0, proj_games=3.0,
             proj_points=66.0, games_played=3, actual_points=132.0, actual_fppg=44.0),
        # didn't play
        dict(week=1, team_id=1, player="Hurt", pro_team="MIN", status="ACTIVE", proj_fppg=30.0, proj_games=2.0,
             proj_points=60.0, games_played=0, actual_points=0.0, actual_fppg=None),
        dict(week=2, team_id=1, player="Star", pro_team="SAS", status="ACTIVE", proj_fppg=60.0, proj_games=3.0,
             proj_points=180.0, games_played=3, actual_points=150.0, actual_fppg=50.0),
        dict(week=3, team_id=1, player="Star", pro_team="SAS", status="ACTIVE", proj_fppg=60.0, proj_games=3.0,
             proj_points=180.0, games_played=None, actual_points=None, actual_fppg=None),
    ])
    return {"matchups": m, "players": p, "standings": pd.DataFrame()}


def test_team_weeks_and_summary():
    t = _tables()
    w = SC.team_weeks(t, 1)
    assert list(w.week) == [1, 2, 3] and list(w.result) == ["W", "L", ""]
    assert w.opp.tolist() == ["B", "B", "B"] and w.opp_proj.tolist()[:2] == [1080.0, 1100.0] and pd.isna(w.opp_proj[2])
    assert w.loc[0, "diff"] == 150 and w.loc[1, "diff"] == -150 and pd.isna(w.loc[2, "diff"])
    assert list(w.upset) == [True, True, False]          # won as an underdog, lost as a favorite
    s = SC.season_summary(w)
    assert (s["record"], s["exp_record"], s["beat"], s["best"], s["worst"]) == ("1-1", "1-1", 1, (1, 150.0), (2, -150.0))
    assert s["chance_wins"] == pytest.approx(1.1) and s["upsets_for"] == 1 and s["upsets_against"] == 1
    assert SC.latest_names(t["matchups"])[1] == "New Name"


def test_a_players_gap_splits_exactly_into_games_and_scoring():
    pl = SC.week_players(_tables(), 1, 1)
    assert (pl["from_games"] + pl["from_scoring"] - pl["diff"]).abs().max() < 1e-9
    star = pl[pl.player == "Star"].iloc[0]
    assert star.from_games == pytest.approx(60 * 1.5) and star.why == "played 2 games while listed out"
    assert pl[pl.player == "Shooter"].iloc[0].why == "44.0 a game (22.0 projected)"
    assert pl[pl.player == "Hurt"].iloc[0].why == "didn't play"
    assert list(pl.player) == ["Star", "Shooter", "Hurt"]             # biggest gain first (+94, +66, -60)


def test_week_story_and_outliers():
    t = _tables()
    w = SC.team_weeks(t, 1)
    pl = SC.week_players(t, 1, 1)
    story = SC.week_story(w.iloc[0], pl)
    assert story["total"] == 150 and story["games"] + story["scoring"] + story["lineup"] == pytest.approx(150)
    up, down = SC.outliers(pl)
    assert list(up.player) == ["Star", "Shooter"] and list(down.player) == ["Hurt"]


def test_unplayed_week_has_projections_only():
    pl = SC.week_players(_tables(), 1, 3)
    assert len(pl) == 1 and pd.isna(pl.loc[0, "diff"]) and pl.loc[0, "why"] == ""


def test_league_table_and_in_week_path():
    t = _tables()
    lt = SC.league_table(t)
    assert list(lt.team_id) == [2, 1]                                    # +40 beats 0 over two weeks
    one = lt[lt.team_id == 1].iloc[0]
    assert one["diff"] == 0 and one.wins == 1 and one.chance_wins == pytest.approx(1.1)
    path = SC.in_week_path(t, 1, 1)
    assert list(path.kind) == ["pre-week", "in-week"] and list(path.win_prob) == [0.4, 0.55]
    sp = SC.season_players(t, 1)
    assert set(sp.week) == {1, 2} and sp[(sp.week == 2)].iloc[0]["diff"] == -30
