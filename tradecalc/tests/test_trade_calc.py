"""The phone app's trade calculator: its numbers (tradedata.py) and its math (mobile/trade.js), which has to give the
same answers as the season model's own (trade/evaluate.py, matchup.py, lineup.py)."""
import json
import random
import shutil
import subprocess
from collections import defaultdict
from datetime import timedelta

import numpy as np
import pytest

from tradecalc import mobile as M
from tradecalc import tradedata as TD
from tradecalc.model.availability import Availability
from tradecalc.schedule.calendar import Week
from tradecalc.tests.conftest import make_player, make_state
from tradecalc.trade.evaluate import Trade, apply_trade, evaluate
from tradecalc.trade.lineup import next_drops, simulate_week
from tradecalc.trade.matchup import p_win

NODE = shutil.which("node")
needs_node = pytest.mark.skipif(NODE is None, reason="node is not installed")
POSITIONS = [("PG",), ("PG", "SG"), ("SG",), ("SG", "SF"), ("SF",), ("SF", "PF"), ("PF",), ("PF", "C"), ("C",)]
WEEKS, TEAMS, INTO = 5, 6, 3                     # the model's today is a Thursday: three days of week 1 are in the books


def league(seed: int, **cfg):
    """Six teams with 13 players and one in injured reserve, 30 free agents, five weeks; a sixth of them hurt, for a
    few games, until about some day, or for the season."""
    rng, pros = random.Random(seed), [f"T{i}" for i in range(12)]
    first = make_state([make_player(1, 1, "T0", ("PG",), 20)], {}).today
    today = first + timedelta(INTO)
    games = {first + timedelta(d): {t for t in pros if rng.random() < 0.5} for d in range(INTO, 7 * WEEKS)}
    players, ir = [], {}
    for pid in range(1, TEAMS * 14 + 31):
        team = (pid - 1) // 14 + 1 if pid <= TEAMS * 14 else 0
        mu = round(rng.uniform(12, 48) if team else rng.uniform(8, 24), 2)
        p = make_player(pid, team, rng.choice(pros), rng.choice(POSITIONS), mu, round(rng.uniform(0.35, 0.55) * mu, 2), round(rng.uniform(0.6, 0.97), 3))
        p.n = rng.randint(0, 30)
        reserve = team and (pid - 1) % 14 == 13
        if reserve or rng.random() < 0.15:
            p.injury_status = "OUT"
            kind = rng.choice(["games", "window", "window", "season"])
            back = today + timedelta(rng.randint(1, 20))
            p.avail = {"games": Availability(p.avail.base, out_games=rng.randint(1, 9)),
                       "window": Availability(p.avail.base, back_from=back, back_by=back + timedelta(rng.randint(0, 9)), rtp=round(rng.uniform(0.8, 1), 3)),
                       "season": Availability(p.avail.base, out_for_season=True)}[kind]
            if reserve:
                ir[team] = {pid}
        if rng.random() < 0.7:                   # a projection for each game
            p.mu_by_date = {d: round(mu * rng.uniform(0.85, 1.15), 1) for d in games}
        players.append(p)
    order = [[(1, 2), (3, 4), (5, 6)], [(1, 3), (2, 5), (4, 6)], [(1, 4), (2, 6), (3, 5)], [(1, 5), (2, 4), (3, 6)], [(1, 6), (2, 3), (4, 5)]]
    opponents = defaultdict(dict)
    for w, pairs in enumerate(order, 1):
        for a, b in pairs:
            opponents[a][w], opponents[b][w] = b, a
    st = make_state(players, games, WEEKS, opponents, cfg)
    st.today, st.ir = today, ir
    st.league.matchups = [{"week": 1, "home": a, "away": b, "home_points": {d + 1: round(rng.uniform(80, 200), 1) for d in range(INTO)},
                           "away_points": {d + 1: round(rng.uniform(80, 200), 1) for d in range(INTO)}} for a, b in order[0]]
    for p in players:
        p.ros_value = round(sum(st.a_for(p, d) * p.mu_on(d) for d in st.team_game_index[p.pro_team]), 1)
    return st


