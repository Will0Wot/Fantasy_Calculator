"""The pixel art for the shop's hats, face pieces, back pieces, pets, patterned jerseys, special shoes and auras
(tradecalc/shop.py says what they cost). Each is a text grid placed on the 20 x 35 player (sprites.BODY: the
head spans columns 6-13 and rows 4-12, the eyes are on row 8, the shoulders on row 13, the soles on row 34),
painted like the rest of the player: one element whose box-shadows are the pixels, in colours that may be the
wearer's own (J jersey, j its shade, T trim, H hair). A grid may go outside the player's box (wings, pets),
and several grids make a flip-book played in steps.

Layers, back to front: back piece, body, jersey pattern, feet, hair (hidden under most hats), face, face piece,
hat, chain, number, aura, pet. app.js puts one <i> per worn piece in the player with the piece's class."""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from tradecalc.ui import sprites as S

PAL = {
    "K": S.INK, "W": "#ffffff", "w": "#f4efe1", "J": "var(--j)", "j": "var(--jd)", "T": "var(--jt)", "H": "var(--hr)",
    "Y": "#ffd84a", "y": "#c98f00", "l": "#fff3b0", "R": "#e8362c", "r": "#9e1b32", "G": "#c9ced6", "g": "#7d8596",
    "P": "#ff2bd6", "p": "#ffa3e8", "B": "#3b9dff", "b": "#1d5fb8", "C": "#2de2e6", "c": "#138f93", "O": "#ff8a1f",
    "o": "#b85f17", "N": "#5cc93a", "n": "#2f8a1f", "V": "#8b4fd6", "v": "#4b2380", "D": "#26262b",
}
FIRE = {"w": "#fff6c2", "y": "#ffd23f", "o": "#ff8a1f", "r": "#e8362c", "R": "#9e1b32"}
LAYERS = {"back": "tc-lb", "kit": "tc-l7", "feet": "tc-lf", "face": "tc-l9", "hat": "tc-l8", "chain": "tc-l5",
          "aura": "tc-lx", "pet": "tc-lp"}


@dataclass
class Art:
    layer: str                       # a key of LAYERS
    x: int                           # where the grid's top-left pixel goes on the player
    y: int
    frames: list                     # grids (lists of rows); more than one is a flip-book
    colors: dict = field(default_factory=dict)   # over PAL
    dur: float = 0.0                 # seconds for the whole flip-book
    top: int | None = None           # hats: their first row (a head-and-shoulders crop starts there)
    hair: bool = False               # hats: the hair stays visible under it
    glow: str = ""                   # a glow around the piece
    bob: bool = False                # floats up and down a pixel

    def __post_init__(self):
        self.frames = [[r.ljust(max(len(x) for x in g), ".") for r in g] for g in self.frames]

    def pixels(self, frame: int = 0) -> list[tuple[int, int, str]]:
        pal = {**PAL, **self.colors}
        return [(self.x + x, self.y + y, pal[c]) for y, row in enumerate(self.frames[frame])
                for x, c in enumerate(row) if c in pal]


def m(half: str, mid: str = "") -> str:
    """A symmetric row from its left half (the middle once, when given)."""
    return half + mid + half[::-1]


def flip(rows: list[str]) -> list[str]:
    return [r[::-1] for r in rows]


def side_by_side(left: list[str], gap: int, right: list[str]) -> list[str]:
    return [a + "." * gap + b for a, b in zip(left, right)]


