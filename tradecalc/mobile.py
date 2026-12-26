"""The phone app: a small web app (mobile/) that people open from a link and add to their home screen, where it
runs full screen with its own icon on iPhone and Android. GitHub Pages serves it for free.

It shows the home league the way the website does, sized for a phone, in seven tabs (with a 90s arcade game's
sound, made in the phone: mobile/sound.js):
  Game    this week's matchup as the live court (the Matchup tab's court; the phone reads ESPN's box scores
          itself, so every point is a basket as it happens), the projected final and the weeks still to play
  Team    what an owner does in ESPN's app: rosters and the lineup of any day, every player (free agents, waivers,
          everyone), adds, claims, drops, trades and trade offers, the league's moves (mobile/team.js, over the
          rules and checks in mobile/moves.js); ESPN lets no other app make a move, so the last tap is on ESPN.
          Its trade calculator shows what a trade does to the win chance of every week left, and why (mobile/trade.js)
  Scores  the season three ways: a week's matchups (live totals and win chances, finals with the upsets, the odds
          of the weeks ahead, and the week's trades), one person's every week, and everyone's odds in one grid
  Table   the standings with the record each team was expected to have, and the season forecast
  Heat    the Heat check: every team as its pixel player, on fire or under a cloud
  Shop    coins for wins and streaks (coins.py) buy your pixel player's look: graded items, drops (shop.py);
          with the accounts server (API_URL: discord-bot/src/accounts.js) you sign in with your own account,
          connected to your ESPN team, climb levels, earn achievements, and everyone sees your outfit
  Locker  your profile: a locker room where the mirror opens Dress up (pick skin tone, hair, beard and number
          for free, then dress the player in what you own, doll-maker style), your locker keeps outfits, and
          your level, rewards, achievements and seasons follow
Every team gets a recap of each finished week (its score, its best players, the coins it earned and any trade,
played out at center court: recap.py), from the Game tab, a finished week's scores or the Shop.

The numbers come from the snapshot the Discord bot answers from (discord-bot/data/snapshot.json, rebuilt every
morning by the Season tracker job); app_data() adds what only the app needs. The play-by-play runs in the phone
(mobile/plays.js, a port of playbyplay.py that the tests hold to the same results), and so does the trade
calculator, from the season model's numbers for every player (discord-bot/data/trade.json: tradedata.py).

    python -m tradecalc.mobile                 # builds the site into mobile/dist
    python -m tradecalc.mobile --out _site     # what the "Phone app" job deploys

To try it on this computer without Cloudflare or ESPN, build it with --api and --espn (discord-bot/dev.mjs says how).

The build uses only the standard library: the court's script and sprites, the arcade stylesheet and the pixel
font come from tradecalc/ui, and the icons are drawn here.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "mobile"
DIST = SRC / "dist"
SNAPSHOT = ROOT / "discord-bot" / "data" / "snapshot.json"
FONT = ROOT / "tradecalc" / "static" / "tc-pixel.ttf"
SITE_URL = "https://fun-fantasy-trades.streamlit.app"
APP_URL = "https://will0wot.github.io/Fantasy_Calculator/"   # where GitHub Pages serves the app: link previews need it whole
API_URL = "https://fantasy-odds-bot.fun-fantasy.workers.dev"   # the accounts server (discord-bot on Cloudflare); "" builds without accounts
ESPN_URL = "https://lm-api-reads.fantasy.espn.com"             # where ESPN's public league data is read from
NIGHT = "#0d0b14"           # the top bar and the splash screen: the arena scoreboard's black, in both themes

# The app's icon, 32 x 32: a ball bouncing over the hardwood, in the Heat check's night colours. The ball
# stays inside the middle 80%, so Android can cut the icon to any shape.
ICON_COLORS = {"n": "#2a2350", "m": "#1d1940", "w": "#d9a066", "v": "#c98c52", "c": "#f4efe1", "h": "#8a5a2c"}
ICON_BALL = [".........KKK.........", "......KKKLSOKKK......", ".....KLLLOSOOOOK.....", "....KLLLOOSOOOOOK....",
             "...KSSLOOOSOOOOSSK...", "..KLLSOOOOSOOOOSOOK..", ".KLLLOSOOOSOOOSOOOOK.", ".KLLOOSOOOSOOOSOOOOK.",
             ".KLOOOSOOOSOOOSOOOOK.", "KLOOOOSOOOSOOOSOOOooK", "KSSSSSSSSSSSSSSSSSSSK", "KOOOOOSOOOSOOOSOooooK",
             ".KOOOOSOOOSOOOSooooK.", ".KOOOOSOOOSOOOSooooK.", ".KOOOOSOOOSOOoSooooK.", "..KOOSOOOOSOoooSooK..",
             "...KSSOOOOSooooSSK...", "....KOOOOOSoooooK....", ".....KOOOoSooooK.....", "......KKKoSoKKK......",
             ".........KKK........."]

# The tab bar's and the top bar's little pictures (9 x 9, drawn in the text colour); the Locker's Dress up draws
# DRESS_GLYPHS itself (app.js glyph()).
GLYPHS = {
    "game": ["...###...", ".##.#.##.", ".#.#.#.#.", "#..#.#..#", "#########", "#..#.#..#", ".#.#.#.#.", ".##.#.##.",
             "...###..."],
    "scores": ["#########", "#.......#", "#.##.##.#", "#..#..#.#", "#.##..#.#", "#.#...#.#", "#.##.###.", "#.......#",
               "#########"],
    "table": ["##.######", ".........", "##.#####.", ".........", "##.####..", ".........", "##.###...", ".........",
              "##.##...."],
    "heat": ["....#....", "....##...", "...###...", "..####.#.", "..#####..", ".#######.", ".###.####", ".##...##.",
             "..##.##.."],
    "menu": [".........", "#########", "#########", ".........", "#########", "#########", ".........", "#########",
             "#########"],
    "sync": ["..####.#.", ".#....##.", "#....###.", "#........", "#.......#", "........#", ".###....#", ".##....#.",
             ".#.####.."],
    "shop": [".#######.", "#.#.#.#.#", "#########", ".#.#.#.#.", ".#.....#.", ".#.##..#.", ".#.##..#.", ".#.##..#.",
             "#########"],
    "sound": ["....#....", "...##..#.", "..###...#", "#####.#.#", "#####.#.#", "#####.#.#", "..###...#", "...##..#.",
              "....#...."],
    "mute": ["....#....", "...##....", "..###....", "#####.#.#", "#####..#.", "#####.#.#", "..###....", "...##....",
             "....#...."],
    "locker": [".#######.", ".#.....#.", ".#.###.#.", ".#.....#.", ".#.###.#.", ".#...#.#.", ".#...#.#.", ".#.....#.",
               ".#######."],
    # the Team tab (a coach's clipboard), and what it does: trade, add a player, find one
    "team": ["...###...", ".#######.", ".#.###.#.", ".#.....#.", ".#.#.#.#.", ".#..#..#.", ".#.#.#.#.", ".#.....#.", ".#######."],
    "swap": ["......#..", "......##.", "#########", "......##.", "..#...#..", ".##......", "#########", ".##......", "..#......"],
    "plus": [".........", "...###...", "...###...", ".#######.", ".#######.", ".#######.", "...###...", "...###...", "........."],
    "search": ["..####...", ".#....#..", "#......#.", "#......#.", "#......#.", ".#....#..", "..######.", ".......##", "........#"],
    # Dress up: a part to change, then undo, shuffle, save, done, scroll and locked
    "skin": ["..#####..", ".#.....#.", "#..#.#..#", "#.......#", "#.#...#.#", "#..###..#", ".#.....#.", "..#####..", "........."],
    "hair": ["..#####..", ".#######.", "####.####", "##.....##", "#..#.#..#", "#.......#", ".#.###.#.", "..#####..", "........."],
    "dye": ["....#....", "...###...", "..#####..", ".#######.", ".##.####.", ".#..####.", ".#######.", "..#####..", "........."],
    "beard": ["..#####..", ".#.....#.", ".#.#.#.#.", ".#.....#.", ".##...##.", ".##.#.##.", "..#####..", "...###...", "........."],
    "num": ["..#...#..", "..#...#..", "#########", "..#...#..", "..#...#..", "#########", "..#...#..", "..#...#..", "........."],
    "kit": [".##...##.", "###...###", "#.#####.#", "#.......#", ".#.....#.", ".#.....#.", ".#.....#.", ".#######.", "........."],
    "shoes": [".........", ".###.....", ".#.##....", ".#..###..", ".#....###", "#########", "#########", ".........", "........."],
    "hat": [".........", "...###...", "..#####..", ".###.###.", ".#######.", "#########", "#####....", ".........", "........."],
    "face": [".........", ".........", "#########", "####.####", "###...###", ".#.....#.", ".........", ".........", "........."],
    "back": ["#.......#", "##.....##", "###...###", "####.####", "#########", ".#######.", "..##.##..", "...#.#...", "........."],
    "pet": [".#.....#.", ".##...##.", ".#######.", ".#.###.#.", ".#######.", "..##.##..", "..#####..", "...###...", "........."],
    "gear": ["#.......#", ".#.....#.", "..#...#..", "...#.#...", "....#....", "...###...", "..#####..", "...###...", "........."],
    "aura": ["....#....", "....#....", "...###...", "#########", ".#######.", "..#####..", ".###.###.", ".#.....#.", "........."],
    "undo": ["...#.....", "..##.....", ".#######.", "..##....#", "...#....#", "........#", ".......#.", "..#####..", "........."],
    "dice": ["#########", "#.......#", "#.#...#.#", "#.......#", "#...#...#", "#.......#", "#.#...#.#", "#.......#", "#########"],
    "save": ["#######..", "#.#..#.#.", "#.####..#", "#.......#", "#.#####.#", "#.#...#.#", "#.#...#.#", "#.#####.#", "#########"],
    "done": ["....#....", "...##....", "..#######", ".########", "..#######", "...##....", "....#....", ".........", "........."],
    "up": [".........", "....#....", "...###...", "..#####..", ".#######.", "#########", ".........", ".........", "........."],
    "down": [".........", ".........", ".........", "#########", ".#######.", "..#####..", "...###...", "....#....", "........."],
    "lock": ["..#####..", ".##...##.", ".#.....#.", "#########", "####.####", "####.####", "#########", "#########", "........."],
    "share": ["....#....", "...###...", "..#.#.#..", "....#....", "##..#..##", "#.......#", "#.......#", "#.......#", "#########"],
}
DRESS_GLYPHS = ["skin", "hair", "dye", "beard", "num", "kit", "shoes", "hat", "face", "back", "pet", "gear", "aura", "undo",
                "dice", "save", "done", "up", "down", "lock"]
APP_GLYPHS = DRESS_GLYPHS + ["share", "game", "swap", "plus", "search"]       # the ones the scripts draw themselves


def icon_grid(n: int = 32) -> list[str]:
    """The icon as a grid of ICON_COLORS and sprite colours; n=30 crops a cell off every side (for 180 px)."""
    g = [["n"] * 32 for _ in range(32)]
    for y in range(22, 26):
        g[y] = ["m"] * 32                                   # the wall under the stands
    g[26] = ["c"] * 32                                      # the sideline
    for y in range(27, 32):
        g[y] = ["w" if (y - 27) // 2 % 2 == 0 else "v"] * 32
    for y, (x0, x1) in ((28, (11, 22)), (29, (13, 20))):    # the ball's shadow
        for x in range(x0, x1):
            g[y][x] = "h"
    for y, row in enumerate(ICON_BALL):
        for x, c in enumerate(row):
            if c != ".":
                g[4 + y][6 + x] = c
    k = (32 - n) // 2
    return ["".join(r[k:32 - k]) for r in g[k:32 - k]]


def icon(size: int) -> bytes:
    from tradecalc.ui import sprites as S

    n = 30 if size % 32 else 32
    if size % n:
        raise ValueError(f"no whole pixel size for a {size} px icon")
    return S.png(icon_grid(n), size // n, {**S.COLORS, **ICON_COLORS}, level=9)


def glyph(name: str, size: int = 2) -> str:
    """One of GLYPHS as HTML: box-shadow pixels in currentColor (see sprites.art)."""
    from tradecalc.ui import sprites as S

    rows = GLYPHS[name]
    return (f'<span class="tc-px m-glyph" style="font-size:{size}px;width:{len(rows[0])}em;height:{len(rows)}em" '
            f'aria-hidden="true"><i style="box-shadow:{S.shadows(rows, {"#": "currentColor"})}"></i></span>')


def art() -> dict:
    """What app.js needs to draw the Heat check's players the way the website does (sprites.baller)."""
    from tradecalc.ui import sprites as S

    return {"skins": S.SKINS, "hair": S.HAIR_COLORS, "hairTop": S.HAIR_TOP, "faces": sorted(S.FACES),
            "size": [S.W, S.H], "flame": [S.FLAME_W, S.FLAME_H], "glyphs": {g: GLYPHS[g] for g in APP_GLYPHS}}


