"""The week's head-to-head as a basketball game, for the Matchup tab's court (ui/livecourt.py).

Every game one of a team's active players plays this week is a possession for that team, worth his fantasy
points: a big night is a dunk, a night of threes is a three, a few points are a free throw, a night in the red
is a turnover. The days already played come from ESPN's box scores, one request a day: each player's points and
stat line, with his lineup slot, so bench points don't count, exactly as on ESPN. While NBA games are on, the
app looks again every POLL_S seconds, and each player's new points since the last look become a new
possession, shaped by what he just did: a three, a bucket, free throws, a block, a steal, a rebound.

Every possession is worth exactly what ESPN counted, so the court's score is the matchup's real score.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

POLL_S = 40                                 # how often to look for new points while games are on
BENCH = {12, 13}                            # ESPN lineup slots whose points don't count: bench, injured reserve
STATS = {"PTS": "0", "REB": "6", "AST": "3", "STL": "2", "BLK": "1", "3PM": "17", "FGM": "13", "FTM": "15",
         "TO": "11", "MIN": "40"}
SHOWN = ("PTS", "REB", "AST", "3PM", "STL", "BLK")       # the stat line under a play, at most three of them
MAX_REPLAY = 26                             # possessions for the days already played; smaller nights are grouped
BEFORE_TIP = timedelta(minutes=10)          # start looking this long before the first tip-off
AFTER_TIP = timedelta(hours=3, minutes=30)  # and stop this long after the last one
GAME_LEN = timedelta(hours=2, minutes=30)   # a game counts as on until this long after its tip-off
WEEKDAY = ("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN")
GROUPED, CORRECTION, DAY_TOTAL = -1, -2, -3   # player ids of possessions that aren't one player's game


@dataclass
class Box:
    """One player's game, from a day's box score."""
    pid: int
    name: str
    jersey: str
    fp: float
    stats: dict
    game: int = 0                           # ESPN game id: finds the tip-off


@dataclass
class Play:
    id: str                                 # stable across looks: "day.team.player.n"
    day: int                                # 1 = the week's first day
    team: int                               # 0 = you (left), 1 = them (right)
    who: str
    jersey: str
    pts: float
    line: str                               # "39 PTS 12 REB 2 3PM"
    kind: str                               # see KINDS
    live: bool = False                      # tonight, as it came in


KINDS = ("dunk", "three", "jumper", "layup", "putback", "freethrow", "brick", "turnover", "block", "steal", "board",
         "dime", "adjust")


@dataclass
class Tonight:
    """What the court has already shown of today's games: kept in the visitor's session between looks, so
    each look adds only the points that are new."""
    key: str
    seen: dict = field(default_factory=dict)     # "team:pid" -> (points, stats)
    plays: list = field(default_factory=list)
    count: dict = field(default_factory=dict)    # "team:pid" -> possessions so far
    looked: bool = False


@dataclass
class Feed:
    status: str                             # pregame, live or final
    plays: list
    score: tuple
    day_now: int | None                     # the week's day being played (1-based); None before or after it
    labels: list                            # one per day: "MON DEC 14"
    source: str = "espn"                    # "totals" when only each day's team totals could be read


def sp_of(d: date, first_day: date) -> int:
    """ESPN's scoring period for a date (one per day, 1 = opening night)."""
    return (d - first_day).days + 1


# ------------------------------------------------------------------------------------------ ESPN
def fetch_day(client, week: int, sp: int, team_id: int, ttl_s: float | None) -> dict:
    """One day's box score for the matchup that includes team_id (ESPN filters it down to that matchup)."""
    from tradecalc.ingest.league import BASE

    url = f"{BASE.format(season=client.season)}/segments/0/leagues/{client.league_id}"
    return client._get(url, params=[("view", "mMatchupScore"), ("view", "mScoreboard"), ("scoringPeriodId", sp)],
                       fantasy_filter={"schedule": {"filterMatchupPeriodIds": {"value": [week]},
                                                    "filterTeamIds": {"value": [team_id]}}}, ttl_s=ttl_s)


