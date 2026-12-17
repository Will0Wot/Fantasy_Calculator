"""Pixel art drawn as text grids and painted with CSS.

Every team gets a pixel basketball player, a "baller": the same hair, skin, jersey number and shades on every
tab, from a hash of the league and team. On the Heat check and the forecast banners it wears its team's kit
(a 90s colourway, a different one per team); in a head-to-head it wears its side's colour (gold on the left,
pink on the right), like home and away uniforms, so it matches the win meter under it.

A baller is drawn in layers (body, hair, face, beard, shades, the two digits of the number). Each layer is one
element whose box-shadows are its pixels, defined once in the stylesheet with colour variables (--j jersey,
--sk skin...): a team's player is a few hundred bytes of HTML. Effects (flames, a rain cloud, a storm, a
crown, a dribbled ball) are drawn the same way and animated with stepped keyframes.
"""
from __future__ import annotations

import hashlib
import math
import struct
import zlib
from dataclasses import dataclass

INK = "#1b1530"
COLORS = {
    "K": INK, "S": INK,
    "O": "#e8762c", "o": "#b8541a", "L": "#ffb26b",            # the ball
    "Y": "#ffcf3f", "y": "#c98f00", "l": "#fff3b0", "R": "#ff4d5e",   # gold, jewels
}


def m(half: str) -> str:
    """A symmetric row from its left half."""
    return half + half[::-1]


# ------------------------------------------------------------------------------------------ the baller
W, H = 20, 35                       # grid size; rows 0-3 are room for tall hair
BALLER_COLORS = {
    "K": INK, "W": "#ffffff", "B": "#5aaeff",
    "s": "var(--sk)", "d": "var(--skd)", "h": "var(--hr)", "A": "var(--hb)", "b": "var(--bd, var(--hr))",
    "J": "var(--j)", "j": "var(--jd)", "T": "var(--jt)", "E": "var(--sh)", "e": "var(--she)",
}
BODY = [m(h) for h in [
    "..........", "..........", "..........", "..........",
    ".......KKK",  # 4 head
    "......Khhh",  # 5 hair
    "......Khhh",
    "......Ksss",  # 7 forehead
    "......KsKs",  # 8 eyes
    ".....Kdsss",  # 9 ears
    "......KssK",  # 10 mouth
    ".......Kss",  # 11 chin
    "........Kd",  # 12 neck
    "....KKKKTd",  # 13 shoulders, collar
    "...KsssTJT",  # 14 V-neck
    "..KssKTJJJ",  # 15 armholes
    "..KssKJJJJ",
    "..KssKJJJJ",
    "..KssKJJJJ",
    "..KssKjJJJ",
    "..KssKjJJJ",
    "..KWWKjJJJ",  # 21 wristbands
    "..KssKTTTT",  # 22 hands, waistband
    "..KddKJJJJ",
    "...KTJJJJJ",  # 24 baggy shorts with side stripes
    "...KTJJJJJ",
    "...KTJJJJj",
    "...KTJJJJK",
    "...KjjjjjK",  # 28 hem
    ".....KssK.",  # 29 knees
    ".....KddK.",
    ".....KWWK.",  # 31 socks
    "....KEEEK.",  # 32 high-tops
    "...KEEeEK.",
    "...KKKKKK.",  # 34 soles
]]
def _rows(rows: dict[int, str]) -> dict[int, str]:
    """A layer from rows given whole (20 wide) or as a left half to mirror."""
    return {r: h if len(h) == W else m(h) for r, h in rows.items()}