# ------------------------------------------------------------------------------------------ hats
# Hats sit on rows 0-7 over columns 4-15 (the head's outline is on columns 6 and 13; the forehead is row 7).
CAP = ["....KKKK....", "..KKJJJJKK..", ".KJJJTTJJJK.", ".KJJJJJJJJK.", "KjjjjjjjjjjK", "KKKKKKKKKKKK"]
HATS: dict[str, Art] = {
    "hat.snapback": Art("hat", 4, 2, [CAP], top=2),
    "hat.delivery": Art("hat", 4, 2, [CAP], {"J": "#d7263d", "j": "#9e1b32", "T": "#ffd84a"}, top=2),
    "hat.beanie": Art("hat", 4, 0, [["....KWWK....", "...KWWWWK...", "...KKKKKK...", "..KJjJjJjK..", ".KJjJjJjJjK.",
                                     ".KJjJjJjJjK.", ".KTTTTTTTTK.", ".KKKKKKKKKK."]], top=0),
    "hat.party": Art("hat", 4, 0, [[".....YY.....", ".....KK.....", "....KPCK....", "....KCPK....", "...KPCPCK...",
                                    "...KCPCPK...", "..KPCPCPCK.."]], top=0),
    "hat.chef": Art("hat", 4, 0, [["..KK.KK.KK..", ".KWWKWWKWWK.", ".KWWWWWWWWK.", ".KWWWWWWWWK.", "..KwWWWWwK..",
                                   "..KwwwwwwK..", ".KGGGGGGGGK.", ".KKKKKKKKKK."]], top=0),
    "hat.catears": Art("hat", 4, 0, [[".K........K.", ".KK......KK.", ".KpK....KpK.", ".KHpK..KpHK.",
                                      ".KKKKKKKKKK."]], top=0, hair=True),
    "hat.viking": Art("hat", 4, 0, [["w..........w", "wK........Kw", "wwKKKKKKKKww", ".KGGGGGGGGK.", ".KGWGGGGGGK.",
                                     ".KGGGGGGGGK.", ".KYYYYYYYYK.", ".KKKKKKKKKK."]], {"G": "#aab2c0", "W": "#e3e7ef"}, top=0),
    "hat.wizard": Art("hat", 3, 0, [
        ["..........KK..", ".........KVVK.", "........KVYVK.", ".......KVVVK..", "......KVVVVK..", ".....KVYVVVVK.",
         "KKKKKVVVVVVVKK", "KKKKKKKKKKKKKK"],
        ["..........KK..", ".........KVVK.", "........KVlVK.", ".......KVVVK..", "......KVVVVK..", ".....KVlVVVVK.",
         "KKKKKVVVVVVVKK", "KKKKKKKKKKKKKK"],
    ], {"V": "#5b2a86"}, dur=1.2, top=0),
    "hat.propeller": Art("hat", 4, 0, [
        [p, ".....KK.....", "...KKKKKK...", "..KRRYYBBK..", ".KRRRYYBBBK.", ".KRRRYYBBBK.", ".KNNNNNNNNK.",
         ".KKKKKKKKKK."] for p in ("RRRRRKKBBBBB", "...RRKKBB...", "BBBBBKKRRRRR", "...BBKKRR...")
    ], dur=0.36, top=0),
    "hat.crown": Art("hat", 4, 0, [
        [".K...KK...K.", "KYK.KYYK.KYK", "KYYK" + a + "KYYK", "KYRYYBBYYRYK", "KYYYYYYYY" + b + "YK", "KyyyyyyyyyyK",
         "KKKKKKKKKKKK"] for a, b in (("YYYY", "Y"), ("YWYY", "Y"), ("YYYY", "W"), ("YYYY", "Y"))
    ], {"R": "#ff4d5e", "B": "#2de2e6"}, dur=2.4, top=0),
    "hat.halo": Art("hat", 4, 0, [["...YYYYYY...", "..Yl....lY..", "...YYYYYY..."],
                                  ["...lYYYYl...", "..YY....YY..", "...lYYYYl..."]],
                    dur=1.0, top=0, hair=True, glow="#fff3b0", bob=True),
    "hat.astronaut": Art("hat", 3, 2, [[
        ".....KKKK.....", "...KKWWWWKK...", "..KWW....WWK..", ".KW.ll.....WK.", ".KW.l......WK.", "KW..........WK",
        "KW..........WK", "KW..........WK", "KW..........WK", ".KW........WK.", ".KGWWWWWWWWGK.", "..KGGGGGGGGK..",
    ]], {"l": "#bfe6ff"}, top=2),
    "hat.dinohood": Art("hat", 3, 0, [[
        ".....n.n.n....", "....KnKnKnK...", "...KNNNNNNNK..", "..KNWKNNKWNK..", ".KNNNNNNNNNNK.", ".KNwNwNwNwNwK.",
        ".KN........NK.", "KNN........NNK", "KN..........NK", "KNN........NNK", "KNN........NNK", ".KNN......NNK.",
        "..KKN....NKK..",
    ]], top=0),
    "hat.headphones": Art("hat", 3, 2, [[
        "....KKKKKK....", "...KGGGGGGK...", "..KG......GK..", "..KG......GK..", "..KG......GK..",
        ".KBB......BBK.", ".KBb......bBK.", ".KBb......bBK.", ".KBB......BBK.", "..KK......KK..",
    ]], {"B": "#ff8a1f", "b": "#b85f17"}, top=2, hair=True),
}

