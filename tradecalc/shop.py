"""The phone app's shop and the progress around it: what coins buy (tradecalc/coins.py says how they're earned),
how items are graded, the levels a player climbs, the free items on the way up and the achievements.

Everything is for your team's pixel player: jerseys (some patterned, some animated), shoes, hats, face pieces,
back pieces (capes, wings), pets, skins out of this world, rare hairstyles and wild hair colours, gear and an
aura. The art for the new pieces is in shop_art.py. Who the player is costs nothing: in the app's Locker anyone
picks a skin tone, a hairstyle, a natural hair colour, a beard and a number (BODY), and keeps outfits in its
slots (FITS).

An item: {id, cat (its shop section), slot (one item per slot is worn), name, price, value, rarity, level (the
level needed to buy it), and maybe reward (the level that gives it free: it can't be bought), ach (the
achievement that gives it), drop (its collab set), art (the class carrying its pixels)}. Values by slot:
  kit     [jersey, shade, trim (+ number)] (+ an effect name: the colours shimmer)   shoes  [shoe, accent] (+ effect)
  hair    a sprites.HAIR style    dye  a hair colour    chain / band / wrist  a colour    aura  a glow name or None
  face    True for the shades     skin  [skin, its shade]
Hats, face pieces, back pieces, pets and particle auras are their art.

Levels: level n takes 40·n·(n-1) XP in all, XP being every coin a team has ever earned plus achievement XP;
each new level pays 20 × the level in coins. The accounts server (discord-bot/src/accounts.js) keeps score
from catalog.json, which is this module's catalog() (mobile.build writes it), so the two never disagree."""
from __future__ import annotations

import json
from pathlib import Path

from tradecalc import shop_art as A
from tradecalc.ui import sprites as S

CATEGORIES = [["kit", "Jerseys"], ["shoes", "Shoes"], ["hat", "Hats"], ["face", "Face"], ["back", "Back"],
              ["pet", "Pets"], ["skin", "Skins"], ["hair", "Hair"], ["dye", "Colour"], ["gear", "Gear"],
              ["aura", "Auras"]]
RARITY = {"common": 1, "rare": 3, "epic": 5, "legendary": 8, "mythic": 12}      # the level each grade unlocks at
PRICES = {"common": (60, 150), "rare": (200, 400), "epic": (450, 900), "legendary": (1000, 2000),
          "mythic": (2500, 4000)}

