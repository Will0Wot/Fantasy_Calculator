"""The Matchup tab's live court: the week's head-to-head played out as a game of basketball (playbyplay.py),
drawn by livecourt.js on a canvas, and the projected final under it.

The court is one card: the arena scoreboard, the court, the last three plays, Replay and Skip, and every play in
a list for screen readers. The script is the same for every court and carries the sprites; what this court shows
is in the card's data-court attribute as escaped JSON, so nothing a team or a player is called can reach the
script. Without the script the card still reads: the score, the floor and the last plays.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

from tradecalc.playbyplay import Court, Play
from tradecalc.ui import sprites as S
from tradecalc.ui.arcade import esc

JS_PATH = Path(__file__).with_name("livecourt.js")


def _json(obj) -> str:
    """JSON that can't end a tag, a comment or an attribute wherever it lands (in a script or an attribute)."""
    return json.dumps(obj, separators=(",", ":")).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


def js() -> str:
    """The court's script with every sprite it draws (the same for every court; the phone app's court.js)."""
    return JS_PATH.read_text(encoding="utf-8").replace("__SPRITES__", _json(S.court_sprites()))


def script() -> str:
    """The court's script as a tag for the page."""
    return f"<script>{js()}</script>"


def fmt(v: float) -> str:
    """Points as the court shows them: one decimal, none when whole (rounded like the script does)."""
    r = math.floor(v * 10 + 0.5) / 10
    return f"{r:.0f}" if r == int(r) else f"{r:.1f}"


def signed(v: float) -> str:
    return ("+" if v >= 0 else "-") + fmt(abs(v))


def look_of(lk: S.Look) -> list:
    return [lk.hair, lk.skin, lk.hair_color, int(lk.shades), lk.number]


def team_looks(seed: str) -> list:
    """A team's two players on the court: its own (the one on the Heat check) and a teammate."""
    return [look_of(S.look(seed)), look_of(S.look(seed + "/2"))]


def _day(labels: list, day: int) -> str:
    return labels[day - 1] if 0 < day <= len(labels) else ""


def _tick(p: Play, labels: list) -> str:
    who = p.who + (f" #{p.jersey}" if p.jersey else "") + (f" · {p.line}" if p.line else "")
    return (f'<li class="tc-f{p.team + 1}"><i class="tc-lc-sw"></i><b>{esc(_day(labels, p.day).split(" ")[0])}</b>'
            f'<span>{esc(who)}</span><span class="tc-lc-plus">{esc(signed(p.pts))}</span></li>')


