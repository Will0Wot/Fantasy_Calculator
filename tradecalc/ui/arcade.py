"""Retro arcade look for the Streamlit app: the global stylesheet and the animated pieces.

inject(st), called once at the top of the page, adds the stylesheet (pixel font on headings, buttons, tabs and
scores; square panels with hard shadows; faint scanlines in the dark theme) and a few lines of script that
tell the CSS which theme is showing (Streamlit only exposes it to Python, and late).

versus(), trade_battle() and banner() return HTML for st.html. The animations are CSS only and play once,
when the element first appears: picking a different week or team replaces the element and plays it again,
an ordinary rerun does not. With "reduce motion" switched on, everything shows its final state at once.
Team and player names are escaped.
"""
from __future__ import annotations

import html
import math
from dataclasses import dataclass

from tradecalc.ui import sprites as S

FONT = '"TC Pixel", ui-monospace, Menlo, monospace'

# The two themes. p1/p2 are the left and right sides of a head-to-head (validated as a pair for colour-blind
# separation on both surfaces); good/bad/meh are verdict tones and always come with a symbol and a word.
LIGHT = {"text": "#1e1a33", "muted": "#59536f", "paper": "#f6f1e3", "panel": "#ebe2c8", "line": "#2b2545",
         "shadow": "#2b2545", "soft": "rgba(43, 37, 69, .28)", "hi": "#c2255c", "on-hi": "#ffffff",
         "p1": "#f2a600", "p1d": "#b97f00", "p2": "#ee7fac", "p2d": "#c25c88",
         "good": "#1d7a43", "bad": "#c92a3e", "meh": "#a35200", "scan": "transparent"}
DARK = {"text": "#f3efe0", "muted": "#b3acd6", "paper": "#13112a", "panel": "#201c44", "line": "#4d4685",
        "shadow": "#05040d", "soft": "rgba(5, 4, 13, .55)", "hi": "#ffcf3f", "on-hi": "#13112a",
        "p1": "#d28e05", "p1d": "#9c6904", "p2": "#e24d8b", "p2d": "#a8356a",
        "good": "#3ddc84", "bad": "#ff6b7a", "meh": "#ffa53d", "scan": "rgba(255, 255, 255, .035)"}


def _vars(t: dict) -> str:
    return "".join(f"--tc-{k}:{v};" for k, v in t.items())


_BTN = ":is([data-testid='stBaseButton-primary'],[data-testid='stBaseButton-secondary']," \
       "[data-testid='stBaseButton-primaryFormSubmit'],[data-testid='stBaseButton-secondaryFormSubmit'])"
_PRIMARY = ":is([data-testid='stBaseButton-primary'],[data-testid='stBaseButton-primaryFormSubmit'])"