# [id, category, slot, name, price, value, rarity, extra]; extra: reward / ach / drop
_ROWS = [
    # jerseys
    ["kit.home", "kit", "kit", "Home whites", 150, ["#f4efe1", "#c9c2ad", "#1b1530"], "common"],
    ["kit.night", "kit", "kit", "Midnight", 150, ["#1b1530", "#0d0b14", "#ffb000"], "common"],
    ["kit.teal", "kit", "kit", "Teal wave", 150, ["#00a3ad", "#00737a", "#f4efe1"], "common"],
    ["kit.grape", "kit", "kit", "Grape", 150, ["#5b2a86", "#3e1c5e", "#2de2e6"], "common"],
    ["kit.sunset", "kit", "kit", "Sunset", 150, ["#f58426", "#b85f17", "#1d428a"], "common"],
    ["kit.red", "kit", "kit", "Fire engine", 150, ["#ce1141", "#8f0c2e", "#f4efe1"], "common"],
    ["kit.forest", "kit", "kit", "Forest", 150, ["#00853e", "#005a2a", "#fdb927"], "common"],
    ["kit.sky", "kit", "kit", "Sky", 150, ["#5aaeff", "#2f7fd1", "#0b2240"], "common"],
    ["kit.pink", "kit", "kit", "Bubblegum", 250, ["#ff7ac0", "#c23a78", "#1b1530"], "rare"],
    ["kit.gold", "kit", "kit", "Gold rush", 250, ["#fdb927", "#c48c10", "#552583"], "rare"],
    ["kit.volt", "kit", "kit", "Volt", 250, ["#c6ff1a", "#8fbf00", "#1b1530"], "rare"],
    ["kit.pinstripes", "kit", "kit", "Pinstripes", 300, ["#f4efe1", "#c9c2ad", "#1d428a"], "rare"],
    ["kit.chrome", "kit", "kit", "Chrome", 600, ["#c9ced6", "#8a949e", "#1b1530", "chrome"], "epic"],
    ["kit.lava", "kit", "kit", "Lava", 800, ["#ff4500", "#b32d00", "#ffd84a", "lava"], "epic"],
    ["kit.tiedye", "kit", "kit", "Tie-dye", 600, ["#ff7ac0", "#c23a78", "#1b1530"], "epic"],
    ["kit.lightning", "kit", "kit", "Lightning", 750, ["#1b1530", "#0d0b14", "#ffd84a"], "epic"],
    ["kit.arcade", "kit", "kit", "Arcade rainbow", 1200, ["#ff2bd6", "#a3168b", "#ffffff", "arcade"], "legendary"],
    ["kit.flames", "kit", "kit", "Flame print", 1400, ["#1b1530", "#0d0b14", "#ff8a1f"], "legendary"],
    ["kit.galaxy", "kit", "kit", "Galaxy", 0, ["#2a1650", "#160b30", "#ffd84a"], "legendary", {"reward": 12}],
    ["kit.holo", "kit", "kit", "Holographic", 0, ["#c9ced6", "#8a949e", "#1b1530"], "mythic", {"reward": 25}],
    ["kit.mission", "kit", "kit", "Mission jersey", 700, ["#f4efe1", "#c9c2ad", "#1b1530"], "epic", {"drop": "moonbase"}],
    ["kit.pizza", "kit", "kit", "Pizza print", 650, ["#ffc24a", "#e09b2d", "#9e1b32"], "epic", {"drop": "pizza"}],
    ["kit.koi", "kit", "kit", "Koi scales", 700, ["#f4efe1", "#d9d2c0", "#e8362c"], "epic", {"drop": "koi"}],
    ["kit.vhs", "kit", "kit", "VHS stripes", 350, ["#1b1530", "#0d0b14", "#f4efe1"], "rare", {"drop": "tape"}],
    # shoes
    ["shoes.white", "shoes", "shoes", "Triple white", 100, ["#f4efe1", "#f4efe1"], "common"],
    ["shoes.black", "shoes", "shoes", "Blackout", 100, ["#1b1530", "#26262b"], "common"],
    ["shoes.redblack", "shoes", "shoes", "Black and red", 120, ["#1b1530", "#ce1141"], "common"],
    ["shoes.volt", "shoes", "shoes", "Volt", 120, ["#c6ff1a", "#1b1530"], "common"],
    ["shoes.ice", "shoes", "shoes", "Ice", 120, ["#bfe6ff", "#5aaeff"], "common"],
    ["shoes.gold", "shoes", "shoes", "Gold", 300, ["#fdb927", "#c48c10"], "rare"],
    ["shoes.bunny", "shoes", "shoes", "Bunny slippers", 300, ["#f4efe1", "#ff9ccf"], "rare"],
    ["shoes.neon", "shoes", "shoes", "Neon kicks", 600, ["#39ff14", "#ff2bd6", "neon"], "epic"],
    ["shoes.moon", "shoes", "shoes", "Moon boots", 650, ["#f4efe1", "#9aa0b4"], "epic", {"drop": "moonbase"}],
    ["shoes.rocket", "shoes", "shoes", "Rocket boots", 1500, ["#c9ced6", "#8a949e"], "legendary"],
    # hats
    ["hat.snapback", "hat", "hat", "Team snapback", 80, None, "common"],
    ["hat.beanie", "hat", "hat", "Team beanie", 120, None, "common"],
    ["hat.party", "hat", "hat", "Party hat", 0, None, "rare", {"reward": 2}],
    ["hat.chef", "hat", "hat", "Chef's hat", 250, None, "rare"],
    ["hat.catears", "hat", "hat", "Cat ears", 260, None, "rare"],
    ["hat.delivery", "hat", "hat", "Delivery cap", 300, None, "rare", {"drop": "pizza"}],
    ["hat.headphones", "hat", "hat", "Headphones", 280, None, "rare", {"drop": "tape"}],
    ["hat.propeller", "hat", "hat", "Propeller beanie", 650, None, "epic"],
    ["hat.wizard", "hat", "hat", "Wizard hat", 700, None, "epic"],
    ["hat.viking", "hat", "hat", "Viking helmet", 0, None, "epic", {"reward": 8}],
    ["hat.dinohood", "hat", "hat", "Dino hood", 800, None, "epic", {"drop": "dino"}],
    ["hat.crown", "hat", "hat", "Crown", 0, None, "legendary", {"reward": 10}],
    ["hat.astronaut", "hat", "hat", "Astronaut helmet", 1500, None, "legendary", {"drop": "moonbase"}],
    ["hat.halo", "hat", "hat", "Halo", 0, None, "mythic", {"reward": 30}],
    # face
    ["face.shades", "face", "face", "Shades", 120, True, "common"],
    ["face.mustache", "face", "face", "Mustache", 90, None, "common"],
    ["face.3d", "face", "face", "3D glasses", 220, None, "rare"],
    ["face.mask", "face", "face", "Hero mask", 240, None, "rare"],
    ["face.hearts", "face", "face", "Heart shades", 0, None, "rare", {"reward": 4}],
    ["face.monocle", "face", "face", "Monocle", 500, None, "epic"],
    ["face.visor", "face", "face", "Cyber visor", 1300, None, "legendary"],
    # back
    ["back.herocape", "back", "back", "Hero cape", 350, None, "rare"],
    ["back.dinotail", "back", "back", "Dino tail", 300, None, "rare", {"drop": "dino"}],
    ["back.cape", "back", "back", "Team cape", 0, None, "epic", {"reward": 5}],
    ["back.boombox", "back", "back", "Boombox", 750, None, "epic", {"drop": "tape"}],
    ["back.jetpack", "back", "back", "Jetpack", 1600, None, "legendary", {"drop": "moonbase"}],
    ["back.dragonwings", "back", "back", "Dragon wings", 1800, None, "legendary"],
    ["back.plunger", "back", "back", "Golden plunger", 0, None, "legendary", {"ach": "rock-bottom"}],
    ["back.wings", "back", "back", "Angel wings", 0, None, "mythic", {"reward": 15}],
    # pets
    ["pet.pup", "pet", "pet", "Pixel pup", 0, None, "rare", {"reward": 3}],
    ["pet.cat", "pet", "pet", "Alley cat", 350, None, "rare"],
    ["pet.slime", "pet", "pet", "Slime", 300, None, "rare"],
    ["pet.duck", "pet", "pet", "Rubber duck", 600, None, "epic"],
    ["pet.slice", "pet", "pet", "Sir Slice", 700, None, "epic", {"drop": "pizza"}],
    ["pet.goat", "pet", "pet", "The GOAT", 1400, None, "legendary"],
    ["pet.koi", "pet", "pet", "Sky koi", 1200, None, "legendary", {"drop": "koi"}],
    ["pet.dino", "pet", "pet", "Baby dino", 1500, None, "legendary", {"drop": "dino"}],
    ["pet.dragon", "pet", "pet", "Mini dragon", 2000, None, "legendary"],
    ["pet.phoenix", "pet", "pet", "Phoenix", 0, None, "mythic", {"reward": 20}],
    # skins (any tone is free in the Locker; these are out of this world)
    ["skin.ghost", "skin", "skin", "Ghost", 260, ["#e8f1fb", "#b9cbe0"], "rare"],
    ["skin.zombie", "skin", "skin", "Zombie", 300, ["#9bb58a", "#6f8a5e"], "rare"],
    ["skin.martian", "skin", "skin", "Martian", 550, ["#7ed957", "#4e9a33"], "epic"],
    ["skin.robot", "skin", "skin", "Robot", 700, ["#c9ced6", "#8a949e"], "epic"],
    ["skin.nebula", "skin", "skin", "Nebula", 800, ["#9b6bea", "#6a3fb5"], "epic"],
    ["skin.gold", "skin", "skin", "Golden statue", 1500, ["#ffd84a", "#c98f00"], "legendary"],
    # hair (the everyday styles are free in the Locker)
    ["hair.bowl", "hair", "hair", "Bowl cut", 120, "bowl", "common"],
    ["hair.pompadour", "hair", "hair", "Pompadour", 260, "pompadour", "rare"],
    ["hair.spacebuns", "hair", "hair", "Space buns", 280, "spacebuns", "rare"],
    ["hair.spikes", "hair", "hair", "Super spikes", 600, "spikes", "epic"],
    ["hair.megafro", "hair", "hair", "Mega fro", 750, "megafro", "epic"],
    # hair colour
    ["dye.blond", "dye", "dye", "Bleach blond", 100, "#f2dc8a", "common"],
    ["dye.red", "dye", "dye", "Fire red", 100, "#d2381f", "common"],
    ["dye.blue", "dye", "dye", "Electric blue", 120, "#2f7fd1", "common"],
    ["dye.pink", "dye", "dye", "Pink", 120, "#ff7ac0", "common"],
    ["dye.mint", "dye", "dye", "Mint", 120, "#4fe0b0", "common"],
    ["dye.purple", "dye", "dye", "Purple", 120, "#8b4fd6", "common"],
    ["dye.silver", "dye", "dye", "Silver", 150, "#c9ced6", "common"],
    # gear
    ["band.white", "gear", "band", "White headband", 80, "#ffffff", "common"],
    ["band.red", "gear", "band", "Red headband", 80, "#e8362c", "common"],
    ["band.teal", "gear", "band", "Teal headband", 80, "#2de2e6", "common"],
    ["band.gold", "gear", "band", "Gold headband", 120, "#fdb927", "common"],
    ["wrist.red", "gear", "wrist", "Red sweatbands", 60, "#e8362c", "common"],
    ["wrist.black", "gear", "wrist", "Black sweatbands", 60, "#1b1530", "common"],
    ["wrist.teal", "gear", "wrist", "Teal sweatbands", 60, "#2de2e6", "common"],
    ["gear.chain", "gear", "chain", "Gold chain", 250, "#ffd84a", "rare"],
    ["gear.champchain", "gear", "chain", "Champion's chain", 0, "#ffd84a", "legendary", {"ach": "champion"}],
    # auras
    ["aura.gold", "aura", "aura", "Gold glow", 400, "gold", "rare"],
    ["aura.ice", "aura", "aura", "Ice glow", 400, "ice", "rare"],
    ["aura.hearts", "aura", "aura", "Hearts", 350, None, "rare"],
    ["aura.zap", "aura", "aura", "Electric", 600, "zap", "epic"],
    ["aura.rainbow", "aura", "aura", "Rainbow glow", 800, "rainbow", "epic"],
    ["aura.sparkles", "aura", "aura", "Sparkles", 0, None, "epic", {"reward": 6}],
    ["aura.notes", "aura", "aura", "Music notes", 650, None, "epic", {"drop": "tape"}],
    ["aura.lanterns", "aura", "aura", "Lanterns", 700, None, "epic", {"drop": "koi"}],
    ["aura.confetti", "aura", "aura", "Confetti", 1300, None, "legendary"],
    ["aura.cosmic", "aura", "aura", "Cosmic", 3000, None, "mythic"],
]


