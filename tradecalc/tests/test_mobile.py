"""The phone app (mobile/, tradecalc/mobile.py): the built site, its icons, the snapshot's app section, and the
phone's play-by-play (mobile/plays.js) agreeing with playbyplay.py play by play on the same box scores."""
import copy
import json
import re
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
    assert set(sizes) == {"index.html", "app.css", "plays.js", "moves.js", "trade.js", "sound.js", "court.js", "team.js", "app.js", "sw.js",
                          "manifest.webmanifest", "tc-pixel.ttf", "favicon.png", "apple-touch-icon.png", "icon-192.png",
                          "icon-512.png", "og-image.png", "snapshot.json"}
    for name in ("index.html", "app.css", "app.js", "moves.js", "trade.js", "team.js", "sound.js", "court.js", "sw.js"):
        text = (out / name).read_text(encoding="utf-8")
        for mark in ("__V__", "__NAME__", "__SHORT__", "__NIGHT__", "__GLYPH_", "__ART__", "__SITE__", "__SPRITES__",
                     "__VERSION__", "__SHELL__", "__SHOP__", "__API__", "__ESPN__", "__APP_URL__", "ZIGZAG0", "ZIGZAG1"):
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
    for js in ("plays.js", "moves.js", "trade.js", "sound.js", "court.js", "team.js", "app.js"):
        assert f'src="{js}?v={version}"' in page
    assert f'href="app.css?v={version}"' in page
    worker = (out / "sw.js").read_text(encoding="utf-8")
    shell = json.loads(worker.split("const SHELL = ")[1].split(";\n")[0])
    assert f'"{version}"' in worker
    assert {"./", "index.html", f"app.css?v={version}", f"app.js?v={version}", f"sound.js?v={version}", f"moves.js?v={version}",
            f"trade.js?v={version}", f"team.js?v={version}", "tc-pixel.ttf", "icon-192.png"} <= set(shell)
    assert "snapshot.json" not in shell and "trade.json" not in shell      # the day's numbers come from the network first


def test_the_trade_calculators_numbers_come_along_when_there_are_any(tmp_path, snap_file):
    snap, out = tmp_path / "data" / "snapshot.json", tmp_path / "site"
    snap.parent.mkdir()
    snap.write_bytes(snap_file.read_bytes())
    snap.with_name("trade.json").write_text('{"version":1}', encoding="utf-8")
    assert "trade.json" in M.build(out, snap) and (out / "trade.json").read_text() == '{"version":1}'
    snap.with_name("trade.json").unlink()                   # a league it can't work out: yesterday's file goes too
    assert "trade.json" not in M.build(out, snap) and not (out / "trade.json").exists()