# ------------------------------------------------------------------------------------------ the link preview
OG_W, OG_H = 1200, 630                 # what X, Facebook, iMessage, WhatsApp and Discord show for a shared link
OG_INK = {"bg": "#13112a", "dot": "#1b1838", "hi": "#ffcf3f", "teal": "#2de2e6", "text": "#f3efe0", "shade": "#05040d",
          "floor": "#c98c52", "plank": "#b07440", "line": "#f4efe1"}


def _rgb(c: str) -> bytes:
    return bytes(int(c[i:i + 2], 16) for i in (1, 3, 5))


def og_image(snap: dict) -> bytes:
    """The picture a shared link unfurls into: the league's name in the app's pixel font (tradecalc/ui/pixelfont)
    and its first six teams' players standing on the court, written as a PNG with the standard library only."""
    from tradecalc.ui import pixelfont as F
    from tradecalc.ui import sprites as S

    w, h = OG_W, OG_H
    img = bytearray(_rgb(OG_INK["bg"]) * (w * h))

    def rect(x: int, y: int, rw: int, rh: int, color: str) -> None:
        x0, x1, c = max(0, x), min(w, x + rw), _rgb(color)
        if x1 <= x0:
            return
        for yy in range(max(0, y), min(h, y + rh)):
            img[(yy * w + x0) * 3:(yy * w + x1) * 3] = c * (x1 - x0)

    def text_width(s: str) -> int:
        return sum((F.width(ch) if F.bitmap(ch) or ch == " " else 3) + 1 for ch in s) - 1

    def text(s: str, cx: int, top: int, px: int, color: str, shade: str | None = None) -> None:
        x = cx - text_width(s) * px // 2
        for ch in s:
            cells = F.bitmap(ch) or {}
            for (gx, gy) in cells:
                if shade:
                    rect(x + gx * px + px // 2, top + (F.ROWS - 1 - gy) * px + px // 2, px, px, shade)
                rect(x + gx * px, top + (F.ROWS - 1 - gy) * px, px, px, color)
            x += ((F.width(ch) if cells or ch == " " else 3) + 1) * px

    for y in range(15, h - 60, 30):                       # the arena's dot grid
        for x in range(15, w, 30):
            rect(x, y, 4, 4, OG_INK["dot"])
    league = (snap.get("league") or "Fantasy league").upper()
    px = max(4, min(12, 1080 // max(1, text_width(league))))
    text(league, w // 2, 56, px, OG_INK["hi"], OG_INK["shade"])
    text("LIVE SCORES, WIN ODDS AND RECAPS", w // 2, 56 + 7 * px + 44, 5, OG_INK["teal"])
    text("AND A PIXEL PLAYER YOU DRESS UP", w // 2, 56 + 7 * px + 44 + 52, 5, OG_INK["text"])
    floor = h - 66                                         # the court: maple boards, a white line
    rect(0, floor, w, h - floor, OG_INK["floor"])
    for x in range(0, w, 100):
        rect(x, floor, 4, h - floor, OG_INK["plank"])
    rect(0, floor, w, 4, OG_INK["line"])
    app = snap.get("app") or {}
    teams = [t["id"] for t in snap.get("teams") or []][:6]
    scale, gap = 7, 30
    x = (w - (len(teams) * S.W * scale + (len(teams) - 1) * gap)) // 2
    for t in teams:
        lk = ((app.get("looks") or {}).get(str(t)) or [["crop", 2, 0, 0, "23"]])[0]
        kit = (app.get("kits") or {}).get(str(t)) or ["#00a3ad", "#00737a", "#f4efe1", "#f4efe1", "#5b2a86", "#ffffff"]
        sk, skd = S.SKINS[lk[1] % len(S.SKINS)]
        hair = S.HAIR_COLORS[lk[2] % len(S.HAIR_COLORS)]
        pal = {**S.COLORS, "K": S.INK, "W": "#ffffff", "B": "#5aaeff", "s": sk, "d": skd, "h": hair, "b": hair,
               "A": kit[5] if len(kit) > 5 else "#ffffff", "J": kit[0], "j": kit[1], "T": kit[2], "E": kit[3], "e": kit[4]}
        grid = S.grid(S.Look(lk[0] if lk[0] in S.HAIR else "crop", lk[1], lk[2], bool(lk[3]), str(lk[4])), "grin")
        top = floor + 4 - 34 * scale                       # the shoes' soles on the line
        for gy, row in enumerate(grid):
            for gx, c in enumerate(row):
                if c != "." and pal.get(c, "").startswith("#"):
                    rect(x + gx * scale, top + gy * scale, scale, scale, pal[c])
        x += S.W * scale + gap
    raw = b"".join(b"\x00" + bytes(img[y * w * 3:(y + 1) * w * 3]) for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def app_data(state, pre: dict | None = None, recap_tables: dict | None = None) -> dict:
    """What the phone app needs on top of the bot's numbers (the snapshot's "app" section): where to read ESPN's
    box scores, each team's two court players and its kit (the same as the website's), the Heat check, the
    tip-off times for this week and the next (the live court looks for new points only while one of its teams'
    games is on), the coins each team has earned, every finished week's recaps and the season's trades.
    pre: {(week, team): win chance before the week} (upsets earn coins); recap_tables: recap.load()'s tables
    (default: this season's, from tracking/)."""
    from dataclasses import astuple
    from datetime import timedelta

    from tradecalc import coins as C
    from tradecalc import recap
    from tradecalc.heatcheck import team_forms
    from tradecalc.platforms import home_ref
    from tradecalc.playbyplay import sp_of
    from tradecalc.ui import arcade, livecourt

    cfg = state.cfg
    lg = cfg["league"]
    ref = home_ref(cfg)
    teams = sorted(state.rosters)
    first_day = state.cal.first_day
    espn = None
    if ref.platform == "espn":
        espn = {"league_id": str(lg["league_id"]), "season": int(lg["season"]), "first_day": first_day.isoformat(),
                "tz": lg.get("timezone", "America/New_York")}
    ids = {abbr: pid for pid, abbr in (getattr(state.league, "pro_teams", None) or {}).items()}
    weeks = [w for w in state.cal.weeks if w.end >= state.today][:2]
    sps = {sp_of(w.start + timedelta(i), first_day) for w in weeks for i in range((w.end - w.start).days + 1)}
    tips: dict[str, list] = {}
    for g in getattr(state.league, "pro_games", None) or []:
        if g.get("scoring_period") in sps and g.get("tip"):
            tips.setdefault(str(g["scoring_period"]), []).append(
                [int(g["tip"]), ids.get(g["home"], 0), ids.get(g["away"], 0), int(g["game_id"])])
    for games in tips.values():
        games.sort()
    heat = [{"team_id": f.team_id, "rank": f.rank, "record": f.record, "state": f.state, "label": f.label,
             "face": f.face, "streak": f.streak, "results": "".join(f.results),
             "last_pts": None if f.last_pts is None else round(float(f.last_pts), 1), "hi_score": bool(f.hi_score),
             "brick": bool(f.brick)} for f in team_forms(state, live=False)]
    earned = C.earned(C.results_of(state), pre)
    tables = recap.load(str(lg.get("nba_season", ""))) if recap_tables is None else recap_tables
    recaps, trades = recap.for_app(state, tables, earned)
    return {"espn": espn,
            "looks": {str(t): livecourt.team_looks(arcade.team_seed(ref.key, t)) for t in teams},
            "kits": {str(t): list(astuple(arcade.team_kit(t, teams))) for t in teams},
            "heat": heat, "tips": tips, "coins": earned, "recaps": recaps, "trades": trades}


def short_name(name: str) -> str:
    """The name under the home-screen icon (about 12 characters fit)."""
    return name if len(name) <= 12 else name.split()[0][:12]


def manifest(name: str) -> dict:
    return {
        "name": name, "short_name": short_name(name), "id": "./", "start_url": "./", "scope": "./",
        "description": "Your fantasy basketball league on your phone: this week's game played out live, every "
                       "score, the standings and who's on fire.",
        "display": "standalone", "background_color": NIGHT, "theme_color": NIGHT,
        "icons": [{"src": "icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
                  {"src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
                  {"src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}],
    }


def _src(name: str) -> str:
    return (SRC / name).read_text(encoding="utf-8")


def build(out: Path = DIST, snapshot: Path = SNAPSHOT, site_url: str = SITE_URL, api: str = API_URL, espn: str = ESPN_URL) -> dict[str, int]:
    """Write the site into `out`: the page, its styles and scripts, the court, the font, the icons, the manifest,
    the offline worker, the day's snapshot and, from the same folder, the trade calculator's numbers (trade.json, if
    there are any). Returns each file's size."""
    from tradecalc import shop
    from tradecalc.ui import arcade, livecourt
    from tradecalc.ui import sprites as S

    snap = json.loads(snapshot.read_text(encoding="utf-8"))
    name = snap.get("league") or "Fantasy league"
    css = (_src("app.css").replace("ZIGZAG0", arcade._zigzag(0)).replace("ZIGZAG1", arcade._zigzag(1)))
    files: dict[str, bytes] = {
        "app.css": (arcade.css() + "\n\n/* ======== the phone app (mobile/app.css) ======== */\n" + css + "\n" +
                    shop.css() + "\n").encode(),
        "plays.js": _src("plays.js").encode(),
        "moves.js": _src("moves.js").encode(),
        "trade.js": _src("trade.js").encode(),
        "sound.js": _src("sound.js").encode(),
        "court.js": livecourt.js().encode(),
        "team.js": _src("team.js").encode(),
        "app.js": (_src("app.js").replace("__ART__", json.dumps(art(), separators=(",", ":")))
                   .replace("__SHOP__", json.dumps(shop.catalog(), separators=(",", ":")))
                   .replace("__SITE__", json.dumps(site_url)).replace("__API__", json.dumps(api.rstrip("/")))
                   .replace("__ESPN__", json.dumps(espn.rstrip("/")))).encode(),
        "tc-pixel.ttf": FONT.read_bytes(),
        "favicon.png": S.favicon(),
        "apple-touch-icon.png": icon(180),
        "icon-192.png": icon(192),
        "icon-512.png": icon(512),
        "manifest.webmanifest": json.dumps(manifest(name), indent=2, ensure_ascii=False).encode(),
        "og-image.png": og_image(snap),
    }
    page, worker = _src("index.html"), _src("sw.js")
    digest = hashlib.sha256()
    for k in sorted(files):
        digest.update(k.encode() + b"\0" + files[k])
    digest.update(page.encode() + worker.encode())
    version = digest.hexdigest()[:10]
    versioned = ("app.css", "plays.js", "moves.js", "trade.js", "sound.js", "court.js", "team.js", "app.js")
    shell = ["./", "index.html"] + [f"{k}?v={version}" if k in versioned else k for k in files if k != "og-image.png"]
    page = (page.replace("__V__", version).replace("__NAME__", html.escape(name))
            .replace("__SHORT__", html.escape(short_name(name))).replace("__NIGHT__", NIGHT).replace("__APP_URL__", APP_URL))
    for g in GLYPHS:
        page = page.replace(f"__GLYPH_{g.upper()}__", glyph(g))
    files["index.html"] = page.encode()
    files["sw.js"] = worker.replace("__VERSION__", version).replace("__SHELL__", json.dumps(shell)).encode()
    files["snapshot.json"] = snapshot.read_bytes()
    trade = snapshot.with_name("trade.json")
    if trade.exists():
        files["trade.json"] = trade.read_bytes()
    else:
        (out / "trade.json").unlink(missing_ok=True)        # one left from an earlier build
    out.mkdir(parents=True, exist_ok=True)
    for k, v in files.items():
        (out / k).write_bytes(v)
    return {k: len(v) for k, v in files.items()}


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Build the phone app (mobile/) into a folder GitHub Pages can serve.")
    ap.add_argument("--out", type=Path, default=DIST, help="where to write the site (default: mobile/dist)")
    ap.add_argument("--snapshot", type=Path, default=SNAPSHOT, help="the day's snapshot (tradecalc discord)")
    ap.add_argument("--api", default=API_URL, help="the accounts server (default: the live one; '' for none)")
    ap.add_argument("--espn", default=ESPN_URL, help="where to read ESPN's league data (default: ESPN; discord-bot/dev.mjs pretends one)")
    a = ap.parse_args(argv)
    sizes = build(a.out, a.snapshot, api=a.api, espn=a.espn)
    print(f"Built the phone app in {a.out}: {len(sizes)} files, {sum(sizes.values()) / 1024:,.0f} KB")


if __name__ == "__main__":
    main()