HAIR = {   # rows painted over the body; "top" is the first row of the head or hair (crowns and clouds sit on it)
    "crop": {},
    "hitop": {r: m(h) for r, h in {0: ".......KKK", 1: "......Khhh", 2: "......Khhh", 3: "......Khhh",
                                   4: "......Khhh", 5: "......Khhh", 6: "......Kshh"}.items()},
    "bald": {5: m("......Ksss"), 6: m("......KAAA")},
    "afro": {r: m(h) for r, h in {1: "........KK", 2: "......KKhh", 3: ".....Khhhh", 4: "....Khhhhh",
                                  5: "....Khhhhh", 6: "....Khhhhh", 7: ".....Khsss"}.items()},
    "band": {6: m("......KAAA")},
    # the phone app's: anyone can pick these in the Locker
    "buzz": {6: m("......Ksss")},
    "shaved": _rows({5: "......KsWssssK......", 6: "......Ksss"}),
    "curls": _rows({2: ".......KK.", 3: "......KhhK", 4: ".....KhKhh", 5: ".....KhhKh", 6: "......Khhh"}),
    "mohawk": _rows({1: ".........K", 2: "........Kh", 3: "........Kh", 4: ".......KKh", 5: "......Kddh", 6: "......Ksdh"}),
    "cornrows": _rows({5: "......Khsh", 6: "......Khsh"}),
    "bun": _rows({0: "........KK", 1: ".......Khh", 2: ".......Khh", 3: "........KK"}),
    "long": _rows({4: ".......KKK", 5: "......Khhh", 6: ".....Khhhh", 7: "....KhKsss", 8: "....KhKsKs", 9: "....Khhsss",
                   10: "....KhKssK", 11: "....KhhKss", 12: "....KhhhKd"}),
    "locs": _rows({3: ".......KKK", 4: "......KhKh", 5: ".....KhKhh", 6: "....KhKhKh", 7: "....KhKsss", 8: "....KhKsKs",
                   9: "....KhKsss", 10: "....KhKssK", 11: "....KhKKss", 12: "....KhK.Kd"}),
    # ... and these are sold in its Shop (tradecalc/shop.py)
    "bowl": _rows({4: ".....KKKKK", 5: ".....Khhhh", 6: ".....Khhhh", 7: ".....KKKKK"}),
    "pompadour": _rows({1: "........KKKKK.......", 2: ".......KhhhhhK......", 3: "......KhhhhhhhK.....",
                        4: "......KhhhhhhKK.....", 5: "......KhhhhhhK......"}),
    "spacebuns": _rows({1: "....KK........KK....", 2: "...KhhK......KhhK...", 3: "...KhhKKKKKKKKhhK...",
                        4: "....KKhhhhhhhhKK...."}),
    "spikes": _rows({0: "...K....K.", 1: "...KK..KhK", 2: "....KhKhhh", 3: "....Khhhhh", 4: ".....Khhhh", 5: "......Khhh"}),
    "megafro": _rows({0: "......KKKK", 1: "....KKhhhh", 2: "...Khhhhhh", 3: "..Khhhhhhh", 4: "..Khhhhhhh", 5: "..Khhhhhhh",
                      6: "..Khhhhhhh", 7: "...KhhKsss", 8: "....KhKsKs", 9: ".....Kdsss"}),
}
HAIR_TOP = {"crop": 4, "hitop": 0, "bald": 4, "afro": 1, "band": 4, "buzz": 4, "shaved": 4, "curls": 2, "mohawk": 1,
            "cornrows": 4, "bun": 0, "long": 4, "locs": 3, "bowl": 4, "pompadour": 1, "spacebuns": 1, "spikes": 0,
            "megafro": 0}
# Facial hair, in front of the face (the mouth's cells, rows 10-11 x columns 8-11, are left to the mood). "b" is
# stubble: the hair colour mixed into the skin (--bd, set with the player's colours).
BEARDS = {
    "stubble": {10: ".......b....b.......", 11: "........b..b........", 12: ".........bb........."},
    "goatee": {12: "........KhhK........", 13: ".........hh........."},
    "beard": {9: ".....Kdh....hdK.....", 10: "......Kh....hK......", 11: "......Kh....hK......",
              12: ".......KhhhhK.......", 13: "........KhhK........"},
    "chops": {8: "......Kh....hK......", 9: ".....Kdh....hdK.....", 10: "......Kh....hK......",
              11: ".......Kh..hK......."},
}
_SAD = {10: m("......KssK"), 11: m(".......KKs")}
FACES = {
    "ready": {},
    "happy": {10: m("......KsKs"), 11: m(".......KsK")},
    "grin": {10: m("......KsKW"), 11: m(".......KsK")},
    "sad": _SAD,
    "cry": {**_SAD, 9: ".....KdsBssssdK.....", 10: "......KsBKKssK......"},
    "wow": {9: m(".....KdsKs"), 11: m(".......KsK")},
}
SHADES = {8: m("......KKWK")}
DIGITS = {"0": "###/#.#/#.#/#.#/###", "1": ".#./##./.#./.#./###", "2": "###/..#/###/#../###",
          "3": "###/..#/###/..#/###", "4": "#.#/#.#/###/..#/..#", "5": "###/#../###/..#/###",
          "6": "###/#../###/#.#/###", "7": "###/..#/.#./.#./.#.", "8": "###/#.#/###/#.#/###",
          "9": "###/#.#/###/..#/###"}
