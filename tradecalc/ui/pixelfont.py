"""TC Pixel: the app's own 5x7 pixel font, drawn here and written as a TrueType file with no dependencies.

    python -m tradecalc.ui.pixelfont          # rewrites tradecalc/static/tc-pixel.ttf

Every glyph is a bitmap. Capitals and digits fill the 7 rows above the baseline; lowercase letters use the
bottom 5 (their ascenders reach the top), descenders take up to 2 rows below the baseline, and accents on
capitals take 2 rows above. A pixel is a 125-unit square and the em is 8 pixels, so at 16px a font pixel is
2 screen pixels, at 12px 1.5 (crisp on a Retina screen) and at 24px 3.

The outlines are traced around each blob of pixels (no overlapping squares, so no seams when anti-aliased),
outer edges clockwise and holes counter-clockwise, as TrueType expects.
"""
from __future__ import annotations

import math
import struct
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

FAMILY = "TC Pixel"
PX = 125                 # font units per pixel
UPM = 1000               # 8 pixels per em
ROWS = 7                 # rows above the baseline in an ordinary glyph
ASCENT = 9 * PX          # room for an accent on a capital
DESCENT = 2 * PX
SPACE_PX = 4             # advance of a space, in pixels
OUT = Path(__file__).resolve().parents[1] / "static" / "tc-pixel.ttf"