def parse_day(raw: dict, sp: int) -> tuple[dict[int, list[Box]], dict[int, float]]:
    """Each team's active players who played that day, and each team's total for the day (ESPN's number, when
    ESPN gives one: without it the players' points stand as they are)."""
    boxes, totals = {}, {}
    for m in raw.get("schedule", []):
        for side in ("home", "away"):
            t = m.get(side)
            if not t:
                continue
            tid = int(t["teamId"])
            by_sp = t.get("pointsByScoringPeriod") or {}
            if str(sp) in by_sp:
                totals[tid] = float(by_sp[str(sp)] or 0.0)
            games = []
            for e in (t.get("rosterForCurrentScoringPeriod") or {}).get("entries", []):
                if e.get("lineupSlotId") in BENCH:
                    continue
                ppe = e.get("playerPoolEntry") or {}
                pl = ppe.get("player") or {}
                st = next((s for s in pl.get("stats") or [] if s.get("scoringPeriodId") == sp
                           and s.get("statSourceId") == 0), None)
                if st is None:                                     # no game that day
                    continue
                raw_st = st.get("stats") or {}
                fp = float(st.get("appliedTotal", ppe.get("appliedStatTotal")) or 0.0)
                if not raw_st.get(STATS["MIN"]) and not fp:        # on the roster, didn't get in
                    continue
                try:
                    game = int(st.get("externalId") or 0)
                except (TypeError, ValueError):
                    game = 0
                games.append(Box(int(pl.get("id", 0)), pl.get("fullName") or "?", str(pl.get("jersey") or ""), fp,
                                 {k: float(raw_st.get(i) or 0.0) for k, i in STATS.items()}, game))
            boxes[tid] = games
    return boxes, totals


def tipoffs(season_raw: dict, tz) -> tuple[dict[int, datetime], dict[int, list[tuple[datetime, str, str]]]]:
    """Every NBA game's tip-off from ESPN's schedule: by game id, and per scoring period with both teams."""
    abbrev = {t["id"]: t["abbrev"].upper() for t in season_raw["settings"]["proTeams"]}
    by_id, by_sp = {}, {}
    for t in season_raw["settings"]["proTeams"]:
        for sp, games in (t.get("proGamesByScoringPeriod") or {}).items():
            for g in games:
                if g["id"] in by_id:
                    continue
                tip = datetime.fromtimestamp(g["date"] / 1000, tz)
                by_id[g["id"]] = tip
                by_sp.setdefault(int(sp), []).append((tip, abbrev.get(g["homeProTeamId"], "?"),
                                                      abbrev.get(g["awayProTeamId"], "?")))
    return by_id, by_sp


def _tips(games, teams: set[str]) -> list[datetime]:
    return sorted(t for t, home, away in games if home in teams or away in teams)


def on_air(games: list[tuple[datetime, str, str]], teams: set[str], now: datetime) -> bool:
    """Whether to keep looking for new points: a game with one of these NBA teams starts within BEFORE_TIP or
    started less than AFTER_TIP ago."""
    tips = _tips(games, teams)
    return bool(tips) and tips[0] - BEFORE_TIP <= now <= tips[-1] + AFTER_TIP


def still_to_come(games, teams: set[str], now: datetime) -> bool:
    """Whether today still has looking to do (games not started yet, or on now)."""
    tips = _tips(games, teams)
    return bool(tips) and now <= tips[-1] + AFTER_TIP


def tonight_line(games, teams: set[str], now: datetime) -> str:
    """The court's line about today's games: the next tip-off, how many are on, or that they're over. Written
    as a sentence for the page; the court's scoreboard shows it in capitals."""
    tips = _tips(games, teams)
    if not tips:
        return "No games tonight for these two teams"
    on = sum(1 for t in tips if t <= now <= t + GAME_LEN)
    nxt = next((t for t in tips if t > now), None)
    if on:
        return f"{on} game{'s' * (on > 1)} on now" + (f" · next tip {_clock(nxt)}" if nxt else "")
    if nxt:
        return f"Next tip {_clock(nxt)}"
    return "That's all tonight · final numbers come in overnight"


def _clock(t: datetime) -> str:
    return f"{t.hour % 12 or 12}:{t.minute:02d} {'PM' if t.hour >= 12 else 'AM'} {t.strftime('%Z')}".strip()


