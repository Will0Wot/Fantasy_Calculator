"""Coins for the phone app's shop: what each team has earned in the weeks that are over. Everyone sees the same
numbers (they come with the morning snapshot); what a team spends is kept on the phone that spends it.

Every finished week pays:
  played the week  +20   +10 instead when the week's loss makes 2 or more in a row (under a cloud): less, never
                         nothing, and never taken away
  win +80, tie +40
  hot hand  +25    won 2 in a row, this week included
  on fire   +50    won 3 or more in a row
  top score +25    the most points in the league that week
  upset     +25    won with a win chance under 45% before the week (the season tracker's prediction)
So a plain win is worth 100 and a plain loss 20; a third straight win 150, a loss under a cloud 10.
"""
from __future__ import annotations

PLAYED, CLOUD, WIN, TIE, HOT, FIRE, TOP, UPSET = 20, 10, 80, 40, 25, 50, 25, 25
UPSET_P = 0.45

# For the app's "how coins are earned" list, in this order.
RULES = [
    ["Play the week", PLAYED], ["Play it under a cloud (a 2nd loss in a row or more)", CLOUD], ["Win", WIN], ["Tie", TIE],
    ["Hot hand: 2 wins in a row", HOT], ["On fire: 3+ wins in a row", FIRE], ["Top score of the week", TOP],
    ["Upset win (under 45% to win before the week)", UPSET],
]


def week_coins(seq: list[str], top: bool = False, upset: bool = False) -> list[list]:
    """What one week pays: seq is the team's results up to and including this week ("W", "L" or "T").
    Returns [[label, coins], ...], the result first."""
    from tradecalc.heatcheck import streak_of     # here, not at the top: the phone app's build reads RULES with
                                                  # only the standard library (heatcheck needs numpy)
    kind, n = streak_of(seq)
    out = []
    if kind == "W":
        out.append(["Win", WIN])
    elif kind == "T":
        out.append(["Tie", TIE])
    out.append(["Under a cloud", CLOUD] if kind == "L" and n >= 2 else ["Played", PLAYED])
    if kind == "W" and n >= 3:
        out.append([f"On fire · {n} straight", FIRE])
    elif kind == "W" and n == 2:
        out.append(["Hot hand · 2 straight", HOT])
    if top:
        out.append(["Top score", TOP])
    if upset and kind == "W":
        out.append(["Upset", UPSET])
    return out


def earned(results: dict[int, dict[int, tuple[str, float]]], pre: dict[tuple[int, int], float] | None = None) -> dict:
    """results: {week: {team: (result, points)}} for the finished weeks; pre: {(week, team): win chance before
    the week}. Returns {team (str): {"total": coins, "weeks": [[week, coins, [[label, coins], ...]], ...]}}."""
    pre = pre or {}
    seqs: dict[int, list[str]] = {}
    out: dict[str, dict] = {}
    for w in sorted(results):
        res = results[w]
        if not res:
            continue
        high = max(p for _, p in res.values())
        for t in sorted(res):
            r, p = res[t]
            seq = seqs.setdefault(t, [])
            seq.append(r)
            chance = pre.get((w, t))
            items = week_coins(seq, top=p == high and p > 0, upset=chance is not None and chance < UPSET_P)
            n = sum(c for _, c in items)
            rec = out.setdefault(str(t), {"total": 0, "weeks": []})
            rec["total"] += n
            rec["weeks"].append([w, n, items])
    return out


def results_of(state) -> dict[int, dict[int, tuple[str, float]]]:
    """Each finished week's result and points for every team that played, from the league's matchups."""
    from tradecalc.trade.standings import result_of

    done = {w.number for w in state.cal.weeks if w.end < state.today}
    out: dict[int, dict[int, tuple[str, float]]] = {}
    for m in getattr(state.league, "matchups", []):
        if m["week"] not in done or m.get("away") is None:
            continue
        r = result_of(m)
        if r is None:
            continue
        wk = out.setdefault(m["week"], {})
        wk[m["home"]] = ("W" if r == "HOME" else "T" if r == "TIE" else "L", float(m.get("home_total") or 0.0))
        wk[m["away"]] = ("W" if r == "AWAY" else "T" if r == "TIE" else "L", float(m.get("away_total") or 0.0))
    return out
