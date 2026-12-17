"""Coins for the phone app's shop, and what they buy."""
import json
import re
from datetime import date, timedelta

import pytest

from tradecalc import coins as C
from tradecalc import shop
from tradecalc.ui import sprites
from tradecalc.tests.conftest import make_player, make_state


def total(items):
    return sum(n for _, n in items)


@pytest.mark.parametrize("seq, labels, coins", [
    (["W"], ["Win", "Played"], 100),
    (["L"], ["Played"], 20),
    (["T"], ["Tie", "Played"], 60),
    (["L", "W", "W"], ["Win", "Played", "Hot hand · 2 straight"], 125),
    (["W", "W", "W"], ["Win", "Played", "On fire · 3 straight"], 150),
    (["W", "W", "W", "W", "W"], ["Win", "Played", "On fire · 5 straight"], 150),
    (["W", "L", "L"], ["Under a cloud"], 10),
    (["L", "L", "L", "L"], ["Under a cloud"], 10),
    (["L", "T", "W"], ["Win", "Played"], 100),
])
def test_what_a_week_pays(seq, labels, coins):
    items = C.week_coins(seq)
    assert [k for k, _ in items] == labels and total(items) == coins


def test_a_week_always_pays_something_and_extras_stack():
    worst = min(total(C.week_coins(["L"] * n)) for n in range(1, 10))
    assert worst == C.CLOUD > 0
    items = C.week_coins(["W", "W", "W"], top=True, upset=True)
    assert [k for k, _ in items][-2:] == ["Top score", "Upset"] and total(items) == 200
    assert "Upset" not in [k for k, _ in C.week_coins(["L"], upset=True)]       # only a win is an upset
    assert "Top score" in [k for k, _ in C.week_coins(["L"], top=True)]         # the top score can lose


def test_earned_adds_up_the_weeks_with_the_top_score_and_upsets():
    results = {1: {1: ("W", 1100.0), 2: ("L", 1000.0), 3: ("L", 900.0), 4: ("W", 950.0)},
               2: {1: ("W", 800.0), 2: ("L", 700.0), 3: ("L", 1200.0), 4: ("W", 1250.0)},
               3: {}}
    out = C.earned(results, {(1, 4): 0.30, (2, 4): 0.50, (2, 1): 0.44})
    assert out["1"]["weeks"] == [[1, 125, [["Win", 80], ["Played", 20], ["Top score", 25]]],
                                 [2, 150, [["Win", 80], ["Played", 20], ["Hot hand · 2 straight", 25],
                                           ["Upset", 25]]]]
    assert out["4"]["weeks"][0] == [1, 125, [["Win", 80], ["Played", 20], ["Upset", 25]]]
    assert out["4"]["weeks"][1][1] == 150                       # 50% isn't an upset; the week's top score is
    assert out["3"]["weeks"][1] == [2, 10, [["Under a cloud", 10]]]
    assert {t: r["total"] for t, r in out.items()} == {"1": 275, "2": 30, "3": 30, "4": 275}


def test_a_week_of_zeros_has_no_top_score():
    out = C.earned({1: {1: ("T", 0.0), 2: ("T", 0.0)}})
    assert out["1"]["weeks"][0][2] == [["Tie", 40], ["Played", 20]]


def test_results_of_reads_finished_weeks_and_settles_undecided_by_points():
    start = date(2026, 10, 26)
    st = make_state([make_player(1, 1, "AAA", ["PG"], 30), make_player(2, 2, "AAA", ["PG"], 30)],
                    {start + timedelta(i): {"AAA"} for i in range(14)}, n_weeks=2)
    st.today = date(2026, 11, 3)
    st.league.matchups = [
        {"week": 1, "home": 1, "away": 2, "home_total": 980.5, "away_total": 1010.0, "winner": "UNDECIDED"},
        {"week": 1, "home": 3, "away": None, "home_total": 0.0, "away_total": 0.0, "winner": "UNDECIDED"},
        {"week": 2, "home": 1, "away": 2, "home_total": 300.0, "away_total": 200.0, "winner": "UNDECIDED"},
    ]
    assert C.results_of(st) == {1: {1: ("L", 980.5), 2: ("W", 1010.0)}}


# ------------------------------------------------------------------------------------------ the shop
def test_the_catalog_is_sound():
    cat = shop.catalog()
    json.dumps(cat)
    cats = {k for k, _ in cat["cats"]}
    ids = [it["id"] for it in cat["items"]]
    assert len(ids) == len(set(ids))
    slots = {"kit", "shoes", "hair", "dye", "skin", "face", "hat", "back", "pet", "band", "chain", "wrist", "aura"}
    hexa = re.compile(r"^#[0-9a-f]{6}$")
    for it in cat["items"]:
        id_, slot, price, value = it["id"], it["slot"], it["price"], it["value"]
        assert id_.split(".")[0] in (it["cat"], slot) and it["cat"] in cats and slot in slots, id_
        assert isinstance(price, int) and it["name"], id_
        assert price == 0 if it.get("reward") or it.get("ach") else 0 < price <= 4000, id_
        if slot == "kit":
            assert len(value) in (3, 4) and all(hexa.match(c) for c in value[:3]), id_
        elif slot == "shoes":
            assert len(value) in (2, 3) and all(hexa.match(c) for c in value[:2]), id_
        elif slot == "hair":
            assert value in sprites.HAIR, id_
        elif slot == "skin":                                          # a skin and its shade
            assert len(value) == 2 and all(hexa.match(c) for c in value), id_
        elif slot in ("dye", "band", "chain", "wrist"):
            assert hexa.match(value), id_
    assert {it["cat"] for it in cat["items"]} == cats                 # no empty shelf
    assert all(n > 0 for _, n in cat["rules"]) and cat["rules"][0] == ["Play the week", C.PLAYED]


def test_special_jerseys_have_their_effects_in_the_css():
    css = shop.css()
    for it in shop.catalog()["items"]:
        if it["slot"] == "kit" and len(it["value"]) == 4:
            assert it["value"][3] in ("chrome", "lava", "arcade"), it["id"]
        if it["slot"] == "shoes" and len(it["value"]) == 3:
            assert it["value"][2] == "neon", it["id"]
    assert ".tc-l4" in css and ".tc-l5" in css and ".tc-l6" in css and "@keyframes m-coin" in css
    assert "<" not in css


def test_gear_cells_sit_on_the_player():
    for cells in (shop.BAND, shop.CHAIN, shop.WRIST):
        for row, col in cells:
            assert 0 <= row < sprites.H and 0 <= col < sprites.W
    assert len(shop.COIN) == 4 and all(len(f) == 8 and all(len(r) == 8 for r in f) for f in shop.COIN)