def ask(state, trades, body: str = "", data: dict | None = None):
    """What the phone makes of the trades (each {a, b, give, get, from}), or what `body` returns: the file as C, its
    model as m, `go(trade)` for its answer and trade.js itself as W."""
    code = ("const W = require(process.argv[1]), D = JSON.parse(require('fs').readFileSync(0, 'utf8')), C = D.file, m = W.model(C);\n"
            "const full = (t) => ({ weeks: D.weeks, opp: (n, team) => (D.opp[team] || {})[n] || null, ...t }), go = (t) => m.weigh(full(t));\n"
            "const out = (() => {" + (body or "return D.trades.map((t) => { const r = go(t), [after] = m.swap(m.rostersNow(t.rosters || {}), t.a, t.b, t.give, t.get);"
                                       " return { ...r, last: [t.a, t.b].map((x) => m.nextDrops(after[x].ids)) }; });") + "})();\n"
            "process.stdout.write(JSON.stringify(out));")
    q = {"file": TD.trade_data(state) if data is None else data, "trades": trades, "opp": state.cal.opponents,
         "weeks": [{"number": w.number, "start": w.start.isoformat(), "end": w.end.isoformat()} for w in state.cal.weeks]}
    r = subprocess.run([NODE, "-e", code, str(M.SRC / "trade.js")], input=json.dumps(q), capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def some_trades(state, n: int, seed: int) -> list[dict]:
    rng, out = random.Random(seed), []
    for _ in range(n):
        a, b = rng.sample(sorted(state.rosters), 2)
        out.append({"a": a, "b": b, "give": rng.sample(state.rosters[a], rng.randint(1, 4)), "get": rng.sample(state.rosters[b], rng.randint(1, 4)),
                    "from": state.today.isoformat()})
    return out


# ------------------------------------------------------------------------------------------ the same answers as the model's
@needs_node
@pytest.mark.parametrize("seed", range(6))
def test_the_phone_and_the_model_agree_on_every_trade(seed, monkeypatch):
    monkeypatch.setattr(TD, "A_SCALE", 10 ** 12)                    # (the numbers in full: rounding has its own test)
    monkeypatch.setattr(TD, "M_SCALE", 10 ** 10)
    st = league(seed)
    trades = some_trades(st, 25, seed)
    for t, r in zip(trades, ask(st, trades)):
        deal = Trade(t["a"], t["b"], tuple(t["give"]), tuple(t["get"]))
        want, (after, _) = evaluate(deal, st), apply_trade(deal, st.rosters, st)
        for side, w, got, last in ((t["a"], want.you, r["a"], r["last"][0]), (t["b"], want.partner, r["b"], r["last"][1])):
            assert [x["n"] for x in got["weeks"]] == [x["week"] for x in w.weeks_before]
            assert [x["opp"] for x in got["weeks"]] == [x["opp"] for x in w.weeks_before]
            assert [x["p0"] for x in got["weeks"]] == pytest.approx([x["p"] for x in w.weeks_before], abs=1e-6)
            assert [x["p1"] for x in got["weeks"]] == pytest.approx([x["p"] for x in w.weeks_after], abs=1e-6)
            assert got["wins"] == pytest.approx([w.wins_before, w.wins_after], abs=1e-5)
            assert got["pts"][1] - got["pts"][0] == pytest.approx(w.pts_after - w.pts_before, abs=1e-4)      # (without the points already scored)
            assert (sorted(got["drop"]), got["add"]) == (sorted(w.dropped), w.added)
            who, day = next_drops(after[side], st)
            assert last["who"] == who and last["day"] == (None if day is None else (day - st.today).days)


@needs_node
def test_the_rounded_numbers_in_the_file_are_close_enough():
    st = league(11)
    trades = some_trades(st, 40, 11)
    for t, r in zip(trades, ask(st, trades)):
        want = evaluate(Trade(t["a"], t["b"], tuple(t["give"]), tuple(t["get"])), st)
        assert [x["p1"] for x in r["a"]["weeks"]] == pytest.approx([x["p"] for x in want.you.weeks_after], abs=0.004)
        assert r["a"]["wins"][1] - r["a"]["wins"][0] == pytest.approx(want.you.wins_after - want.you.wins_before, abs=0.01)


@needs_node
def test_a_players_points_add_up_to_the_teams():
    st = league(2)
    for r in ask(st, some_trades(st, 20, 2)):
        for side in (r["a"], r["b"]):
            for i in (0, 1):
                assert sum(v[i] for v in side["by"].values()) == pytest.approx(side["pts"][i])


# ------------------------------------------------------------------------------------------ a trade that comes through later
def split(state, old, new, week, day):
    """A week with one roster before `day` and another from then on, out of the model's own pieces."""
    pts, plays, free, var = defaultdict(float), defaultdict(float), defaultdict(float), 0.0
    for ids, w in ((old, Week(week.number, week.start, day - timedelta(1))), (new, Week(week.number, day, week.end))):
        res = simulate_week(sorted(ids), w, state, from_day=max(w.start, state.today))
        for i, pid in enumerate(res.ids):
            pts[pid] += float(res.q_day[i] @ res.mu_day[i])
            plays[pid] += float(res.sum_a[i])
            free[pid] += float(res.sum_free[i])
        var += float(res.var_mu)
    m, ps = state.cfg["model"], [state.players[i] for i in sorted({*old, *new})]
    bench = sorted((p.mu for p in ps), reverse=True)[sum(state.cfg["roster"]["slots"].values())]
    for p in ps:
        g, a = free[p.espn_id], plays[p.espn_id] / free[p.espn_id] if free[p.espn_id] else 0.0
        var += p.sigma ** 2 * plays[p.espn_id] + m["proj_uncertainty"] ** 2 * pts[p.espn_id] ** 2 * m["k"] / (m["k"] + p.n)
        var += m["absence_cluster"] * max(p.mu - bench, 0) ** 2 * g * max(g - 1, 0) * a * (1 - a)
    return sum(pts.values()), var


@needs_node
def test_a_trade_counts_from_the_day_it_comes_through(monkeypatch):
    monkeypatch.setattr(TD, "A_SCALE", 10 ** 12)
    monkeypatch.setattr(TD, "M_SCALE", 10 ** 10)
    st = league(4)
    a, b = 1, 2                                                      # (they play each other this week)
    t = {"a": a, "b": b, "give": st.rosters[a][:1], "get": st.rosters[b][3:5]}
    deal = Trade(a, b, tuple(t["give"]), tuple(t["get"]))
    after, _ = apply_trade(deal, st.rosters, st)
    whole = evaluate(deal, st)
    first, second = st.cal.weeks[:2]
    days = [st.today + timedelta(1), second.start, second.start + timedelta(3), st.cal.weeks[-1].end + timedelta(1)]
    mid, monday, thursday, never = ask(st, [{**t, "from": d.isoformat()} for d in days])

    # Friday of this week: Thursday was played with the old rosters, and the points already scored stay
    (m1, v1), (m2, v2) = (split(st, st.rosters[x], after[x], first, days[0]) for x in (a, b))
    m1, m2 = (m + float(st.banked(x, first)[0]) for m, x in ((m1, a), (m2, b)))
    assert mid["a"]["weeks"][0]["p1"] == pytest.approx(p_win(m1, v1, m2, v2, st.cfg["model"]["matchup_shrink"]), abs=1e-6)
    assert [x["p1"] for x in mid["a"]["weeks"][1:]] == pytest.approx([x["p"] for x in whole.you.weeks_after[1:]], abs=1e-6)

    # next Monday: this week is out of the table, the others are the full trade
    assert [x["n"] for x in monday["a"]["weeks"]] == [2, 3, 4, 5]
    assert [x["p1"] for x in monday["a"]["weeks"]] == pytest.approx([x["p"] for x in whole.you.weeks_after[1:]], abs=1e-6)

    # the middle of a week the other side of the trade isn't in: only the trading team's roster changes
    opp = st.cal.opponents[a][2]
    (m1, v1), (m2, v2) = split(st, st.rosters[a], after[a], second, days[2]), split(st, st.rosters[opp], st.rosters[opp], second, days[2])
    assert opp != b and thursday["a"]["weeks"][0]["p1"] == pytest.approx(p_win(m1, v1, m2, v2, st.cfg["model"]["matchup_shrink"]), abs=1e-6)
    assert thursday["a"]["weeks"][0]["p0"] == pytest.approx(whole.you.weeks_before[1]["p"], abs=1e-6)
    assert never["a"]["weeks"] == [] and never["a"]["wins"] == [0, 0]


# ------------------------------------------------------------------------------------------ rosters fresher than the file
@needs_node
def test_live_rosters_replace_the_mornings():
    """Someone picked up since the morning counts for the new team, and an open spot goes to the best free agent."""
    st = league(5)
    best, second = sorted(st.free_agents(), key=lambda p: -p.ros_value)[:2]
    mine = st.rosters[1]
    cut = min((i for i in mine if i not in st.ir[1]), key=lambda i: st.players[i].ros_value)
    keep = [i for i in mine if i != cut]
    live = {"1": {"ids": [*keep, best.espn_id], "ir": sorted(st.ir[1])}}
    got = ask(st, [], "return [{}, D.trades[0], D.trades[1]].map((r) => m.rostersNow(r)[1].ids);".replace("D.trades[0]", json.dumps(live)).replace(
        "D.trades[1]", json.dumps({"1": {"ids": keep, "ir": sorted(st.ir[1])}, "2": {"ids": [*st.rosters[2][:-1], best.espn_id], "ir": []}})))
    assert sorted(got[0]) == sorted(mine)
    assert sorted(got[1]) == sorted([*keep, best.espn_id])
    assert sorted(got[2]) == sorted([*keep, second.espn_id])         # the best one is team 2's now


@needs_node
def test_someone_the_file_does_not_know_counts_at_the_season_average():
    st = league(6)
    newcomer = {"id": 9001, "name": "New Guy", "nba": "T3", "pos": "PG/SG", "hurt": "", "avg": {"season": 30.0, "proj": None}, "gp": {"season": 20}}
    hurt = {**newcomer, "id": 9002, "name": "Hurt Guy", "hurt": "OUT"}
    got = ask(st, [], f"""for (const p of [{json.dumps(newcomer)}, {json.dumps(hurt)}]) m.meet(p);
        const p = m.get(9001), q = m.get(9002), ids = C.teams["1"].ids.slice(0, 13), w = D.weeks[1], known = C.teams["1"].ids[0];
        m.meet({{ ...{json.dumps(newcomer)}, id: known, name: "Someone else" }});
        return {{ guess: p.guess, games: [...p.games.entries()], out: q.out, worth: q.ros, name: m.get(known).name,
                 more: m.week([{{ ids: [...ids.slice(1), 9001], from: -Infinity, to: Infinity }}], w).pts.get !== undefined }};""")
    assert got["guess"] is True and got["out"] == {"season": 1} and got["worth"] == 0 and got["more"]
    assert [d for d, _ in got["games"]] == [(d - st.today).days for d in st.team_game_index["T3"]]
    assert all(x == [0.8, 30.0] for _, x in got["games"])
    assert got["name"] == "P1"                                       # (the file's own numbers stay)


# ------------------------------------------------------------------------------------------ in words
def plain(n_weeks: int = 2):
    """Two even teams of 13 whose players all play every other day: anyone's points a week are easy to work out. The
    first three of each are the stars; numbers fall from there."""
    first = make_state([make_player(1, 1, "T0", ("PG",), 20)], {}).today
    games = {first + timedelta(d): {"AA"} for d in range(0, 7 * n_weeks, 2)}
    any_ = ("PG", "SG", "SF", "PF", "C")
    players = [make_player(t * 100 + i, t, "AA", any_, 40.0 - i, 10.0) for t in (1, 2) for i in range(13)] + [make_player(900, 0, "AA", any_, 15.0, 5.0)]
    for p in players:
        p.name, p.n = f"Player {chr(65 + p.espn_id % 100)}{'ab'[p.on_team_id - 1] if p.on_team_id else 'z'}", 20
    st = make_state(players, games, n_weeks, {1: {w: 2 for w in range(1, n_weeks + 1)}, 2: {w: 1 for w in range(1, n_weeks + 1)}})
    for p in players:
        p.ros_value = p.mu * len(games)
    return st


def words(state, t: dict, **o) -> tuple[list, list[list[str]]]:
    """(the verdict, the lines under Why) for a trade."""
    t = {"from": state.today.isoformat(), **t}
    o = {"yours": True, "them": "Hoop Dreams", "offered": False, **o}
    return ask(state, [t], f"const t = D.trades[0], r = go(t); return [W.verdict(r.a), W.why(m, r, t, {json.dumps(o)})];")


@needs_node
def test_why_a_swap_of_two_players_is_good():
    st = plain()
    verdict, lines = words(st, {"a": 1, "b": 2, "give": [105], "get": [200]})          # a 35-point player for a 40-point one
    assert verdict == ["up", "A small gain"]
    assert lines == [["up", "Ab (40.0 a game, about 7 more games) would bring about 140 points a week to your lineup. "
                            "You'd give up about 123 from Fa (35.0 a game, about 7 more games)."],
                     ["them", "It costs Hoop Dreams about 0.2 wins, so they may say no."]]
    verdict, lines = words(st, {"a": 1, "b": 2, "give": [100], "get": [205]}, yours=False)           # someone else's idea
    assert verdict == ["down", "A small loss"]
    assert lines == [["down", "Fb (35.0 a game, about 7 more games) would bring about 123 points a week to their lineup. "
                              "They'd give up about 140 from Aa (40.0 a game, about 7 more games)."],
                     ["them", "It helps Hoop Dreams, by about 0.2 wins, so they have a reason to say yes."]]
    verdict, lines = words(st, {"a": 1, "b": 2, "give": [103], "get": [203]})
    assert verdict == ["even", "About even"] and lines[-1] == ["them", "It's about even for Hoop Dreams, so they could go either way."]


@needs_node
def test_why_names_who_has_to_go_and_who_comes_in():
    st = plain()
    _, lines = words(st, {"a": 1, "b": 2, "give": [100], "get": [201, 202]})           # two for one: someone has to go
    assert lines[1] == ["down", "You'd have to drop Ma. That, and fewer starts for the rest of the team, costs about 109 points a week."]
    st.players[212].ros_value = 50.0
    _, lines = words(st, {"a": 1, "b": 2, "give": [100], "get": [201, 212]})           # the second one wouldn't make the team
    assert lines[1] == ["down", "You'd have to drop Mb, so you'd only keep Bb from this trade."]
    st = plain()
    st.players[900].mu, st.players[900].ros_value = 36.0, 252.0
    _, lines = words(st, {"a": 1, "b": 2, "give": [100, 101], "get": [200]})           # one for two: a spot opens up
    assert lines[1] == ["up", "This counts on adding Player Az to the open spot, about 126 points a week."]


@needs_node
def test_why_says_when_an_injured_player_is_due_back():
    st = plain(4)
    p = st.players[200]
    p.injury_status, p.avail = "OUT", Availability(1.0, back_from=st.today + timedelta(12), back_by=st.today + timedelta(16))
    _, lines = words(st, {"a": 1, "b": 2, "give": [102], "get": [200]})                # straight into injured reserve
    assert lines[0][1].startswith("Ab (40.0 a game, about 7 more games), who's out until about Nov 9, would bring about 68 points a week")
    assert lines[1][1].startswith("This counts on adding Player Az to the open spot until Ab is back (about Nov 9).") and "drop" not in lines[1][1]
    st.players[901] = make_player(901, 0, "AA", ("C",), 14.0, 5.0)
    st.players[901].name, st.players[901].ros_value = "Player Oz", 14.0 * 14
    _, lines = words(st, {"a": 1, "b": 2, "give": [102, 103], "get": [200]})           # two spots to fill, one of them only until then
    assert lines[1][1].startswith("This counts on adding Player Az and Player Oz to the open spots. You'd have to drop Oz once Ab is back (about Nov 9).")
    _, lines = words(st, {"a": 2, "b": 1, "give": [200], "get": [102]})
    assert lines[0][1].endswith("You'd give up about 68 from Ab (40.0 a game, about 7 more games), who's out until about Nov 9.")
    p.avail = Availability(1.0, out_for_season=True)
    _, lines = words(st, {"a": 1, "b": 2, "give": [102], "get": [200, 201]})
    assert lines[0][1].startswith("Ab (out for the season) and Bb would bring about")


@needs_node
def test_an_offer_already_made_needs_no_guess_about_the_other_side():
    st = plain()
    _, lines = words(st, {"a": 1, "b": 2, "give": [100], "get": [205]}, offered=True)
    assert lines[-1] == ["them", "It helps Hoop Dreams, by about 0.2 wins."]


@needs_node
def test_verdicts_go_by_the_wins_at_stake():
    st = plain()
    got = ask(st, [], "return [0.8, 0.31, 0.2, 0.05, -0.05, -0.2, -0.31, -1].map((d) => W.verdict({ wins: [5, 5 + d] }));")
    assert [v[1] for v in got] == ["Good trade", "Good trade", "A small gain", "About even", "About even", "A small loss", "Bad trade", "Bad trade"]
    assert [v[0] for v in got] == ["up", "up", "up", "even", "even", "down", "down", "down"]
    assert ask(st, [], "return W.wins({ wins: [8.249, 9.851] });") == pytest.approx(9.9 - 8.2)      # the difference between the two as shown


@needs_node
def test_last_names():
    got = ask(plain(), [], "return ['Jimmy Butler III', 'Mikel Brown Jr.', 'Tristan da Silva', 'Nene', 'Shai Gilgeous-Alexander', 'Karl-Anthony Towns'].map(W.last);")
    assert got == ["Butler", "Brown", "da Silva", "Nene", "Gilgeous-Alexander", "Towns"]


# ------------------------------------------------------------------------------------------ the file
def test_the_file_covers_every_roster_and_the_best_free_agents(tmp_path):
    st = league(3)
    d = TD.trade_data(st, "2026-10-29T09:00", n_free=10)
    assert d["today"] == "2026-10-29" and d["as_of"] == "2026-10-29T09:00" and d["active"] == 13 and d["ir"] == 1
    assert {int(i) for t in d["teams"].values() for i in t["ids"]} == {i for r in st.rosters.values() for i in r}
    free = [int(i) for i in d["players"] if st.players[int(i)].on_team_id == 0]
    assert sorted(free) == sorted(p.espn_id for p in sorted((p for p in st.free_agents() if p.ros_value > 0), key=lambda p: -p.ros_value)[:10])
    assert d["bank"]["1"] == pytest.approx(st.banked(1, st.cal.weeks[0])[0], abs=0.05) and d["bank"]["1"] > 200
    for i, p in d["players"].items():
        q = st.players[int(i)]
        days = d["days"][p["t"]]
        assert len(p["a"]) == len(p["m"]) == len(days) and days == sorted(days) and min(days) >= 0
        assert p["a"][-1] / d["scale"]["a"] == pytest.approx(st.a_for(q, st.today + timedelta(days[-1])), abs=6e-4)
        assert ("out" in p) == (q.injury_status == "OUT")
    path = TD.save(d, tmp_path / "x" / "trade.json")
    assert json.loads(path.read_text(encoding="utf-8")) == json.loads(json.dumps(d))
    assert TD.save(None, path) is None and not path.exists()


def test_no_file_for_a_league_the_phone_cannot_work_out():
    for cfg in ({"lineup.lock": "weekly"}, {"lineup.fill_in": None}, {"lineup.weekly_games_cap": 40}):
        assert TD.trade_data(league(1, **cfg)) is None


@needs_node
def test_a_file_from_another_version_is_refused():
    st = league(1)
    old = {**TD.trade_data(st), "version": 99}
    r = subprocess.run([NODE, "-e", "require(process.argv[1]).model(JSON.parse(require('fs').readFileSync(0, 'utf8')))", str(M.SRC / "trade.js")],
                       input=json.dumps(old), capture_output=True, text=True)
    assert r.returncode != 0 and "another version" in r.stderr


def test_the_numbers_are_the_models_own_settings():
    st = league(1)
    m, cfg = TD.trade_data(st)["model"], st.cfg
    assert (m["k"], m["tau"], m["rho"], m["shrink"], m["psi"]) == (cfg["model"]["k"], cfg["model"]["proj_uncertainty"], cfg["model"]["absence_cluster"],
                                                                 cfg["model"]["matchup_shrink"], cfg["lineup"]["fill_in"])
    assert np.isclose(sum(n for _, n, _ in TD.trade_data(st)["slots"]), 10)