CSS = """
@property --tc-n { syntax: "\\3c integer>"; inherits: false; initial-value: 0; }
:root { --tc-font: FONT; LIGHTVARS }
:root[data-tc-mode="dark"] { DARKVARS }
@media (prefers-color-scheme: dark) { :root:not([data-tc-mode]) { DARKVARS } }

/* ---- page ---------------------------------------------------------------------------------- */
[data-testid="stAppViewContainer"] {
  background-image: repeating-linear-gradient(to bottom, var(--tc-scan) 0 1px, transparent 1px 3px);
}
::selection { background: var(--tc-hi); color: var(--tc-on-hi); }
:focus-visible { outline: 2px dashed var(--tc-hi) !important; outline-offset: 2px; }
h1, h2, h3, h4, h5, h6 { font-synthesis: none; letter-spacing: .02em; }
:root[data-tc-mode="dark"] :is(h1, h2, h3) { text-shadow: .125em .125em 0 var(--tc-shadow); }
[data-testid="stSidebar"] { border-right: 3px solid var(--tc-line); }

/* ---- pixel font on short labels -------------------------------------------------------------- */
[data-testid="stMetricValue"], [data-testid="stMetricValue"] *, [data-testid="stTab"] p, BTN p,
[data-testid="stSpinner"] p, .tc-pixel {
  font-family: var(--tc-font) !important; font-synthesis: none; font-weight: 400 !important;
}

/* ---- buttons: chunky, and they press in --------------------------------------------------------- */
BTN {
  border: 2px solid var(--tc-line) !important; box-shadow: 4px 4px 0 var(--tc-shadow);
  transition: transform 80ms steps(2), box-shadow 80ms steps(2);
}
BTN:hover:not(:disabled) { transform: translate(-1px, -1px); box-shadow: 5px 5px 0 var(--tc-shadow); }
BTN:active:not(:disabled) { transform: translate(4px, 4px); box-shadow: 0 0 0 var(--tc-shadow); }
BTN:disabled { box-shadow: none; }
BTN p { font-size: 12px !important; text-transform: uppercase; letter-spacing: .04em; }
PRIMARY, PRIMARY p { color: var(--tc-on-hi) !important; }

/* ---- tabs: a game menu with a blinking cursor ------------------------------------------------------ */
[data-testid="stTab"] p { font-size: 12px !important; }
[data-testid="stTab"] p::before { content: "►"; display: inline-block; width: 1.25em; visibility: hidden; }
[data-testid="stTab"][aria-selected="true"] p { color: var(--tc-hi); }
[data-testid="stTab"][aria-selected="true"] p::before { visibility: visible; animation: tc-blink 1s steps(1) 4; }
[data-baseweb="tab-highlight"] { height: 4px !important; background-color: var(--tc-hi) !important; }
[data-baseweb="tab-border"] { height: 2px !important; background-color: var(--tc-line) !important; }

/* ---- panels ---------------------------------------------------------------------------------- */
[data-testid="stMetric"] {
  background: var(--tc-panel); border: 2px solid var(--tc-line); box-shadow: 4px 4px 0 var(--tc-soft);
  padding: 10px 12px 8px;
}
[data-testid="stMetricValue"] { line-height: 1.35; }
/* The pixel font is wider than the sans-serif: let long values wrap instead of being cut off. */
[data-testid="stMetricValue"] > div, [data-testid="stMetricValue"] p { white-space: normal !important; overflow: visible !important;
  text-overflow: clip !important; }
[data-testid="stExpander"] details { border: 2px solid var(--tc-line) !important; box-shadow: 4px 4px 0 var(--tc-soft); }
[data-testid="stExpander"] summary:hover { color: var(--tc-hi); }
[data-testid="stDataFrameResizable"] { box-shadow: 4px 4px 0 var(--tc-soft); }
[data-testid="stAlertContainer"] { box-shadow: inset 4px 0 0 currentColor; }
[data-testid="stToast"] { border: 2px solid var(--tc-line); box-shadow: 4px 4px 0 var(--tc-shadow); }
[data-testid="stSpinner"] p { font-size: 12px !important; text-transform: uppercase; }
[data-testid="stSpinner"] p::after { content: " ▮"; animation: tc-blink .8s steps(1) infinite; }

/* ---- shared pieces --------------------------------------------------------------------------- */
.tc-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.tc-card {
  position: relative; color: var(--tc-text); background: var(--tc-panel); border: 3px solid var(--tc-line);
  box-shadow: 6px 6px 0 var(--tc-shadow); padding: 12px 16px 16px; margin: 2px 8px 10px 0;
  container-type: inline-size; overflow: hidden; max-width: 980px;
}
.tc-head {
  display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 8px;
  font: 12px/1.4 var(--tc-font); color: var(--tc-muted); text-transform: uppercase; letter-spacing: .04em;
}
.tc-live { color: var(--tc-bad); animation: tc-blink 1s steps(1) 6; }
.tc-good { color: var(--tc-good); } .tc-bad { color: var(--tc-bad); } .tc-meh { color: var(--tc-meh); }
.tc-hi { color: var(--tc-hi); }

/* ---- head-to-head ---------------------------------------------------------------------------- */
.tc-ring { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: end; gap: 8px; }
.tc-f { display: flex; flex-direction: column; align-items: center; text-align: center; min-width: 0; }
.tc-f1 { --tc-side: var(--tc-p1); --tc-side-2: var(--tc-p1d); }
.tc-f2 { --tc-side: var(--tc-p2); --tc-side-2: var(--tc-p2d); }
.tc-spr { position: relative; padding-top: 22px; }
.tc-f1 .tc-in { animation: tc-in-l .5s steps(5) both; }
.tc-f2 .tc-in { animation: tc-in-r .5s steps(5) both; }
.tc-px { display: inline-block; position: relative; vertical-align: bottom; }
.tc-px > i { position: absolute; left: -1em; top: -1em; width: 1em; height: 1em; }
.tc-mascot { display: block; }
.tc-bob { animation: tc-bob .6s steps(1) .6s 5; }
.tc-happy .tc-bob { animation: tc-jump .5s steps(3) 2.1s 4; }
.tc-sad .tc-bob { animation: tc-sag .5s steps(2) 2.1s both; }
.tc-wow .tc-bob { animation: tc-shake .3s steps(3) 2.1s 3; }
.tc-crown { position: absolute; left: 50%; top: 0; transform: translateX(-50%); animation: tc-drop .5s steps(5) 2s both; }
.tc-name { font: 16px/1.25 var(--tc-font); margin-top: 6px; max-width: 100%; overflow-wrap: break-word; }
.tc-name::after { content: ""; display: block; width: 3em; height: 4px; margin: 4px auto 0; background: var(--tc-side); }
.tc-sub, .tc-detail { font-size: .8rem; line-height: 1.3; color: var(--tc-muted); min-height: 1.3em; }
.tc-score { font: 32px/1.15 var(--tc-font); margin-top: 6px; white-space: nowrap; }
.tc-unit { font-size: 12px; margin-left: 4px; color: var(--tc-muted); }
.tc-num { --tc-n: var(--to); counter-reset: tcn var(--tc-n); animation: tc-count 1.2s steps(24) .5s both; }
.tc-num::after { content: counter(tcn); }
.tc-mid { display: flex; flex-direction: column; align-items: center; gap: 8px; align-self: center; padding-top: 22px; }
.tc-vs {
  font: 32px/1 var(--tc-font); color: var(--tc-hi); text-shadow: .125em .125em 0 var(--tc-shadow);
  animation: tc-pop .45s steps(4) .35s both, tc-blink .5s steps(1) .9s 3;
}
.tc-ball { animation: tc-bounce .5s steps(4) .9s 4; }
.tc-meter-labels { display: flex; justify-content: space-between; margin-top: 14px; font: 12px/1.6 var(--tc-font); }
.tc-meter { display: flex; gap: 2px; height: 16px; border: 2px solid var(--tc-line); background: var(--tc-paper); }
.tc-meter i { display: block; }
.tc-meter .tc-a { background: var(--tc-p1); flex: 0 0 calc(var(--p) * 1% - 1px); animation: tc-meter .9s steps(9) 1.1s both; }
.tc-meter .tc-b { background: var(--tc-p2); flex: 1 1 0; }
.tc-banner {
  margin: 14px auto 0; width: fit-content; max-width: 100%; text-align: center; padding: 6px 12px;
  font: 16px/1.35 var(--tc-font); text-transform: uppercase; border: 2px solid currentColor;
  background: var(--tc-paper); animation: tc-pop .4s steps(4) 2s both;
}

/* ---- trade check ------------------------------------------------------------------------------ */
.tc-trade { animation: tc-shake .3s steps(3) 1.65s 1; }
.tc-delta { font: 32px/1.15 var(--tc-font); margin-top: 6px; white-space: nowrap; animation: tc-float .6s steps(4) .7s both; }
.tc-swap { font: 24px/1.1 var(--tc-font); color: var(--tc-muted); animation: tc-pop .45s steps(4) .35s both; }
.tc-stamp-row { display: flex; justify-content: center; margin-top: 16px; }
.tc-stamp {
  font: 24px/1 var(--tc-font); padding: 10px 18px 8px; border: 4px solid currentColor; background: var(--tc-paper);
  box-shadow: 4px 4px 0 var(--tc-shadow); transform: rotate(-6deg); animation: tc-stamp .45s steps(5) 1.2s both;
}
.tc-burst { position: absolute; left: 50%; bottom: 40px; width: 0; height: 0; pointer-events: none; }
.tc-burst > * {
  position: absolute; left: -6px; top: -6px; opacity: 0;
  animation: tc-fly 1s steps(8) var(--d, 1.65s) forwards;
}
.tc-confetti { width: 8px; height: 8px; background: var(--c); }

/* ---- banners --------------------------------------------------------------------------------- */
.tc-flag { display: flex; align-items: center; gap: 16px; }
.tc-flag > div:last-child { min-width: 0; }
.tc-flag .tc-icon { flex: none; animation: tc-drop .5s steps(5) .2s both; }
.tc-kicker { font: 12px/1.5 var(--tc-font); color: var(--tc-muted); text-transform: uppercase; letter-spacing: .04em; }
.tc-big { font: 24px/1.25 var(--tc-font); overflow-wrap: break-word; animation: tc-pop .4s steps(4) .45s both; }
.tc-small { font-size: .9rem; margin-top: 2px; }

@container (max-width: 520px) {
  .tc-score, .tc-delta, .tc-vs { font-size: 24px; }
  .tc-name { font-size: 12px; }
  .tc-mascot { font-size: 3px !important; }
  .tc-big { font-size: 16px; }
}
/* A narrow title card (two side by side on a mid-size screen): the picture goes above the words, so a
   long team name gets the card's full width instead of breaking mid-word. */
@container (max-width: 380px) {
  .tc-flag { flex-direction: column; align-items: flex-start; gap: 8px; }
}

@keyframes tc-in-l { from { transform: translateX(-140%); opacity: 0; } }
@keyframes tc-in-r { from { transform: translateX(140%); opacity: 0; } }
@keyframes tc-pop { 0% { transform: scale(2.4); opacity: 0; } 70% { transform: scale(.92); opacity: 1; } }
@keyframes tc-blink { 50% { opacity: 0; } }
@keyframes tc-bob { 50% { transform: translateY(-2px); } }
@keyframes tc-jump { 50% { transform: translateY(-12px); } }
@keyframes tc-sag { to { transform: translateY(4px) rotate(-8deg); } }
@keyframes tc-shake { 25% { transform: translate(-3px, 2px); } 50% { transform: translate(3px, -2px); } 75% { transform: translate(-2px, -1px); } }
@keyframes tc-drop { from { transform: translate(-50%, -36px); opacity: 0; } }
@keyframes tc-bounce { 50% { transform: translateY(-14px); } }
@keyframes tc-count { from { --tc-n: 0; } }
@keyframes tc-meter { from { flex-basis: calc(50% - 1px); } }
@keyframes tc-float { from { transform: translateY(16px); opacity: 0; } }
@keyframes tc-stamp { 0% { transform: rotate(-6deg) scale(3); opacity: 0; } 70% { transform: rotate(-6deg) scale(.92); opacity: 1; } 100% { transform: rotate(-6deg) scale(1); opacity: 1; } }
@keyframes tc-fly { 0% { transform: translate(0, 0); opacity: 1; } 100% { transform: translate(var(--dx), var(--dy)); opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  .tc-card, .tc-card *, [data-testid="stTab"] p::before, [data-testid="stSpinner"] p::after { animation: none !important; }
  .tc-burst { display: none; }
  BTN { transition: none !important; }
}
"""

