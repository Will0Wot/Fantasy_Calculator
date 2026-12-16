"""The Matchup court's card: what Streamlit's sanitizer lets through, the court's data in its attribute, the
script, the projected final, and the court's sprite parts."""
import html
import json
import re
import shutil
import subprocess
from datetime import date
from types import SimpleNamespace

import pytest

from tradecalc import playbyplay as PB
from tradecalc.ui import livecourt as LC
from tradecalc.ui import sprites as S

WEEK = SimpleNamespace(number=9, start=date(2026, 12, 14), end=date(2026, 12, 20))
LABELS = ["MON DEC 14", "TUE DEC 15", "WED DEC 16", "THU DEC 17", "FRI DEC 18", "SAT DEC 19", "SUN DEC 20"]
SEEDS = ("espn:1:1", "espn:1:6")
SANITIZER = re.compile(r"<[/\w!]")            # a script or style whose text matches this is dropped
ATTRIBUTE = re.compile(r"((--!?|])>)|</(style|script|title|xmp|textarea|noscript|iframe|noembed|noframes)", re.I)


def court(status="live", plays=None, *, line="Next tip 7:00 PM EST", poll=40, on_air=False, source="espn"):
    if plays is None:
        plays = [PB.Play("1.0.5.0", 1, 0, 'Al "The </b>" Ok', "5", 24.5, "20 PTS 3 3PM", "three"),
                 PB.Play("1.1.6.0", 1, 1, "Bo & Co", "", -2.0, "", "turnover"),
                 PB.Play("3.0.5.0", 3, 0, 'Al "The </b>" Ok', "5", 4.5, "+2 PTS +1 REB", "layup", True)]
    score = (sum(p.pts for p in plays if p.team == 0), sum(p.pts for p in plays if p.team == 1))
    feed = PB.Feed(status, plays, score, 3 if status == "live" else None, LABELS, source)
    return PB.Court(feed, line, poll, on_air)


def render(c=None, names=("</script><script>alert(1)</script>", 'A & "B"'), **kw):
    return LC.card(c or court(), key="espn:1:9:1:6:2026-12-16", week=WEEK, names=names, seeds=SEEDS, **kw)


def split(page):
    body, js = page.split("<script>", 1)
    assert js.endswith("</script>") and js.count("</script>") == 1
    return body, js[:-len("</script>")]


def data_of(body):
    raw = re.search(r'data-court="([^"]*)"', body).group(1)
    return raw, json.loads(html.unescape(raw))


# ------------------------------------------------------------------------------------------ the card
def test_names_and_lines_never_reach_the_page_as_markup():
    page = render()
    assert page.count("<script") == 1                               # the court's own, and nothing a name brought
    body, _ = split(page)
    assert set(re.findall(r"<(\w+)", body)) <= {"div", "span", "canvas", "ol", "li", "b", "i", "button"}
    assert "&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; 29" in body       # as text, in the label
    raw, data = data_of(body)
    assert not ATTRIBUTE.search(html.unescape(raw))               # DOMPurify would drop the whole attribute
    assert "<" not in html.unescape(raw) and ">" not in html.unescape(raw)
    assert [t["name"] for t in data["teams"]] == ["</script><script>alert(1)</script>", 'A & "B"']
    assert data["plays"][0] == ["1.0.5.0", 1, 0, 'Al "The </b>" Ok', "5", 24.5, "20 PTS 3 3PM", "three", 0]
    assert data["plays"][2][-1] == 1                                # tonight's play is live
    assert all(len(t["looks"]) == 2 and len(t["looks"][0]) == 5 for t in data["teams"])


def test_the_card_reads_without_the_script():
    body, _ = split(render(court(on_air=True)))
    assert '<span class="tc-lc-pts" data-s="0">29</span>' in body and 'data-s="1">-2</span>' in body
    assert "● LIVE" in body and "DAY 3 OF 7" in body
    ticker = re.search(r'<ol class="tc-lc-ticker"[^>]*>(.*?)</ol>', body).group(1)
    assert ticker.index("+2 PTS +1 REB") < ticker.index("Bo &amp; Co")      # newest first
    assert body.count("<li>") == 3                                   # every play, for screen readers
    assert 'aria-label="The court, week 9: ' in body and ', day 3"' in body
    assert 'data-act="replay"' in body and "tc-lc-off" in body       # the script shows the buttons
    _, data = data_of(body)
    assert data["more"] is True and data["onAir"] is True and data["tonight"] == "Next tip 7:00 PM EST"