# ------------------------------------------------------------------------------------------ plays
def short(name: str) -> str:
    """"Victor Wembanyama" -> "V. Wembanyama" (a name of one word stays as it is)."""
    parts = name.split()
    return name if len(parts) < 2 else f"{parts[0][0]}. {' '.join(parts[1:])}"


def line_of(stats: dict, kind: str = "", plus: bool = False) -> str:
    """The stat line, at most three stats: points first, threes on a three, then the biggest of the rest
    ("39 PTS 12 REB 2 3PM"; "+2 PTS +1 REB" for what's new since the last look)."""
    have = {k: v for k in SHOWN if (v := stats.get(k, 0)) > 0}
    pick = [k for k in ("PTS",) if k in have] + (["3PM"] if kind == "three" and "3PM" in have else [])
    pick += sorted((k for k in have if k not in pick), key=lambda k: (-have[k], SHOWN.index(k)))[:3 - len(pick)]
    return " ".join(f"{'+' if plus else ''}{have[k]:g} {k}" for k in sorted(pick, key=SHOWN.index))


def kind_of(pts: float, stats: dict, live: bool = False) -> str:
    """The play a game turns into: a big night is a dunk, a night of threes a three, a rebounder's night a
    putback, a few points a free throw, nothing a brick, below zero a turnover. live: the points are what's new
    since the last look, so the play is what he just did (a three, free throws, a block, a steal...)."""
    g = stats.get
    if pts < 0:
        return "turnover"
    if pts == 0:
        return "brick"
    if live:
        if g("PTS", 0) <= 0:
            return next((k for s, k in (("BLK", "block"), ("STL", "steal"), ("AST", "dime"), ("REB", "board"))
                         if g(s, 0) > 0), "freethrow")
        if g("3PM", 0) > 0:
            return "three"
        if g("FTM", 0) > 0 and g("FGM", 0) <= 0:
            return "freethrow"
        if g("PTS", 0) >= 6 and pts >= 10:
            return "dunk"
        return "layup" if g("REB", 0) > 0 or g("BLK", 0) > 0 else "jumper"
    if pts < 10:
        return "freethrow"
    if pts >= 45:
        return "dunk"
    if g("3PM", 0) >= 3 or (pts >= 25 and g("3PM", 0) >= 2):
        return "three"
    if g("REB", 0) >= 10 and g("PTS", 0) < 15:
        return "putback"
    if g("REB", 0) >= 8 or g("BLK", 0) >= 2:
        return "layup"
    return "jumper" if pts >= 18 else "layup"


def _play(day: int, team: int, b: Box, n: int = 0, delta: bool = False, tonight: bool = False) -> Play:
    """delta: b holds what's new since the last look, not a whole game; tonight: one of today's games."""
    special = b.pid < 0
    kind = "adjust" if b.pid == CORRECTION else kind_of(b.fp, b.stats, delta)
    return Play(f"{day}.{team}.{b.pid}.{n}", day, team, b.name if special else short(b.name), b.jersey,
                round(b.fp, 2), line_of(b.stats, kind, delta), kind, tonight)


def _order(a: list[Box], b: list[Box], tips: dict) -> list[tuple[int, Box]]:
    """The day's possessions in tip-off order (the smaller nights of a time slot first, the biggest last, a stat
    correction after the games); the teams alternate when their games start together."""
    def tip(x: Box) -> float:
        if x.pid == CORRECTION:
            return float("inf")
        t = tips.get(x.game)
        return t.timestamp() if t else 0.0

    qa, qb = sorted(a, key=lambda x: (tip(x), x.fp)), sorted(b, key=lambda x: (tip(x), x.fp))
    out, last = [], 1
    while qa or qb:
        if qa and qb:
            ta, tb = tip(qa[0]), tip(qb[0])
            pick = 0 if ta < tb else 1 if tb < ta else 1 - last
        else:
            pick = 0 if qa else 1
        out.append((pick, (qa if pick == 0 else qb).pop(0)))
        last = pick
    return out