# ------------------------------------------------------------------------------------------ face
FACE: dict[str, Art] = {
    "face.mustache": Art("face", 6, 9, [[".HHHHHH.", "HH....HH"]]),
    "face.3d": Art("face", 6, 7, [["WWWWWWWW", "WRRWWCCW"]], {"R": "#ff3b3b", "C": "#2de2e6"}),
    "face.hearts": Art("face", 5, 7, [[".P.P..P.P.", "PpPPPPpPPP", ".PPP..PPP.", "..P....P.."]]),
    "face.monocle": Art("face", 10, 7, [["YYY.", "Y.Y.", "YYY.", "..Y.", "..Y.", "...Y"]]),
    "face.mask": Art("face", 4, 7, [["..JJJJJJJJ..", "JJJJ.JJ.JJJJ", "J..........J", "J..........J"]]),
    "face.visor": Art("face", 5, 7, [
        ["K" + "".join("W" if i == k else "C" for i in range(8)) + "K", "KcCCCCCCcK"] for k in (0, 2, 4, 6, 7, 5, 3, 1)
    ], dur=0.8, glow="#2de2e6"),
}

# ------------------------------------------------------------------------------------------ back
def cape(wave: int) -> list[str]:
    """A cape from the shoulders (row 12) to below the knees (columns -2..21), wider as it falls; its hem waves:
    each column ends on row 31 or 32, in a pattern that moves with `wave`."""
    rows = []
    for y in range(12, 34):
        half = 5.5 + 5.5 * min(1.0, (y - 12) / 19)
        x0, x1 = round(9.5 - half), round(9.5 + half)
        row = ["."] * 24
        for x in range(x0, x1 + 1):
            end = 32 if (x + wave) % 6 < 3 else 31          # the hem's last row in this column
            if y > end + 1:
                continue
            row[x + 2] = "K" if y == end + 1 or x in (x0, x1) else "j" if x in (x0 + 1, x1 - 1) else "J"
        rows.append(row)
    return ["".join(r) for r in rows]


WING = ["........KK", "......KKWW", "....KKWWWW", "...KWWWWWW", "..KWWGWWWW", ".KWWGWWGWW", ".KWGWWGWWW", "KWWGWWGWWW",
        "KWGWWGWWWW", "KWWGWGWWWK", ".KWWGWWWK.", ".KWGWWK...", "..KWK.....", "...K......"]
WING_DOWN = [".........K", "........KW", "......KKWW", ".....KWWWW", "...KKWGWWW", "..KWWGWWGW", ".KWWGWWGWW", ".KWGWWGWWW",
             "KWWGWWGWWK", "KWGWWGWWK.", "KWWGWGWK..", ".KWWGK....", "..KKK.....", ".........."]
BAT = ["K.........", "KK........", "KrK.......", "KrrKK.....", "KrRrrKK...", "KrRRrRrKK.", "KrRRRrRRrK", ".KrRRRrRRK",
       "..KrRRRrRK", "...KrRRRrK", "....KKrrRK", "......KKrK", "........KK", ".........."]
BAT_DOWN = [".........K", "........KK", "......KKrK", ".....KrRrK", "...KKrRRrK", "..KrRRrRRK", ".KrRRRrRRK", "KrRRRrRRrK",
            "KrRRrRRrK.", "KrRrrKK...", "KrrKK.....", "KKK.......", "K.........", ".........."]


def wings(left: list[str], gap: int = 12) -> list[str]:
    return side_by_side(left, gap, flip(left))


def jet(frame: int) -> list[str]:
    """Two tanks peeking out over the shoulders and at the sides, nozzles under them, flames that flicker."""
    tank = [".KKK.", "KWGGK", "KWGGK", "KGGgK", "KRRRK", "KGGgK", "KGGgK", "KGGgK", "KgggK", ".KKK.", "..K.."]
    flames = [[".oyo.", "..y..", "..o..", "....."], [".yWy.", ".oyo.", "..o..", "..r.."],
              [".oyo.", ".oyo.", "..y..", "..o.."]][frame]
    col = tank + flames
    return side_by_side(col, 14, col)


