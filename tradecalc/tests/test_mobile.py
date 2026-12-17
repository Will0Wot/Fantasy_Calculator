"""The phone app (mobile/, tradecalc/mobile.py): the built site, its icons, the snapshot's app section, and the
phone's play-by-play (mobile/plays.js) agreeing with playbyplay.py play by play on the same box scores."""
import copy
import json
import shutil
import struct
import subprocess
import sys
from dataclasses import astuple
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from tradecalc import mobile as M
from tradecalc import playbyplay as PB
from tradecalc.tests.test_playbyplay import FIRST, WEEK, day, entry

TZ = ZoneInfo("America/New_York")
PLAYS_JS = M.SRC / "plays.js"
NODE = shutil.which("node")
needs_node = pytest.mark.skipif(NODE is None, reason="node is not installed")


def png_size(data: bytes) -> tuple[int, int]:
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    return struct.unpack(">II", data[16:24])


@pytest.fixture(scope="module")
def snap_file(tmp_path_factory):
    from tradecalc.tests.test_discord_bot import fixture_snapshot

    path = tmp_path_factory.mktemp("snap") / "snapshot.json"
    path.write_text(json.dumps(fixture_snapshot()), encoding="utf-8")
    return path


@pytest.fixture(scope="module")
def site(tmp_path_factory, snap_file):
    out = tmp_path_factory.mktemp("site")
    return out, M.build(out, snap_file)


# ------------------------------------------------------------------------------------------ the site
def test_build_writes_every_file_with_nothing_left_to_fill_in(site):
    out, sizes = site
    assert set(sizes) == {"index.html", "app.css", "plays.js", "sound.js", "court.js", "app.js", "sw.js",
                          "manifest.webmanifest", "tc-pixel.ttf", "favicon.png", "apple-touch-icon.png", "icon-192.png",
                          "icon-512.png", "snapshot.json"}
    for name in ("index.html", "app.css", "app.js", "sound.js", "court.js", "sw.js"):
        text = (out / name).read_text(encoding="utf-8")
        for mark in ("__V__", "__NAME__", "__SHORT__", "__NIGHT__", "__GLYPH_", "__ART__", "__SITE__", "__SPRITES__",
                     "__VERSION__", "__SHELL__", "__SHOP__", "__API__", "ZIGZAG0", "ZIGZAG1"):
            assert mark not in text, (name, mark)
    page = (out / "index.html").read_text(encoding="utf-8")
    assert "<title>Test League</title>" in page and 'rel="manifest"' in page and "apple-touch-icon.png" in page
    assert "viewport-fit=cover" in page                     # the notch: the app pads itself with the safe areas


def test_the_build_needs_only_the_standard_library(tmp_path, snap_file):
    """GitHub Pages builds the app with a bare Python (pages.yml installs nothing)."""
    code = ("import sys, runpy\n"
            "for m in ('pandas', 'numpy', 'scipy', 'requests', 'httpx', 'streamlit', 'typer', 'yaml', 'openpyxl'):\n"
            "    sys.modules[m] = None\n"
            f"sys.argv = ['tradecalc.mobile', '--out', {str(tmp_path / 'site')!r}, '--snapshot', {str(snap_file)!r}]\n"
            "runpy.run_module('tradecalc.mobile', run_name='__main__')\n")
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, cwd=M.SRC.parent)
    assert r.returncode == 0, r.stderr
    assert (tmp_path / "site" / "app.js").exists()


def test_every_asset_is_versioned_and_kept_for_offline(site):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    version = page.split('data-v="')[1].split('"')[0]
    assert len(version) == 10
    for js in ("plays.js", "sound.js", "court.js", "app.js"):
        assert f'src="{js}?v={version}"' in page
    assert f'href="app.css?v={version}"' in page
    worker = (out / "sw.js").read_text(encoding="utf-8")
    shell = json.loads(worker.split("const SHELL = ")[1].split(";\n")[0])
    assert f'"{version}"' in worker
    assert {"./", "index.html", f"app.css?v={version}", f"app.js?v={version}", f"sound.js?v={version}", "tc-pixel.ttf",
            "icon-192.png"} <= set(shell)
    assert "snapshot.json" not in shell                     # the day's numbers come from the network first