@needs_node
def test_the_days_numbers_are_kept_for_offline():
    """The offline worker asks the network first for both of the day's files, and falls back on its own copy."""
    code = """
      const handlers = {}, kept = new Map();
      let online = true;
      const Answer = (body, ok = true) => ({ ok, body, clone: () => Answer(body, ok) });
      globalThis.self = { addEventListener: (k, f) => { handlers[k] = f; }, location: { origin: "https://x.test" }, skipWaiting() {}, clients: { claim() {} }, registration: { scope: "https://x.test/app/" } };
      globalThis.location = self.location;
      globalThis.Response = { error: () => "failed" };
      globalThis.caches = { open: async () => ({ put: async (k, r) => { kept.set(k, r.body); }, match: async (k) => (kept.has(k) ? Answer(kept.get(k)) : undefined), addAll: async () => {} }), keys: async () => [], match: async () => undefined, delete: async () => true };
      globalThis.fetch = async (r) => { if (!online) throw new Error("offline"); return Answer("new " + new URL(r.url).pathname.split("/").pop()); };
      require("vm").runInThisContext(require("fs").readFileSync(process.argv[1], "utf8").replace("__SHELL__", "[]"));
      const ask = (name) => new Promise((ok) => handlers.fetch({ request: { url: "https://x.test/app/" + name, method: "GET", mode: "cors", headers: new Map() }, respondWith: (p) => ok(p), waitUntil() {} })).then((r) => r.body || r);
      (async () => {
        const out = [await ask("snapshot.json"), await ask("trade.json")];
        await new Promise((ok) => setTimeout(ok, 5));
        online = false;
        out.push(await ask("trade.json"), await ask("snapshot.json"));
        kept.clear();
        out.push(await ask("trade.json"));
        process.stdout.write(JSON.stringify(out));
      })();"""
    r = subprocess.run([NODE, "-e", code, str(M.SRC / "sw.js")], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout) == ["new snapshot.json", "new trade.json", "new trade.json", "new snapshot.json", "failed"]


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
    assert page.count('role="tab"') == 7 and page.count('role="tabpanel"') == 7
    tab = page.split('id="tab-shop"')[1].split("</button>")[0]
    assert "m-glyph" in tab and "<span>Shop</span>" in tab and 'class="m-dot"' in tab
    assert 'id="show"' in page and 'data-act="skip-show"' in page and 'data-act="close-show"' in page
    css = (out / "app.css").read_text(encoding="utf-8")
    assert "repeat(7, minmax(0, 1fr))" in css and ".m-show" in css and ".m-tr-court" in css and "@keyframes m-coin" in css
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
    assert set(art["glyphs"]) == set(M.APP_GLYPHS)                       # every icon Dress up and sharing draw comes with the app
    css = (out / "app.css").read_text(encoding="utf-8")
    for rule in (".m-lr ", ".m-lr-mirror", ".m-cup", ".m-fits", ".m-dx-stage", ".m-dx-ped", ".m-dx-opt", ".m-dx-slots", ".m-dx-me.m-dx-pet"):
        assert rule in css, rule


def test_the_dress_up_icons_are_whole():
    assert set(M.APP_GLYPHS) <= set(M.GLYPHS) and len(set(M.APP_GLYPHS)) == len(M.APP_GLYPHS)
    for name, rows in M.GLYPHS.items():
        assert len(rows) == 9 and {len(r) for r in rows} == {9} and set("".join(rows)) <= {"#", "."}, name
        assert "#" in "".join(rows), name


def test_shared_links_unfurl_into_a_preview(site, snap_file):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    league = json.loads(snap_file.read_text(encoding="utf-8"))["league"]
    meta = dict(re.findall(r'<meta (?:property|name)="((?:og|twitter):[a-z:_]+)" content="([^"]*)">', page))
    assert meta["og:url"] == M.APP_URL and meta["og:image"] == M.APP_URL + "og-image.png" and M.APP_URL.startswith("https://")
    assert meta["og:title"].startswith(league) and "fun" in meta["og:description"] and meta["twitter:card"] == "summary_large_image"
    assert (meta["og:image:width"], meta["og:image:height"]) == ("1200", "630")
    png = (out / "og-image.png").read_bytes()
    assert png_size(png) == (M.OG_W, M.OG_H) == (1200, 630) and len(png) < 60_000
    assert M.og_image(json.loads(snap_file.read_text(encoding="utf-8"))) == png          # the same snapshot, the same picture
    assert "og-image.png" not in (out / "sw.js").read_text(encoding="utf-8")             # phones never need it offline


def test_everything_worth_bragging_about_has_a_share_button(site):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    share = page.split('id="share"')[1].split("</div>\n</div>")[0]
    assert 'role="dialog"' in share and 'aria-modal="true"' in share and 'aria-labelledby="share-title"' in share and " hidden" in share
    assert 'data-act="share-close"' in share and 'id="share-body"' in share
    app = (M.SRC / "app.js").read_text(encoding="utf-8")
    for where in ('shareRow("score"', 'shareRow("week:"', 'shareRow("table:"', 'shareRow("recap:"', 'shareBtn("trade:"', 'data-share="player"',
                  'shareBtn("level"', 'shareRow("invite"'):
        assert where in app, where
    for link in ("watch-", "scores-", "recap-", "trade-", '"join"'):                      # and a shared link opens at it
        assert link in app.split("function route()")[1].split("\n  }\n")[0], link
    for act in ("share-native", "share-pic", "share-copy", "share-save", "share-close"):
        assert f'act === "{act}"' in app, act
    css = (out / "app.css").read_text(encoding="utf-8")
    assert "#px-host" in css and ".m-share {" in css and ".m-sh-fig" in css and ".m-lock .m-toast" in css