TAIL = ["KK..........", "NNK.........", "NNNK........", "NNNNKn......", "NNNNNKnn....", ".NNNNNNKnn..", "..NNNNNNNKK.",
        "...KNNNNNNNK", "....KKKNNNNK", ".......KKKK."]
TAIL_UP = ["KK..........", "NNK.........", "NNNK........", "NNNNKn....KK", "NNNNNKnn.KNK", ".NNNNNNKKNNK", "..NNNNNNNNK.",
           "...KNNNNNNK.", "....KKKKKK..", "............"]
BOOMBOX = ["...KKKKK..", "..K.....K.", "KKKKKKKKKK", "KGGGGGGGGK", "KgOgGGgOgK", "KOOOGGOOOK", "KgOgGGgOgK",
           "KKKKKKKKKK"]
BOOMBOX_LOUD = ["...KKKKK..", "..K.....K.", "KKKKKKKKKK", "KGGGGGGGGK", "KOOOGGOOOK", "KOOOGGOOOK", "KOOOGGOOOK",
                "KKKKKKKKKK"]
PLUNGER = ["KKKK....", "KYYYK...", "KYYYYK..", ".KYYYK..", "..KKyK..", "....Kw..", ".....wK.", "......wK", ".......w"]

BACK: dict[str, Art] = {
    "back.cape": Art("back", -2, 12, [cape(0), cape(3)], dur=0.9),
    "back.herocape": Art("back", -2, 12, [cape(0), cape(3)], {"J": "#d7263d", "j": "#9e1b32"}, dur=0.9),
    "back.wings": Art("back", -6, 9, [wings(WING), wings(WING_DOWN)], {"G": "#d9dde6"}, dur=0.8),
    "back.dragonwings": Art("back", -6, 9, [wings(BAT), wings(BAT_DOWN)], {"R": "#c0392b", "r": "#7a1f1f"}, dur=0.7),
    "back.jetpack": Art("back", -2, 12, [jet(f) for f in range(3)], {**FIRE, "W": "#ffffff", "R": "#ff4d5e"}, dur=0.3),
    "back.dinotail": Art("back", 15, 24, [TAIL, TAIL_UP], dur=1.0),
    "back.boombox": Art("back", 14, 5, [BOOMBOX, BOOMBOX_LOUD], dur=0.5),
    "back.plunger": Art("back", 0, 2, [PLUNGER], {"w": "#c98f50"}),
}