def _item(row: list) -> dict:
    iid, cat, slot, name, price, value, rarity, *extra = row
    it = {"id": iid, "cat": cat, "slot": slot, "name": name, "price": price, "value": value, "rarity": rarity,
          "level": RARITY[rarity], **(extra[0] if extra else {})}
    art = A.ART.get(iid)
    if art:
        it["art"] = A.cls(iid)
        it["layer"] = A.LAYERS[art.layer]
        if art.layer == "hat":
            it["top"] = art.top if art.top is not None else 0
            if art.hair:
                it["hair"] = True
            else:                            # its last row: hair below it (long hair, locs) still shows
                it["brim"] = art.y + max(len(f) for f in art.frames) - 1
    return it


ITEMS = [_item(r) for r in _ROWS]

# The collabs: invented partners (no real brands), each a set whose pieces look like they belong together.
DROPS = [
    {"id": "moonbase", "name": "Moon Base 9", "blurb": "Mission-ready gear from the far side of the moon."},
    {"id": "pizza", "name": "Pixel Pizza Co.", "blurb": "Hot, fresh and delivered in 30 frames or less."},
    {"id": "koi", "name": "Koi Garden", "blurb": "Calm waters, glowing lanterns, a fish that flies."},
    {"id": "dino", "name": "Dino Park", "blurb": "Roar first, ask questions later."},
    {"id": "tape", "name": "Tape Deck Records", "blurb": "Rewind to the mixtape era."},
]
for _d in DROPS:
    _d["items"] = [it["id"] for it in ITEMS if it.get("drop") == _d["id"]]