# Rows top to bottom, "/" between rows, "#" ink. Seven rows sit above the baseline; an eighth and ninth row
# hang below it. A glyph with fewer than seven rows is padded at the bottom (quotes, the degree sign).
GLYPHS: dict[str, str] = {
    # capitals
    "A": ".###./#...#/#...#/#####/#...#/#...#/#...#",
    "B": "####./#...#/#...#/####./#...#/#...#/####.",
    "C": ".###./#...#/#..../#..../#..../#...#/.###.",
    "D": "####./#...#/#...#/#...#/#...#/#...#/####.",
    "E": "#####/#..../#..../####./#..../#..../#####",
    "F": "#####/#..../#..../####./#..../#..../#....",
    "G": ".####/#..../#..../#.###/#...#/#...#/.###.",
    "H": "#...#/#...#/#...#/#####/#...#/#...#/#...#",
    "I": "###/.#./.#./.#./.#./.#./###",
    "J": "....#/....#/....#/....#/....#/#...#/.###.",
    "K": "#...#/#..#./#.#../##.../#.#../#..#./#...#",
    "L": "#..../#..../#..../#..../#..../#..../#####",
    "M": "#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#",
    "N": "#...#/#...#/##..#/#.#.#/#..##/#...#/#...#",
    "O": ".###./#...#/#...#/#...#/#...#/#...#/.###.",
    "P": "####./#...#/#...#/####./#..../#..../#....",
    "Q": ".###./#...#/#...#/#...#/#.#.#/#..#./.##.#",
    "R": "####./#...#/#...#/####./#.#../#..#./#...#",
    "S": ".####/#..../#..../.###./....#/....#/####.",
    "T": "#####/..#../..#../..#../..#../..#../..#..",
    "U": "#...#/#...#/#...#/#...#/#...#/#...#/.###.",
    "V": "#...#/#...#/#...#/#...#/#...#/.#.#./..#..",
    "W": "#...#/#...#/#...#/#.#.#/#.#.#/#.#.#/.#.#.",
    "X": "#...#/#...#/.#.#./..#../.#.#./#...#/#...#",
    "Y": "#...#/#...#/.#.#./..#../..#../..#../..#..",
    "Z": "#####/....#/...#./..#../.#.../#..../#####",
    # digits: all five wide so columns of numbers line up; the zero is slashed
    "0": ".###./#...#/#..##/#.#.#/##..#/#...#/.###.",
    "1": "..#../.##../..#../..#../..#../..#../.###.",
    "2": ".###./#...#/....#/...#./..#../.#.../#####",
    "3": "#####/...#./..#../...#./....#/#...#/.###.",
    "4": "...#./..##./.#.#./#..#./#####/...#./...#.",
    "5": "#####/#..../####./....#/....#/#...#/.###.",
    "6": "..##./.#.../#..../####./#...#/#...#/.###.",
    "7": "#####/....#/...#./..#../.#.../.#.../.#...",
    "8": ".###./#...#/#...#/.###./#...#/#...#/.###.",
    "9": ".###./#...#/#...#/.####/....#/...#./.##..",
    # lowercase
    "a": "...../...../.###./....#/.####/#...#/.####",
    "b": "#..../#..../#.##./##..#/#...#/#...#/####.",
    "c": "...../...../.###./#..../#..../#...#/.###.",
    "d": "....#/....#/.##.#/#..##/#...#/#...#/.####",
    "e": "...../...../.###./#...#/#####/#..../.###.",
    "f": "..##/.#../####/.#../.#../.#../.#..",
    "g": "...../...../.####/#...#/#...#/#...#/.####/....#/.###.",
    "h": "#..../#..../#.##./##..#/#...#/#...#/#...#",
    "i": ".#./.../##./.#./.#./.#./###",
    "j": "...#/..../..##/...#/...#/...#/...#/#..#/.##.",
    "k": "#..../#..../#..#./#.#../##.../#.#../#..#.",
    "l": "##./.#./.#./.#./.#./.#./###",
    "m": "...../...../##.#./#.#.#/#.#.#/#...#/#...#",
    "n": "...../...../#.##./##..#/#...#/#...#/#...#",
    "o": "...../...../.###./#...#/#...#/#...#/.###.",
    "p": "...../...../####./#...#/#...#/#...#/####./#..../#....",
    "q": "...../...../.####/#...#/#...#/#...#/.####/....#/....#",
    "r": "...../...../#.##./##..#/#..../#..../#....",
    "s": "...../...../.####/#..../.###./....#/####.",
    "t": ".#../.#../####/.#../.#../.#../..##",
    "u": "...../...../#...#/#...#/#...#/#..##/.##.#",
    "v": "...../...../#...#/#...#/#...#/.#.#./..#..",
    "w": "...../...../#...#/#...#/#.#.#/#.#.#/.#.#.",
    "x": "...../...../#...#/.#.#./..#../.#.#./#...#",
    "y": "...../...../#...#/#...#/#...#/#...#/.####/....#/.###.",
    "z": "...../...../#####/...#./..#../.#.../#####",
    "ı": ".../.../##./.#./.#./.#./###",
    # punctuation and symbols
    "!": "#/#/#/#/#/./#",
    '"': "#.#/#.#",
    "#": ".#.#./.#.#./#####/.#.#./#####/.#.#./.#.#.",
    "$": "..#../.####/#.#../.###./..#.#/####./..#..",
    "%": "##.../##..#/...#./..#../.#.../#..##/...##",
    "&": ".##../#..#./#.#../.#.../#.#.#/#..#./.##.#",
    "'": "#/#",
    "(": "..#/.#./#../#../#../.#./..#",
    ")": "#../.#./..#/..#/..#/.#./#..",
    "*": "...../..#../#.#.#/.###./#.#.#/..#../.....",
    "+": "...../..#../..#../#####/..#../..#../.....",
    ",": "../../../../../.#/.#/#.",
    "-": "..../..../..../####/..../..../....",
    ".": "././././././#",
    "/": "....#/....#/...#./..#../.#.../#..../#....",
    ":": "./#/./././#/.",
    ";": "../.#/../../../.#/.#/#.",
    "<": "...#/..#./.#../#.../.#../..#./...#",
    "=": "...../...../#####/...../#####/...../.....",
    ">": "#.../.#../..#./...#/..#./.#../#...",
    "?": ".###./#...#/....#/...#./..#../...../..#..",
    "@": ".###./#...#/#.###/#.#.#/#.###/#..../.####",
    "[": "###/#../#../#../#../#../###",
    "\\": "#..../#..../.#.../..#../...#./....#/....#",
    "]": "###/..#/..#/..#/..#/..#/###",
    "^": "..#../.#.#./#...#",
    "_": "...../...../...../...../...../...../...../#####",
    "`": "#./.#",
    "{": "..##/.#../.#../#.../.#../.#../..##",
    "|": "#/#/#/#/#/#/#",
    "}": "##../..#./..#./...#/..#./..#./##..",
    "~": "...../...../.#.../#.#.#/...#./...../.....",
    "·": "./././#/././.",
    "•": ".../.../.#./###/.#./.../...",
    "–": "...../...../...../#####/...../...../.....",
    "—": "......./......./......./#######/......./......./.......",
    "−": "...../...../...../#####/...../...../.....",
    "‘": ".#/#./#.",
    "’": ".#/.#/#.",
    "“": ".#.#/#.#./#.#.",
    "”": ".#.#/.#.#/#.#.",
    "…": "...../...../...../...../...../...../#.#.#",
    "×": "...../...../#...#/.#.#./..#../.#.#./#...#",
    "±": "..#../..#../#####/..#../..#../...../#####",
    "°": ".#./#.#/.#.",
    "→": "...../..#../...#./#####/...#./..#../.....",
    "←": "...../..#../.#.../#####/.#.../..#../.....",
    "↑": "..#../.###./#.#.#/..#../..#../..#../..#..",
    "↓": "..#../..#../..#../..#../#.#.#/.###./..#..",
    "▲": "...../...../..#../.###./#####/...../.....",
    "▼": "...../...../#####/.###./..#../...../.....",
    "►": "#.../##../###./####/###./##../#...",
    "◄": "...#/..##/.###/####/.###/..##/...#",
    "▶": "#.../##../###./####/###./##../#...",
    "◀": "...#/..##/.###/####/.###/..##/...#",
    "★": "...../..#../.###./#####/.###./.#.#./.....",
    "✓": "...../....#/...##/#.##./###../.#.../.....",
    "✗": "...../#...#/.#.#./..#../.#.#./#...#/.....",
    "♥": "...../.#.#./#####/#####/.###./..#../.....",
    "€": "..###/.#.../####./.#.../####./.#.../..###",
    "£": "..##./.#..#/.#.../###../.#.../.#.../#####",
    "■": "...../#####/#####/#####/#####/#####/.....",
    "□": "...../#####/#...#/#...#/#...#/#####/.....",
    "▮": "###/###/###/###/###/###/###",
    "▯": "###/#.#/#.#/#.#/#.#/#.#/###",
    "●": "...../.###./#####/#####/#####/.###./.....",
    "○": "...../.###./#...#/#...#/#...#/.###./.....",
    "≈": "...../.##.#/#..#./...../.##.#/#..#./.....",
    "≥": "#..../.##../...##/.##../#..../...../#####",
    "≤": "....#/..##./##.../..##./....#/...../#####",
    "Δ": "...../..#../.#.#./.#.#./#...#/#...#/#####",
    # letters that are not a base plus an accent
    "ß": ".##../#..#./#..#./#.#../#..#./#...#/#.##.",
    "ø": "...../...../.####/#..##/#.#.#/##..#/####.",
    "Ø": ".####/#..##/#..##/#.#.#/##..#/##..#/####.",
    "ł": ".##../..#../..##./.##../..#../..#../.###.",
    "Ł": ".#.../.#.../.##../##.../.#.../.#.../.####",
    "đ": "....#/..###/.##.#/#..##/#...#/#...#/.####",
    "Đ": ".###./.#..#/.#..#/###.#/.#..#/.#..#/.###.",
}