# ------------------------------------------------------------------------------------------ pets
# Beside the player's left foot (columns -11..-2), facing it, two frames each.
PETS: dict[str, Art] = {
    "pet.pup": Art("pet", -12, 24, [
        [".....KK.KK", "....KBBKBBK", "....KBBBBBK", "....KBKBBBK", "..K.KBBBKKK", ".KBK.KBBBK.", ".KBBKBBBBK.",
         "..KBBBBBBK.", "..KBBBwBBK.", "..KBKBBKBK.", "...K.KK.K.."],
        [".....KK.KK.", "....KBBKBBK", "....KBBBBBK", "....KBKBBBK", "....KBBBKKK", "KK..KBBBBK.", "KBKKBBBBBK.",
         ".KBBBBBBBK.", "..KBBBwBBK.", "..KBKBBKBK.", "...K.KK.K.."],
    ], {"B": "#a0662f", "w": "#f4efe1"}, dur=0.6),
    "pet.cat": Art("pet", -12, 25, [
        ["....K..K..", "...KGKKGK.", "...KGGGGK.", "...KYGYGK.", "K..KGGGGK.", "GK.KGGGK..", ".GKGGGGGK.", "..GGGGGGK.",
         "..KGKGKGK.", "...K.K.K.."],
        ["....K..K..", "...KGKKGK.", "...KGGGGK.", "...KKGKGK.", "...KGGGGK.", ".K.KGGGK..", "KGKGGGGGK.", ".GGGGGGGK.",
         "..KGKGKGK.", "...K.K.K.."],
    ], {"G": "#8a8fa3", "Y": "#c6ff1a"}, dur=1.4),
    "pet.slime": Art("pet", -11, 26, [
        ["..........", "...KKKK...", "..KNNNNK..", ".KNWNNNNK.", ".KNNNNNNK.", "KNNKNNKNNK", "KNNNNNNNNK", "KnnnnnnnnK",
         ".KKKKKKKK."],
        ["..........", "..........", "...KKKK...", ".KKNWNNKK.", "KNNNNNNNNK", "KNNKNNKNNK", "KNNNNNNNNK", "KnnnnnnnnK",
         ".KKKKKKKK."],
    ], {"N": "#4fe0b0", "n": "#1f9e74"}, dur=0.8),
    "pet.duck": Art("pet", -11, 25, [
        ["....KKK...", "...KYYYK..", "...KYKYOO.", "...KYYYKK.", ".KKKYYYK..", "KYYYYYYYK.", "KYyYYYYYK.", ".KYYYYYK..",
         "..KKKKK...", ".........."],
        ["..........", "....KKK...", "...KYYYK..", "...KYKYOO.", "...KYYYKK.", ".KKKYYYK..", "KYYYYYYYK.", "KYyYYYYYK.",
         ".KYYYYYK..", "..KKKKK..."],
    ], dur=0.9),
    "pet.goat": Art("pet", -12, 23, [
        ["....K....K.", "....wK..Kw.", "....KwKKwK.", "....KWWWWK.", "....KWKWKK.", "....KWWWWK.", "KK..KWWWK..",
         "KWKKWWWWK..", ".KWWWWWWK..", ".KWYWWWWK..", ".KWKWWKWK..", "..K.KK.K..."],
        ["....K....K.", "....wK..Kw.", "....KwKKwK.", "....KWWWWK.", "....KKWKWK.", "....KWWWWK.", ".K..KWWWK..",
         "KWKKWWWWK..", ".KWWWWWWK..", ".KWWYWWWK..", ".KWKWWKWK..", "..K.KK.K..."],
    ], {"w": "#c9a96e", "W": "#f4efe1"}, dur=1.2),
    "pet.dragon": Art("pet", -12, 23, [
        ["..KK.......", ".KRRK......", ".KRRRK..KK.", "..KRRK.KRRK", "..KRRRKRYRK", ".KKRRRRRRK.", "KRRRRRRRK..",
         "KRrRRRRK...", ".KRRRRRK...", ".KRKKRK....", "..K..K....."],
        [".......KK..", "..KK..KRRK.", ".KRRK.KRRRK", ".KRRRKKRYRK", "..KRRRRRRRKOY", ".KKRRRRRRK.", "KRRRRRRRK..",
         "KRrRRRRK...", ".KRRRRRK...", ".KRKKRK....", "..K..K....."],
    ], {"R": "#d7263d", "r": "#9e1b32", "O": "#ff8a1f"}, dur=0.7),
    "pet.phoenix": Art("pet", -12, 21, [
        [".....yy....", "....yooy...", "y..KooooK..y", "oy.KoWoKK.yo", "ooyKooooKyoo", ".ooKoooooKo.", "..oKooooK...",
         "...KoooK....", "....KoK.....", "...y.r.y....", "....r.r.....", "...........", "..........."],
        [".....yy....", "....yooy...", "...KooooK...", "...KoWoKK...", "...KooooK...", "yooKoooooKoy", "ooyKooooKyoo",
         ".oyKoooKyo..", "....KoK.....", "....yry.....", "...r...r....", "...........", "..........."],
    ], {"o": "#ff8a1f", "y": "#ffd23f", "r": "#e8362c", "W": "#fff6c2"}, dur=0.5, glow="#ff8a1f", bob=True),
    "pet.koi": Art("pet", -12, 22, [
        ["...........", "..W........", "...........", ".....KKK...", "...KKOwOKK.", "KK.KOwwOOwK", "KOKOOOwOKOK",
         "KOOOwOOOOK.", "KK.KOOwOK..", "....KKKK...", "...........", "..........."],
        ["...W.......", "...........", "...........", ".....KKK...", "...KKOwOKK.", "...KOwwOOwK", "KKKOOOwOKOK",
         "KOOOwOOOOK.", "KKKKOOwOK..", "....KKKK...", "...........", "..........."],
    ], {"O": "#ff6f3c", "w": "#fff6ee", "W": "#bfe6ff"}, dur=1.0, bob=True),
    "pet.slice": Art("pet", -11, 24, [
        ["KKKKKKKK..", "KccccccK..", "KYYYYYYK..", ".KYRYKYK..", ".KYKYRK...", "..KYYYK...", "..KYRK....", "...KYK....",
         "...KK.....", "..K..K....", "..K..K...."],
        ["..........", "KKKKKKKK..", "KccccccK..", "KYYYYYYK..", ".KYRYKYK..", ".KYKYRK...", "..KYYYK...", "..KYRK....",
         "...KYK....", "..KKK.K...", ".K.....K.."],
    ], {"c": "#c98f50", "Y": "#ffc24a", "R": "#c0392b"}, dur=0.5),
    "pet.dino": Art("pet", -12, 24, [
        ["....KKKK..", "...KNNNNK.", "...KNKNNNK", "...KNNNKKK", "K..KNNNK..", "NK.KNNNNK.", "NNKNNNNNK.", ".NNNNNNKNK",
         "..KNNNNK..", "..KNKKNK..", "..KK..KK.."],
        ["....KKKK..", "...KNNNNK.", "...KNKNNNK", "...KNNwwwK", "...KNNNKKK", ".K.KNNNNK.", "KNKNNNNNK.", ".NNNNNNKNK",
         "..KNNNNK..", "..KNKKNK..", "..KK..KK.."],
    ], dur=1.1),
}

