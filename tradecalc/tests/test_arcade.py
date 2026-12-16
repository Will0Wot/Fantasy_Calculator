"""The arcade look: the pixel font file, the sprites and the animated HTML pieces."""
from __future__ import annotations

import math
import re

import pandas as pd
import pytest

from tradecalc.ui import arcade as A
from tradecalc.ui import pixelfont as F
from tradecalc.ui import sprites as S


# ------------------------------------------------------------------------------------------ the font
def test_committed_font_matches_the_source():
    """tradecalc/static/tc-pixel.ttf is exactly what pixelfont.build() writes (re-run the module after
    changing a glyph)."""
    assert F.OUT.read_bytes() == F.build()


def test_glyphs_are_well_formed():
    for ch, spec in F.GLYPHS.items():
        rows = spec.split("/")
        assert len({len(r) for r in rows}) == 1, ch
        assert 1 <= len(rows) <= F.ROWS + 2, ch
        assert set(spec) <= set("#./"), ch
    for ch, (base, mark) in F.COMPOSITES.items():
        assert len(ch) == 1 and base in F.GLYPHS and (mark in F.ACCENTS or mark == "cedilla"), ch


def _area(loop):
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(loop, loop[1:] + loop[:1])) / 2


def test_outlines_wind_the_truetype_way():
    """Outer outlines clockwise (negative area with y up), holes counter-clockwise. (The "O" has round
    corners, so its sides only touch diagonally and it has no hole; the hollow square does.)"""
    o = F.contours(F.bitmap("□"))
    assert len(o) == 2
    areas = sorted(_area(c) for c in o)
    assert areas[0] < 0 < areas[1] and abs(areas[0]) > areas[1]
    assert all(_area(c) < 0 for c in F.contours(F.bitmap("T")))
    # two blobs touching only at a corner still trace into closed loops that cover every cell
    cells = {(0, 0): True, (1, 1): True}
    assert sorted(abs(_area(c)) for c in F.contours(cells)) == [1, 1]


def test_font_renders_every_character():
    ImageFont = pytest.importorskip("PIL.ImageFont")
    font = ImageFont.truetype(str(F.OUT), 16)
    for ch in F.charset():
        box = font.getbbox(ch)
        if ch in (" ", " "):
            assert font.getlength(ch) == F.SPACE_PX * 2
            continue
        assert box[2] > box[0] and box[3] > box[1], f"{ch!r} drew nothing"
        assert font.getlength(ch) == (F.width(ch) + 1) * 2, ch      # 2 screen px per font pixel at 16px
    assert font.getlength("1234567890") == 10 * 12                    # digits line up in columns


def test_accents_sit_above_the_letter():
    e, eacute = F.bitmap("e"), F.bitmap("é")
    assert set(e) < set(eacute)
    assert min(r for _, r in set(eacute) - set(e)) > max(r for _, r in e)
    assert max(r for _, r in F.bitmap("É")) == F.ROWS + 1          # two rows above a capital


# ------------------------------------------------------------------------------------------ sprites
@pytest.mark.parametrize("mood", ["ready", "happy", "sad", "wow"])
def test_every_mascot_is_a_clean_grid(mood):
    seeds = {}
    i = 0
    while len(seeds) < 4:
        seeds.setdefault(S.variant(f"t{i}"), f"t{i}")
        i += 1
    for seed in seeds.values():
        g = S.mascot_grid(seed, mood)
        assert len(g) == 18 and {len(r) for r in g} == {16}
        assert set("".join(g)) <= set(S.COLORS) | {"."}
    assert S.mascot_grid("x", mood) == S.mascot_grid("x", mood)


def test_variant_is_stable_and_varied():
    assert S.variant("espn:1:1") == S.variant("espn:1:1")
    assert len({S.variant(f"espn:1:{t}") for t in range(1, 13)}) > 1


def test_team_seed_ignores_how_the_id_was_stored():
    import numpy as np

    assert A.team_seed("espn:1", 5) == A.team_seed("espn:1", 5.0) == A.team_seed("espn:1", np.int64(5)) == "espn:1:5"
    assert A.team_seed("espn:1", "5") == "espn:1:5"
    assert A.team_seed("yahoo:9", "nba.l.9.t.4") == "yahoo:9:nba.l.9.t.4"
    assert A.team_seed("espn:1", float("nan")) == "espn:1:nan"          # no crash on a missing id