MODE_SCRIPT = """<script>
(() => {
  const root = document.documentElement;
  if (root.dataset.tcWatch) return;
  root.dataset.tcWatch = "1";
  const look = () => {
    const app = document.querySelector('[data-testid="stApp"]');
    const m = app && getComputedStyle(app).backgroundColor.match(/[\\d.]+/g);
    if (!m) return;
    const mode = 0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] < 128 ? "dark" : "light";
    if (root.dataset.tcMode !== mode) root.dataset.tcMode = mode;
  };
  look();
  setInterval(look, 500);
})();
</script>"""


_COIN = S.outlined(S.COIN)


def css() -> str:
    """The stylesheet. It must not contain "<": Streamlit's sanitizer drops a style block that does (the
    integer syntax above is written with the CSS escape for it). The coin is drawn here once, since a burst
    shows ten of them."""
    return (CSS.replace("LIGHTVARS", _vars(LIGHT)).replace("DARKVARS", _vars(DARK)).replace("FONT", FONT)
            .replace("PRIMARY", _PRIMARY).replace("BTN", _BTN)
            + f".tc-coin > i {{ box-shadow: {S.shadows(_COIN)}; }}")


def inject(st) -> None:
    """The stylesheet (no space on the page) and the theme watcher (in the sidebar, out of the way)."""
    st.html(f"<style>{css()}</style>")
    st.sidebar.html(MODE_SCRIPT, unsafe_allow_javascript=True)