# ------------------------------------------------------------------------------------------ jerseys
# A pattern is painted over the jersey's and shorts' own cells (J and j in sprites.BODY); the number stays on top.
CLOTH = [(x, y) for y, row in enumerate(S.BODY) for x, c in enumerate(row) if c in "Jj"]


def cells_grid(paint: dict[tuple[int, int], str]) -> tuple[int, int, list[str]]:
    """{(x, y): colour letter} as a grid and where it starts."""
    xs, ys = [x for x, _ in paint], [y for _, y in paint]
    x0, y0 = min(xs), min(ys)
    rows = [["."] * (max(xs) - x0 + 1) for _ in range(max(ys) - y0 + 1)]
    for (x, y), c in paint.items():
        rows[y - y0][x - x0] = c
    return x0, y0, ["".join(r) for r in rows]


def pattern(fn, frames: int = 1, colors: dict | None = None, dur: float = 0.0) -> Art:
    grids = []
    paints = [{(x, y): c for x, y in CLOTH if (c := fn(x, y, f))} for f in range(frames)]
    xs = [x for p in paints for x, _ in p] or [0]
    ys = [y for p in paints for _, y in p] or [0]
    x0, y0, w, h = min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1
    for p in paints:
        rows = [["."] * w for _ in range(h)]
        for (x, y), c in p.items():
            rows[y - y0][x - x0] = c
        grids.append(["".join(r) for r in rows])
    return Art("kit", x0, y0, grids, colors or {}, dur=dur)


def _tiedye(x, y, f):
    """A swirl: the colour turns with the angle around the chest and steps out with the distance."""
    dx, dy = x - 9.5, (y - 19) * 0.8
    return "PYCNOV"[int(math.hypot(dx, dy) / 1.5 + (math.atan2(dy, dx) / (2 * math.pi)) * 6) % 6]


def _lightning(x, y, f):
    bolt = {(11, 14), (10, 15), (10, 16), (9, 17), (8, 18), (9, 18), (10, 18), (9, 19), (8, 20), (7, 21)}
    return ("W" if f else "Y") if (x, y) in bolt else None


def _flames(x, y, f):
    h = 7 + 2 * math.sin(x * 1.7 + f * 2.1) + (x % 3)
    rise = 28 - y
    if rise > h:
        return None
    r = rise / h
    return "R" if r > 0.8 else "r" if r > 0.55 else "o" if r > 0.3 else "y"


def _galaxy(x, y, f):
    if (x * 7 + y * 13 + f * 5) % 23 == 0:
        return "W"
    if (x * 3 + y * 5) % 11 == 0:
        return "l"
    return "V" if math.sin(x * 0.9) + math.cos(y * 0.6) > 1.1 else None