# Accents, top row first, five wide and centred over the letter (a three-wide letter takes the middle three
# columns). Two-row accents sit right on the letter; one-row accents leave a row of space.
ACCENTS: dict[str, str] = {
    "acute": "...#./..#..", "grave": ".#.../..#..", "circ": "..#../.#.#.", "caron": ".#.#./..#..",
    "diaer": ".#.#.", "tilde": ".##.#/#..#.", "ring": ".###./.#.#.", "dot": "..#..", "breve": "#...#/.###.",
    "dacute": "..#.#/.#.#.",
}
CEDILLA = "..#../.##.."
_MARKS = {"́": "acute", "̀": "grave", "̂": "circ", "̌": "caron", "̈": "diaer",
          "̃": "tilde", "̊": "ring", "̇": "dot", "̆": "breve", "̋": "dacute"}
COMPOSITES: dict[str, tuple[str, str]] = {}
for _base, _marks in {"a": "\u0301\u0300\u0302\u0308\u0303\u030a", "e": "\u0301\u0300\u0302\u0308\u030c",
                      "o": "\u0301\u0300\u0302\u0308\u0303\u030b", "u": "\u0301\u0300\u0302\u0308\u030b",
                      "y": "\u0301\u0308", "n": "\u0303\u0301\u030c", "c": "\u0301\u030c", "s": "\u0301\u030c",
                      "z": "\u0301\u030c\u0307", "r": "\u030c", "g": "\u0306"}.items():
    for _b in (_base, _base.upper()):
        for _m in _marks:
            COMPOSITES[unicodedata.normalize("NFC", _b + _m)] = (_b, _MARKS[_m])
