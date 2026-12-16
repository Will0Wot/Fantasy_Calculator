"""The phone app's shop: what coins buy (tradecalc/coins.py says how they're earned). Everything is for your team's
pixel player: a jersey, shoes, a hairstyle and its colour, gear, a number and a glow around it.

What a team owns and wears is kept on the phone (localStorage), so a purchase shows on that phone: on the Heat
check, in every list, on the court (hair and shades: the court's jerseys stay in the two sides' colours) and in the
recaps. The catalog is built into the app (mobile.build), with the CSS for the gear the website's player doesn't
have (a headband over any hair, a chain, sweatbands) and the coin.

Items: [id, category, slot, name, price, value]. One item per slot is worn at a time; the value is what it changes:
  kit     [jersey, its shade, trim and number] (+ an effect name for the specials, which shimmer)
  shoes   [shoe, accent]      hair  a sprites.HAIR style    dye  a hair colour
  shades  true                chain / band / wrist  a colour     aura  a glow (m-aura-<name> in app.css)
  number  none: once bought, any number 0-99 can be picked for free
"""
from __future__ import annotations

from tradecalc.ui import sprites as S

CATEGORIES = [["kit", "Jerseys"], ["shoes", "Shoes"], ["hair", "Hair"], ["dye", "Colour"], ["gear", "Gear"],
              ["aura", "Glow"]]

ITEMS = [
    # jerseys
    ["kit.home", "kit", "kit", "Home whites", 150, ["#f4efe1", "#c9c2ad", "#1b1530"]],
    ["kit.night", "kit", "kit", "Midnight", 150, ["#1b1530", "#0d0b14", "#ffb000"]],
    ["kit.teal", "kit", "kit", "Teal wave", 150, ["#00a3ad", "#00737a", "#f4efe1"]],
    ["kit.grape", "kit", "kit", "Grape", 150, ["#5b2a86", "#3e1c5e", "#2de2e6"]],
    ["kit.sunset", "kit", "kit", "Sunset", 150, ["#f58426", "#b85f17", "#1d428a"]],
    ["kit.red", "kit", "kit", "Fire engine", 150, ["#ce1141", "#8f0c2e", "#f4efe1"]],
    ["kit.forest", "kit", "kit", "Forest", 150, ["#00853e", "#005a2a", "#fdb927"]],
    ["kit.sky", "kit", "kit", "Sky", 150, ["#5aaeff", "#2f7fd1", "#0b2240"]],
    ["kit.pink", "kit", "kit", "Bubblegum", 250, ["#ff7ac0", "#c23a78", "#1b1530"]],
    ["kit.gold", "kit", "kit", "Gold rush", 250, ["#fdb927", "#c48c10", "#552583"]],
    ["kit.volt", "kit", "kit", "Volt", 250, ["#c6ff1a", "#8fbf00", "#1b1530"]],
    ["kit.chrome", "kit", "kit", "Chrome", 500, ["#c9ced6", "#8a949e", "#1b1530", "chrome"]],
    ["kit.lava", "kit", "kit", "Lava", 700, ["#ff4500", "#b32d00", "#ffd84a", "lava"]],
    ["kit.arcade", "kit", "kit", "Arcade rainbow", 900, ["#ff2bd6", "#a3168b", "#ffffff", "arcade"]],
    # shoes
    ["shoes.white", "shoes", "shoes", "Triple white", 100, ["#f4efe1", "#f4efe1"]],
    ["shoes.black", "shoes", "shoes", "Blackout", 100, ["#1b1530", "#26262b"]],
    ["shoes.redblack", "shoes", "shoes", "Black and red", 120, ["#1b1530", "#ce1141"]],
    ["shoes.volt", "shoes", "shoes", "Volt", 120, ["#c6ff1a", "#1b1530"]],
    ["shoes.ice", "shoes", "shoes", "Ice", 120, ["#bfe6ff", "#5aaeff"]],
    ["shoes.gold", "shoes", "shoes", "Gold", 300, ["#fdb927", "#c48c10"]],
    # hair
    ["hair.crop", "hair", "hair", "Crop", 120, "crop"],
    ["hair.hitop", "hair", "hair", "Hi-top", 150, "hitop"],
    ["hair.afro", "hair", "hair", "Afro", 150, "afro"],
    ["hair.bald", "hair", "hair", "Clean shave", 120, "bald"],
    ["hair.band", "hair", "hair", "Crop and band", 120, "band"],
    # hair colour
    ["dye.blond", "dye", "dye", "Bleach blond", 100, "#f2dc8a"],
    ["dye.red", "dye", "dye", "Fire red", 100, "#d2381f"],
    ["dye.blue", "dye", "dye", "Electric blue", 120, "#2f7fd1"],
    ["dye.pink", "dye", "dye", "Pink", 120, "#ff7ac0"],
    ["dye.mint", "dye", "dye", "Mint", 120, "#4fe0b0"],
    ["dye.purple", "dye", "dye", "Purple", 120, "#8b4fd6"],
    ["dye.silver", "dye", "dye", "Silver", 150, "#c9ced6"],
    # gear
    ["gear.shades", "gear", "shades", "Shades", 120, True],
    ["gear.chain", "gear", "chain", "Gold chain", 250, "#ffd84a"],
    ["gear.number", "gear", "number", "Your number", 100, None],
    ["band.white", "gear", "band", "White headband", 80, "#ffffff"],
    ["band.red", "gear", "band", "Red headband", 80, "#e8362c"],
    ["band.teal", "gear", "band", "Teal headband", 80, "#2de2e6"],
    ["band.gold", "gear", "band", "Gold headband", 120, "#fdb927"],
    ["wrist.red", "gear", "wrist", "Red sweatbands", 60, "#e8362c"],
    ["wrist.black", "gear", "wrist", "Black sweatbands", 60, "#1b1530"],
    ["wrist.teal", "gear", "wrist", "Teal sweatbands", 60, "#2de2e6"],
    # glow
    ["aura.gold", "aura", "aura", "Gold glow", 400, "gold"],
    ["aura.ice", "aura", "aura", "Ice glow", 400, "ice"],
    ["aura.zap", "aura", "aura", "Electric", 600, "zap"],
    ["aura.rainbow", "aura", "aura", "Rainbow", 800, "rainbow"],
]