# ------------------------------------------------------------------------------------- building blocks
def esc(s) -> str:
    return html.escape(str(s), quote=True)


def _count(n: float | None, unit: str = "") -> str:
    """A number that counts up from zero when the piece appears (whole numbers only)."""
    if n is None or (isinstance(n, float) and math.isnan(n)):
        return '<span class="tc-score">–</span>'
    v = max(0, int(round(n)))
    u = f'<span class="tc-unit">{esc(unit)}</span>' if unit else ""
    return f'<span class="tc-score"><span class="tc-num" style="--to:{v}" aria-hidden="true"></span>{u}' \
           f'<span class="tc-sr">{v:,} {esc(unit)}</span></span>'


@dataclass
class Fighter:
    """One side of a head-to-head."""
    name: str
    seed: str                      # picks the mascot's look; a team keeps it everywhere
    points: float | None = None    # the big number (projected or final)
    sub: str = ""                  # under the name: record, "you"
    detail: str = ""               # under the number: range, projection
    mood: str = "ready"            # ready, happy, sad, wow
    crown: bool = False


def _fighter(f: Fighter, side: int, unit: str = "PTS") -> str:
    crown = S.art(S.outlined(S.CROWN), 3, "tc-crown") if f.crown else ""
    return (f'<div class="tc-f tc-f{side} tc-{esc(f.mood)}">'
            f'<div class="tc-spr"><div class="tc-in"><div class="tc-bob">{S.mascot(f.seed, f.mood)}</div></div>'
            f'{crown}</div>'
            f'<div class="tc-name">{esc(f.name)}</div><div class="tc-sub">{esc(f.sub)}</div>'
            f'{_count(f.points, unit)}<div class="tc-detail">{esc(f.detail)}</div></div>')