for _m in "\u0301\u0300\u0302\u0308":
    COMPOSITES[unicodedata.normalize("NFC", "i" + _m)] = ("ı", _MARKS[_m])        # the dot gives way
for _m in "\u0301\u0300\u0302\u0308\u0307":
    COMPOSITES[unicodedata.normalize("NFC", "I" + _m)] = ("I", _MARKS[_m])
COMPOSITES.update({"ç": ("c", "cedilla"), "Ç": ("C", "cedilla"), "ş": ("s", "cedilla"), "Ş": ("S", "cedilla")})


def _rows(spec: str) -> list[str]:
    rows = spec.split("/")
    width = len(rows[0])
    if any(len(r) != width for r in rows) or not 1 <= len(rows) <= ROWS + 2:
        raise ValueError(f"ragged or oversized glyph: {spec!r}")
    return rows + ["." * width] * (ROWS - len(rows))


def bitmap(ch: str) -> dict[tuple[int, int], bool] | None:
    """The glyph as a set of lit (column, row) cells; row 0 is the first row above the baseline, rows below
    the baseline are negative. None if the font has no such glyph."""
    if ch in GLYPHS:
        rows = _rows(GLYPHS[ch])
        return {(x, ROWS - 1 - y): True for y, r in enumerate(rows) for x, c in enumerate(r) if c == "#"}
    if ch in COMPOSITES:
        base, mark = COMPOSITES[ch]
        cells = dict(bitmap(base))
        width = len(GLYPHS[base].split("/")[0])
        if mark == "cedilla":
            accent, top = CEDILLA.split("/"), -1
        else:
            accent = ACCENTS[mark].split("/")
            ink_top = max(r for _, r in cells)
            top = ink_top + 2
        shift = (width - 5) // 2
        for i, r in enumerate(accent):
            for x, c in enumerate(r):
                if c == "#" and 0 <= x + shift < width:
                    cells[(x + shift, top - i)] = True
        return cells
    return None


def width(ch: str) -> int:
    """Ink width of a glyph in pixels (its advance is one more)."""
    if ch in (" ", " "):
        return SPACE_PX - 1
    base = COMPOSITES[ch][0] if ch in COMPOSITES else ch
    return len(GLYPHS[base].split("/")[0])


def charset() -> list[str]:
    return sorted({" ", " ", *GLYPHS, *COMPOSITES}, key=ord)


# ------------------------------------------------------------------------------------------- outlines
def contours(cells) -> list[list[tuple[int, int]]]:
    """Trace the boundary of the lit cells: one closed loop per outline, outer loops clockwise and holes
    counter-clockwise (y up), corners only."""
    edges: dict[tuple[int, int], list[tuple[int, int]]] = {}

    def add(a, b):
        back = edges.get(b)
        if back and a in back:          # the neighbour already drew this edge the other way: interior
            back.remove(a)
            if not back:
                del edges[b]
        else:
            edges.setdefault(a, []).append(b)

    for x, y in sorted(cells):
        add((x, y), (x, y + 1))
        add((x, y + 1), (x + 1, y + 1))
        add((x + 1, y + 1), (x + 1, y))
        add((x + 1, y), (x, y))
    loops = []
    while edges:
        start = p = min(edges)
        loop, d = [], None
        while True:
            outs = edges[p]
            if d is None or len(outs) == 1:
                q = outs[0]
            else:                         # two blobs touch at a corner: turn right to stay on this one
                right = (d[1], -d[0])
                q = min(outs, key=lambda o: 0 if (o[0] - p[0], o[1] - p[1]) == right else 1)
            outs.remove(q)
            if not outs:
                del edges[p]
            loop.append(p)
            d, p = (q[0] - p[0], q[1] - p[1]), q
            if p == start:
                break
        n = len(loop)
        corners = [b for i, b in enumerate(loop)
                   if (b[0] - loop[i - 1][0]) * (loop[(i + 1) % n][1] - b[1])
                   - (b[1] - loop[i - 1][1]) * (loop[(i + 1) % n][0] - b[0]) != 0]
        loops.append(corners)
    return loops