NUMBER_X = {2: (6, 11), 1: (8,)}    # where the digits go on the chest (row 16)


@dataclass(frozen=True)
class Kit:
    """A uniform: jersey, its shade, trim (and number), shoes, shoe accent, headband."""
    j: str
    jd: str
    jt: str
    sh: str
    she: str
    hb: str = "#ffffff"


# One per team on the Heat check, in team order: 90s colourways, each easy to tell from the others.
KITS = [
    Kit("#00a3ad", "#00737a", "#f4efe1", "#f4efe1", "#5b2a86"),   # teal
    Kit("#5b2a86", "#3e1c5e", "#2de2e6", "#1b1530", "#2de2e6", "#2de2e6"),   # purple
    Kit("#ce1141", "#8f0c2e", "#f4efe1", "#1b1530", "#ce1141"),   # red
    Kit("#26262b", "#111114", "#e8362c", "#f4efe1", "#e8362c", "#e8362c"),   # black
    Kit("#1d428a", "#132d5e", "#f58426", "#f4efe1", "#f58426", "#f58426"),   # royal
    Kit("#f58426", "#b85f17", "#1d428a", "#f4efe1", "#1d428a"),   # orange
    Kit("#00853e", "#005a2a", "#f4efe1", "#f4efe1", "#00853e"),   # green
    Kit("#fdb927", "#c48c10", "#552583", "#552583", "#fdb927", "#552583"),   # gold
    Kit("#7a1f3d", "#521329", "#fdb927", "#1b1530", "#fdb927", "#fdb927"),   # maroon
    Kit("#5aaeff", "#2f7fd1", "#0b2240", "#f4efe1", "#0b2240"),   # sky
    Kit("#f4efe1", "#c9c2ad", "#ce1141", "#f4efe1", "#ce1141", "#ce1141"),   # white
    Kit("#0b2240", "#06162b", "#e8b100", "#f4efe1", "#e8b100", "#e8b100"),   # navy
]
# A head-to-head: the side's colours (set by .tc-f1 / .tc-f2), ink numbers.
SIDE_KIT = Kit("var(--tc-side)", "var(--tc-side-2)", INK, "#f4efe1", "var(--tc-side-2)")
SKINS = [("#f1c27d", "#cfa266"), ("#e0ac69", "#b98b52"), ("#c68642", "#9e6a33"), ("#8d5524", "#6b3f19"),
         ("#5c3a21", "#432a17"), ("#ffdbac", "#e0b88c"),
         ("#fbe2d0", "#e3bfa6"), ("#a86b3c", "#83502a"), ("#71462a", "#55331d"), ("#3a2417", "#291910")]   # the Locker's
HAIR_COLORS = ["#1f1a17", "#2b1d14", "#4a2f1d", "#1f1a17", "#7a4a24", "#d9a441",
               "#8e3b1f", "#c4622d", "#8f8c94"]                     # the Locker's: auburn, ginger, grey
_HAIR_PICK = ["crop", "crop", "crop", "hitop", "hitop", "bald", "afro", "afro", "band", "band"]
_PICK_SKINS, _PICK_HAIR_COLORS = 6, 6       # a team's look picks from the first ones only, so it never changes


@dataclass(frozen=True)
class Look:
    hair: str = "crop"
    skin: int = 2
    hair_color: int = 0
    shades: bool = False
    number: str = "23"


def look(seed: str) -> Look:
    """A team's player: fixed for the team, different across teams and leagues."""
    b = hashlib.sha256(seed.encode()).digest()
    return Look(_HAIR_PICK[b[0] % len(_HAIR_PICK)], b[1] % _PICK_SKINS, b[2] % _PICK_HAIR_COLORS, b[3] % 4 == 0,
                str(b[4] % 100))