def _holo(x, y, f):
    if (x * 5 + y * 3 + f * 7) % 29 == 0:
        return "W"
    return "PYCNBV"[((x + y + f * 2) // 2) % 6]


def _mission(x, y, f):
    if y in (17, 18) and 6 <= x <= 13:
        return "O"
    if (x, y) in {(7, 15), (8, 15), (7, 16), (8, 16)}:
        return "B"
    return None


def _pizza(x, y, f):
    if y == 28:
        return "c"
    spots = {(7, 15), (12, 16), (9, 18), (6, 20), (11, 20), (8, 23), (13, 24), (6, 25), (10, 26)}
    return "R" if (x, y) in spots else "r" if (x - 1, y) in spots else None


def _koi(x, y, f):
    return ("O" if (y // 2) % 2 == 0 else "R") if (x + (y // 2) * 2) % 4 == 0 else None


def _vhs(x, y, f):
    return {16: "R", 17: "O", 18: "Y", 19: "N", 20: "B"}.get(y)


JERSEYS: dict[str, Art] = {
    "kit.pinstripes": pattern(lambda x, y, f: "B" if x % 2 == 0 else None, colors={"B": "#1d428a"}),
    "kit.tiedye": pattern(_tiedye),
    "kit.lightning": pattern(_lightning, 2, dur=1.6),
    "kit.flames": pattern(_flames, 3, FIRE, dur=0.45),
    "kit.galaxy": pattern(_galaxy, 3, {"V": "#5b2a86", "l": "#9db8ff"}, dur=1.5),
    "kit.holo": pattern(_holo, 4, {"N": "#39ff14", "B": "#5aaeff", "V": "#b388ff"}, dur=1.2),
    "kit.mission": pattern(_mission, colors={"O": "#ff6a00", "B": "#1d428a"}),
    "kit.pizza": pattern(_pizza, colors={"R": "#c0392b", "r": "#8e2a1f", "c": "#c98f50"}),
    "kit.koi": pattern(_koi, colors={"O": "#ff6f3c", "R": "#e8362c"}),
    "kit.vhs": pattern(_vhs, colors={"N": "#39d353"}),
}

# ------------------------------------------------------------------------------------------ shoes
BUNNY = side_by_side(["p.p.", "WpWp", "WWWW", "WWWW", "KKKK"], 4, [".p.p", "pWpW", "WWWW", "WWWW", "KKKK"])
MOON = side_by_side(["KKKKKK", "KWWWWK", "KGGGGK", "KWWWWK", "KKKKKK"], 2, ["KKKKKK", "KWWWWK", "KGGGGK", "KWWWWK", "KKKKKK"])


def rocket(f: int) -> list[str]:
    boot = ["GGGGG", "GWGGG", "KKKKK"]
    fl = [["oyyo.", ".oo..", "....."], [".yWy.", "oyyo.", ".o..."], ["oyyyo", ".yo..", "..o.."]][f]
    left = boot + fl
    return side_by_side(left, 2, [r[::-1] for r in left])


FEET: dict[str, Art] = {
    "shoes.bunny": Art("feet", 4, 30, [BUNNY], {"p": "#ff9ccf"}),
    "shoes.moon": Art("feet", 3, 31, [MOON], {"G": "#9aa0b4"}),
    "shoes.rocket": Art("feet", 4, 32, [rocket(f) for f in range(3)], {**FIRE, "G": "#c9ced6", "W": "#ffffff"}, dur=0.3),
}

# ------------------------------------------------------------------------------------------ auras
SHAPES = {"star": [".l.", "lWl", ".l."], "heart": ["P.P", "PPP", ".P."], "note": ["..KK", "..K.", "KKK.", "KK.."],
          "confetti": ["X"], "lantern": [".KKK.", "KRRRK", "KRYRK", "KRYRK", "KRRRK", ".KKK.", "..Y.."]}


def particles(spots: list[tuple[int, int, str]], frames: int, move: tuple[int, int] = (0, 0)) -> list[list[str]]:
    """Little shapes at spots around the player (player columns -6..27, rows -2..39), moved by `move` each frame
    (wrapping top to bottom). A grid's pixel (0, 0) is the player's (-6, -2)."""
    grids = []
    for f in range(frames):
        g = [["."] * 34 for _ in range(42)]
        for i, (x, y, kind) in enumerate(spots):
            if kind == "star" and (i + f) % 3 == 2:
                continue                                  # each star rests one frame in three
            for r, row in enumerate(SHAPES[kind]):
                for c, ch in enumerate(row):
                    gx, gy = x + move[0] * f + c + 6, (y + move[1] * f + r + 2) % 42
                    if ch != "." and 0 <= gx < 34:
                        g[gy][gx] = "CPYNO"[i % 5] if kind == "confetti" else ch
        grids.append(["".join(r) for r in g])
    return grids


_AROUND = [(-5, 6), (22, 4), (-4, 18), (23, 15), (-3, 28), (21, 27), (2, 0), (16, 1)]
AURAS: dict[str, Art] = {
    "aura.sparkles": Art("aura", -6, -2, particles([(x, y, "star") for x, y in _AROUND], 3), {"l": "#fff3b0"}, dur=0.9),
    "aura.hearts": Art("aura", -6, -2, particles([(x, y + 6, "heart") for x, y in _AROUND[:6]], 3, (0, -2)), dur=0.9),
    "aura.notes": Art("aura", -6, -2, particles([(x, y + 4, "note") for x, y in _AROUND[:6]], 3, (0, -2)),
                      {"K": "#2de2e6"}, dur=0.9),
    "aura.lanterns": Art("aura", -6, -2, particles([(-5, 8, "lantern"), (21, 5, "lantern"), (-4, 22, "lantern")], 2, (0, -1)),
                         {"R": "#e8362c", "Y": "#ffd84a"}, dur=1.2, glow="#ffb000"),
    "aura.confetti": Art("aura", -6, -2, particles([((i * 7) % 32 - 5, (i * 11) % 38, "confetti") for i in range(18)],
                                                   4, (0, 3)), {"X": "#ffffff"}, dur=0.8),
    "aura.cosmic": Art("aura", -6, -2, [
        particles([(round(9.5 + 14 * math.cos(a + f * 0.6)), round(16 + 17 * math.sin(a + f * 0.6)), "star")
                   for a in [k * math.pi / 3 for k in range(6)]], 1)[0] for f in range(4)
    ], {"l": "#b388ff"}, dur=1.2, glow="#8b4fd6"),
}

# ------------------------------------------------------------------------------------------ the champion's chain
CHAINS: dict[str, Art] = {
    "gear.champchain": Art("chain", 7, 13, [["Y....Y", ".Y..Y.", "..YY..", ".KYYK.", ".KYYK.", "..KK.."]]),
}

ART: dict[str, Art] = {**HATS, **FACE, **BACK, **PETS, **JERSEYS, **FEET, **AURAS, **CHAINS}


def cls(item_id: str) -> str:
    """The class that carries an item's art."""
    return "i-" + item_id.replace(".", "-")


def css() -> str:
    """Every piece's pixels, and a flip-book for those with several frames."""
    out = ["/* the shop's art (tradecalc/shop_art.py) */"]
    body = {(x, y) for y, row in enumerate(S.BODY) for x, c in enumerate(row) if c != "."}
    for item, art in ART.items():
        c = cls(item)
        frames = [",".join(f"{x + 1}em {y + 1}em {col}" for x, y, col in art.pixels(i)
                           if art.layer != "back" or (x, y) not in body)      # what the body always covers isn't drawn
                  for i in range(len(art.frames))]
        rule = f".tc-bl > .{c} {{ box-shadow: {frames[0]};"
        anims = []
        if len(frames) > 1:
            steps = " ".join(f"{100 * i / len(frames):.2f}% {{ box-shadow: {f}; }}" for i, f in enumerate(frames))
            out.append(f"@keyframes a-{c} {{ {steps} }}")
            anims.append(f"a-{c} {art.dur or 0.6}s steps(1) infinite")
        if art.bob:
            anims.append(f"m-bob {max(1.0, art.dur * 2):.1f}s steps(2) infinite")
        if anims:
            rule += f" animation: {', '.join(anims)};"
        if art.glow:
            rule += f" filter: drop-shadow(0 0 1em {art.glow});"
        out.append(rule + " }")
    out.append("@keyframes m-bob { 50% { transform: translateY(-1em); } }")
    return "\n".join(out)