def test_before_the_week():
    body, _ = split(render(court("pregame", [], line="", poll=None)))
    assert "Tips off Mon Dec 14" in body and "TIP-OFF" in body
    assert "Week 9 tips off Mon Dec 14" in body                      # under the court, as a sentence
    assert "data-act" not in body                                    # nothing to replay yet
    _, data = data_of(body)
    assert data["more"] is False and data["plays"] == [] and data["tonight"] == "Week 9 tips off Mon Dec 14"


def test_final_and_the_totals_fallback():
    body, _ = split(render(court("final", line="", poll=None, source="totals")))
    assert "<span>Final</span>" in body and "FINAL" in body
    assert "Player box scores didn't load" in body


def test_points_read_like_the_script_shows_them():
    assert [LC.fmt(v) for v in (318.0, 24.5, 2.25, 0.04, -0.04, 1e-9)] == ["318", "24.5", "2.3", "0", "0", "0"]
    assert [LC.signed(v) for v in (4.5, 0, -2, -0.25)] == ["+4.5", "+0", "-2", "-0.3"]


# ------------------------------------------------------------------------------------------ the script
def test_the_script_survives_the_sanitizer():
    _, js = split(LC.script())
    assert not SANITIZER.search(js)
    assert "__SPRITES__" not in js and '"glyphs":' in js
    assert "innerHTML" not in js and "insertAdjacentHTML" not in js     # text only through textContent


@pytest.mark.skipif(shutil.which("node") is None, reason="needs node")
def test_the_script_parses(tmp_path):
    _, js = split(LC.script())
    f = tmp_path / "court.js"
    f.write_text(js, encoding="utf-8")
    out = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr


# ------------------------------------------------------------------------------------------ the projection
def test_projection():
    page = LC.projection(("<b>You</b>", "Them"), (1225.4, 1246.0), (121.2, 97.0), 0.4567, banner="Coin flip",
                         tone="mid", tags=("You · 5-3", "3-5"), right="5 days to play")
    assert "&lt;b&gt;You&lt;/b&gt;" in page and "<b>You" not in page
    assert "1,225" in page and "± 121" in page and "--p:45.7" in page and "46%" in page and "54%" in page
    assert 'class="tc-banner tc-mid">Coin flip' in page and "5 days to play" in page
    assert "tc-meter" not in LC.projection(("A", "B"), (1, 2), (1, 1), float("nan"))
    assert "--p:100.0" in LC.projection(("A", "B"), (1, 2), (1, 1), 1.7)


# ------------------------------------------------------------------------------------------ the sprites
def compose(sp, lk, arms="down", legs="stand", face="ready"):
    """A court player put together from parts, the way livecourt.js does it."""
    g = [list(r) for r in sp["base"]]

    def over(layer):
        for y, row in layer.items():
            for x, c in enumerate(row):
                if c != ".":
                    g[int(y)][x] = c

    over(sp["legs"][legs])
    over(sp["hair"][lk.hair])
    over(sp["faces"][face])
    if lk.shades:
        over(sp["shades"])
    over(sp["arms"][arms])
    for x0, ch in zip(sp["numx"][str(len(lk.number))], lk.number):
        for dy, row in enumerate(sp["digits"][ch].split("/")):
            for dx, c in enumerate(row):
                if c == "#":
                    g[16 + dy][x0 + dx] = "T"
    return ["".join(r) for r in g]


def test_court_players_standing_are_the_heat_check_ballers():
    sp = S.court_sprites()
    for seed in ("espn:1:1", "espn:1:6", "espn:1:1/2", "x", "y/2", "espn:9:12"):
        lk = S.look(seed)
        assert compose(sp, lk) == S.grid(lk), seed


def test_every_pose_is_a_clean_grid():
    sp = S.court_sprites()
    for layer in [*sp["arms"].values(), *sp["legs"].values()]:
        assert all(0 <= int(y) < S.H and len(row) == S.W for y, row in layer.items())
    lk = S.look("espn:1:1")
    for arms in sp["arms"]:
        for legs in sp["legs"]:
            g = compose(sp, lk, arms, legs)
            assert len(g) == S.H and all(len(r) == S.W for r in g)
    assert sp["arms"]["dribL"] == {y: r[::-1] for y, r in sp["arms"]["dribR"].items()}
    assert all(len(set(map(len, f))) == 1 for f in sp["ball"] + sp["fire"])
    assert len(json.dumps(sp)) < 20_000                              # one copy in every court card