def grid(lk: Look, face: str = "ready") -> list[str]:
    """The baller as one grid (for tests and the favicon; the page draws it in layers)."""
    g = [list(r) for r in BODY]
    for layer in (HAIR[lk.hair], FACES[face], SHADES if lk.shades else {}):
        for r, s in layer.items():
            for x, c in enumerate(s):
                if c != ".":
                    g[r][x] = c
    for x0, ch in zip(NUMBER_X[len(lk.number)], lk.number):
        for dy, row in enumerate(DIGITS[ch].split("/")):
            for dx, c in enumerate(row):
                if c == "#":
                    g[16 + dy][x0 + dx] = "T"
    return ["".join(r) for r in g]


def baller(lk: Look, face: str = "ready", kit: Kit | None = None, cls: str = "") -> str:
    """One player as HTML. It has no font-size of its own: the parent's font-size is the pixel size."""
    k = kit or SIDE_KIT
    sk, skd = SKINS[lk.skin]
    style = (f"width:{W}em;height:{H}em;--sk:{sk};--skd:{skd};--hr:{HAIR_COLORS[lk.hair_color]};--j:{k.j};"
             f"--jd:{k.jd};--jt:{k.jt};--sh:{k.sh};--she:{k.she};--hb:{k.hb}")
    digits = "".join(f'<i class="tc-n tc-n{i} tc-d{ch}"></i>' if len(lk.number) == 2 else
                     f'<i class="tc-n tc-n0 tc-d{ch}"></i>' for i, ch in enumerate(lk.number, 1))
    shades = '<i class="tc-l3"></i>' if lk.shades else ""
    face = face if face in FACES else "ready"
    classes = " ".join(c for c in ("tc-px tc-bl", f"tc-h-{lk.hair}", f"tc-m-{face}", cls) if c)
    return (f'<span class="{classes}" style="{style}" aria-hidden="true">'
            f'<i class="tc-l0"></i><i class="tc-l1"></i><i class="tc-l2"></i>{shades}{digits}</span>')


def _layer(rows: dict[int, str]) -> str:
    return ",".join(f"{x + 1}em {r + 1}em {BALLER_COLORS[c]}" for r, s in sorted(rows.items())
                    for x, c in enumerate(s) if c in BALLER_COLORS)


def baller_css() -> str:
    """The layers, once for every player on the page."""
    out = [".tc-bl { --sk: #c68642; --skd: #9e6a33; --hr: #1f1a17; --j: #00a3ad; --jd: #00737a; --jt: #f4efe1;"
           " --sh: #f4efe1; --she: #5b2a86; --hb: #ffffff; }",
           f".tc-bl > .tc-l0 {{ box-shadow: {shadows(BODY, BALLER_COLORS)}; }}",
           f".tc-bl > .tc-l3 {{ box-shadow: {_layer(SHADES)}; }}"]
    out += [f".tc-h-{n} > .tc-l1 {{ box-shadow: {_layer(rows)}; }}" for n, rows in HAIR.items() if rows]
    out += [f".tc-m-{n} > .tc-l2 {{ box-shadow: {_layer(rows)}; }}" for n, rows in FACES.items() if rows]
    out += [f".tc-b-{n} > .tc-lw {{ box-shadow: {_layer(rows)}; }}" for n, rows in BEARDS.items()]
    for d, spec in DIGITS.items():
        px = [f"{x + 1}em {y + 1}em var(--jt)" for y, row in enumerate(spec.split("/"))
              for x, c in enumerate(row) if c == "#"]
        out.append(f".tc-bl > .tc-d{d} {{ box-shadow: {','.join(px)}; }}")
    for i, x in ((0, NUMBER_X[1][0]), (1, NUMBER_X[2][0]), (2, NUMBER_X[2][1])):
        out.append(f".tc-bl > .tc-n{i} {{ left: {x - 1}em; top: 15em; }}")
    return "\n".join(out)


