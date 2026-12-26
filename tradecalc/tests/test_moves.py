"""Rosters, waivers, pickups and trades in the phone app (mobile/moves.js), run under Node on answers shaped like ESPN's."""
import json
import shutil
import subprocess

import pytest

from tradecalc import mobile as M

MOVES_JS = M.SRC / "moves.js"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="node is not installed")

SEASON = 2027
WEEK = {"number": 10, "start": "2026-12-21", "end": "2026-12-27"}
FIRST = "2026-10-20"                                        # opening night: scoring period 1, so Dec 21 is 63
HOUR = 3600_000
NOW = 1797868800000                                         # Dec 21, 2026, 11:00 AM Eastern
SLOTS = {"PG": 0, "SG": 1, "SF": 2, "PF": 3, "C": 4, "BE": 12, "IR": 13}
ELIGIBLE = {"PG": [0, 5, 11, 12, 13], "SG": [1, 5, 11, 12, 13], "SF": [2, 6, 11, 12, 13], "PF": [3, 6, 11, 12, 13], "C": [4, 11, 12, 13]}
POS = {"PG": 1, "SG": 2, "SF": 3, "PF": 4, "C": 5}


def js(body: str, data: dict | None = None):
    """Run a snippet with moves.js as T, plays.js as P and `data` as D; what it returns comes back."""
    code = ("const T = require(process.argv[1]), P = require(process.argv[2]);\n"
            "const D = JSON.parse(require('fs').readFileSync(0, 'utf8'));\n"
            "const out = (() => {" + body + "})();\nprocess.stdout.write(JSON.stringify(out === undefined ? null : out));")
    r = subprocess.run([NODE, "-e", code, str(MOVES_JS), str(M.SRC / "plays.js")], input=json.dumps(data or {}), capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def stat(prefix: str, avg: float, games: int, season: int = SEASON) -> dict:
    return {"id": f"{prefix}{season}", "appliedAverage": avg, "appliedTotal": avg * games, "statSplitTypeId": 0, "statSourceId": 0,
            "scoringPeriodId": 0, "stats": {"42": games} if games else {}}


def espn_player(pid: int, name: str, pos: str = "SF", avg: float = 20.0, *, games: int = 25, pro: int = 24, hurt: str = "ACTIVE",
                elig: list[int] | None = None, droppable: bool = True) -> dict:
    stats = [stat("00", avg, games), stat("01", avg + 2, min(games, 3)), stat("02", avg + 1, min(games, 7)), stat("03", avg, min(games, 14))]
    return {"id": pid, "fullName": name, "proTeamId": pro, "defaultPositionId": POS[pos], "eligibleSlots": elig or ELIGIBLE[pos], "injuryStatus": hurt,
            "droppable": droppable, "ownership": {"percentOwned": 40.5, "percentChange": -1.25}, "stats": stats}


def rostered(player: dict, slot: str | int, team: int = 1, **locks) -> dict:
    return {"lineupSlotId": SLOTS.get(slot, slot), "playerId": player["id"],
            "playerPoolEntry": {"id": player["id"], "onTeamId": team, "status": "ONTEAM", "player": player, **locks}}


def light(**over) -> dict:
    """The league's rules and state, as mSettings + mTeam + mStatus + mPendingTransactions answer."""
    d = {"scoringPeriodId": 63,
         "settings": {"acquisitionSettings": {"acquisitionLimit": -1, "acquisitionType": "WAIVERS_TRADITIONAL", "isUsingAcquisitionBudget": False,
                                              "matchupAcquisitionLimit": 1.0, "matchupLimitPerScoringPeriod": True, "waiverHours": 24},
                      "rosterSettings": {"lineupSlotCounts": {"0": 1, "1": 1, "2": 1, "3": 1, "4": 1, "5": 1, "6": 1, "7": 0, "11": 3, "12": 3, "13": 1},
                                         "positionLimits": {"1": -1, "5": 4}},
                      "tradeSettings": {"revisionHours": 24, "vetoVotesRequired": 4, "deadlineDate": 1803056400000}},
         "status": {"currentMatchupPeriod": 10, "latestScoringPeriod": 63, "transactionScoringPeriod": 63},
         "teams": [{"id": 1, "waiverRank": 3, "transactionCounter": {"acquisitions": 56, "matchupAcquisitionTotals": {"9": 6, "10": 2}},
                    "tradeBlock": {"players": {"5": "ON_THE_BLOCK", "6": "UNTOUCHABLE", "7": "NORMAL"}}},
                   {"id": 2, "waiverRank": 1, "transactionCounter": {"acquisitions": 9, "matchupAcquisitionTotals": {"10": 7}}},
                   {"id": 3, "waiverRank": 2}],
         "pendingTransactions": []}
    d.update(over)
    return d


def roster(n_bench: int = 3, ir: bool = True) -> list[dict]:
    """A full team: ten starters, a bench, someone on injured reserve."""
    spots = [("PG", 30, 0), ("SG", 28, 1), ("SF", 26, 2), ("PF", 24, 3), ("C", 22, 4), ("PG", 20, 5), ("SF", 18, 6), ("SG", 16, 11), ("PF", 14, 11), ("C", 12, 11)]
    out = [rostered(espn_player(100 + i, f"Starter {i}", p, a), slot) for i, (p, a, slot) in enumerate(spots)]
    out += [rostered(espn_player(200 + i, f"Bench {i}", "SF", 10 - i), "BE") for i in range(n_bench)]
    if ir:
        out.append(rostered(espn_player(300, "Hurt Star", "SG", 40, hurt="OUT"), "IR"))
    return out


# ------------------------------------------------------------------------------------------ reading ESPN
def test_the_leagues_rules_and_standing_are_read():
    r = js("return T.parseRules(D)", light())
    assert (r["sp"], r["week"], r["moves"]) == (63, 10, 63)
    assert r["roster"] == 13 and r["ir"] == 1 and "7" not in r["slots"]
    assert r["max"] == {"5": 4}                             # at most four centers; -1 is no limit
    assert r["pickups"] == {"n": 1, "daily": True} and r["season"] is None and r["waivers"] and not r["bid"]
    assert r["trade"] == {"hours": 24, "votes": 4, "deadline": 1803056400000}
    assert r["teams"]["1"]["rank"] == 3 and r["teams"]["1"]["block"] == {"5": "block", "6": "keep"}


def test_a_trade_under_review_is_found_whole():
    items = [{"type": "TRADE", "playerId": 11, "fromTeamId": 4, "toTeamId": 6}, {"type": "TRADE", "playerId": 22, "fromTeamId": 6, "toTeamId": 4},
             {"type": "TRADE", "playerId": 33, "fromTeamId": 4, "toTeamId": 6}, {"type": "DROP", "playerId": 44, "fromTeamId": 6, "toTeamId": 0}]
    raw = light(pendingTransactions=[
        {"id": "x-1", "type": "TRADE_ACCEPT", "items": items, "acceptedDate": NOW, "processDate": NOW + 24 * HOUR},
        {"id": "x-2", "type": "TRADE_ACCEPT", "items": items, "acceptedDate": NOW},
        {"id": "x-3", "type": "WAIVER", "items": [{"type": "ADD", "playerId": 9, "fromTeamId": 0, "toTeamId": 3}]},
        {"id": "x-4", "type": "TRADE_ACCEPT"}])
    p = js("return T.parseRules(D).pending", raw)
    assert [x["id"] for x in p] == ["x-1", "x-2"]
    assert p[0]["teams"] == [4, 6] and p[0]["got"] == {"4": [22], "6": [11, 33]}
    assert p[0]["until"] == NOW + 24 * HOUR and p[1]["until"] == NOW + 24 * HOUR      # no process date: the review's hours


def test_players_keep_their_averages_positions_and_locks():
    pool = {"players": [
        {"id": 1, "status": "FREEAGENT", "onTeamId": 0, "rosterLocked": True, "player": espn_player(1, "Free Guy", "PG", 21.5, elig=[0, 1, 5, 11, 12, 13])},
        {"id": 2, "status": "WAIVERS", "onTeamId": 0, "waiverProcessDate": NOW + HOUR, "player": espn_player(2, "Waived Guy", hurt="DAY_TO_DAY")},
        {"id": 3, "status": "ONTEAM", "onTeamId": 4, "player": espn_player(3, "Taken Guy", hurt="OUT", droppable=False)},
        {"id": 4, "status": "FREEAGENT", "player": espn_player(4, "Never Played", avg=0, games=0, pro=0)}]}
    a, b, c, d = js(f"return T.parsePlayers(D, {SEASON})", pool)
    assert (a["status"], a["pos"], a["nba"], a["locked"], a["own"]) == ("free", "PG/SG", "SA", True, 40.5)
    assert a["avg"]["season"] == 21.5 and a["avg"]["d7"] == 23.5 and a["gp"]["season"] == 25 and a["trend"] == -1.25
    assert (b["status"], b["clears"], b["hurt"]) == ("waivers", NOW + HOUR, "DTD")
    assert (c["status"], c["team"], c["keep"], c["hurt"]) == ("team", 4, True, "OUT")
    assert d["avg"]["season"] is None and d["nba"] == "FA"   # ESPN says 0 for someone who hasn't played: not known


def test_rosters_come_with_slots_and_teams_without_one_are_left_out():
    t = js(f"return T.parseTeams(D, {SEASON})", {"teams": [{"id": 1, "roster": {"entries": roster()}}, {"id": 2}]})
    assert list(t) == ["1"] and len(t["1"]) == 14
    assert [p["slot"] for p in t["1"]][-2:] == [12, 13] and t["1"][0]["name"] == "Starter 0"


def test_a_players_last_games_newest_first():
    def game(sp, pts, minutes, played=True):
        return {"id": f"05{sp}", "scoringPeriodId": sp, "statSplitTypeId": 5, "statSourceId": 0, "appliedTotal": pts,
                "stats": {"40": minutes, "42": 1} if played else {}}
    p = espn_player(1, "A")
    p["stats"] += [game(60, 21.5, 33.4), game(62, 0, 0, False), game(61, 44, 38),
                   {**game(63, 25, 30), "statSourceId": 1}]          # ESPN's own projection for a day isn't a game he played
    g = js("return T.parseGames(D)", {"players": [{"id": 1, "player": p}]})
    assert g == [{"sp": 62, "pts": 0, "min": 0, "played": False}, {"sp": 61, "pts": 44, "min": 38, "played": True}, {"sp": 60, "pts": 21.5, "min": 33, "played": True}]
    assert js("return T.parseGames(D)", {"players": []}) == []


def test_what_the_league_did_on_a_day():
    def tx(kind, status, items, at=NOW, **over):
        return {"type": kind, "status": status, "teamId": 7, "processDate": at, "proposedDate": at - HOUR, "items": items, **over}
    add, drop = {"type": "ADD", "playerId": 1}, {"type": "DROP", "playerId": 2}
    m = js("return T.parseMoves(D)", {"transactions": [
        tx("FREEAGENT", "EXECUTED", [add, drop], NOW), tx("WAIVER", "EXECUTED", [add, drop], NOW + 2), tx("FREEAGENT", "EXECUTED", [drop], NOW + 1),
        tx("WAIVER", "FAILED_PLAYERALREADYDROPPED", [add, drop], NOW + 3), tx("WAIVER", "CANCELED", [add, drop]), tx("WAIVER", "PENDING", [add], isPending=True),
        {"type": "TRADE_ACCEPT", "teamId": 4, "items": []}, tx("ROSTER", "EXECUTED", [{"type": "LINEUP", "playerId": 3}])]})
    assert [(x["kind"], x["got"], x["lost"]) for x in m] == [("missed", [1], []), ("claim", [1], [2]), ("drop", [], [2]), ("add", [1], [2])]


# ------------------------------------------------------------------------------------------ what to ask, where to finish
def test_the_player_list_asks_for_what_espn_accepts():
    """A stats filter of 0 or a limit without a sort answers 400, and a name must be plain text."""
    asks = js("""return [{ who: "open", sort: "season" }, { who: "waivers", sort: "own", slot: 4, offset: 25 }, { who: "open", sort: "d7", fit: true },
                        { who: "all", text: "wig", sort: "season" }, { who: [5, 6], sort: "trend" }].map((q) => T.ask.players(q, 2027, 63)[1].players)""")
    for f in asks:
        assert f["filterStatsForTopScoringPeriodIds"]["value"] >= 1 and f["limit"] == 25
        assert sum(k.startswith("sort") for k in f) == 1
    a, b, c, d, e = asks
    assert a["filterStatus"] == {"value": ["FREEAGENT", "WAIVERS"]} and a["sortAppliedStatAverage"]["value"] == "002027"
    assert b["filterStatus"] == {"value": ["WAIVERS"]} and b["filterSlotIds"] == {"value": [4]} and b["offset"] == 25 and "sortPercOwned" in b
    assert c["filterInjured"] == {"value": False} and c["sortAppliedStatAverage"]["value"] == "012027"
    assert d["filterName"] == {"value": "wig"} and "filterStatus" not in d and d["sortAppliedStatAverage"]["value"] == "002027"     # a name keeps the sort you picked
    assert e["filterIds"] == {"value": [5, 6]} and "filterStatus" not in e and "sortPercChanged" in e


def test_links_open_espns_own_page_for_each_move():
    L = {"league_id": 99, "season": SEASON}
    add, claim, trade, review = js("return [T.links.add(D, 1, 55, false), T.links.add(D, 1, 55, true), T.links.trade(D, 1, 6, [7, 8]), T.links.review(D, 'a b&c')]", L)
    assert add == "https://fantasy.espn.com/basketball/rosterfix?leagueId=99&seasonId=2027&teamId=1&players=55&type=add"
    assert claim.endswith("&type=claim")
    assert trade.endswith("/team/trade?leagueId=99&seasonId=2027&teamId=6&fromTeamId=1&step=1&players=7,8")
    assert review.endswith("&transactionId=a%20b%26c&mode=vote")               # (without a mode ESPN refuses a trade that's been accepted)
    lm, team, day = js("return [T.links.review(D, 'x', true), T.links.team(D, 1), T.links.team(D, 1, 66)]", L)
    assert lm.endswith("&transactionId=x&mode=LMreview")
    assert "scoringPeriodId" not in team and day == team + "&scoringPeriodId=66&statSplit=singleScoringPeriod"      # the lineup of that day


# ------------------------------------------------------------------------------------------ does it fit the rules?
def checks(out_id, incoming=None, raw=None, team=1, ros=None):
    data = {"rules": raw or light(), "teams": {"teams": [{"id": team, "roster": {"entries": ros or roster()}}]},
            "pool": {"players": [incoming or {"id": 1, "status": "FREEAGENT", "player": espn_player(1, "New Guy")}]}}
    return js(f"""const R = T.parseRules(D.rules), mine = T.parseTeams(D.teams, {SEASON})[{team}], x = T.parsePlayers(D.pool, {SEASON})[0];
                  const out = mine.find((p) => p.id === {json.dumps(out_id)}) || null;
                  return T.addChecks(R, mine, x, out, {{ team: {team}, week: {json.dumps(WEEK)}, clears: "3 AM" }})""", data)


def kinds(cs):
    return [c[0] for c in cs]


def test_a_full_roster_has_to_drop_someone():
    assert checks(None)[0] == ["bad", "Your roster is full: pick who to drop"]
    ok = checks(200)
    assert kinds(ok) == ["ok"] and ok[0][1] == "Pickup 3 of 7 in week 10"       # 1 a day over a 7-day week, 2 used
    assert "injured reserve" in checks(300)[0][1]                              # dropping him opens no active spot


def test_an_open_spot_needs_nobody():
    assert checks(None, ros=roster(2))[0] == ["ok", "You have an open roster spot"]
    assert "bad" not in kinds(checks(None, ros=roster(2)))


def test_the_pickup_limit_centers_and_undroppable_players():
    full = checks(200, raw=light(), team=2, ros=[{**e, "playerPoolEntry": {**e["playerPoolEntry"], "onTeamId": 2}} for e in roster()])
    assert ["bad", "You've used all 7 pickups for week 10"] in full
    big = {"id": 1, "status": "FREEAGENT", "player": espn_player(1, "Big Man", "C")}
    ros = roster()
    for e in ros[-3:-1]:
        e["playerPoolEntry"]["player"].update(defaultPositionId=5)              # two of the bench are centers too: four in all
    assert any(k == "bad" and "5 centers" in m for k, m in checks(200, big, ros=ros))
    assert "bad" not in kinds(checks(201, big, ros=ros))                       # out goes a center, in comes one
    ros[0]["playerPoolEntry"]["player"]["droppable"] = False
    assert ["bad", "ESPN lets nobody drop Starter 0"] in checks(100, ros=ros)


def test_injured_reserve_alone_over_a_position_limit_only_warns():      # ESPN doesn't say whether it counts: no reason to stop a move
    big, ros = {"id": 1, "status": "FREEAGENT", "player": espn_player(1, "Big Man", "C")}, roster()
    for e in [ros[-3], ros[-1]]:                                               # one of the bench and whoever is on injured reserve are centers too
        e["playerPoolEntry"]["player"].update(defaultPositionId=5)
    assert sum(e["playerPoolEntry"]["player"]["defaultPositionId"] == 5 for e in ros) == 4
    assert [c for c in checks(200, big, ros=ros) if "centers" in c[1]] == [["warn", "You'd have 5 centers, injured reserve included, and the league allows 4"]]
    ros[-2]["playerPoolEntry"]["player"].update(defaultPositionId=5)
    assert [c[0] for c in checks(200, big, ros=ros) if "centers" in c[1]] == ["bad"]
    # someone coming off the other team's injured reserve isn't on yours: he counts
    theirs = [{**e, "playerId": e["playerId"] + 1000} for e in ros]
    assert [c for c in deal([200], [theirs[-1]["playerId"]], a=ros, b=theirs)["checks"] if "You'd" in c[1] and "centers" in c[1]] == [
        ["bad", "You'd have 6 centers and the league allows 4"]]


def test_a_claim_says_where_you_are_in_line():
    w = {"id": 1, "status": "WAIVERS", "waiverProcessDate": NOW + HOUR, "player": espn_player(1, "Waived")}
    assert any(k == "warn" and "You're 3 of 3 in line: a claim from any team ahead of you comes first" in m for k, m in checks(200, w))
    assert any("1 of 3 in line: your claim comes first" in m for _, m in checks(200, w, team=2, raw=light()))
    taken = {"id": 1, "status": "ONTEAM", "onTeamId": 5, "player": espn_player(1, "Taken")}
    assert checks(200, taken)[0][0] == "bad"


def test_a_healthy_player_left_on_injured_reserve_is_pointed_out():
    ros = roster()
    ros[-1]["playerPoolEntry"]["player"]["injuryStatus"] = "ACTIVE"
    assert any(k == "warn" and "Hurt Star" in m for k, m in checks(200, ros=ros))
    assert not any("Hurt Star" in m for _, m in checks(200))


def deal(give, get, raw=None, a=None, b=None, now=NOW, named=0):
    b = b or [{**e, "playerId": e["playerId"] + 1000} for e in roster()]
    b = json.loads(json.dumps(b))
    for e in b:
        e["playerPoolEntry"]["onTeamId"] = 2
        e["playerPoolEntry"]["player"]["id"] = e["playerPoolEntry"]["id"] = e["playerId"]
    data = {"rules": raw or light(), "teams": {"teams": [{"id": 1, "roster": {"entries": a or roster()}}, {"id": 2, "roster": {"entries": b}}]}}
    return js(f"""const R = T.parseRules(D.rules), ts = T.parseTeams(D.teams, {SEASON}), pick = (ps, ids) => ps.filter((p) => ids.includes(p.id));
                  const give = pick(ts[1], {json.dumps(give)}), get = pick(ts[2], {json.dumps(get)});
                  return {{ checks: T.dealChecks(R, ts[1], ts[2], give, get, {{ names: ["You", "Rivals"], teams: [1, 2], now: {now}, named: {named} }}),
                            sides: T.weigh(R, ts[1], ts[2], give, get, 15) }}""", data)


def test_a_trade_is_checked_for_both_teams():
    assert deal([100], [1101])["checks"] == []
    two = deal([100], [1101, 1102])["checks"]
    assert two == [["warn", "You'd have to drop a player"]]
    assert deal([100], [1101, 1102, 1103])["checks"] == [["warn", "You'd have to drop 2 players"]]
    assert deal([100, 101], [1101])["checks"] == [["warn", "Rivals would have to drop a player"]]
    assert ["bad", "The trade deadline has passed"] in deal([100], [1101], now=1803056400001)["checks"]
    raw = light(pendingTransactions=[{"id": "x", "type": "TRADE_ACCEPT", "acceptedDate": NOW, "items": [
        {"type": "TRADE", "playerId": 100, "fromTeamId": 1, "toTeamId": 3}, {"type": "TRADE", "playerId": 9, "fromTeamId": 3, "toTeamId": 1}]}])
    held = roster()
    held[0]["playerPoolEntry"]["tradeLocked"] = True                           # ESPN locks whoever is in one: said once, not twice
    assert deal([100], [1101], raw=raw, a=held)["checks"] == [["bad", "Starter 0 is in a trade that's under review"]]
    assert deal([100], [1101], a=held)["checks"] == [["warn", "ESPN has Starter 0 locked right now"]]
    raw = light()
    raw["teams"][1]["tradeBlock"] = {"players": {"1101": "UNTOUCHABLE"}}
    assert any(k == "warn" and "untouchable" in m for k, m in deal([100], [1101], raw=raw)["checks"])


def test_drops_the_trade_calculator_names_arent_counted_again():
    assert deal([100], [1101, 1102, 1103], named=2)["checks"] == []
    assert deal([100], [1101, 1102, 1103], named=1)["checks"] == [["warn", "You'd have to drop 2 players"]]            # (it names one: say how many)
    assert deal([100, 101], [1101], named=2)["checks"] == [["warn", "Rivals would have to drop a player"]]


def test_the_day_a_trade_starts_counting():
    """After the league's review, and not on a day whose games have begun by then."""
    tips = {str(sp): [[NOW + (sp - 63) * 24 * HOUR + h * HOUR, 7, 8, sp] for h in (11, 8)] for sp in (63, 64, 65, 67)}        # 7 PM and 10 PM; none on the 66th
    day = lambda now, hours=24, until=None: js(                                                              # noqa: E731
        f"""const R = T.parseRules(D.rules); R.trade.hours = {hours};
            return T.tradeDay(R, {now}, D.tips, "{FIRST}", "America/New_York", {json.dumps(until)});""", {"rules": light(), "tips": tips})
    assert day(NOW) == 64                                    # accepted at 11 AM: through tomorrow at 11 AM, before the games
    assert day(NOW + 9 * HOUR) == 65                         # accepted at 8 PM: tomorrow's games are on by then
    assert day(NOW, hours=0) == 63 and day(NOW + 9 * HOUR, hours=0) == 64
    assert day(NOW, until=NOW + 50 * HOUR) == 65             # under review already: from when that's over
    assert day(NOW + 48 * HOUR) == 67                        # no games that day: the next one
    assert day(NOW + 480 * HOUR) == 63 + 21 + 1              # tip-off times that far ahead aren't here: the safe side


def test_a_trade_is_weighed_over_the_spots_each_team_fills():
    me, them = deal([100], [1101])["sides"]                 # a 30 for a 28
    assert me["diff"] == pytest.approx(-2) and them["diff"] == pytest.approx(2)
    me, them = deal([100, 101], [1100])["sides"]            # 30 + 28 for a 30: my open spot is worth a free agent (15)
    assert me["diff"] == pytest.approx(-28 + 15) and me["open"] == 1 and me["drop"] == 0
    assert them["diff"] == pytest.approx(28 - 8) and them["drop"] == 1          # they lose the least of theirs (Bench 2, 8)


def test_injured_reserve_isnt_a_spot_a_trade_can_open():
    hurt = deal([300], [1100])                              # my hurt 40 for a healthy 30: he needs an active spot, and mine are full
    assert hurt["checks"] == [["warn", "You'd have to drop a player"]] and hurt["sides"][0]["diff"] == pytest.approx(-40 + 30 - 8)
    two = deal([100, 300], [1100])                          # the hurt one and a starter for one: nobody to add for either
    assert two["checks"][0][1] == "Rivals would have to drop a player"
    assert two["sides"][0]["diff"] == pytest.approx(-30 - 40 + 30) and two["sides"][0]["open"] == 0
    bench = roster(ir=False)
    bench[-1]["playerPoolEntry"]["player"]["injuryStatus"] = "OUT"              # out, on the bench, with injured reserve empty
    assert deal([100], [1100, 1101], a=bench)["checks"] == [["warn", "You'd have to move someone to injured reserve"]]


# ------------------------------------------------------------------------------------------ what a pickup changes this week
def test_a_pickups_difference_counts_games_from_the_day_it_starts():
    tips = {str(sp): ([[NOW + (sp - 63) * 24 * HOUR + 8 * HOUR, 24, 30, sp]] if sp % 2 else [[NOW + (sp - 63) * 24 * HOUR + 8 * HOUR, 7, 8, sp]])
            for sp in range(63, 70)}                         # team 24 plays on the odd days (63, 65, 67, 69), team 7 on the even ones
    body = f"""const days = T.daysOf({json.dumps(WEEK)}, "{FIRST}"), x = T.playerOf({{ player: D.x }}, {SEASON}), y = T.playerOf({{ player: D.y }}, {SEASON});
              return [days, T.swing(D.tips, days, 63, {NOW}, x, y), T.swing(D.tips, days, 65, {NOW}, x, null), T.swing(D.tips, days, 70, {NOW}, x, y),
                      T.swing({{}}, days, 63, {NOW}, x, y)]"""
    days, now, later, never, unknown = js(body, {"tips": tips, "x": espn_player(1, "In", avg=20), "y": espn_player(2, "Out", avg=30, pro=7)})
    assert days == list(range(63, 70))
    assert now == {"in": {"games": 4, "pts": 80}, "out": {"games": 3, "pts": 90}, "net": -10}
    assert later["in"] == {"games": 3, "pts": 60} and later["net"] == 60
    assert never["net"] == 0 and unknown is None
    hurt = js(body, {"tips": tips, "x": espn_player(1, "In", avg=20), "y": espn_player(2, "Out", avg=30, pro=7, hurt="OUT")})[1]
    assert hurt["net"] == 80                                 # nobody expects points from someone who's out


def test_points_move_a_win_chance_the_right_way():
    a, b, c, none = js("return [T.shift(0.5, 0, 100), T.shift(0.5, 100, 100), T.shift(0.62, -40, 170), T.shift(null, 5, 100)]")
    assert a == pytest.approx(0.5, abs=1e-6) and b == pytest.approx(0.8413, abs=1e-3) and c < 0.62 and none is None


# ------------------------------------------------------------------------------------------ the lineup for a day
def lineup(entries, playing: dict[int, float], counts=None):
    counts = counts or {"0": 1, "1": 1, "2": 1, "3": 1, "4": 1, "5": 1, "6": 1, "11": 3, "12": 3, "13": 1}
    return js(f"""const ps = T.parseTeams(D.t, {SEASON})[1], w = new Map(Object.entries(D.w).map(([k, v]) => [+k, v]));
                  const b = T.bestLineup(ps, D.c, (p) => w.get(p.id) || 0);
                  return b && {{ gain: b.gain, ins: b.ins.map((p) => p.id), outs: b.outs.map((p) => p.id), moves: b.moves.map((m) => [m.p.id, m.from, m.to]) }}""",
              {"t": {"teams": [{"id": 1, "roster": {"entries": entries}}]}, "w": playing, "c": counts})


def test_the_trade_block_forgets_who_has_left():
    """ESPN keeps a player on a team's block after a trade or a drop: he isn't theirs to offer any more."""
    on = js("""const R = { teams: { 1: { block: { 5: "block", 6: "block", 7: "keep", 8: "block" } }, 4: { block: { 6: "block" } }, 9: {} } };
               const who = { 5: { team: 1 }, 6: { team: 4 }, 7: { team: 1 } };                       // (nobody knows player 8)
               return [1, 4, 9, 12].map((t) => T.onBlock(R, t, (id) => who[id]));""")
    assert on == [[5], [6], [], []]


def test_a_good_lineup_is_left_alone():
    assert lineup(roster(), {i: 20 for i in range(100, 110)}) is None
    assert lineup(roster(), {}) is None                     # nobody plays


def test_whoever_plays_goes_in_for_someone_who_doesnt():
    b = lineup(roster(), {**{i: 20 for i in range(100, 109)}, 200: 9})          # the last starter has no game, a bench forward does
    assert b["ins"] == [200] and b["outs"] == [109] and b["gain"] == 9 and b["moves"] == [[200, 12, 11]]


def test_starters_move_along_to_make_room():
    """A forward can only take SF, F or UTIL: someone who can play elsewhere gives him the spot."""
    ps = [rostered(espn_player(1, "Wing", "SF", elig=[1, 2, 5, 6, 11, 12, 13]), 2), rostered(espn_player(2, "Guard", "SG"), 1),
          rostered(espn_player(3, "Forward", "SF", elig=[2, 12, 13]), "BE")]
    b = lineup(ps, {1: 30, 3: 20}, {"1": 1, "2": 1, "12": 2})
    assert b["ins"] == [3] and b["outs"] == [2] and sorted(b["moves"]) == [[1, 2, 1], [3, 12, 2]]


def test_a_lineup_changes_as_little_as_it_can():
    """A real one: the starting PG and C are out. The PF covers center and the UTIL forward covers PF; the rest stay put."""
    pg, sg, sf, pf, c, g, f, util = 0, 1, 2, 3, 4, 5, 6, 11
    who = {1: ("PG", [pg, g], pg), 2: ("SG", [sg, g], sg), 3: ("SF", [sf, pf, f], sf), 4: ("PF", [pf, c, f], pf), 5: ("C", [c], c), 6: ("SG", [sg, sf, g, f], g),
           7: ("SF", [sf, pf, f], f), 8: ("SF", [sf, pf, f], util), 9: ("PG", [pg, g], "BE"), 10: ("PG", [pg, sg, g], "BE"), 11: ("C", [c], "BE")}
    ps = [rostered(espn_player(i, f"P{i}", pos, elig=[*elig, util, 12, 13]), slot) for i, (pos, elig, slot) in who.items()]
    b = lineup(ps, {2: 26, 3: 25, 4: 28, 6: 26, 7: 26, 8: 39, 9: 9, 10: 25}, {"0": 1, "1": 1, "2": 1, "3": 1, "4": 1, "5": 1, "6": 1, "11": 1, "12": 3})
    assert sorted(b["ins"]) == [9, 10] and sorted(b["outs"]) == [1, 5] and b["gain"] == 34
    moved = {p: (a, z) for p, a, z in b["moves"] if p not in b["ins"]}
    assert moved == {4: (pf, c), 8: (util, pf)}                                           # (pushing PF, SF, G and SG along would take four)
    assert sorted(z for p, _, z in b["moves"] if p in b["ins"]) == [pg, util]


def test_an_empty_spot_is_filled_before_anyone_is_sat_down():
    ps = [rostered(espn_player(1, "Idle", "SF", elig=[2, 6, 11, 12, 13]), 6), rostered(espn_player(2, "Plays", "SF", elig=[2, 6, 11, 12, 13]), "BE")]
    b = lineup(ps, {2: 20}, {"6": 1, "11": 1, "12": 2})                                   # F is held by someone without a game, UTIL is empty
    assert b["ins"] == [2] and b["outs"] == [] and b["moves"] == [[2, 12, 11]]


def test_locked_and_injured_reserve_players_stay_where_they_are():
    ros = roster()
    ros[9]["playerPoolEntry"]["lineupLocked"] = True        # the center in UTIL: his game's on (or he's done), so his spot is taken
    assert lineup(ros, {**{i: 20 for i in range(100, 109)}, 200: 9}) is None
    ros[9]["playerPoolEntry"]["lineupLocked"] = False
    assert lineup(ros, {**{i: 20 for i in range(100, 110)}, 300: 40}) is None
    ros[-2]["playerPoolEntry"]["lineupLocked"] = True       # a bench player whose game started can't come in
    assert lineup(ros, {**{i: 20 for i in range(100, 109)}, 202: 9}) is None


def test_the_better_player_starts_when_both_play():
    b = lineup(roster(), {**{i: 20 for i in range(100, 109)}, 109: 5, 200: 9, 201: 7})
    assert b["ins"] == [200] and b["outs"] == [109] and b["gain"] == 4