def _group(games: list[Box], keep: int) -> list[Box]:
    """The `keep` biggest nights, and the rest as one possession ("4 more")."""
    if len(games) <= keep:
        return games
    ranked = sorted(games, key=lambda b: -b.fp)
    rest = ranked[keep:]
    return ranked[:keep] + [Box(GROUPED, f"{len(rest)} more", "", round(sum(b.fp for b in rest), 2), {},
                                max(b.game for b in rest))]


def _fold(days: list[tuple[int, list[Box], list[Box]]], limit: int) -> list[tuple[int, list[Box], list[Box]]]:
    """Group each team's smaller nights so the days already played fit in `limit` possessions. Each team's
    biggest night of a day keeps its own possession, so a long busy week can run a little over."""
    def n(k: int) -> int:
        return sum(min(len(g), k) + (len(g) > k) for _, a, b in days for g in (a, b))

    if n(10 ** 6) <= limit:
        return days
    keep = max([k for k in range(1, 30) if n(k) <= limit] or [1])
    return [(d, _group(a, keep), _group(b, keep)) for d, a, b in days]


def _settle(games: list[Box], total: float | None) -> list[Box]:
    """Add the difference when ESPN's day total isn't the sum of the players (a stat correction), so the court
    always ends on ESPN's score."""
    if total is None:
        return games
    diff = round(total - sum(b.fp for b in games), 2)
    return games + [Box(CORRECTION, "Stat correction", "", diff, {}, 0)] if abs(diff) >= 0.5 else games


def tonight_plays(tonight: Tonight, boxes: dict[int, list[Box]], you: int, them: int, day: int,
                  tips: dict) -> list[Play]:
    """Add a possession for every player whose points changed since the last look (all of his points so far
    on the first look), and return all of tonight's possessions."""
    changed = {0: [], 1: []}
    first = {}
    for team, tid in ((0, you), (1, them)):
        for b in boxes.get(tid, []):
            k = f"{team}:{b.pid}"
            fp0, st0 = tonight.seen.get(k, (0.0, {}))
            if abs(b.fp - fp0) < 0.05:
                continue
            changed[team].append(Box(b.pid, b.name, b.jersey, round(b.fp - fp0, 2),
                                     {s: b.stats.get(s, 0) - st0.get(s, 0) for s in b.stats}, b.game))
            first[(team, b.pid)] = k not in tonight.seen
            tonight.seen[k] = (b.fp, dict(b.stats))
    for team, b in _order(changed[0], changed[1], tips):
        k = f"{team}:{b.pid}"
        n = tonight.count.get(k, 0)
        tonight.count[k] = n + 1
        whole = first[(team, b.pid)] and not tonight.looked     # the first look: his whole game so far
        tonight.plays.append(_play(day, team, b, n, delta=not whole, tonight=True))
    tonight.looked = True
    return tonight.plays


def league_totals(matchups: list[dict], week: int, you: int, them: int) -> dict[tuple[int, int], float]:
    """Each team's points per day from the league data already loaded: {(0 or 1, scoring period): points}."""
    out = {}
    for m in matchups:
        if m["week"] != week:
            continue
        for team, tid in ((0, you), (1, them)):
            side = "home_points" if m["home"] == tid else "away_points" if m.get("away") == tid else None
            for sp, v in (m.get(side) or {}).items() if side else ():
                out[(team, int(sp))] = float(v)
    return out