def test_the_same_sources_build_the_same_version(site, snap_file, tmp_path):
    out, _ = site
    M.build(tmp_path, snap_file)
    assert (tmp_path / "index.html").read_text() == (out / "index.html").read_text()


def test_manifest_and_icons_make_it_installable(site):
    out, _ = site
    man = json.loads((out / "manifest.webmanifest").read_text(encoding="utf-8"))
    assert man["display"] == "standalone" and man["start_url"] == "./" and man["scope"] == "./"
    assert man["name"] == "Test League" and len(man["short_name"]) <= 12
    assert {"192x192", "512x512"} <= {i["sizes"] for i in man["icons"]}
    assert any(i["purpose"] == "maskable" for i in man["icons"])
    for name, px in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        data = (out / name).read_bytes()
        assert png_size(data) == (px, px) and len(data) < 20_000


def test_the_ball_stays_inside_the_maskable_safe_zone():
    g = M.icon_grid(32)
    ball = [(x + 0.5, y + 0.5) for y, row in enumerate(g) for x, c in enumerate(row) if c in "KSOoL"]
    assert len(ball) > 250
    assert all(((x - 16) ** 2 + (y - 16) ** 2) ** 0.5 <= 0.4 * 32 for x, y in ball)
    small = M.icon_grid(30)
    assert len(small) == 30 and all(len(r) == 30 for r in small)
    with pytest.raises(ValueError):
        M.icon(100)


def test_the_site_carries_the_court_and_the_arcade_look(site):
    out, _ = site
    css = (out / "app.css").read_text(encoding="utf-8")
    assert ".tc-lc-board" in css and ".tc-hc-card" in css and ".m-tabs" in css and "tc-pixel.ttf" in css
    court = (out / "court.js").read_text(encoding="utf-8")
    assert "window.tcCourt" in court and '"base":' in court
    app = (out / "app.js").read_text(encoding="utf-8")
    assert M.SITE_URL in app and '"hairTop"' in app


def test_the_site_has_the_shop_tab_and_the_recap_show(site):
    from tradecalc import shop

    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    assert page.count('role="tab"') == 6 and page.count('role="tabpanel"') == 6
    tab = page.split('id="tab-shop"')[1].split("</button>")[0]
    assert "m-glyph" in tab and "<span>Shop</span>" in tab and 'class="m-dot"' in tab
    assert 'id="show"' in page and 'data-act="skip-show"' in page and 'data-act="close-show"' in page
    css = (out / "app.css").read_text(encoding="utf-8")
    assert "repeat(6, 1fr)" in css and ".m-show" in css and ".m-tr-court" in css and "@keyframes m-coin" in css
    app = (out / "app.js").read_text(encoding="utf-8")
    assert "const SHOP = " + json.dumps(shop.catalog(), separators=(",", ":")) + ";" in app


def test_the_site_has_the_locker_and_dress_up(site):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    tab = page.split('id="tab-locker"')[1].split("</button>")[0]
    assert "m-glyph" in tab and "<span>Locker</span>" in tab and 'data-tab="locker"' in tab
    assert 'id="panel-locker"' in page
    dress = page.split('id="dress"')[1].split("</div></div>")[0]
    assert 'role="dialog"' in dress and 'aria-modal="true"' in dress and 'aria-labelledby="dress-title"' in dress and " hidden" in dress
    assert 'id="dress-card"' in dress
    app = (out / "app.js").read_text(encoding="utf-8")
    art = json.loads(app.split("const ART = ")[1].split(";\n")[0])
    assert set(art["glyphs"]) == set(M.DRESS_GLYPHS)                     # every icon Dress up draws comes with the app
    css = (out / "app.css").read_text(encoding="utf-8")
    for rule in (".m-lr ", ".m-lr-mirror", ".m-cup", ".m-fits", ".m-dx-stage", ".m-dx-ped", ".m-dx-opt", ".m-dx-slots", ".m-dx-me.m-dx-pet"):
        assert rule in css, rule


def test_the_dress_up_icons_are_whole():
    assert set(M.DRESS_GLYPHS) <= set(M.GLYPHS) and len(set(M.DRESS_GLYPHS)) == len(M.DRESS_GLYPHS)
    for name, rows in M.GLYPHS.items():
        assert len(rows) == 9 and {len(r) for r in rows} == {9} and set("".join(rows)) <= {"#", "."}, name
        assert "#" in "".join(rows), name