def versus(left: Fighter, right: Fighter, p_left: float | None, *, head: str = "", live: bool = False,
           banner: str = "", tone: str = "hi", unit: str = "PTS", meter_labels: tuple[str, str] | None = None) -> str:
    """Two mascots face off: names, points counting up, a win-chance meter that settles from 50/50, then a
    banner. p_left is the left side's chance (0-1); None hides the meter."""
    p = None if p_left is None or math.isnan(p_left) else min(max(float(p_left), 0.0), 1.0)
    live_tag = '<span class="tc-live">● LIVE</span>' if live else ""
    meter = ""
    if p is not None:
        la, lb = meter_labels or (f"{p:.0%}", f"{1 - p:.0%}")
        meter = (f'<div class="tc-meter-labels" aria-hidden="true"><span>{esc(la)}</span><span>{esc(lb)}</span></div>'
                 f'<div class="tc-meter" style="--p:{p * 100:.1f}" aria-hidden="true"><i class="tc-a"></i>'
                 f'<i class="tc-b"></i></div>')
    summary = f"{left.name} vs {right.name}" + (f": {left.name} {p:.0%} to win" if p is not None else "")
    ball = S.art(S.outlined(S.BALL), 3, "tc-ball")
    flag = f'<div class="tc-banner tc-{esc(tone)}">{esc(banner)}</div>' if banner else ""
    return (f'<div class="tc-card" role="group" aria-label="{esc(summary)}">'
            f'<div class="tc-head"><span>{esc(head)}</span>{live_tag}</div>'
            f'<div class="tc-ring">{_fighter(left, 1, unit)}'
            f'<div class="tc-mid"><div class="tc-vs" aria-hidden="true">VS</div>{ball}</div>'
            f'{_fighter(right, 2, unit)}</div>{meter}{flag}</div>')


VERDICTS = {"ACCEPT": ("good", "✓"), "DECLINE": ("bad", "✗"), "FAIR-ISH": ("meh", "≈")}


def _burst(kind: str, n: int = 10) -> str:
    """Coins or confetti flying out from the bottom centre (positions are fixed, so it renders the same)."""
    parts = []
    colors = ["var(--tc-p1)", "var(--tc-p2)", "var(--tc-hi)", "var(--tc-good)"]
    for i in range(n):
        a = math.pi * (0.15 + 0.7 * i / max(n - 1, 1))
        r = 90 + 50 * ((i * 7) % 3)
        dx, dy = -math.cos(a) * r * 1.6, -math.sin(a) * r
        style = f"--dx:{dx:.0f}px;--dy:{dy:.0f}px;--d:{1.65 + 0.04 * (i % 4):.2f}s"
        if kind == "coins":
            parts.append(f'<span class="tc-px tc-coin" style="{style};font-size:2px;width:{len(_COIN[0])}em;'
                         f'height:{len(_COIN)}em"><i></i></span>')
        else:
            parts.append(f'<span class="tc-confetti" style="{style};--c:{colors[i % 4]}"></span>')
    return f'<div class="tc-burst" aria-hidden="true">{"".join(parts)}</div>'