SHADOWS_HARNESS = r"""
const src = require("fs").readFileSync(process.argv[1], "utf8");
const i = src.indexOf("function shadowsOf(");
let d = 0, j = src.indexOf("{", i);
for (; j < src.length; j++) { if (src[j] === "{") d++; else if (src[j] === "}" && --d === 0) break; }
const shadowsOf = new Function(src.slice(i, j + 1) + "; return shadowsOf;")();
console.log(JSON.stringify([
  shadowsOf("rgb(31, 26, 23) 20px 20px 0px 0px, rgba(0, 0, 0, 0) 40px 20px 0px 0px, rgb(255, 0, 0) 60px 0px 3px 0px, rgb(1, 2, 3) -20px 40px"),
  shadowsOf("20px 40px 0px 0px rgb(9, 8, 7)"),
  shadowsOf("rgba(255, 255, 255, 0.5) 20px 20px 0px 0px inset, #ffcf3f 0px 20px 0px 0px"),
  shadowsOf("none"),
]));
"""


@needs_node
def test_share_cards_read_players_off_their_css_pixels():
    """pixelsOf() draws a player on the share card from its layers' computed box-shadows: crisp ones only (no blur,
    no inset, nothing transparent), colour first or last, as every browser writes them."""
    r = subprocess.run([NODE, "-e", SHADOWS_HARNESS, str(M.SRC / "app.js")], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    chrome, last, mixed, none = json.loads(r.stdout)
    assert chrome == [["rgb(31, 26, 23)", 20, 20], ["rgb(1, 2, 3)", -20, 40]]
    assert last == [["rgb(9, 8, 7)", 20, 40]] and mixed == [["#ffcf3f", 0, 20]] and none == []


def test_friends_live_in_the_locker_with_a_page_each(site):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    friend = page.split('id="friend"')[1].split("</div>\n</div>")[0]
    assert 'role="dialog"' in friend and 'aria-labelledby="friend-title"' in friend and 'data-act="friend-close"' in friend and " hidden" in friend
    assert 'class="m-dot"' in page.split('id="tab-locker"')[1].split("</button>")[0]          # a friend request waiting
    app = (M.SRC / "app.js").read_text(encoding="utf-8")
    for path in ('"/api/friends"', '"/api/friends/add"', '"/api/friends/answer"', '"/api/friends/remove"', '"/api/friends/team"', '"/api/link/league"'):
        assert path in app, path
    assert "friend-" in app.split("function route()")[1].split("\n  }\n")[0]                 # #friend-CODE links
    for act in ("friend-close", "friend-remove", "fwatch", "login-other", "friends-load"):
        assert f'act === "{act}"' in app, act
    css = (out / "app.css").read_text(encoding="utf-8")
    assert ".m-fr {" in css and ".m-fp-roster" in css and ".m-xl {" in css and ".m-team.m-pick" in css


ESPN_LINK_HARNESS = r"""
const src = require("fs").readFileSync(process.argv[1], "utf8");
const pick = (name) => { const i = src.indexOf("function " + name + "("); let d = 0, j = src.indexOf("{", i);
  for (; j < src.length; j++) { if (src[j] === "{") d++; else if (src[j] === "}" && --d === 0) break; } return src.slice(i, j + 1); };
const espnLink = new Function(pick("espnLink") + "; return espnLink;")();
console.log(JSON.stringify(["12345", " 1331882803 ", "https://fantasy.espn.com/basketball/team?leagueId=777&teamId=3&seasonId=2027",
  "https://fantasy.espn.com/basketball/league?leagueId=42", "https://fantasy.espn.com/football/team?leagueId=777&teamId=3", "hello", "12"].map(espnLink)));
"""


@needs_node
def test_a_team_from_another_league_is_found_from_its_espn_link():
    r = subprocess.run([NODE, "-e", ESPN_LINK_HARNESS, str(M.SRC / "app.js")], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    plain, spaced, team, league, football, word, short = json.loads(r.stdout)
    assert plain == {"league": "12345", "team": None} and spaced == {"league": "1331882803", "team": None}
    assert team == {"league": "777", "team": 3, "other": False} and league == {"league": "42", "team": None, "other": False}
    assert football["other"] is True and word is None and short is None                     # only basketball, and only IDs


def test_a_matchup_on_the_scores_tab_opens_both_teams_players(site):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    match = page.split('id="match"')[1].split("</div>\n</div>")[0]
    assert 'role="dialog"' in match and 'aria-labelledby="match-title"' in match and 'data-act="match-close"' in match and " hidden" in match
    app = (M.SRC / "app.js").read_text(encoding="utf-8")
    card = app.split("function matchupRow(")[1].split("\n  }\n")[0]
    assert "data-match=" in card and "data-watch=" in card and "data-recap=" in card      # the card opens it; Watch and Recap stay on it
    assert card.count("<button") == card.count("</button>")                               # side by side, never one inside another
    for act in ("match-close", "match-again"):
        assert f'act === "{act}"' in app, act
    assert "closeMatch()" in app.split("const closeTop = ")[1].split("\n")[0]
    css = (out / "app.css").read_text(encoding="utf-8")
    assert ".m-mu-tap {" in css and ".m-mt-row {" in css and ".m-mt-lead {" in css


SEASON_HARNESS = r"""
const P = require(process.argv[1]), I = JSON.parse(require("fs").readFileSync(0, "utf8"));
process.stdout.write(JSON.stringify({ all: I.snap.team_ids.map((t) => P.season(I.snap, t)), stranger: P.season(I.snap, 99), bye: P.season(I.bye, 1),
  tie: P.season(I.tie, 2)[0], empty: P.season({}, 1), briefs: I.names.map((ns) => Object.values(P.briefs(ns.map((name, id) => ({ id, name }))))) }));
"""


@needs_node
def test_the_day_is_never_cut_off_in_a_phones_top_bar(site):
    out, _ = site
    css = (out / "app.css").read_text(encoding="utf-8")
    phone = css.split("@media (max-width: 599px) {")[1].split("\n}")[0]
    rule = lambda sel: phone.split(sel + " {")[1].split("}")[0]                             # noqa: E731
    px = lambda text, prop: int(re.search(prop + r": (?:calc\(var\(--m-top\) \+ )?(-?\d+)px", text)[1])     # noqa: E731
    top, sub = rule("  .m-top"), rule("  .m-sub")
    assert "flex-wrap: wrap" in top and "flex: 0 0 100%" in sub                           # "Week 10 · Day 4 of 7 · ● Live" has the bar's whole width
    height = px(top, "padding-top") + 44 + px(sub, "margin-top") + px(sub, "line-height") + px(top, "padding-bottom") + 3
    assert px(phone, "--m-bar") == height                                                 # where the Scores tab's weeks stick: right under the bar
    assert px(rule("  .m-top .m-acct-lv"), "bottom") >= -px(sub, "margin-top")            # signed in, your level doesn't sit on "● Live"


def test_a_persons_every_week_with_the_odds(snap_file):
    """plays.js: one team's season as the Scores tab lists it, and the short names in the grid of everyone's odds."""
    snap = json.loads(snap_file.read_text(encoding="utf-8"))
    bye, tie = copy.deepcopy(snap), copy.deepcopy(snap)
    bye["schedule"]["3"] = [[2, 4], [1, None]]                                            # an odd number of teams: someone sits out
    tie["results"]["1"][0].update(winner="TIE", away_total=1100.0, p_home=None, p_away=None)      # and a week with no odds kept
    r = subprocess.run([NODE, "-e", SEASON_HARNESS, str(PLAYS_JS)], capture_output=True, text=True, timeout=60, input=json.dumps({
        "snap": snap, "bye": bye, "tie": tie,
        "names": [["No Ant No Problem", "Luca's Loud Team", "2017 Jeremy Lin", "Sengooners"], ["Team Smith", "Team Jones", "team"], ["  Al  ", "The Big Ones"]]}))
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert out["all"][0] == [{"n": 1, "opp": 2, "p": 0.3, "res": "W", "pts": [1100, 1000]},             # played: how it went, and the chance it had
                             {"n": 2, "opp": 2, "p": snap["odds"]["2"][0][1], "res": "", "pts": None},
                             {"n": 3, "opp": 3, "p": snap["odds"]["3"][0][2], "res": "", "pts": None}]
    assert out["all"][1][0] == {"n": 1, "opp": 1, "p": 0.7, "res": "L", "pts": [1000, 1100]}            # the same game from the other side
    ids = snap["team_ids"]
    for t, rows in zip(ids, out["all"]):
        assert [x["n"] for x in rows] == [w["number"] for w in snap["weeks"]]                         # every week, in order
        for x in rows:
            other = out["all"][ids.index(x["opp"])][x["n"] - 1]
            assert other["opp"] == t and abs(x["p"] + other["p"] - 1) < 2e-4                          # both sides tell the same story
    assert all(x["opp"] is None and x["p"] is None and not x["res"] for x in out["stranger"]) and out["empty"] == []
    assert out["bye"][2] == {"n": 3, "opp": None, "p": None, "res": "", "pts": None}
    assert out["tie"] == {"n": 1, "opp": 1, "p": None, "res": "T", "pts": [1100, 1100]}
    assert out["briefs"] == [["No Ant", "Luca's", "2017", "Sengooners"], ["Smith", "Jones", "team"], ["Al", "The Big"]]


def test_the_scores_tab_shows_a_week_a_person_or_everyone(site):
    out, _ = site
    app = (M.SRC / "app.js").read_text(encoding="utf-8")
    body = lambda name: app.split(f"function {name}(")[1].split("\n  }\n")[0]              # noqa: E731
    assert 'const SVIEWS = [["week", "By week"], ["person", "By person"], ["all", "Everyone"]];' in app
    for data in ("week", "who", "sview", "mstep"):
        assert f"t.dataset.{data}" in app, data                                           # each is answered by the tap handler
    for name, opens in (("seasonRow", "data-match="), ("gridView", "data-match="), ("gridView", "data-week="), ("gridView", "data-who="),
                        ("matchHead", "data-mstep="), ("seasonCard", "data-sview="), ("renderTable", "data-who=")):
        assert opens in body(name), (name, opens)
    for name in ("seasonRow", "gridView"):
        assert "data-walk=" in body(name)                                                 # ◄ ► go through that person's weeks
    assert "weekPairs(" in body("walk") and "P.season(" in body("walk")
    assert '<th scope="row">' in body("gridView") and '<th scope="col"' in body("gridView")   # a real table, for screen readers
    assert 'S.sview = "week"' in body("route")                                            # a shared week opens on that week
    css = (out / "app.css").read_text(encoding="utf-8")
    strip = css.split(".m-strip {")[1].split("}")[0]
    assert "position: sticky" in strip and "overflow-x: auto" in strip                    # the weeks stay in reach
    names = css.split(".m-og tr > :first-child {")[1].split("}")[0]
    assert "position: sticky; left: -1px" in names                                        # and so do the names, a pixel under the frame so no box shows beside them
    assert ".m-sea {" in css and ".m-od-up {" in css and ".m-od-dn {" in css and ".m-row-tap {" in css


FACEOFF_HARNESS = r"""
const P = require(process.argv[1]), I = JSON.parse(require("fs").readFileSync(0, "utf8"));
const L = P.parseMatchup(I.week, 62), R = P.parseRosters(I.rosters, 2027);
const see = (view, D) => P.faceoff(view, D[1].players, D[6].players).map((g) => [g.key, g.rows.map(([l, a, b]) => [l, a && a.name, b && b.name])]);
process.stdout.write(JSON.stringify({ totals: [L[1].total, L[6].total], first: L[1].players[0], gone: L[1].players.find((p) => p.name === "Traded Away"),
  week: see("week", L), today: see("today", L), season: see("season", R), avgs: R[1].players.map((p) => [p.name, p.avg]),
  left: I.left.map(([sps, pro, now]) => P.gamesLeft(I.tips, sps, pro, now)), empty: [P.parseMatchup(null, 62), P.parseMatchup({}, 62), P.parseRosters({}, 2027)] }));
"""


def espn_player(pid, name, slot=0, *, day_pts=None, week=None, pro=24, pos=5, injury="ACTIVE", avg=None, gp=20):
    """A player as ESPN lists them on a roster: (that day's entry, the week's entry), either None."""
    stats = [] if day_pts is None else [{"scoringPeriodId": 62, "statSourceId": 1, "appliedTotal": 99.0},      # (a projection: ignored)
                                        {"scoringPeriodId": 62, "statSourceId": 0, "appliedTotal": day_pts}]
    if avg is not None:
        stats += [{"id": "102027", "appliedAverage": 77.7, "stats": {"42": 82.0}}, {"id": "002026", "appliedAverage": 66.6, "stats": {"42": 82.0}},
                  {"id": "002027", "appliedAverage": avg, "stats": {"42": float(gp)} if gp else {}}]
    pl = {"id": pid, "fullName": name, "proTeamId": pro, "defaultPositionId": pos, "injuryStatus": injury, "stats": stats}
    on = None if slot is None else {"playerId": pid, "lineupSlotId": slot, "playerPoolEntry": {"player": pl, "appliedStatTotal": day_pts or 0.0}}
    return on, None if week is None else {"playerId": pid, "lineupSlotId": 0, "playerPoolEntry": {"player": pl, "appliedStatTotal": week}}


def espn_side(tid, players, live=None, total=0.0):
    return {"teamId": tid, "totalPoints": total, **({} if live is None else {"totalPointsLive": live}),
            "rosterForCurrentScoringPeriod": {"entries": [on for on, _ in players if on]},
            "rosterForMatchupPeriod": {"entries": [wk for _, wk in players if wk]}}


@needs_node
def test_two_teams_players_face_to_face():
    """plays.js: who's on each side of a matchup, what each has scored for it this week (someone since traded included),
    and how the two sides are paired: by points, by lineup slot, by season average."""
    ours = [espn_player(1, "Star Center", 4, day_pts=49.0, week=254.0), espn_player(2, "Bench Guard", 12, week=150.0, pos=1, pro=16),
            espn_player(3, "Hurt Wing", 13, injury="OUT", pos=3, pro=16), espn_player(4, "Traded Away", None, week=35.0, pro=6),
            espn_player(5, "Second Util", 11, day_pts=12.0, week=20.0, injury="DAY_TO_DAY"), espn_player(6, "First Util", 11, day_pts=30.0, week=30.0),
            espn_player(7, "Just Added", 0, pos=1)]
    theirs = [espn_player(21, "Their Center", 4, day_pts=13.0, week=13.0), espn_player(22, "Their Util", 11, day_pts=5.0, week=152.0)]
    roster = [espn_player(1, "Star Center", 4, avg=68.1), espn_player(3, "Hurt Wing", 13, avg=51.2), espn_player(8, "No Games Yet", 13, avg=0.0, gp=0),
              espn_player(9, "Rookie", 12)]
    noon, night = 1_797_800_000_000, 1_797_830_000_000
    r = subprocess.run([NODE, "-e", FACEOFF_HARNESS, str(PLAYS_JS)], capture_output=True, text=True, timeout=60, input=json.dumps({
        "week": {"schedule": [{"home": espn_side(6, theirs, live=165.0), "away": espn_side(1, ours, live=489.0, total=440.0)}]},
        "rosters": {"teams": [{"id": 1, "roster": {"entries": [on for on, _ in roster]}}, {"id": 2},
                              {"id": 6, "roster": {"entries": [espn_player(21, "Their Center", 4, avg=19.6)[0]]}}]},
        "tips": {"61": [[noon - 86_400_000, 24, 16, 1]], "62": [[noon, 24, 10, 2], [night, 16, 7, 3]]},
        "left": [[[61, 62], 24, 0], [[61, 62], 24, noon - 1], [[61, 62], 24, night], [[61, 62], 16, noon + 1], [[62, 63], 2, 0], [[90, 91], 24, 0]]}))
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert out["totals"] == [489, 165]                                                    # the live count, not last night's
    assert out["first"] == {"id": 1, "name": "Star Center", "pro": 24, "nba": "SA", "pos": "C", "hurt": "", "slot": 4, "day": 49, "week": 254}
    assert out["gone"]["slot"] is None and out["gone"]["week"] == 35 and out["gone"]["nba"] == "DAL"
    assert out["week"] == [["all", [["1", "Star Center", "Their Util"], ["2", "Bench Guard", "Their Center"], ["3", "Traded Away", None],
                                    ["4", "First Util", None], ["5", "Second Util", None], ["6", "Just Added", None], ["7", "Hurt Wing", None]]]]
    assert out["today"] == [["start", [["PG", "Just Added", None], ["C", "Star Center", "Their Center"], ["UTIL", "First Util", "Their Util"], ["UTIL", "Second Util", None]]],
                            ["bench", [["BE", "Bench Guard", None]]], ["ir", [["IR", "Hurt Wing", None]]]]       # the traded player isn't in it
    assert out["season"] == [["all", [["1", "Star Center", "Their Center"], ["2", "Hurt Wing", None], ["3", "Rookie", None], ["4", "No Games Yet", None]]]]
    assert out["avgs"] == [["Star Center", 68.1], ["Hurt Wing", 51.2], ["No Games Yet", None], ["Rookie", None]]  # this season's, once there's a game
    assert out["left"] == [2, 1, 0, 1, 0, None]                                           # None: the tip-off times don't reach those days
    assert out["empty"] == [{}, {}, {}]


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


# ------------------------------------------------------------------------------------------ the Team tab (its rules: test_moves.py)
def test_the_site_has_the_team_tab(site, snap_file, tmp_path):
    out, _ = site
    page = (out / "index.html").read_text(encoding="utf-8")
    assert re.findall(r'role="tab" id="tab-\w+" data-tab="(\w+)"', page) == ["game", "team", "scores", "table", "heat", "shop", "locker"]
    tab = page.split('id="tab-team"')[1].split("</button>")[0]
    assert "m-glyph" in tab and "<span>Team</span>" in tab and 'class="m-dot"' in tab                # the dot: a trade offer waiting
    assert 'id="panel-team"' in page
    sheet = page.split('id="play"')[1].split("</div>\n</div>")[0]
    assert 'role="dialog"' in sheet and 'aria-modal="true"' in sheet and 'aria-labelledby="play-title"' in sheet and " hidden" in sheet
    assert 'data-tact="back"' in sheet and 'data-tact="close"' in sheet and 'id="play-body"' in sheet
    css = (out / "app.css").read_text(encoding="utf-8")
    for rule in (".m-tm-seg", ".m-days", ".m-ros", ".m-pk-bar", ".m-de-s", ".m-ck", ".m-wo", ".m-do "):
        assert rule in css, rule
    assert f"const ESPN = {json.dumps(M.ESPN_URL)};" in (out / "app.js").read_text(encoding="utf-8")
    M.build(tmp_path, snap_file, espn="http://127.0.0.1:8787/espn/")                                 # the pretend one, to try it out
    assert 'const ESPN = "http://127.0.0.1:8787/espn";' in (tmp_path / "app.js").read_text(encoding="utf-8")


def test_the_app_and_the_team_tab_find_what_they_ask_of_each_other():
    """app.js and team.js are separate files: a helper one of them doesn't pass on would only fail once it's tapped."""
    app, team = ((M.SRC / f).read_text(encoding="utf-8") for f in ("app.js", "team.js"))
    names = lambda text: set(re.findall(r"[A-Za-z_$][\w$]*", text))                                  # noqa: E731
    given = names(app.split("window.TCTeam({")[1].split("});")[0])
    asked = names(team.split("const { ")[1].split(" } = A")[0]) | set(re.findall(r"\bA\.([\w$]+)", team))
    assert asked <= given, asked - given
    back = team.rsplit("return { ", 1)[1].split(" };")[0]
    offered = {x.split(":")[0].strip() for x in re.split(r",\s*(?![^()]*\))", back)}
    assert set(re.findall(r"\bTEAM\.(\w+)", app)) <= offered


def test_every_button_on_the_team_tab_does_something():
    team, page = ((M.SRC / f).read_text(encoding="utf-8") for f in ("team.js", "index.html"))
    drawn = set(re.findall(r'data-tact="([\w-]+)"', team + page)) | set(re.findall(r'\bbtn\("([\w-]+)"', team))
    handled = set(re.findall(r'\ba === "([\w-]+)"', team))
    assert {"send", "yes", "no", "counter", "take-back"} <= drawn and drawn <= handled, drawn - handled


def test_the_app_only_reads_from_espn_and_never_asks_for_an_espn_login():
    """ESPN lets no other app make a move. This one reads public data, and links to ESPN's own page for the last tap."""
    src = {f: (M.SRC / f).read_text(encoding="utf-8") for f in ("app.js", "team.js", "moves.js", "trade.js", "plays.js")}
    assert all("fetch(" not in src[f] for f in src if f != "app.js")                                 # everything goes through app.js
    calls = [c.split(";\n")[0] for c in src["app.js"].split("fetch(ESPN_URL")[1:]]
    assert calls and all("method" not in c and "credentials" not in c for c in calls)
    for f, text in src.items():
        assert "espn_s2" not in text and "SWID" not in text, f


BACK_HARNESS = r"""
const src = require("fs").readFileSync(process.argv[1], "utf8");
const i = src.indexOf("function backButton("); let d = 0, j = src.indexOf("{", i);
for (; j < src.length; j++) { if (src[j] === "{") d++; else if (src[j] === "}" && --d === 0) break; }
const els = { "#share": { hidden: true }, "#play": { hidden: true } }, COVERS = Object.keys(els), location = { hash: "" };
let steps = ["page"], at = 0, pop, changed, closes = 0, left = false;
const history = { pushState() { steps = steps.slice(0, ++at).concat("over"); }, back() { if (at) { at--; pop(); } else left = true; } };
const window = { addEventListener: (k, f) => { if (k === "popstate") pop = f; } };
class MutationObserver { constructor(f) { changed = f; } observe() {} }
const top = () => COVERS.find((x) => !els[x].hidden), closeTop = () => { closes++; els[top()].hidden = true; };
new Function("COVERS", "$", "closeTop", "history", "location", "window", "MutationObserver", src.slice(i, j + 1) + "; backButton();")(COVERS, (x) => els[x], closeTop, history, location, window, MutationObserver);
const see = () => [steps[at], top() || null, closes, left], out = [see()];
const open = (x) => { els[x].hidden = false; changed(); out.push(see()); };
const x = (id) => { els[id].hidden = true; changed(); out.push(see()); };
const back = () => { history.back(); changed(); out.push(see()); };
open("#play"); open("#share"); back(); back(); open("#play"); x("#play"); back();
console.log(JSON.stringify(out));
"""


@needs_node
def test_the_back_button_closes_what_is_on_top_instead_of_leaving():
    app, page = ((M.SRC / f).read_text(encoding="utf-8") for f in ("app.js", "index.html"))
    covers = re.findall(r'"#(\w+)"', app.split("const COVERS = [")[1].split("]")[0])
    assert all(re.search(rf'id="{c}"[^>]* hidden', page) for c in covers)
    assert app.split("const closeTop = () => ")[1].split(";")[0].count("()") == len(covers)          # Back and Escape reach every one
    assert 'if (e.key === "Escape") closeTop();' in app
    r = subprocess.run([NODE, "-e", BACK_HARNESS, str(M.SRC / "app.js")], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    start, sheet, both, one, none, again, crossed, leaves = json.loads(r.stdout)
    assert start == ["page", None, 0, False] and sheet == ["over", "#play", 0, False] and both == ["over", "#share", 0, False]
    assert one == ["over", "#play", 1, False]               # the one on top closes; the one under it keeps a step for the next Back
    assert none == ["page", None, 2, False]
    assert again == ["over", "#play", 2, False] and crossed == ["page", None, 2, False]              # closed with its X: the step goes too
    assert leaves == ["page", None, 2, True]                # and with nothing open, Back leaves, as it should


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
    order = [page.index(f'src="{js}.js') for js in ("plays", "moves", "sound", "court", "team", "app")]
    assert order == sorted(order)                           # each one finds the ones it uses already there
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
    asked, team = (sounds_the_app_asks_for((M.SRC / f).read_text(encoding="utf-8")) for f in ("app.js", "team.js"))
    assert len(asked) >= 20 and len(team) >= 6
    asked |= team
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
    for name in ("plays.js", "moves.js", "sound.js", "court.js", "team.js", "app.js", "sw.js"):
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