def test_accounts_are_built_in_only_with_a_server(site, snap_file, tmp_path):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    assert 'id="acct-btn"' in page and 'id="acct"' in page and 'data-act="acct-close"' in page
    assert page.split('id="acct-btn"')[1].split(">")[0].endswith(" hidden")          # shown by app.js with a server
    app = (out / "app.js").read_text(encoding="utf-8")
    assert f"const API = {json.dumps(M.API_URL)};" in app
    M.build(tmp_path, snap_file, api="https://accounts.example/")
    assert 'const API = "https://accounts.example";' in (tmp_path / "app.js").read_text(encoding="utf-8")
    css = (out / "app.css").read_text(encoding="utf-8")
    assert ".m-xp" in css and ".m-code" in css and ".m-r-legendary" in css and ".m-drop" in css


# ------------------------------------------------------------------------------------------ the sound
SOUND_JS = M.SRC / "sound.js"
SOUND_HARNESS = r"""
const fs = require("fs");
const saved = {};
global.window = global;
global.document = { addEventListener() {}, hidden: false };
global.navigator = {};
global.localStorage = { getItem: (k) => (k in saved ? saved[k] : process.env.TC_SOUND || null), setItem: (k, v) => { saved[k] = v; } };
eval(fs.readFileSync(process.argv[1], "utf8"));
const T = window.TCSound, before = T.prefs();
const played = T.play("swish");
window.tcSfx("play", { kind: "dunk", pts: 12, x: 40, lit: true, lead: true });
window.tcSfx("crowd", { on: true });
T.set("music", true);
console.log(JSON.stringify({ supported: T.supported, before, played, saved, songs: T.songs, tests: T.tests, fx: T.fx, court: T.court }));
"""