def trade_battle(you: Fighter, them: Fighter, d_you: float, d_them: float, verdict: str, *,
                 pts_you: float | None = None, pts_them: float | None = None, head: str = "Trade check") -> str:
    """The trade as a face-off: each side's change in expected wins floats up, then the verdict is stamped.
    ACCEPT throws coins."""
    tone, mark = VERDICTS.get(verdict, ("hi", "?"))

    def side(f: Fighter, d: float, pts: float | None, n: int) -> str:
        t = "good" if d > 0.005 else "bad" if d < -0.005 else "meh"
        extra = f"{pts:+.1f} pts/week" if pts is not None else f.detail
        return (f'<div class="tc-f tc-f{n} tc-{esc(f.mood)}">'
                f'<div class="tc-spr"><div class="tc-in"><div class="tc-bob">{S.mascot(f.seed, f.mood)}</div></div></div>'
                f'<div class="tc-name">{esc(f.name)}</div><div class="tc-sub">{esc(f.sub)}</div>'
                f'<div class="tc-delta tc-{t}">{d:+.2f}<span class="tc-unit">WINS</span></div>'
                f'<div class="tc-detail">{esc(extra)}</div></div>')

    summary = f"{verdict}: {you.name} {d_you:+.2f} expected wins, {them.name} {d_them:+.2f}"
    coins = _burst("coins", 10) if verdict == "ACCEPT" else ""
    return (f'<div class="tc-card tc-trade" role="group" aria-label="{esc(summary)}">'
            f'<div class="tc-head"><span>{esc(head)}</span><span>rest of season</span></div>'
            f'<div class="tc-ring">{side(you, d_you, pts_you, 1)}'
            f'<div class="tc-mid"><div class="tc-swap" aria-hidden="true">→<br>←</div></div>'
            f'{side(them, d_them, pts_them, 2)}</div>'
            f'<div class="tc-stamp-row"><div class="tc-stamp tc-{tone}">{mark} {esc(verdict)}</div></div>'
            f'{coins}</div>')


def banner(kicker: str, big: str, small: str = "", *, icon: str = "trophy", tone: str = "hi",
           mascot: tuple[str, str] | None = None, burst: str | None = None) -> str:
    """A title card: a sprite (or a team's mascot: (seed, mood)), a small label, a big line and a detail."""
    art = {"trophy": S.art(S.outlined(S.TROPHY), 5), "crown": S.art(S.outlined(S.CROWN), 6),
           "coin": S.art(S.outlined(S.COIN), 6)}.get(icon, "")
    if mascot:
        art = f'<div class="tc-f1">{S.mascot(mascot[0], mascot[1], 4)}</div>'
    extra = _burst(burst, 12) if burst else ""
    return (f'<div class="tc-card tc-flag-card"><div class="tc-flag"><div class="tc-icon">{art}</div>'
            f'<div><div class="tc-kicker">{esc(kicker)}</div><div class="tc-big tc-{esc(tone)}">{esc(big)}</div>'
            f'<div class="tc-small">{esc(small)}</div></div></div>{extra}</div>')


def theme_type(st) -> str:
    """"light" or "dark" as Streamlit reports it (it can lag a theme switch by a rerun)."""
    try:
        return "dark" if st.context.theme.type == "dark" else "light"
    except Exception:  # noqa: BLE001 - no browser context (tests)
        return "light"


def sides(st) -> tuple[str, str]:
    """The left and right head-to-head colours for charts next to a head-to-head card."""
    t = DARK if theme_type(st) == "dark" else LIGHT
    return t["p1"], t["p2"]


# Sequential blue for heatmaps: light to dark on the cream page; on the dark page the low end sits near the
# background and the high end is brightest.
SEQ_BLUE = {"light": ["#cce3fd", "#0e3d7e"], "dark": ["#1a2a55", "#9dc8f7"]}


def team_seed(league_key: str, team_id) -> str:
    """The mascot seed for a team: stable for the team, different across leagues. An id read from a CSV as a
    float (5.0) gives the same seed as the whole number, so a team keeps its mascot on every tab."""
    try:
        f = float(team_id)
        if f == int(f):
            team_id = int(f)
    except (TypeError, ValueError, OverflowError):
        pass
    return f"{league_key}:{team_id}"


def odds_banner(p: float) -> tuple[str, str]:
    """Banner text and tone for a chance to win, from the left side's point of view."""
    if p >= 0.55:
        return f"Favored · {p:.0%} to win", "good"
    if p <= 0.45:
        return f"Underdog · {p:.0%} to win", "bad"
    return f"Toss-up · {p:.0%} to win", "meh"
