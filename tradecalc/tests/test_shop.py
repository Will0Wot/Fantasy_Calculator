"""The shop's catalog (tradecalc/shop.py) and its art (tradecalc/shop_art.py): every item graded, priced and drawn,
the collabs and the reward track complete, and the copy the accounts server reads (discord-bot/data/catalog.json)
the same as the catalog."""
import json
import re

import pytest

from tradecalc import shop
from tradecalc import shop_art as A

ITEMS = {it["id"]: it for it in shop.ITEMS}


def test_ids_are_unique_and_every_item_is_well_formed():
    assert len(ITEMS) == len(shop.ITEMS) > 100
    cats = {k for k, _ in shop.CATEGORIES}
    for it in shop.ITEMS:
        assert it["cat"] in cats, it["id"]
        assert it["rarity"] in shop.RARITY and it["level"] == shop.RARITY[it["rarity"]], it["id"]
        assert re.fullmatch(r"[a-z]+\.[a-z0-9]+", it["id"]), it["id"]


def test_prices_fit_their_grade_and_free_items_cannot_be_bought():
    for it in shop.ITEMS:
        lo, hi = shop.PRICES[it["rarity"]]
        if it.get("reward") or it.get("ach"):
            assert it["price"] == 0, it["id"]
        else:
            assert lo <= it["price"] <= hi, (it["id"], it["price"], it["rarity"])
    assert {r for r in shop.RARITY} == {it["rarity"] for it in shop.ITEMS}           # every grade is in the shop


@pytest.mark.parametrize("slot", ["hat", "back", "pet"])
def test_pieces_with_a_shape_have_their_art(slot):
    for it in shop.ITEMS:
        if it["slot"] == slot:
            assert it.get("art") == A.cls(it["id"]) and it["layer"] == A.LAYERS[A.ART[it["id"]].layer], it["id"]


def test_every_drawing_belongs_to_an_item_and_is_drawn_whole():
    assert set(A.ART) <= set(ITEMS)
    for item, art in A.ART.items():
        for grid in art.frames:
            assert len({len(r) for r in grid}) == 1, item                 # every row of a frame the same width
        assert art.pixels(0), item
        if len(art.frames) > 1:
            assert art.dur > 0, item
    hats = [it for it in shop.ITEMS if it["slot"] == "hat"]
    assert all(0 <= it["top"] <= 4 for it in hats)                       # the crop of a face starts at the hat


def test_drops_are_complete_sets_and_rewards_climb():
    assert len(shop.DROPS) == 5
    for d in shop.DROPS:
        assert 3 <= len(d["items"]) <= 4 and len({ITEMS[i]["slot"] for i in d["items"]}) == len(d["items"]), d["id"]
        assert not any(ITEMS[i].get("reward") for i in d["items"]), d["id"]
    levels = [lvl for lvl, _ in shop.REWARDS]
    assert levels == sorted(levels) and len(set(levels)) == len(levels) and levels[0] == 2
    assert all(ITEMS[i].get("reward") == lvl for lvl, i in shop.REWARDS)
    mythic = [it for it in shop.ITEMS if it["rarity"] == "mythic"]
    assert sum(1 for it in mythic if not it.get("reward")) == 1           # one to buy, the rest earned by climbing


def test_achievements_and_their_prizes():
    ids = [a[0] for a in shop.ACHIEVEMENTS]
    assert len(ids) == len(set(ids)) == 26
    assert {"fresh-face", "fit-check"} <= set(ids)                       # the Locker's: make your player, save a fit
    assert {a[4] for a in shop.ACHIEVEMENTS} == {"play", "season", "career", "shop"}
    prizes = {it["ach"] for it in shop.ITEMS if it.get("ach")}
    assert prizes == {"champion", "rock-bottom"} and prizes <= set(ids)


def test_the_locker_body_is_free_and_every_choice_is_drawn():
    from tradecalc.ui import sprites

    B = shop.BODY
    assert sorted(B["skins"]) == list(range(len(sprites.SKINS)))        # every tone, once
    hair = [h for h, _ in B["hair"]]
    assert len(hair) == len(set(hair)) and set(hair) <= set(sprites.HAIR)
    premium = {it["value"] for it in shop.ITEMS if it["slot"] == "hair"}
    assert premium <= set(sprites.HAIR) and not premium & set(hair)      # Shop hair is never a free choice
    assert premium | set(hair) == set(sprites.HAIR)                      # and every style is one or the other
    hc = [i for i, _ in B["hc"]]
    assert len(hc) == len(set(hc)) and all(0 <= i < len(sprites.HAIR_COLORS) for i in hc)
    assert [b for b, _ in B["beards"]] == [""] + list(sprites.BEARDS)    # clean shaven first
    assert all(label for _, label in B["hair"] + B["hc"] + B["beards"])
    cat = shop.catalog()
    assert cat["body"] == B and cat["fits"] == shop.FITS == 6 and cat["retired"] == shop.RETIRED


def test_retired_items_are_gone_and_refunded():
    hair = {h for h, _ in shop.BODY["hair"]}
    for iid, r in shop.RETIRED.items():
        assert iid not in ITEMS and r["refund"] > 0, iid
        assert r.get("hair") in hair or r.get("num") is True, iid      # the look it gave stays, free


def test_skins_and_hats_sit_on_the_player():
    hexa = re.compile(r"^#[0-9a-f]{6}$")
    skins = [it for it in shop.ITEMS if it["slot"] == "skin"]
    assert len(skins) >= 6 and all(it["cat"] == "skin" for it in skins)
    for it in skins:
        assert len(it["value"]) == 2 and all(hexa.match(c) for c in it["value"]), it["id"]
    for it in shop.ITEMS:
        if it["slot"] == "hat":                                          # hair shows below a hat's last row, or all of it
            assert ("brim" in it) != bool(it.get("hair")), it["id"]
            assert it.get("brim", it["top"]) >= it["top"], it["id"]


def test_the_server_reads_the_same_catalog():
    """discord-bot/data/catalog.json is what the accounts server scores with: rewrite it with
    `python -m tradecalc.shop` after changing the shop."""
    assert json.loads(shop.CATALOG_JSON.read_text(encoding="utf-8")) == json.loads(shop.catalog_json())


def test_css_draws_every_piece_once():
    css = shop.css()
    for item in A.ART:
        assert css.count(f".tc-bl > .{A.cls(item)} {{") == 1, item
    assert ".tc-bl.m-hat > .tc-l1" in css and "@keyframes m-bob" in css
    assert "@keyframes a-i-hat-propeller" in css                         # a flip-book