# ------------------------------------------------------------------------------------------ effects
FIRE = {"w": "#fff6c2", "y": "#ffd23f", "o": "#ff8a1f", "r": "#e8362c", "R": "#9e1b32"}
FLAME_W, FLAME_H = 14, 18           # in flame pixels, each two baller pixels


def flames(frame: int) -> list[str]:
    """A wall of fire behind the player: tall around the body, low at the edges, flickering per frame."""
    wob = [0, 2, -1, 1, -2, 2, 0, -1, 1, 2, -2, 0, 1, -1, 2, -1]
    g = [["."] * FLAME_W for _ in range(FLAME_H)]
    for x in range(FLAME_W):
        cx = (x - (FLAME_W - 1) / 2) / ((FLAME_W - 1) / 2)
        h = max(3, min(FLAME_H - 1, round(12.5 - 4.5 * cx * cx + 2.5 * math.cos(cx * 3.4)
                                          + 1.1 * wob[(x * 3 + frame * 5) % 16])))
        for k in range(h):
            r = k / h
            g[FLAME_H - 1 - k][x] = "w" if r < .22 else "y" if r < .48 else "o" if r < .76 else "r"
        g[FLAME_H - 1 - h][x] = "R"
        if (x + frame) % 4 == 0 and FLAME_H - 3 - h >= 0:          # an ember flying off the tip
            g[FLAME_H - 3 - h][x] = "o" if frame % 2 else "y"
    return ["".join(r) for r in g]


CLOUD = [
    ".....KKKKK........",
    "...KKwwwwwKKKK....",
    "..KwwwwwwwwwwwKK..",
    ".KwwwwwwwwwwwwwwK.",
    "KggwwwwwwwwwwwwggK",
    "KggggggggggggggggK",
    ".KKKKKKKKKKKKKKKK.",
]
CLOUD_COLORS = {"K": INK, "w": "var(--cw)", "g": "var(--cg)"}
RAIN_H = 15
_DROPS = [(1, 0), (5, 3), (9, 1), (13, 4), (16, 2), (3, 7), (7, 9), (11, 6), (15, 8), (2, 11), (8, 12), (12, 10)]
BOLT = ["..YY.", ".YY..", "YYYY.", "..YY.", ".YY..", ".Y..."]


def rain(frame: int) -> str:
    """Raindrops (two pixels tall) falling one third of the way per frame."""
    return ",".join(f"{x + 1}em {(y + frame * 5) % RAIN_H + 1 + dy}em #8ec5ff"
                    for x, y in _DROPS for dy in (0, 1))


def fx_css() -> str:
    def frames(name: str, frames_: list[str], dur: str) -> str:
        """A looping flip-book: .tc-<name> shows each frame in turn (stepped, no in-betweens)."""
        n = len(frames_)
        steps = " ".join(f"{100 * i / n:.2f}% {{ box-shadow: {f}; }}" for i, f in enumerate(frames_))
        return f"@keyframes tc-{name} {{ {steps} }}\n.tc-{name} > i {{ box-shadow: {frames_[0]}; " \
               f"animation: tc-{name} {dur} steps(1) infinite; }}"

    fire = [flames(f) for f in range(3)]
    return "\n".join([
        frames("fire", [shadows(f, FIRE) for f in fire], ".42s"),
        frames("embers", [shadows(f[-6:], FIRE) for f in fire], ".42s"),
        frames("rain", [rain(f) for f in range(3)], ".36s"),
        f".tc-cloud > i {{ box-shadow: {shadows(CLOUD, CLOUD_COLORS)}; }}",
        f".tc-bolt > i {{ box-shadow: {shadows(BOLT, {'Y': '#ffe14a'})}; }}",
        f".tc-crown > i {{ box-shadow: {shadows(outlined(CROWN))}; }}",
        f".tc-dball > i {{ box-shadow: {shadows(outlined(BALL))}; }}",
    ])


# ------------------------------------------------------------------------------------------ small art
CROWN = ["Y...Y...Y", "YY.YYY.YY", "YYYYYYYYY", "YRYYRYYRY", "YYYYYYYYY"]
BALL = ["..OOO..", ".OOSOO.", "OOOSOOO", "SSSSSSS", "OOOSOOO", ".OOSOO.", "..OOO.."]
TROPHY = ["YYYYYYYYYY", "YlYYYYYYyY", "Y.lYYYYy.Y", "Y.YYYYYy.Y", ".YYYYYYyY.", "..YYYYyy..", "...YYYy...",
          "....Yy....", "....Yy....", "..YYYYyy..", "..YYYYyy.."]


