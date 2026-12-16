"""The Heat check tab's court: every team as its pixel player, on fire after a winning streak, under a rain
cloud after a losing one. HTML for st.html (see heatcheck.py for the numbers, arcade.py for the styles).

Each card: rank and record, the player on its patch of hardwood with its weather, the name, the streak in
words, the season so far as a strip (a bar up for a win, down for a loss; the week being played blinks; the
weeks still to come are ticks), this week's game, and a badge for last week's highest or lowest score.
"""
from __future__ import annotations

from tradecalc.heatcheck import Form
from tradecalc.ui import sprites as S
from tradecalc.ui.arcade import crown_html, esc

TONE = {"fire": "tc-hot-t", "hot": "tc-hot-t", "rain": "tc-cold-t", "storm": "tc-cold-t"}


def scene(lk: S.Look, kit: S.Kit, f: Form) -> str:
    """The player on court with its weather (in the stage, 1em is one pixel of the player)."""
    top = S.HAIR_TOP[lk.hair]
    parts = []
    if f.state == "fire":
        parts.append('<span class="tc-px tc-fire"><i></i></span>')
    elif f.state == "hot":
        parts.append('<span class="tc-px tc-embers"><i></i></span>')
    parts.append(S.baller(lk, f.face, kit))
    parts.append(f'<span class="tc-px tc-dball{" tc-rest" if f.state in ("rain", "storm") else ""}"><i></i></span>')
    if f.state in ("rain", "storm"):
        parts.append(f'<span class="tc-px tc-cloud" style="top:{top - 9}em"><i></i></span>')
        parts.append(f'<span class="tc-px tc-rain" style="top:{top - 2}em"><i></i></span>')
        if f.state == "storm":
            parts.append(f'<span class="tc-px tc-bolt" style="top:{top - 5}em"><i></i></span>')
    if f.rank == 1 and f.results:
        parts.append(crown_html(lk))
    return f'<div class="tc-scene" aria-hidden="true"><div class="tc-stage">{"".join(parts)}</div></div>'


def season_strip(f: Form, n_weeks: int) -> str:
    """The season so far: a bar up for each win, down for each loss, a dash for a tie; the week being played
    blinks; ticks for the weeks to come."""
    marks = [{"W": "tc-w", "L": "tc-l", "T": "tc-t"}[r] for r in f.results]
    if f.week is not None and len(marks) < n_weeks:
        marks.append("tc-now")
    marks += [""] * max(n_weeks - len(marks), 0)
    cells = "".join(f'<i class="{c}"></i>' if c else "<i></i>" for c in marks)
    return f'<div class="tc-spark" style="--n:{max(n_weeks, len(marks))}" aria-hidden="true">{cells}</div>'


def _this_week(f: Form, names: dict) -> str:
    if f.week is None or f.p_week is None:
        return ""
    kind = f.streak[:1]
    n = int(f.streak[1:] or 0)
    goal = "to extend it" if kind == "W" and n >= 2 else "to snap it" if kind == "L" and n >= 2 else "to win"
    so_far = f" · {f.pts_week:,.0f}–{f.opp_pts_week:,.0f} so far" if (f.pts_week or f.opp_pts_week) else ""
    return f"Week {f.week} vs {esc(names.get(f.opp, '?'))}: {f.p_week:.0%} {goal}{esc(so_far)}"


def _summary(f: Form, names: dict) -> str:
    bits = [f"{f.rank}. {f.name}, {f.record}"]
    if f.streak:
        bits.append(f"{f.label.lower()} ({f.streak})")
    if f.week is not None and f.p_week is not None:
        bits.append(f"week {f.week} against {names.get(f.opp, '?')}: {f.p_week:.0%} to win")
    if f.hi_score:
        bits.append(f"high score last week, {f.last_pts:,.0f}")
    if f.brick:
        bits.append(f"low score last week, {f.last_pts:,.0f}")
    return "; ".join(bits)


def card(f: Form, lk: S.Look, kit: S.Kit, n_weeks: int, names: dict, *, me: bool = False, i: int = 0) -> str:
    you = '<span class="tc-1p">1P</span>' if me else ""
    state = f"{f.label} · {f.streak}" if f.streak else f.label
    badges = ""
    if f.hi_score:
        badges += f'<span class="tc-badge tc-hi">High score {f.last_pts:,.0f}</span>'
    if f.brick:
        badges += f'<span class="tc-badge tc-hc-rank">Brick {f.last_pts:,.0f}</span>'
    week = _this_week(f, names)
    return (f'<div class="tc-hc-card tc-st-{f.state}{" tc-me" if me else ""}" style="--i:{i}" role="group" '
            f'aria-label="{esc(_summary(f, names))}">'
            f'<div class="tc-hc-top" aria-hidden="true"><span class="tc-hc-rank">#{f.rank}</span>'
            f'<span>{you}{esc(f.record)}</span></div>'
            f'{scene(lk, kit, f)}'
            f'<div class="tc-hc-body" aria-hidden="true"><div class="tc-hc-name">{esc(f.name)}</div>'
            f'<div class="tc-hc-state {TONE.get(f.state, "")}">{esc(state)}</div>'
            f'{season_strip(f, n_weeks)}'
            + (f'<div class="tc-hc-week">{week}</div>' if week else "")
            + (f'<div class="tc-badges">{badges}</div>' if badges else "")
            + "</div></div>")


def court(forms: list[Form], looks: dict, kits: dict, n_weeks: int, me: int | None = None) -> str:
    """Every team's card, in standings order."""
    names = {f.team_id: f.name for f in forms}
    cards = "".join(card(f, looks[f.team_id], kits[f.team_id], n_weeks, names, me=f.team_id == me, i=i)
                    for i, f in enumerate(forms))
    return f'<div class="tc-hc-grid">{cards}</div>'


def legend() -> str:
    """What the effects mean, each with its own little picture."""
    def icon(cls: str, w: int, h: int, size: float) -> str:
        return f'<span class="tc-px {cls}" style="font-size:{size}px;width:{w}em;height:{h}em"><i></i></span>'

    items = [
        (icon("tc-fire", S.FLAME_W, S.FLAME_H, 1), "On fire: won 3+ straight"),
        (icon("tc-embers", S.FLAME_W, 6, 1), "Hot hand: won 2 straight"),
        (icon("tc-cloud", 18, 7, 1.5), "Under a cloud: lost 2 straight"),
        (icon("tc-cloud tc-storm-icon", 18, 7, 1.5), "In a slump: lost 3+ straight"),
        (icon("tc-crown", 11, 7, 2), "1st place"),
    ]
    return '<div class="tc-legend">' + "".join(f"<span>{i}{esc(t)}</span>" for i, t in items) + "</div>"