def week_feed(week, first_day: date, today: date, you: int, them: int, fetch, *, tips: dict | None = None,
              tonight: Tonight | None = None, look_now: bool = True, totals: dict | None = None,
              live_ttl_s: float = POLL_S - 5) -> Feed:
    """The week's possessions up to now.

    fetch(sp, ttl_s) -> raw ESPN day box score (may raise: that day then falls back to each team's total);
    today: the day being played (its games are "tonight"; days before it are finished); tonight: the
    visitor's Tonight for today, None to leave today's games out (a pretend date); look_now: look at
    today's box score now (games on), otherwise only on the first look; totals: league_totals(), the
    fallback; tips: tip-offs by ESPN game id, to put each day in order."""
    tips = tips or {}
    totals = totals or {}
    days = [week.start + timedelta(i) for i in range((week.end - week.start).days + 1)]
    labels = [f"{WEEKDAY[d.weekday()]} {d:%b} {d.day}".upper() for d in days]
    if today < week.start:
        return Feed("pregame", [], (0.0, 0.0), None, labels)
    status = "final" if today > week.end else "live"
    played, source = [], "espn"
    for i, d in enumerate(days, 1):
        if d >= today:
            break
        sp = sp_of(d, first_day)
        try:
            # yesterday may have been cached mid-game last night: look again after ten minutes
            boxes, day_total = parse_day(fetch(sp, 600 if d == today - timedelta(1) else None), sp)
            a = _settle(boxes.get(you, []), day_total.get(you))
            b = _settle(boxes.get(them, []), day_total.get(them))
        except Exception:  # noqa: BLE001 - ESPN unavailable: that day's team totals, one possession each
            source = "totals"
            a = [Box(DAY_TOTAL, "Day total", "", t, {}, 0)] if (t := totals.get((0, sp))) else []
            b = [Box(DAY_TOTAL, "Day total", "", t, {}, 0)] if (t := totals.get((1, sp))) else []
        played.append((i, a, b))
    plays = [_play(i, team, x) for i, a, b in _fold(played, MAX_REPLAY) for team, x in _order(a, b, tips)]
    day_now = None
    if status == "live":
        day_now = (today - week.start).days + 1
        if tonight is not None:
            if look_now or not tonight.looked:
                sp = sp_of(today, first_day)
                try:
                    boxes, _ = parse_day(fetch(sp, live_ttl_s), sp)
                    tonight_plays(tonight, boxes, you, them, day_now, tips)
                except Exception:  # noqa: BLE001 - tonight's points show on the next look
                    pass
            plays += tonight.plays
    score = (round(sum(p.pts for p in plays if p.team == 0), 2), round(sum(p.pts for p in plays if p.team == 1), 2))
    return Feed(status, plays, score, day_now, labels, source)


# ------------------------------------------------------------------------------------------ the app's glue
@dataclass
class Court:
    """What the Matchup tab needs from one look: the feed, the line about tonight's games, and whether to keep
    looking."""
    feed: Feed
    tonight_line: str
    poll_s: int | None
    on_air: bool


def look(ref, cfg, creds, state, week, you: int, them: int, store: dict, *, pretend: bool,
         now: datetime | None = None) -> Court:
    """Read the week from ESPN for the court. store: a dict in the visitor's session that keeps tonight's
    Tonight between looks (only the current one is kept)."""
    from tradecalc.clock import league_tz
    from tradecalc.db import connect
    from tradecalc.platforms import espn_client

    tz = league_tz(cfg)
    now = now or datetime.now(tz)
    today = state.today
    teams = {state.players[p].pro_team for t in (you, them) for p in state.rosters.get(t, []) if p in state.players}
    totals = league_totals(getattr(state.league, "matchups", []), week.number, you, them)
    first_day = state.cal.first_day
    tonight = None
    if not pretend and week.start <= today <= week.end:
        key = f"{ref.key}:{week.number}:{you}:{them}:{today.isoformat()}"
        tonight = store.get(key)
        if tonight is None:
            store.clear()
            tonight = store[key] = Tonight(key)
    conn = connect(cfg.path(cfg["data"]["cache_db"]))
    try:
        games, tips, client = [], {}, None
        if ref.platform == "espn":
            client = espn_client(ref, conn, cfg, creds)
            try:
                tips, by_sp = tipoffs(client.season_info(), tz)
                games = by_sp.get(sp_of(today, first_day), [])
            except Exception:  # noqa: BLE001 - no tip-off times: each day keeps ESPN's order
                pass

        def fetch(sp, ttl_s):
            if client is None:
                raise LookupError("no box scores for this platform")
            return fetch_day(client, week.number, sp, you, ttl_s)

        live = tonight is not None and on_air(games, teams, now)
        feed = week_feed(week, first_day, today, you, them, fetch, tips=tips, tonight=tonight, look_now=live,
                         totals=totals)
    finally:
        conn.close()
    poll = POLL_S if tonight is not None and client is not None and still_to_come(games, teams, now) else None
    line = tonight_line(games, teams, now) if tonight is not None else ""
    return Court(feed, line, poll, live)