def outlined(grid: list[str]) -> list[str]:
    """The grid with a 1-pixel ink outline around every filled cell (grows by one on each side)."""
    h, w = len(grid), len(grid[0])
    out = [["."] * (w + 2) for _ in range(h + 2)]
    for y, row in enumerate(grid):
        for x, c in enumerate(row):
            if c != ".":
                out[y + 1][x + 1] = c
    for y in range(h + 2):
        for x in range(w + 2):
            if out[y][x] == "." and any(0 <= y + dy < h + 2 and 0 <= x + dx < w + 2
                                        and out[y + dy][x + dx] not in ".K"
                                        for dy, dx in ((0, 1), (1, 0), (0, -1), (-1, 0))):
                out[y][x] = "K"
    return ["".join(r) for r in out]


def art(grid: list[str], scale: int | None = 4, cls: str = "", style: str = "") -> str:
    """The grid drawn in CSS: one element whose box-shadows are the pixels (Streamlit's HTML sanitizer
    removes SVG, but keeps inline styles). Offsets are in em, so changing the font-size rescales it; the
    whole drawing is shifted by one pixel because a shadow right under its element is not painted.
    scale=None leaves the pixel size to the parent's font-size."""
    h, w = len(grid), max(len(r) for r in grid)
    size = f"font-size:{scale}px;" if scale else ""
    return (f'<span class="{f"tc-px {cls}".strip()}" style="{size}width:{w}em;height:{h}em;{style}" '
            f'aria-hidden="true"><i style="box-shadow:{shadows(grid)}"></i></span>')


def shadows(grid: list[str], colors: dict | None = None) -> str:
    """The box-shadow list that paints the grid (see art)."""
    colors = colors or COLORS
    return ",".join(f"{x + 1}em {y + 1}em {colors[c]}"
                    for y, row in enumerate(grid) for x, c in enumerate(row) if c in colors)


def png(grid: list[str], scale: int, colors: dict | None = None, level: int = 0) -> bytes:
    """The grid as a PNG (transparent background), written by hand so it is the same everywhere: the
    image data is stored uncompressed unless a zlib level is given (the phone app's big icons)."""
    colors = colors or COLORS
    h, w = len(grid), max(len(r) for r in grid)
    rgba = {c: bytes(int(v[i:i + 2], 16) for i in (1, 3, 5)) + b"\xff" for c, v in colors.items()
            if v.startswith("#")}
    raw = b"".join(b"\x00" + b"".join(rgba.get(grid[y // scale][x // scale] if x // scale < len(grid[y // scale])
                                               else ".", b"\x00\x00\x00\x00") for x in range(w * scale))
                   for y in range(h * scale))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w * scale, h * scale, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, level)) + chunk(b"IEND", b""))


# ------------------------------------------------------------------------------------------ the court
# The Matchup tab's court (livecourt.js) moves the players, so a baller there is put together from parts: the
# body without arms or legs, then a pair of arms and a pair of legs for the pose, then hair, face, shades and
# number as everywhere else. Rows are full width; "." leaves the pixel as it is.
def _without(rows: list[str], cells) -> list[str]:
    g = [list(r) for r in rows]
    for y, x in cells:
        g[y][x] = "."
    return ["".join(r) for r in g]


COURT_BASE = _without(BODY, [(y, x) for y in range(15, 24) for x in (2, 3, 4, 15, 16, 17)]
                      + [(y, x) for y in range(29, H) for x in range(W)])


def _mirror(rows: dict[int, str]) -> dict[int, str]:
    return {y: s[::-1] for y, s in rows.items()}


def _arms_dribbling() -> dict[int, str]:
    """Left arm down, right arm swung out and down to the ball (moving right)."""
    out = {}
    for y in range(15, 24):
        left = "".join(BODY[y][x] if x in (2, 3, 4) else "." for x in range(5))
        right = ("ssK.." if y <= 17 else "KssK." if y <= 19 else
                 {21: ".KWWK", 22: ".KssK", 23: ".KddK"}.get(y, ".KssK"))
        out[y] = left + "." * 10 + right
    out[24] = "." * 16 + "KKK."
    return out