# Who the player is, free for everyone in the Locker (app.js; the accounts server checks a body against these):
# skin tones (sprites.SKINS, light to dark), everyday hairstyles, natural hair colours (sprites.HAIR_COLORS) and
# beards. A body is {skin, hair, hc, beard, num}, each one optional (the team's own look fills the rest).
BODY = {
    "skins": [6, 5, 0, 1, 2, 7, 3, 8, 4, 9],
    "hair": [["crop", "Crop"], ["buzz", "Buzz cut"], ["shaved", "Clean shave"], ["hitop", "Hi-top"], ["afro", "Afro"],
             ["curls", "Curls"], ["mohawk", "Mohawk"], ["cornrows", "Cornrows"], ["bun", "Top bun"], ["long", "Long"],
             ["locs", "Locs"], ["band", "Crop + band"], ["bald", "Shave + band"]],
    "hc": [[0, "Black"], [1, "Dark brown"], [2, "Brown"], [4, "Chestnut"], [6, "Auburn"], [7, "Ginger"], [5, "Blond"],
           [8, "Grey"]],
    "beards": [["", "Clean"], ["stubble", "Stubble"], ["goatee", "Goatee"], ["beard", "Full beard"], ["chops", "Chops"]],
}
FITS = 6                                     # outfits kept in your locker
# Items no longer sold because they're free in the Locker now: the server gives the coins back and keeps the look.
RETIRED = {"hair.crop": {"refund": 120, "hair": "crop"}, "hair.hitop": {"refund": 150, "hair": "hitop"},
           "hair.afro": {"refund": 150, "hair": "afro"}, "hair.bald": {"refund": 120, "hair": "bald"},
           "hair.band": {"refund": 120, "hair": "band"}, "gear.number": {"refund": 100, "num": True}}