def card(court: Court, *, key: str, week, names: tuple[str, str], seeds: tuple[str, str],
         tags: tuple[str, str] = ("", "")) -> str:
    """The court for one matchup and week. key: what the court has shown is remembered under it in the browser
    (one per league, week, both teams and day); seeds: arcade.team_seed for each team (their players' looks)."""
    feed = court.feed
    plays, labels = feed.plays, feed.labels
    a, b = feed.score
    if feed.status == "pregame":
        day_txt, right = "TIP-OFF", f'<span>Tips off {esc(labels[0].title() if labels else "")}</span>'
    elif feed.status == "final":
        day_txt, right = "FINAL", "<span>Final</span>"
    else:
        day_txt = f"DAY {feed.day_now} OF {len(labels)}"
        right = ('<span class="tc-live">● LIVE</span>' if court.on_air else f"<span>Day {feed.day_now} of {len(labels)}</span>")
    tonight = court.tonight_line or (f"Week {week.number} tips off {labels[0].title()}"
                                     if feed.status == "pregame" and labels else "")
    data = {"key": key, "status": feed.status, "dayNow": feed.day_now, "days": labels, "tonight": tonight,
            "more": court.poll_s is not None, "onAir": court.on_air,
            "plays": [[p.id, p.day, p.team, p.who, p.jersey, p.pts, p.line, p.kind, int(p.live)] for p in plays],
            "teams": [{"name": names[i], "looks": team_looks(seeds[i])} for i in (0, 1)]}
    head = f"Week {week.number} · {week.start:%b %d} – {week.end:%b %d} · the court"
    board = (f'<div class="tc-lc-board" aria-hidden="true">'
             f'<div class="tc-lc-a tc-f1"><span class="tc-lc-name">{esc(names[0])}</span>'
             f'<span class="tc-lc-tag">{esc(tags[0])}</span></div>'
             f'<div class="tc-lc-x tc-f1"><span class="tc-lc-pts" data-s="0">{fmt(a)}</span></div>'
             f'<div class="tc-lc-m"><span class="tc-lbl">Week {week.number}</span>'
             f'<span class="tc-lc-day">{esc(day_txt)}</span></div>'
             f'<div class="tc-lc-y tc-f2"><span class="tc-lc-pts" data-s="1">{fmt(b)}</span></div>'
             f'<div class="tc-lc-b tc-f2"><span class="tc-lc-name">{esc(names[1])}</span>'
             f'<span class="tc-lc-tag">{esc(tags[1])}</span></div></div>')
    ticker = "".join(_tick(p, labels) for p in reversed(plays[-3:]))
    note = ('<div class="tc-lc-note">Player box scores didn\'t load, so each day is one possession per team (its '
            'total).</div>' if feed.source == "totals" else "")
    if not plays:
        note += f'<div class="tc-lc-note">{esc(tonight or "No games played yet.")}</div>'
    # Replay and Skip, once there's something to replay (the script shows them: no script, no buttons)
    controls = ('<div class="tc-lc-ctl tc-lc-off"><button type="button" data-act="replay">Replay the week</button>'
                '<button type="button" data-act="skip">Skip to now</button></div>' if plays else "")
    every = "".join(f"<li>{esc(_day(labels, p.day).title())}: {esc(p.who)} for {esc(names[p.team])}, "
                    f"{esc(signed(p.pts))} points{f' ({esc(p.line)})' if p.line else ''}</li>" for p in plays)
    summary = (f"The court, week {week.number}: {names[0]} {fmt(a)}, {names[1]} {fmt(b)}"
               + {"pregame": ", not started yet", "final": ", final"}.get(feed.status, f", day {feed.day_now}"))
    return (f'<div class="tc-card tc-lc" data-court="{esc(_json(data))}" role="group" aria-label="{esc(summary)}">'
            f'<div class="tc-head"><span>{esc(head)}</span>{right}</div>{board}'
            f'<div class="tc-lc-stage"><canvas width="320" height="180" aria-hidden="true"></canvas></div>'
            f'<ol class="tc-lc-ticker" aria-hidden="true">{ticker}</ol>{note}{controls}'
            f'<ol class="tc-sr">{every}</ol></div>{script()}')


def projection(names: tuple[str, str], means: tuple[float, float], sds: tuple[float, float], p: float | None, *,
               banner: str = "", tone: str = "hi", tags: tuple[str, str] = ("", ""), head: str = "Projected final",
               right: str = "") -> str:
    """Where the week is heading: each team's projected final (± one standard deviation), the win chance as a
    meter, and the odds banner. p: the left team's chance to win (0-1)."""
    p = None if p is None or math.isnan(p) else min(max(float(p), 0.0), 1.0)

    def side(i: int) -> str:
        return (f'<div class="tc-pj-{"ab"[i]} tc-f{i + 1}"><div class="tc-pj-name">{esc(names[i])}</div>'
                f'<div class="tc-sub">{esc(tags[i])}</div></div>')

    def pts(i: int) -> str:
        return (f'<div class="tc-pj-{"xy"[i]} tc-pj-pts">{means[i]:,.0f}'
                f'<span class="tc-unit">± {sds[i]:,.0f}</span></div>')

    meter = ""
    if p is not None:
        meter = (f'<div class="tc-meter-labels" aria-hidden="true"><span>{p:.0%}</span><span>{1 - p:.0%}</span></div>'
                 f'<div class="tc-meter" style="--p:{p * 100:.1f}" aria-hidden="true"><i class="tc-a"></i>'
                 f'<i class="tc-b"></i></div>')
    flag = f'<div class="tc-banner tc-{esc(tone)}">{esc(banner)}</div>' if banner else ""
    summary = (f"{head}: {names[0]} {means[0]:,.0f}, {names[1]} {means[1]:,.0f}"
               + (f"; {names[0]} {p:.0%} to win" if p is not None else ""))
    return (f'<div class="tc-card tc-pj" role="group" aria-label="{esc(summary)}">'
            f'<div class="tc-head"><span>{esc(head)}</span><span>{esc(right)}</span></div>'
            f'<div class="tc-pj-row">{side(0)}{pts(0)}{pts(1)}{side(1)}</div>{meter}{flag}</div>')