def sound_report(stored: str | None = None) -> dict:
    import os

    env = dict(os.environ, TC_SOUND=stored) if stored else {k: v for k, v in os.environ.items() if k != "TC_SOUND"}
    r = subprocess.run([NODE, "-e", SOUND_HARNESS, str(SOUND_JS)], capture_output=True, text=True, env=env, timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def sounds_the_app_asks_for(app: str) -> set[str]:
    """Every sound name app.js hands to sound.js: sfx("x") and SND.play("x"), either side of a ternary, the recap's
    cues ([seconds, "x", options]), its result map and the Heat check's weather."""
    import re

    names = set(re.findall(r'(?:\bsfx|SND\.play)\(\s*"([a-z]+)"', app))
    for a, b in re.findall(r'(?:\bsfx|SND\.play)\([^"\n]*?\?\s*"([a-z]+)"\s*:\s*"([a-z]+)"', app):
        names |= {a, b}
    for a, b in re.findall(r'\[(?:0|at[^,\]]*|tradeAt),\s*(?:i \? )?"([a-z]+)"(?:\s*:\s*"([a-z]+)")?', app):
        names |= {a, b} - {""}
    for trio in re.findall(r'(?:\bsfx\(|, )\{ W: "([a-z]+)", L: "([a-z]+)" \}\[R\.result\] \|\| "([a-z]+)"', app):
        names |= set(trio)
    for four in re.findall(r'\{ fire: "([a-z]+)", hot: "([a-z]+)", rain: "([a-z]+)", storm: "([a-z]+)" \}', app):
        names |= set(four)
    return names


def test_the_site_has_sound_made_in_the_phone(site):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    snd = page.split('id="snd"')[1].split("</button>")[0]
    assert 'aria-label="Sound"' in snd and 'aria-pressed="true"' in snd
    assert 'class="m-snd-on"' in snd and 'class="m-snd-off"' in snd and snd.count("m-glyph") == 2
    assert page.index('src="sound.js') < page.index('src="court.js') < page.index('src="app.js')
    sound = (out / "sound.js").read_text(encoding="utf-8")
    import re

    assert not re.search(r"\.(mp3|wav|ogg|m4a|aac)\b|new Audio\(|fetch\(|XMLHttpRequest|https?://", sound)   # all synthesized
    assert "window.TCSound = " in sound and "window.tcSfx = " in sound
    css = (out / "app.css").read_text(encoding="utf-8")
    assert ".m-snd[aria-pressed" in css and ".m-stest" in css


@needs_node
def test_every_sound_the_app_and_the_court_ask_for_exists():
    from tradecalc.ui import livecourt

    rep = sound_report()
    asked = sounds_the_app_asks_for((M.SRC / "app.js").read_text(encoding="utf-8"))
    assert len(asked) >= 20
    assert asked <= set(rep["fx"]), asked - set(rep["fx"])
    import re

    court = set(re.findall(r'\bsfx\("([a-z]+)"', livecourt.JS_PATH.read_text(encoding="utf-8")))
    assert court == set(rep["court"]), court ^ set(rep["court"])


@needs_node
def test_sound_settings_tunes_and_the_sound_test():
    rep = sound_report()
    assert rep["supported"] is False and rep["played"] is False           # no audio here: everything quietly does nothing
    assert rep["before"] == {"on": True, "music": False}                  # effects on, music off until it's asked for
    assert json.loads(rep["saved"]["tc.sound"]) == {"on": True, "music": True}
    for name, song in rep["songs"].items():                               # 8 bars of 16 steps, every part and drum
        assert song["bad"] == [] and song["steps"] == 128 and 15 < song["secs"] < 25, name
    assert len(rep["tests"]) >= 20 and len(set(rep["tests"])) == len(rep["tests"])
    assert rep["tests"][:2] == ["Tip-off theme", "Pro shop theme"]
    assert sound_report('{"on": false}')["before"] == {"on": False, "music": False}


@needs_node
def test_scripts_parse(site):
    out, _ = site
    for name in ("plays.js", "sound.js", "court.js", "app.js", "sw.js"):
        r = subprocess.run([NODE, "--check", str(out / name)], capture_output=True, text=True)
        assert r.returncode == 0, (name, r.stderr)


# ------------------------------------------------------------------------------------------ the snapshot
def test_snapshot_carries_the_app_section(snap_file):
    from tradecalc.ui import arcade

    snap = json.loads(snap_file.read_text())
    app, teams = snap["app"], snap["team_ids"]
    assert app["espn"]["first_day"] == "2026-10-26" and app["espn"]["tz"]
    assert sorted(map(int, app["looks"])) == sorted(teams) == sorted(map(int, app["kits"]))
    assert app["kits"]["2"] == json.loads(json.dumps(list(astuple(arcade.team_kit(2, teams)))))
    assert sorted(h["team_id"] for h in app["heat"]) == sorted(teams)
    assert [h["rank"] for h in app["heat"]] == sorted(h["rank"] for h in app["heat"])
    assert all(set(h) >= {"state", "label", "face", "streak", "results", "hi_score", "brick"} for h in app["heat"])
    # coins for week 1: team 1 won with the top score as a 30% underdog; 4 won (by points) at 40%; 2 and 3 played
    assert {t: c["total"] for t, c in app["coins"].items()} == {"1": 150, "2": 20, "3": 20, "4": 125}
    assert set(app["recaps"]) == {"1"} and set(app["recaps"]["1"]) == {"1", "2", "3", "4"}
    mine = app["recaps"]["1"]["1"]
    assert (mine["opp"], mine["result"], mine["pts"], mine["coins"]) == (2, "W", 1100.0, 150)
    assert mine["top"] == [["P10", "AAA", 3, 120.5, "60 PTS 20 REB 10 AST"], ["P11", "AAA", 2, 80.0, "40 PTS 4 3PM"]]
    assert mine["trades"] == ["2026-10-29-1-3"] == app["recaps"]["1"]["3"]["trades"]
    assert app["recaps"]["1"]["4"]["result"] == "W" and app["recaps"]["1"]["2"]["top"] == []
    assert app["trades"] == [{"id": "2026-10-29-1-3", "week": 1, "date": "2026-10-29", "teams": [1, 3],
                              "got": {"1": [["P30", "CCC"]], "3": [["P12", "AAA"]]}}]


def test_app_data_reads_tipoffs_for_this_week_and_the_next():
    from tradecalc.platforms import home_ref
    from tradecalc.tests.conftest import make_player, make_state
    from tradecalc.ui import arcade, livecourt

    start = date(2026, 10, 26)
    ps = [make_player(10 * t + k, t, "BOS", ["PG"], 20 + k) for t in (1, 2) for k in range(3)]
    st = make_state(ps, {start + timedelta(i): {"BOS"} for i in range(21)}, n_weeks=3,
                    opponents={1: {1: 2, 2: 2, 3: 2}, 2: {1: 1, 2: 1, 3: 1}})
    st.today = date(2026, 11, 2)                            # week 2's first day: weeks 2 and 3 are left
    st.league.matchups = []

    def tip(d, h, m=0):
        return int(datetime(d.year, d.month, d.day, h, m, tzinfo=TZ).timestamp() * 1000)

    def game(gid, d, home, away, t):
        return {"game_id": gid, "date": d, "tip": t, "scoring_period": PB.sp_of(d, start), "home": home, "away": away}

    nov3, nov15 = date(2026, 11, 3), date(2026, 11, 15)
    st.league.pro_teams = {2: "BOS", 18: "NY"}
    st.league.pro_games = [game(7, nov3, "BOS", "NY", tip(nov3, 19, 30)),
                           game(8, nov15, "NY", "BOS", tip(nov15, 15)),
                           game(9, date(2026, 10, 27), "BOS", "NY", tip(date(2026, 10, 27), 19)),   # week 1: over
                           game(10, date(2026, 11, 4), "BOS", "NY", None),                          # no time yet
                           game(12, nov3, "NY", "BOS", tip(nov3, 18))]
    app = M.app_data(st, recap_tables={})
    assert app["tips"] == {"9": [[tip(nov3, 18), 18, 2, 12], [tip(nov3, 19, 30), 2, 18, 7]],
                           "21": [[tip(nov15, 15), 18, 2, 8]]}
    key = home_ref(st.cfg).key
    assert app["looks"] == {str(t): livecourt.team_looks(arcade.team_seed(key, t)) for t in (1, 2)}   # the site's players
    assert app["espn"]["first_day"] == "2026-10-26" and len(app["heat"]) == 2
    assert app["coins"] == {} and app["recaps"] == {} and app["trades"] == []        # no week is over yet


# ------------------------------------------------------------------------------------------ plays.js == playbyplay.py
NODE_HARNESS = r"""
const P = require(process.argv[1]);
const I = JSON.parse(require("fs").readFileSync(0, "utf8"));
const days = {};
for (const [sp, raw] of Object.entries(I.raws)) days[sp] = raw === null ? null : P.parseDay(raw, +sp);
const T = P.newTonight("k");
const row = (p) => [p.id, p.day, p.team, p.who, p.jersey, p.pts, p.line, p.kind, p.live];
const looks = I.looks.map((raw) => {
  const f = P.weekFeed(I.week, I.first, I.today, I.you, I.them, (sp) => days[sp] || null,
    { tips: I.tips, tonight: I.live ? T : null, todayDay: raw ? P.parseDay(raw, I.spToday) : null, totals: I.totals });
  return Object.assign({}, f, { plays: f.plays.map(row) });
});
const teams = new Set(I.teams);
const lines = I.nows.map((n) => [P.onAir(I.games, teams, n), P.stillToCome(I.games, teams, n),
                                 P.tonightLine(I.games, teams, n, "America/New_York")]);
const misc = { short: I.names.map(P.short), kinds: I.kinds.map(([p, s, l]) => P.kindOf(p, s, l)),
               lines: I.kinds.map(([p, s, l]) => P.lineOf(s, P.kindOf(p, s, l), l)) };
process.stdout.write(JSON.stringify({ looks, lines, misc }));
"""

G_EARLY, G_LATE, G_WEST = 401, 402, 403
TIPS = {G_EARLY: datetime(2026, 12, 14, 19, tzinfo=TZ), G_LATE: datetime(2026, 12, 14, 22, tzinfo=TZ),
        G_WEST: datetime(2026, 12, 14, 22, tzinfo=TZ), 404: datetime(2026, 12, 16, 19, tzinfo=TZ),
        405: datetime(2026, 12, 16, 21, 30, tzinfo=TZ)}


def busy_night(sp):
    """Ten of ours and eight of theirs played (one of ours a three-point night, one at zero, one below it, a bench
    player who doesn't count); both totals off from the players' sum: stat corrections."""
    home = [entry(10 + i, f"Home Player{i}", fp, sp, game=G_LATE if i % 2 else G_EARLY, PTS=int(fp * 0.6), REB=i,
                  AST=i % 3, **({"3PM": 4} if i == 3 else {}))
            for i, fp in enumerate([52.0, 31.5, 18.0, 27.0, 9.0, 0.0, -2.0, 14.0, 22.0, 11.0])]
    away = [entry(40 + i, f"Away Player{i}", fp, sp, game=G_WEST if i % 3 else G_EARLY, PTS=int(fp * 0.5),
                  REB=10 + i, BLK=i % 3) for i, fp in enumerate([47.0, 25.0, 12.0, 8.0, 19.0, 33.0, 16.0, 6.0])]
    return day(sp, (1, home + [entry(30, "Bench Guy", 40.0, sp, slot=12, game=G_LATE)], 230.5), (6, away, 168.0))


def quiet_night(sp):
    """Nine and eight played; no total from ESPN for us that day (our players' points stand)."""
    home = [entry(10 + i, f"Home Player{i}", fp, sp, game=G_EARLY, PTS=int(fp * 0.7), STL=i % 2)
            for i, fp in enumerate([24.0, 13.0, 41.0, 7.0, 30.0, 5.0, 16.0, 21.0, 12.0])]
    away = [entry(40 + i, f"Away Player{i}", fp, sp, game=G_LATE, PTS=int(fp * 0.6), AST=i)
            for i, fp in enumerate([28.0, 17.0, 38.0, 9.0, 22.0, 11.0, 3.0, 15.0])]
    return day(sp, (1, home, None), (6, away, 145.0))


def scenario():
    """Two nights played; tonight looked at four times: first points, new points (a three, a block), the same
    again, and a look that didn't fetch."""
    first = day(58, (1, [entry(10, "Home Player0", 12.0, 58, game=404, PTS=8, REB=2),
                         entry(11, "Home Player1", 0.0, 58, game=405, minutes=4)], 12.0),
                (6, [entry(40, "Away Player0", 6.0, 58, game=404, PTS=4, AST=1)], 6.0))
    second = copy.deepcopy(first)
    side = second["schedule"][0]
    st = side["home"]["rosterForCurrentScoringPeriod"]["entries"][0]["playerPoolEntry"]["player"]["stats"][1]
    st["appliedTotal"], st["stats"][PB.STATS["PTS"]], st["stats"][PB.STATS["3PM"]] = 17.0, 11, 1
    side["away"]["rosterForCurrentScoringPeriod"]["entries"].append(
        entry(41, "Away Player1", 9.0, 58, game=405, PTS=0, BLK=2, STL=1))
    return {"raws": {56: busy_night(56), 57: quiet_night(57)}, "looks": [first, second, second, None],
            "totals": {(0, 57): 172.0, (1, 57): 140.0}}


def python_side(sc, fail: set, today: date):
    tonight = PB.Tonight("k")
    feeds = []
    for raw in sc["looks"]:
        def fetch(sp, ttl, raw=raw):
            if sp == PB.sp_of(today, FIRST):
                return raw
            if sp in fail:
                raise RuntimeError("no box score")
            return sc["raws"][sp]
        f = PB.week_feed(WEEK, FIRST, today, 1, 6, fetch, tips=TIPS, tonight=tonight, look_now=raw is not None,
                         totals=sc["totals"])
        feeds.append({"status": f.status, "score": list(f.score), "dayNow": f.day_now, "labels": f.labels,
                      "source": f.source,
                      "plays": [[p.id, p.day, p.team, p.who, p.jersey, p.pts, p.line, p.kind, p.live] for p in f.plays]})
    return feeds


def js_side(payload: dict) -> dict:
    r = subprocess.run([NODE, "-e", NODE_HARNESS, str(PLAYS_JS)], input=json.dumps(payload), capture_output=True,
                       text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def payload(sc, fail: set, today: date, **extra) -> dict:
    return {"raws": {str(sp): (None if sp in fail else raw) for sp, raw in sc["raws"].items()}, "looks": sc["looks"],
            "week": {"number": WEEK.number, "start": WEEK.start.isoformat(), "end": WEEK.end.isoformat()},
            "first": FIRST.isoformat(), "today": today.isoformat(), "you": 1, "them": 6,
            "spToday": PB.sp_of(today, FIRST), "live": WEEK.start <= today <= WEEK.end,
            "tips": {str(g): int(t.timestamp() * 1000) for g, t in TIPS.items()},
            "totals": {f"{t}:{sp}": v for (t, sp), v in sc["totals"].items()},
            "games": [], "teams": [], "nows": [], "names": [], "kinds": [], **extra}


@needs_node
@pytest.mark.parametrize("fail", [set(), {57}], ids=["every box score", "one night from team totals"])
def test_phone_plays_match_the_website_play_by_play(fail):
    sc, today = scenario(), date(2026, 12, 16)
    py = python_side(sc, fail, today)
    js = js_side(payload(sc, fail, today))["looks"]
    assert js == py
    finished = [p for p in py[0]["plays"] if not p[8]]
    assert len(finished) <= PB.MAX_REPLAY
    assert any(p[3].endswith(" more") for p in finished) != bool(fail)     # folded: 37 nights; 22 with a day total
    assert any(p[7] == "adjust" for p in finished)                  # Monday's stat correction
    assert any(p[3] == "Day total" for p in finished) == bool(fail)
    assert py[0]["status"] == "live" and py[0]["dayNow"] == 3 and py[0]["source"] == ("totals" if fail else "espn")
    assert len(py[1]["plays"]) == len(py[0]["plays"]) + 2           # the second look adds two possessions
    assert {"three", "block"} == {p[7] for p in py[1]["plays"][-2:]}
    assert py[3]["plays"] == py[2]["plays"] == py[1]["plays"]       # nothing new, or no look: nothing added


@needs_node
@pytest.mark.parametrize("today", [date(2026, 12, 13), date(2026, 12, 21)], ids=["before the week", "after it"])
def test_phone_plays_match_before_and_after_the_week(today):
    sc = scenario()
    sc["raws"].update({sp: (busy_night if sp % 2 else quiet_night)(sp) for sp in range(58, 63)})
    py = python_side(sc, set(), today)
    assert js_side(payload(sc, set(), today))["looks"] == py
    assert py[0]["status"] == ("pregame" if today < WEEK.start else "final")
    assert py[0]["dayNow"] is None and not any(p[8] for p in py[0]["plays"])


@needs_node
def test_phone_tipoff_lines_and_play_names_match():
    t7, t930 = datetime(2026, 12, 16, 19, tzinfo=TZ), datetime(2026, 12, 16, 21, 30, tzinfo=TZ)
    games_py = [(t7, "BOS", "NY"), (t930, "LAL", "DEN")]
    games_js = [[int(t7.timestamp() * 1000), 2, 18, 1], [int(t930.timestamp() * 1000), 13, 7, 2]]
    nows = [t7 - timedelta(hours=2), t7 - timedelta(minutes=5), t7 + timedelta(minutes=30), t930 + timedelta(minutes=5),
            t930 + timedelta(hours=3), t930 + timedelta(hours=4)]
    names = ["Victor Wembanyama", "Nene", "Shai Gilgeous-Alexander", "  Two   Spaces ", "Day total"]
    kinds = [(52.0, {"PTS": 30, "REB": 12}, False), (12.0, {"PTS": 6, "3PM": 2}, True), (3.0, {"BLK": 1}, True),
             (8.0, {"PTS": 2, "FTM": 2}, True), (22.0, {"PTS": 15, "REB": 11}, False), (-2.0, {"TO": 1}, True),
             (0.0, {}, False), (27.0, {"PTS": 20, "3PM": 2}, False), (14.0, {"PTS": 10, "REB": 3}, True)]
    for teams_py, teams_js in (({"BOS", "LAL"}, [2, 13]), ({"BOS"}, [2]), ({"PHX"}, [21])):
        out = js_side(payload(scenario(), set(), date(2026, 12, 16), games=games_js, teams=teams_js,
                              nows=[int(n.timestamp() * 1000) for n in nows], names=names,
                              kinds=[[p, s, live] for p, s, live in kinds]))
        assert out["lines"] == [[PB.on_air(games_py, teams_py, n), PB.still_to_come(games_py, teams_py, n),
                                 PB.tonight_line(games_py, teams_py, n)] for n in nows]
    assert out["misc"]["short"] == [PB.short(n) for n in names]
    assert out["misc"]["kinds"] == [PB.kind_of(p, s, live) for p, s, live in kinds]
    assert out["misc"]["lines"] == [PB.line_of(s, PB.kind_of(p, s, live), live) for p, s, live in kinds]
