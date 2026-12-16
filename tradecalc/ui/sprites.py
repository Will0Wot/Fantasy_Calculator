"""Pixel art drawn as text grids and painted with CSS.

Each team gets a basketball mascot. Its headband takes the colour of its side of the screen (gold on the
left, pink on the right), and its look (shades, a mohawk, both or neither) comes from a hash of the team, so
a team keeps the same mascot everywhere. Moods: ready, happy, sad, wow.
"""
from __future__ import annotations

import hashlib

INK = "#1b1530"
COLORS = {
    "K": INK, "S": INK, "P": INK,
    "O": "#e8762c", "o": "#b8541a", "L": "#ffb26b",            # the ball
    "H": "var(--tc-side)", "h": "var(--tc-side-2)",          # headband in the side's colour
    "W": "#ffffff", "B": "#5aaeff",                          # eyes, a tear
    "Y": "#ffcf3f", "y": "#c98f00", "l": "#fff3b0", "R": "#ff4d5e",   # gold, jewels
}

# 16 x 16, plus two empty rows on top for a mohawk.
_MASCOT = [
    "................",
    "................",
    ".....KKKKKK.....",
    "...KKOOOSOOKK...",
    "..KOLLOOSOOOOK..",
    ".KOLOOOOSOOOOOK.",
    ".KHHHHHHHHHHHHK.",
    "KhhhhhhhhhhhhhhK",
    "KOOOOOOOOOOOOOoK",
    "KOOOWWOOOOWWOOoK",
    "KOOOWPOOOOPWOOoK",
    "KOOOOOOOOOOOOOoK",
    "KOOOOOOOOOOOOOoK",
    ".KOOOOKKKKOOOoK.",
    ".KOOOOOOOOOOOoK.",
    "..KOOOOOOOOOoK..",
    "...KKooooooKK...",
    ".....KKKKKK.....",
]
_MOODS = {  # row -> replacement (rows counted in the 18-row grid)
    "ready": {},
    "happy": {9: "KOOOKKOOOOKKOOoK", 10: "KOOKOOKOOKOOKOoK", 12: "KOOOOKOOOOKOOOoK"},
    "sad": {9: "KOOOOOOOOOOOOOoK", 10: "KOOOKKOOOOKKOOoK", 11: "KOOOBOOOOOOOOOoK", 12: "KOOOOOKKKKOOOOoK",
            13: ".KOOOKOOOOKOOoK."},
    "wow": {9: "KOOWWWOOOOWWWOoK", 10: "KOOWPWOOOOWPWOoK", 12: "KOOOOOOKKOOOOOoK", 13: ".KOOOOKOOKOOOoK.",
            14: ".KOOOOOKKOOOOoK."},
}
_SHADES = {9: "KOOKWKKKKKWKKOoK", 10: "KOOKKKKOOKKKKOoK"}
_MOHAWK = {0: ".......KK.......", 1: "......KHHK......", 2: ".....KKHHKK.....", 3: "...KKOOHHOOKK...",
           4: "..KOLLOHHOOOOK..", 5: ".KOLOOOHHOOOOOK."}

CROWN = ["Y...Y...Y", "YY.YYY.YY", "YYYYYYYYY", "YRYYRYYRY", "YYYYYYYYY"]
COIN = [".YYYY.", "YYlYYY", "YlYYYy", "YlYYYy", "YYYYyy", ".Yyyy."]
BALL = ["..OOO..", ".OOSOO.", "OOOSOOO", "SSSSSSS", "OOOSOOO", ".OOSOO.", "..OOO.."]
TROPHY = ["YYYYYYYYYY", "YlYYYYYYyY", "Y.lYYYYy.Y", "Y.YYYYYy.Y", ".YYYYYYyY.", "..YYYYyy..", "...YYYy...",
          "....Yy....", "....Yy....", "..YYYYyy..", "..YYYYyy.."]


def variant(seed: str) -> int:
    """0 plain, 1 shades, 2 mohawk, 3 both: fixed for a team."""
    return hashlib.sha256(seed.encode()).digest()[0] % 4


def mascot_grid(seed: str, mood: str = "ready") -> list[str]:
    rows = list(_MASCOT)
    v = variant(seed)
    for r, s in ((_MOHAWK if v & 2 else {}) | _MOODS.get(mood, {})).items():
        rows[r] = s
    if v & 1 and mood != "wow":                 # surprise beats cool
        for r, s in _SHADES.items():
            rows[r] = s
    return rows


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


def art(grid: list[str], scale: int = 4, cls: str = "") -> str:
    """The grid drawn in CSS: one element whose box-shadows are the pixels (Streamlit's HTML sanitizer
    removes SVG, but keeps inline styles). Offsets are in em, so changing the font-size rescales it; the
    whole drawing is shifted by one pixel because a shadow right under its element is not painted."""
    h, w = len(grid), max(len(r) for r in grid)
    return (f'<span class="{f"tc-px {cls}".strip()}" style="font-size:{scale}px;width:{w}em;height:{h}em" '
            f'aria-hidden="true"><i style="box-shadow:{shadows(grid)}"></i></span>')


def shadows(grid: list[str]) -> str:
    """The box-shadow list that paints the grid (see art)."""
    return ",".join(f"{x + 1}em {y + 1}em {COLORS[c]}"
                    for y, row in enumerate(grid) for x, c in enumerate(row) if c in COLORS)


def mascot(seed: str, mood: str = "ready", scale: int = 4) -> str:
    return art(mascot_grid(seed, mood), scale, "tc-mascot")