def test_outline_and_art():
    g = S.outlined(["Y"])
    assert g == [".K.", "KYK", ".K."]
    html = S.art(S.outlined(S.COIN), 2, "tc-coin")
    shadows = re.search(r'box-shadow:([^"]+)"', html).group(1).split(",")
    assert len(shadows) == sum(c != "." for r in S.outlined(S.COIN) for c in r)
    assert "<svg" not in html                     # Streamlit's sanitizer removes SVG


# ------------------------------------------------------------------------------------------ pieces
def test_stylesheet_survives_the_sanitizer():
    css = A.css()
    assert "<" not in css                         # a "<" makes Streamlit drop the whole style block
    assert "prefers-reduced-motion" in css and "tc-coin > i" in css


def _f(name="A", pts=1229.4, **kw):
    return A.Fighter(name, f"seed-{name}", pts, **kw)


def test_versus_escapes_names_and_counts_whole_points():
    h = A.versus(_f("<script>alert(1)</script>"), _f("B & co", 1255), 0.45, head="Week 9", banner="Underdog")
    assert "<script>" not in h and "&lt;script&gt;" in h and "B &amp; co" in h
    assert "--to:1229" in h and "--to:1255" in h and "--p:45.0" in h
    assert "Underdog" in h and "1,229" in h      # the number is also there for screen readers


@pytest.mark.parametrize("p,shown", [(1.7, "--p:100.0"), (-0.2, "--p:0.0"), (None, None), (math.nan, None)])
def test_meter_is_clamped_or_hidden(p, shown):
    h = A.versus(_f(), _f("B"), p)
    if shown:
        assert shown in h
    else:
        assert "tc-meter" not in h


def test_missing_points_show_a_dash():
    h = A.versus(_f(pts=None), _f("B", math.nan), 0.5)
    assert h.count('<span class="tc-score">–</span>') == 2


@pytest.mark.parametrize("verdict,tone,coins", [("ACCEPT", "tc-good", True), ("DECLINE", "tc-bad", False),
                                                ("FAIR-ISH", "tc-meh", False)])
def test_trade_battle_stamps_the_verdict(verdict, tone, coins):
    h = A.trade_battle(_f(mood="happy"), _f("B", mood="sad"), 0.77, -0.88, verdict, pts_you=35.4, pts_them=-31.0)
    assert f'tc-stamp {tone}' in h and verdict in h
    assert ("tc-coin" in h) == coins
    assert "+0.77" in h and "-0.88" in h and "+35.4 pts/week" in h


def test_odds_banner():
    assert A.odds_banner(0.62) == ("Favored · 62% to win", "good")
    assert A.odds_banner(0.38)[1] == "bad"
    assert A.odds_banner(0.5)[0].startswith("Toss-up")


def test_banner_escapes_and_draws():
    h = A.banner("Projected champion", "<b>Team</b>", "38% of seasons", burst="confetti")
    assert "&lt;b&gt;Team" in h and "tc-confetti" in h
    assert "tc-px" in A.banner("Last", "Team", mascot=("seed", "sad"))


# ------------------------------------------------------------------------------------------ scorecard
def _row(**kw):
    base = dict(week=8, win_prob=0.78, proj_points=870.0, proj_sd=90.0, opp_proj=728.0, opp_id=5, opp="Them",
                actual_points=748.0, opp_actual_points=775.0, result="L", graded=True, upset=True)
    base.update(kw)
    return pd.Series(base)


def test_week_card_crowns_the_winner_and_calls_the_upset():
    from tradecalc.tracking_page import week_card

    h = week_card(_row(), "Us", "Them", 1, "espn:1")
    assert "Loss · upset! · 748–775" in h and "tc-bad" in h
    left, right = h.split('class="tc-mid"')
    assert "tc-crown" in right and "tc-crown" not in left
    assert "tc-wow" in left and "tc-happy" in right          # the favorite didn't see it coming

    h = week_card(_row(result="W", upset=False, actual_points=900.0), "Us", "Them", 1, "espn:1")
    assert h.startswith('<div class="tc-card"') and "Win · 900–775" in h
    assert "tc-crown" in h.split('class="tc-mid"')[0]

    h = week_card(_row(graded=False, result=""), "Us", "Them", 1)
    assert "not finished" in h and "tc-crown" not in h and "Favored · 78% to win" in h
    assert "nan" not in week_card(_row(graded=False, result="", proj_sd=float("nan")), "Us", "Them", 1)
    assert week_card(_row(opp_id=5.0), "Us", "Them", 1, "k") == week_card(_row(opp_id=5), "Us", "Them", 1, "k")
