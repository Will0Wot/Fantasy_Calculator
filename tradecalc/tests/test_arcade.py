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
@pytest.mark.parametrize("face", sorted(S.FACES))
@pytest.mark.parametrize("hair", sorted(S.HAIR))
def test_every_baller_is_a_clean_grid(hair, face):
    for shades in (False, True):
        for number in ("7", "23"):
            g = S.grid(S.Look(hair, 3, 0, shades, number), face)
            assert len(g) == S.H and {len(r) for r in g} == {S.W}
            assert set("".join(g)) <= set(S.BALLER_COLORS) | {"."}
    for layer in (S.HAIR[hair], S.FACES[face], S.SHADES):          # layers paint whole rows inside the grid
        assert all(0 <= r < S.H and len(row) == S.W for r, row in layer.items())


def test_look_is_stable_and_varied():
    assert S.look("espn:1:1") == S.look("espn:1:1")
    looks = [S.look(f"espn:1:{t}") for t in range(1, 13)]
    assert len({lk.hair for lk in looks}) > 1 and len({lk.number for lk in looks}) > 1
    assert all(lk.hair in S.HAIR and 0 <= int(lk.number) <= 99 for lk in looks)


def test_every_team_gets_its_own_kit():
    ids = list(range(1, 13))
    assert len({A.team_kit(t, ids) for t in ids}) == 12
    assert A.team_kit(5, ids) == A.team_kit(5, list(reversed(ids)))      # order of the list doesn't matter


def test_baller_is_layers_and_colour_variables():
    lk = S.Look("afro", 1, 2, True, "91")
    h = S.baller(lk, "grin", S.KITS[0])
    assert 'class="tc-px tc-bl tc-h-afro tc-m-grin"' in h and "tc-l3" in h          # shades layer
    assert "tc-n1 tc-d9" in h and "tc-n2 tc-d1" in h and f"--j:{S.KITS[0].j}" in h
    assert "tc-n0 tc-d7" in S.baller(S.Look(number="7"))                           # one digit, centred
    assert "tc-m-ready" in S.baller(lk, "not-a-face") and "--j:var(--tc-side)" in S.baller(lk)
    css = S.baller_css()
    assert ".tc-h-afro > .tc-l1" in css and ".tc-m-cry > .tc-l2" in css and ".tc-bl > .tc-d0" in css


def test_effects_are_flip_books():
    frames = [S.flames(f) for f in range(3)]
    assert all(len(f) == S.FLAME_H and {len(r) for r in f} == {S.FLAME_W} for f in frames)
    assert frames[0] != frames[1] != frames[2] and S.rain(0) != S.rain(1)
    fx = S.fx_css()
    for name in ("tc-fire", "tc-embers", "tc-rain"):
        assert f"@keyframes {name} " in fx and f".{name} > i" in fx and "steps(1) infinite" in fx


def test_outline_and_art():
    g = S.outlined(["Y"])
    assert g == [".K.", "KYK", ".K."]
    html = S.art(S.outlined(S.CROWN), 2, "tc-x")
    shadows = re.search(r'box-shadow:([^"]+)"', html).group(1).split(",")
    assert len(shadows) == sum(c != "." for r in S.outlined(S.CROWN) for c in r)
    assert "<svg" not in html                     # Streamlit's sanitizer removes SVG
    assert "font-size" not in S.art(["Y"], None)  # sized by its parent


def test_favicon_matches_the_source():
    """tradecalc/static/favicon.png is exactly what sprites.favicon() writes (python -m tradecalc.ui.sprites)."""
    assert S.FAVICON.read_bytes() == S.favicon()
    Image = pytest.importorskip("PIL.Image")
    import io

    im = Image.open(io.BytesIO(S.favicon()))
    assert im.size == (36, 36) and im.mode == "RGBA" and im.getpixel((0, 0))[3] == 0


# ------------------------------------------------------------------------------------------ pieces
def test_stylesheet_survives_the_sanitizer():
    css = A.css()
    assert "<" not in css                         # a "<" makes Streamlit drop the whole style block
    assert "prefers-reduced-motion" in css and ".tc-bl > .tc-l0" in css and "@keyframes tc-fire" in css
    for placeholder in ("TAB", "BTN", "PRIMARY", "ZIGZAG", "LIGHTVARS", "DARKVARS"):
        assert placeholder not in css


def test_tabs_crackle_on_hover():
    css = A.css()
    assert '[data-testid="stTab"]:hover p' in css and "@keyframes tc-zap" in css and "@keyframes tc-arc" in css
    z0, z1 = A._zigzag(0), A._zigzag(1)
    assert z0 != z1 and z0.count("%") == z1.count("%") == 36          # same 18 points, so the flip is clean
    assert "trade" not in css.lower()


def _f(name="A", pts=1229.4, **kw):
    return A.Fighter(name, f"seed-{name}", pts, **kw)


def test_versus_escapes_names_and_counts_whole_points():
    h = A.versus(_f("<script>alert(1)</script>"), _f("B & co", 1255), 0.45, head="Week 9", banner="Underdog")
    assert "<script>" not in h and "&lt;script&gt;" in h and "B &amp; co" in h
    assert "--to:1229" in h and "--to:1255" in h and "--p:45.0" in h
    assert "Underdog" in h and "1,229" in h      # the number is also there for screen readers
    assert h.count("tc-bl") == 2 and "--j:var(--tc-side)" in h      # both players wear their side's colour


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


def test_odds_banner():
    assert A.odds_banner(0.62) == ("Favored · 62% to win", "good")
    assert A.odds_banner(0.38)[1] == "bad"
    assert A.odds_banner(0.5)[0].startswith("Toss-up")


def test_banner_escapes_and_draws():
    h = A.banner("Projected champion", "<b>Team</b>", "38% of seasons", burst=True)
    assert "&lt;b&gt;Team" in h and "tc-confetti" in h
    h = A.banner("Last", "Team", player=(S.look("seed"), S.KITS[3], "cry"))
    assert "tc-bl" in h and "tc-m-cry" in h and f"--j:{S.KITS[3].j}" in h


def test_scoreboard_and_wordmark_escape():
    h = A.scoreboard([("Week", "9 · DEC 14–20"), ("<i>", "<b>x</b>")], note="a < b")
    assert "&lt;b&gt;x" in h and "<b>" not in h and "a &lt; b" in h and 'role="group"' in h
    assert "&lt;script&gt;" in A.wordmark("<script>")


def test_today_cells(week_dates):
    from datetime import timedelta

    from tradecalc.tests.conftest import make_player, make_state

    st = make_state([make_player(1, 1, "AAA", ["PG"], 20)], {week_dates[0]: {"AAA"}}, n_weeks=2)
    assert A.today_cells(st) == [("Today", "MON OCT 26"), ("Week", "1 · OCT 26–NOV 1"), ("Day", "1 OF 7"),
                                 ("Left", "7 DAYS")]
    st.real_today = week_dates[0] - timedelta(days=3)
    assert A.today_cells(st)[1] == ("Opening night", "MON OCT 26")
    st.real_today = week_dates[0] + timedelta(days=20)
    assert A.today_cells(st)[1] == ("Season", "Final")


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