# ------------------------------------------------------------------------------------------- TrueType
def _checksum(data: bytes) -> int:
    data += b"\0" * (-len(data) % 4)
    return sum(struct.unpack(f">{len(data) // 4}I", data)) & 0xFFFFFFFF


def _glyph(loops) -> bytes:
    if not loops:
        return b""
    pts = [p for c in loops for p in c]
    xs, ys = [x for x, _ in pts], [y for _, y in pts]
    ends, n = [], 0
    for c in loops:
        n += len(c)
        ends.append(n - 1)
    dx, dy, px, py = [], [], 0, 0
    for x, y in pts:
        dx.append(x - px)
        dy.append(y - py)
        px, py = x, y
    data = (struct.pack(">hhhhh", len(loops), min(xs), min(ys), max(xs), max(ys))
            + struct.pack(f">{len(ends)}H", *ends) + struct.pack(">H", 0)
            + bytes([1]) * len(pts)                                   # every point on the curve
            + struct.pack(f">{len(dx)}h", *dx) + struct.pack(f">{len(dy)}h", *dy))
    return data + b"\0" * (-len(data) % 4)


def _cmap(code_to_gid: dict[int, int]) -> bytes:
    segs: list[list[int]] = []
    for c in sorted(code_to_gid):
        g = code_to_gid[c]
        if segs and c == segs[-1][1] + 1 and g - c == segs[-1][2]:
            segs[-1][1] = c
        else:
            segs.append([c, c, g - c])
    segs.append([0xFFFF, 0xFFFF, 1])
    n = len(segs)
    sr = 2 * 2 ** int(math.log2(n))
    sub = (struct.pack(">7H", 4, 0, 0, 2 * n, sr, int(math.log2(sr // 2)), 2 * n - sr)
           + struct.pack(f">{n}H", *[s[1] for s in segs]) + struct.pack(">H", 0)
           + struct.pack(f">{n}H", *[s[0] for s in segs])
           + struct.pack(f">{n}H", *[s[2] % 65536 for s in segs])
           + struct.pack(f">{n}H", *[0] * n))
    sub = sub[:2] + struct.pack(">H", len(sub)) + sub[4:]
    return struct.pack(">HH", 0, 2) + struct.pack(">HHI", 0, 3, 20) + struct.pack(">HHI", 3, 1, 20) + sub


def _name(names: dict[int, str]) -> bytes:
    recs, strings = [], b""
    for plat, enc, lang, codec in [(1, 0, 0, "mac_roman"), (3, 1, 0x409, "utf-16-be")]:
        for nid in sorted(names):
            b = names[nid].encode(codec)
            recs.append(struct.pack(">6H", plat, enc, lang, nid, len(b), len(strings)))
            strings += b
    return struct.pack(">3H", 0, len(recs), 6 + 12 * len(recs)) + b"".join(recs) + strings


def build() -> bytes:
    """The whole font file."""
    chars = charset()
    notdef = {(x, y): True for x in range(5) for y in range(ROWS) if x in (0, 4) or y in (0, ROWS - 1)}
    glyphs = [(".notdef", 6, notdef)] + [(c, width(c) + 1, bitmap(c) or {}) for c in chars]
    glyf, loca, hmtx = b"", [], b""
    boxes, max_pts, max_ctr = [], 0, 0
    for _, adv, cells in glyphs:
        loops = [[(x * PX, y * PX) for x, y in c] for c in contours(cells)]
        loca.append(len(glyf))
        glyf += _glyph(loops)
        pts = [p for c in loops for p in c]
        xmin = min((x for x, _ in pts), default=0)
        hmtx += struct.pack(">Hh", adv * PX, xmin)
        if pts:
            boxes.append((xmin, min(y for _, y in pts), max(x for x, _ in pts), max(y for _, y in pts), adv * PX))
        max_pts, max_ctr = max(max_pts, len(pts)), max(max_ctr, len(loops))
    loca.append(len(glyf))
    n = len(glyphs)
    xmin, ymin = min(b[0] for b in boxes), min(b[1] for b in boxes)
    xmax, ymax = max(b[2] for b in boxes), max(b[3] for b in boxes)
    advances = [adv * PX for _, adv, _ in glyphs]
    stamp = int((datetime(2026, 12, 15, tzinfo=timezone.utc) - datetime(1904, 1, 1, tzinfo=timezone.utc))
                .total_seconds())
    codes = {ord(c): i + 1 for i, c in enumerate(chars)}

    def bits(*ns):
        v = 0
        for b in ns:
            v |= 1 << b
        return v

    tables = {
        b"head": struct.pack(">HHIIIHHqqhhhhHHhhh", 1, 0, 0x00010000, 0, 0x5F0F3CF5, 0b1011, UPM, stamp, stamp,
                             xmin, ymin, xmax, ymax, 0, 8, 2, 1, 0),
        b"hhea": struct.pack(">IhhhHhhhhhhhhhhhH", 0x00010000, ASCENT, -DESCENT, 0, max(advances),
                             min(b[0] for b in boxes), min(b[4] - b[2] for b in boxes), xmax, 1, 0, 0,
                             0, 0, 0, 0, 0, n),
        b"maxp": struct.pack(">IHHHHHHHHHHHHHH", 0x00010000, n, max_pts, max_ctr, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0),
        b"OS/2": struct.pack(">HhHHHhhhhhhhhhhh10sIIII4sHHHhhhHHIIhhHHH",
                             4, round(sum(advances[1:]) / (n - 1)), 400, 5, 0,
                             650, 600, 0, 75, 650, 600, 0, 350, PX, 3 * PX, 0, bytes(10),
                             bits(0, 1, 2, 7, 31), bits(1, 5, 6, 13, 14, 15), 0, 0, b"TCPX",
                             0x00C0, min(codes), min(max(codes), 0xFFFF),
                             ASCENT, -DESCENT, 0, ASCENT, DESCENT, bits(0, 1, 4), 0,
                             5 * PX, ROWS * PX, 0, 32, 0),
        b"hmtx": hmtx,
        b"cmap": _cmap(codes),
        b"loca": struct.pack(f">{len(loca)}I", *loca),
        b"glyf": glyf,
        b"name": _name({0: "Copyright 2026 the tradecalc project", 1: FAMILY, 2: "Regular",
                        3: "TC Pixel Regular 1.000", 4: "TC Pixel Regular", 5: "Version 1.000",
                        6: "TCPixel-Regular"}),
        b"post": struct.pack(">IIhhIIIII", 0x00030000, 0, -PX, PX, 0, 0, 0, 0, 0),
    }
    tags = sorted(tables)
    k = len(tags)
    sr = 16 * 2 ** int(math.log2(k))
    head = struct.pack(">IHHHH", 0x00010000, k, sr, int(math.log2(k)), 16 * k - sr)
    offset, body, recs, head_at = 12 + 16 * k, b"", b"", 0
    for tag in tags:
        data = tables[tag]
        if tag == b"head":
            head_at = offset + len(body)
        recs += struct.pack(">4sIII", tag, _checksum(data), offset + len(body), len(data))
        body += data + b"\0" * (-len(data) % 4)
    font = head + recs + body
    adjust = (0xB1B0AFBA - _checksum(font)) & 0xFFFFFFFF
    return font[:head_at + 8] + struct.pack(">I", adjust) + font[head_at + 12:]


def write(path: Path = OUT) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(build())
    return path


if __name__ == "__main__":
    p = write()
    print(f"wrote {p} ({p.stat().st_size:,} bytes, {len(charset())} characters)")