COURT_ARMS = {
    "down": {y: "".join(BODY[y][x] if x in (2, 3, 4, 15, 16, 17) else "." for x in range(W)) for y in range(15, 24)},
    "dribR": _arms_dribbling(),
    "up": {0: "...KK..........KK...",
           **{y: "..K{0}{0}K........K{0}{0}K..".format("W" if y == 3 else "s") for y in range(1, 14)}},
    "out": {9: ".KK..............KK.", 10: "KssK............KssK", 11: "KssK............KssK",
            12: "KWWK............KWWK", 13: "KssKKKKK....KKKKKssK", 14: "KsssssK......KsssssK",
            15: ".KKKKKK......KKKKKK."},
    "v": {3: "KK................KK", 4: "KsK..............KsK", 5: "KssK............KssK",
          6: "KWWK............KWWK", 7: ".KssK..........KssK.", 8: ".KssK..........KssK.",
          9: "..KssK........KssK..", 10: "..KssK........KssK..", 11: "...KssK......KssK...",
          12: "...KssK......KssK...", 13: "...KsssK....KsssK..."},
}
COURT_ARMS["dribL"] = _mirror(COURT_ARMS["dribR"])
COURT_LEGS = {
    "stand": {y: BODY[y] for y in range(29, H)},
    "run1": {29: ".....KssK..KssK.....", 30: "....KEEEK..KddK.....", 31: "...KEEeEK..KWWK.....",
             32: "...KKKKKK..KEEEK....", 33: "...........KEeEEK...", 34: "...........KKKKKK..."},
    "jump": {29: ".....KssK..KssK.....", 30: ".....KddK..KddK.....", 31: ".....KWWK..KWWK.....",
             32: ".....KEEK..KEEK.....", 33: ".....KEeK..KeEK.....", 34: "......KK....KK......"},
    "tuck": {29: "....KssK....KssK....", 30: "...KEEEK....KEEEK...", 31: "...KKKKK....KKKKK..."},
    "crouch": {29: "....KssK....KssK....", 30: "...KddK......KddK...", 31: "...KWWK......KWWK...",
               32: "..KEEEK......KEEEK..", 33: ".KEEeEK......KEeEEK.", 34: ".KKKKKK......KKKKKK."},
}
COURT_LEGS["run2"] = _mirror(COURT_LEGS["run1"])
BALL_SPIN = ["..OOO..", ".SOOOS.", "OOSOSOO", "OOOSOOO", "OOSOSOO", ".SOOOS.", "..OOO.."]   # a quarter turn on


def court_sprites() -> dict:
    """Every picture the court draws, as text grids (the same for every court, so one copy per card)."""
    from tradecalc.ui import pixelfont

    glyphs = {ch: pixelfont._rows(spec) for ch, spec in pixelfont.GLYPHS.items()
              if not ch.islower() and len(spec.split("/")) <= pixelfont.ROWS}
    return {"base": COURT_BASE, "arms": COURT_ARMS, "legs": COURT_LEGS, "hair": HAIR, "faces": FACES, "beards": BEARDS,
            "shades": SHADES, "digits": DIGITS, "numx": {str(k): v for k, v in NUMBER_X.items()},
            "skins": SKINS, "hairColors": HAIR_COLORS, "ink": INK,
            "ball": [outlined(BALL), outlined(BALL_SPIN)], "colors": COLORS,
            "fire": [flames(f) for f in range(3)], "fireColors": FIRE, "glyphs": glyphs}


FAVICON = __import__("pathlib").Path(__file__).resolve().parents[1] / "static" / "favicon.png"


def favicon() -> bytes:
    """The browser-tab icon: the app's ball. Rebuild the file with `python -m tradecalc.ui.sprites`."""
    return png(outlined(BALL), 4)


if __name__ == "__main__":
    FAVICON.write_bytes(favicon())
    print(f"wrote {FAVICON} ({FAVICON.stat().st_size:,} bytes)")