# The gear the website's player doesn't have: (row, column) cells of the 20 x 35 player (sprites.BODY).
BAND = [(6, x) for x in range(7, 13)]                  # across the forehead, over any hair
CHAIN = [(14, 8), (15, 9), (15, 10), (14, 11)]         # a V under the collar, clear of the number
WRIST = [(21, 3), (21, 4), (21, 15), (21, 16)]         # over the white wristbands

# The coin, 8 x 8, turning: face, three-quarter, edge, three-quarter the other way.
COIN_COLORS = {"K": S.INK, "w": "#fff6c2", "y": "#ffd84a", "o": "#f0a820", "d": "#b9770e"}
COIN = [
    ["..KKKK..", ".KwwyyK.", "KwyyyyoK", "KwyddyoK", "KyyddyoK", "KyyyyooK", ".KyoooK.", "..KKKK.."],
    ["...KK...", "..KwyK..", ".KwyyoK.", ".KwydoK.", ".KyydoK.", ".KyyooK.", "..KyoK..", "...KK..."],
    ["...KK...", "...yo...", "...yo...", "...yo...", "...yo...", "...yo...", "...yo...", "...KK..."],
    ["...KK...", "..KyoK..", ".KoyywK.", ".KodywK.", ".KodyyK.", ".KooyyK.", "..KoyK..", "...KK..."],
]


def catalog() -> dict:
    """What app.js needs: the categories, the items and how coins are earned."""
    from tradecalc.coins import RULES

    return {"cats": CATEGORIES, "items": ITEMS, "rules": RULES}


def _px(cells: list[tuple[int, int]], color: str) -> str:
    return ",".join(f"{x + 1}em {y + 1}em {color}" for y, x in cells)


def css() -> str:
    """The gear's layers (drawn in the colours the player's style sets) and the coin's frames."""
    frames = [S.shadows(f, COIN_COLORS) for f in COIN]
    steps = " ".join(f"{i * 25}% {{ box-shadow: {f}; }}" for i, f in enumerate(frames))
    return "\n".join([
        "/* the shop's gear and coin (tradecalc/shop.py) */",
        f".tc-bl > .tc-l4 {{ box-shadow: {_px(BAND, 'var(--hb)')}; }}",
        f".tc-bl > .tc-l5 {{ box-shadow: {_px(CHAIN, 'var(--ch, #ffd84a)')}; }}",
        f".tc-bl > .tc-l6 {{ box-shadow: {_px(WRIST, 'var(--wb, #ffffff)')}; }}",
        f".m-coin > i {{ box-shadow: {frames[0]}; }}",
        f".m-coin.m-spin > i {{ animation: m-coin .9s steps(1) infinite; }}",
        f"@keyframes m-coin {{ {steps} }}",
    ])