LEVELS = {"xp": 40, "coins": 20}             # level n at 40·n·(n-1) XP in all; a level-up pays 20 × the new level
TITLES = [[1, "Rookie"], [4, "Starter"], [7, "Captain"], [10, "All-Star"], [15, "MVP"], [20, "Legend"],
          [30, "Hall of Famer"]]
REWARDS = [[it["reward"], it["id"]] for it in sorted(ITEMS, key=lambda i: i.get("reward", 0)) if it.get("reward")]

# What earns XP besides playing. kind: play (a week's events), season (the final table), career (every season),
# shop (what you own and wear). The server checks them (discord-bot/src/accounts.js).
ACHIEVEMENTS = [
    ["tipoff", "Tip-off", "Play your first week", 50, "play"],
    ["first-w", "First W", "Win a week", 100, "play"],
    ["hot-hand", "Hot hand", "Win two weeks in a row", 100, "play"],
    ["on-fire", "On fire", "Win three in a row", 200, "play"],
    ["unstoppable", "Unstoppable", "Win five in a row", 400, "play"],
    ["top-dog", "Top dog", "Post the league's top score in a week", 150, "play"],
    ["giant-killer", "Giant killer", "Win a week as the underdog", 150, "play"],
    ["bounce-back", "Bounce back", "Win right after two losses in a row", 100, "play"],
    ["iron-man", "Iron man", "Play every week of a season", 300, "season"],
    ["champion", "Champion", "Finish a season in 1st place (every title counts)", 1000, "season"],
    ["podium", "Podium", "Finish a season in the top 3", 400, "season"],
    ["rock-bottom", "Rock bottom", "Finish a season in last place (the plunger is yours)", 100, "season"],
    ["veteran", "Veteran", "Play two seasons", 500, "career"],
    ["franchise", "Franchise player", "Play five seasons", 1500, "career"],
    ["wins-25", "25 wins", "Win 25 weeks in your career", 500, "career"],
    ["wins-50", "50 wins", "Win 50 weeks in your career", 1000, "career"],
    ["fresh-fit", "Fresh fit", "Buy your first item", 50, "shop"],
    ["collector", "Collector", "Own 10 items", 150, "shop"],
    ["closet", "Walk-in closet", "Own 25 items", 400, "shop"],
    ["museum", "Museum", "Own 50 items", 1000, "shop"],
    ["legendary", "Legendary taste", "Own a legendary item", 250, "shop"],
    ["mythic", "Mythic", "Own a mythic item", 500, "shop"],
    ["drop-day", "Drop day", "Complete a collab set", 300, "shop"],
    ["loaded", "Fully loaded", "Wear something in 6 slots at once", 150, "shop"],
    ["fresh-face", "Fresh face", "Make your player your own in the Locker", 50, "shop"],
    ["fit-check", "Fit check", "Save an outfit to your locker", 50, "shop"],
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

CATALOG_JSON = Path(__file__).resolve().parents[1] / "discord-bot" / "data" / "catalog.json"


def catalog() -> dict:
    """What app.js and the accounts server need: the sections, the items, the drops, how coins and XP are earned,
    the levels, titles, free rewards and achievements, the free body choices, the locker's slots, and the items
    that were retired (and what they're worth back)."""
    from tradecalc.coins import RULES

    return {"cats": CATEGORIES, "items": ITEMS, "rules": RULES, "rarity": RARITY, "drops": DROPS, "levels": LEVELS,
            "titles": TITLES, "rewards": REWARDS, "achievements": ACHIEVEMENTS, "body": BODY, "fits": FITS,
            "retired": RETIRED}


def catalog_json() -> str:
    """catalog() as discord-bot/data/catalog.json holds it (the server reads it from GitHub)."""
    return json.dumps(catalog(), indent=1, ensure_ascii=False) + "\n"


def _px(cells: list[tuple[int, int]], color: str) -> str:
    return ",".join(f"{x + 1}em {y + 1}em {color}" for y, x in cells)


def css() -> str:
    """The gear's layers (drawn in the colours the player's style sets), the new pieces' art and the coin."""
    frames = [S.shadows(f, COIN_COLORS) for f in COIN]
    steps = " ".join(f"{i * 25}% {{ box-shadow: {f}; }}" for i, f in enumerate(frames))
    return "\n".join([
        "/* the shop's gear and coin (tradecalc/shop.py) */",
        f".tc-bl > .tc-l4 {{ box-shadow: {_px(BAND, 'var(--hb)')}; }}",
        f".tc-bl > .tc-l5 {{ box-shadow: {_px(CHAIN, 'var(--ch, #ffd84a)')}; }}",
        f".tc-bl > .tc-l6 {{ box-shadow: {_px(WRIST, 'var(--wb, #ffffff)')}; }}",
        # under a hat: no headband, and only the hair below its brim (--brim: the hat's last row; the layer's
        # pixel (x, y) sits at ((x + 1)em, (y + 1)em) from its own corner, so the cut is at (brim + 2)em)
        ".tc-bl.m-hat > .tc-l4 { display: none; }",
        ".tc-bl.m-hat > .tc-l1 { clip-path: polygon(-9em calc((var(--brim, 99) + 2) * 1em), 40em calc((var(--brim, 99) + 2) * 1em), 40em 60em, -9em 60em); }",
        f".m-coin > i {{ box-shadow: {frames[0]}; }}",
        f".m-coin.m-spin > i {{ animation: m-coin .9s steps(1) infinite; }}",
        f"@keyframes m-coin {{ {steps} }}",
        A.css(),
    ])


if __name__ == "__main__":                     # python -m tradecalc.shop: rewrite discord-bot/data/catalog.json
    CATALOG_JSON.write_text(catalog_json(), encoding="utf-8")
    print(f"Wrote {CATALOG_JSON}: {len(ITEMS)} items")
