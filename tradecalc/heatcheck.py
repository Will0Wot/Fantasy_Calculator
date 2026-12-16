"""Heat check: how every team is doing right now, for the app's Heat check tab.

From the weeks that are over: each team's results in order, its streak, and a state for its player:

  fire   won 3 or more in a row   ON FIRE
  hot    won 2 in a row           HOT HAND
  idle   anything else            won or lost last week (BOUNCED BACK, STREAK SNAPPED), a tie, no games yet
  rain   lost 2 in a row          UNDER A CLOUD
  storm  lost 3 or more in a row  IN A SLUMP

plus the standings (wins, then points: no playoffs, so most wins takes the league), the week being played now
(the chance to win it against this week's opponent, and the points so far) and last week's highest and
lowest score.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from tradecalc.trade.standings import result_of


@dataclass
class Form:
    team_id: int
    name: str
    rank: int = 0
    record: str = "0-0"
    wins: float = 0.0
    points_for: float = 0.0
    results: list = field(default_factory=list)   # the finished weeks in order: "W", "L" or "T"
    streak: str = ""                             # "W3", "L2", "T1"; "" before any week is over
    state: str = "idle"                          # fire, hot, idle, rain, storm
    label: str = "READY"
    face: str = "ready"                          # the player's face (sprites.FACES)
    week: int | None = None                      # the week being played now
    opp: int | None = None
    p_week: float | None = None                  # chance to win it
    pts_week: float = 0.0                        # points so far this week
    opp_pts_week: float = 0.0
    last_pts: float | None = None                # points in the last finished week
    hi_score: bool = False                       # the most points that week
    brick: bool = False                          # the fewest


def streak_of(results: list[str]) -> tuple[str, int]:
    """The last result and how many times in a row it happened: ("W", 3)."""
    if not results:
        return "", 0
    n = 0
    for r in reversed(results):
        if r != results[-1]:
            break
        n += 1
    return results[-1], n


def classify(results: list[str]) -> tuple[str, str, str]:
    """(state, label, face) for a team's finished results."""
    kind, n = streak_of(results)
    if not kind:
        return "idle", "READY", "ready"
    before, before_n = streak_of(results[:-n])
    if kind == "W":
        if n >= 3:
            return "fire", "ON FIRE", "grin"
        if n == 2:
            return "hot", "HOT HAND", "happy"
        return "idle", "BOUNCED BACK" if before == "L" and before_n >= 2 else "WON LAST WEEK", "happy"
    if kind == "L":
        if n >= 3:
            return "storm", "IN A SLUMP", "cry"
        if n == 2:
            return "rain", "UNDER A CLOUD", "sad"
        return "idle", "STREAK SNAPPED" if before == "W" and before_n >= 2 else "LOST LAST WEEK", "ready"
    return "idle", "TIED LAST WEEK", "ready"


def team_forms(state, live: bool = True) -> list[Form]:
    """Every team, ranked like the league. live=False skips this week's win chances."""
    tie = state.cfg["league"]["tie_value"]
    teams = sorted(state.rosters)
    done = {w.number for w in state.cal.weeks if w.end < state.today}
    res: dict[int, dict[int, str]] = {t: {} for t in teams}
    pts: dict[int, dict[int, float]] = {t: {} for t in teams}
    for m in getattr(state.league, "matchups", []):
        if m["week"] not in done or m.get("away") is None:
            continue
        r = result_of(m)
        if r is None:
            continue
        for me, side, p in ((m["home"], "HOME", m.get("home_total")), (m["away"], "AWAY", m.get("away_total"))):
            if me in res:
                res[me][m["week"]] = "W" if r == side else "T" if r == "TIE" else "L"
                pts[me][m["week"]] = float(p or 0.0)
    forms = {}
    for t in teams:
        seq = [res[t][w] for w in sorted(res[t])]
        w_, l_, t_ = seq.count("W"), seq.count("L"), seq.count("T")
        kind, n = streak_of(seq)
        st_, label, face = classify(seq)
        forms[t] = Form(t, state.team_name(t), record=f"{w_}-{l_}" + (f"-{t_}" if t_ else ""), wins=w_ + tie * t_,
                        points_for=sum(pts[t].values()), results=seq, streak=f"{kind}{n}" if kind else "",
                        state=st_, label=label, face=face)
    order = sorted(teams, key=lambda t: (-forms[t].wins, -forms[t].points_for, t))
    for i, t in enumerate(order, 1):
        forms[t].rank = i
    if done:
        last = max(done)
        played = {t: pts[t][last] for t in teams if last in pts[t]}
        if played:
            hi, lo = max(played.values()), min(played.values())
            for t, v in played.items():
                forms[t].last_pts = v
                forms[t].hi_score = v == hi
                forms[t].brick = v == lo and lo < hi
    if live:
        _this_week(state, forms)
    return [forms[t] for t in order]


def _this_week(state, forms: dict[int, Form]) -> None:
    """Each team's chance to win the week being played now, the same number as the Matchup tab's."""
    from tradecalc.trade.matchup import p_win, week_dist

    wk = state.cal.week_of(state.today)
    if wk is None:
        return
    shrink = float(state.cfg["model"].get("matchup_shrink", 1.0))
    dist = {}
    for t in forms:
        d = week_dist(state.rosters[t], wk, state, state.today)
        bank = float(state.banked(t, wk)[0])
        dist[t] = (d.M + bank, max(float(d.V), 0.0), bank)
    for t, f in forms.items():
        f.week, f.pts_week = wk.number, dist[t][2]
        o = state.cal.opponents.get(t, {}).get(wk.number)
        if o is None or o == t or o not in dist:
            continue
        f.opp, f.opp_pts_week = o, dist[o][2]
        f.p_week = p_win(dist[t][0], dist[t][1], dist[o][0], dist[o][1], shrink)


def headline(forms: list[Form]) -> dict[str, Form | None]:
    """Who leads, who's hottest (longest winning streak, 2+) and coldest (longest losing streak, 2+), and who
    scored the most last week. Ties go to the better-ranked team."""
    def longest(kind: str) -> Form | None:
        best = max((f for f in forms if f.streak.startswith(kind) and int(f.streak[1:]) >= 2),
                   key=lambda f: (int(f.streak[1:]), -f.rank), default=None)
        return best

    return {"leader": forms[0] if forms and forms[0].results else None, "hottest": longest("W"),
            "coldest": longest("L"), "high": next((f for f in forms if f.hi_score), None)}
