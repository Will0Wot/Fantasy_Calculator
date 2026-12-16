"""Retro arcade look for the Streamlit app, 90s basketball edition: the global stylesheet and the pieces.

inject(st), called once at the top of the page, adds the stylesheet (pixel font on headings, buttons, tabs and
scores; square panels with hard shadows; tabs that crackle with electricity on hover; faint scanlines in the
dark theme; every team's pixel player and its effects) and a few lines of script that tell the CSS which theme
is showing (Streamlit only exposes it to Python, and late).

versus(), banner(), scoreboard() and wordmark() return HTML for st.html. The entrance animations are CSS
only and play once, when the element first appears: picking a different week or team replaces the element
and plays it again, an ordinary rerun does not. With "reduce motion" switched on, everything shows its final
state at once. Team and player names are escaped.
"""
from __future__ import annotations

import html
import math
from dataclasses import dataclass

from tradecalc.ui import sprites as S

FONT = '"TC Pixel", ui-monospace, Menlo, monospace'

# The two themes. p1/p2 are the left and right sides of a head-to-head (validated as a pair for colour-blind
# separation on both surfaces); good/bad/meh are verdict tones and always come with a symbol and a word.
# 90s accents: teal and purple (stripes, shadows), zap/zap2 (the electric tab hover), fire/cold (text on the
# Heat check, at least 4.5:1 on paper and panel).
LIGHT = {"text": "#1e1a33", "muted": "#59536f", "paper": "#f6f1e3", "panel": "#ebe2c8", "line": "#2b2545",
         "shadow": "#2b2545", "soft": "rgba(43, 37, 69, .28)", "hi": "#c2255c", "on-hi": "#ffffff",
         "p1": "#f2a600", "p1d": "#b97f00", "p2": "#ee7fac", "p2d": "#c25c88",
         "good": "#1d7a43", "bad": "#c92a3e", "meh": "#a35200", "scan": "transparent",
         "teal": "#007a7e", "purple": "#5b2a86", "zap": "#006d77", "zap2": "#c2255c",
         "fire": "#a83a0c", "cold": "#1d57b0"}
DARK = {"text": "#f3efe0", "muted": "#b3acd6", "paper": "#13112a", "panel": "#201c44", "line": "#4d4685",
        "shadow": "#05040d", "soft": "rgba(5, 4, 13, .55)", "hi": "#ffcf3f", "on-hi": "#13112a",
        "p1": "#d28e05", "p1d": "#9c6904", "p2": "#e24d8b", "p2d": "#a8356a",
        "good": "#3ddc84", "bad": "#ff6b7a", "meh": "#ffa53d", "scan": "rgba(255, 255, 255, .035)",
        "teal": "#2de2e6", "purple": "#b18cff", "zap": "#4ff4ff", "zap2": "#ff6fd0",
        "fire": "#ffa24a", "cold": "#8ec5ff"}


def _vars(t: dict) -> str:
    return "".join(f"--tc-{k}:{v};" for k, v in t.items())


def _zigzag(phase: int, n: int = 8) -> str:
    """A lightning line as a clip-path polygon: n teeth, flipped when phase is 1."""
    top = [(100 * i / n, 0 if (i + phase) % 2 else 55) for i in range(n + 1)]
    pts = top + [(x, y + 45) for x, y in reversed(top)]
    return "polygon(" + ", ".join(f"{x:g}% {y:g}%" for x, y in pts) + ")"


_BTN = ":is([data-testid='stBaseButton-primary'],[data-testid='stBaseButton-secondary']," \
       "[data-testid='stBaseButton-primaryFormSubmit'],[data-testid='stBaseButton-secondaryFormSubmit'])"
_PRIMARY = ":is([data-testid='stBaseButton-primary'],[data-testid='stBaseButton-primaryFormSubmit'])"
_TAB = '[data-testid="stTab"]'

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
[data-testid="stMetricValue"], [data-testid="stMetricValue"] *, TAB p, BTN p,
[data-testid="stSpinner"] p, [data-testid="stExpander"] summary p, .tc-pixel {
  font-family: var(--tc-font) !important; font-synthesis: none; font-weight: 400 !important;
}
[data-testid="stExpander"] summary p { font-size: 12px !important; text-transform: uppercase; letter-spacing: .04em; }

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

/* ---- tabs: a game menu with a blinking cursor; hovering one crackles with electricity --------------- */
TAB { position: relative; }
TAB p { position: relative; font-size: 12px !important; text-transform: uppercase; letter-spacing: .04em; }
TAB p::before { content: "►"; display: inline-block; width: 1.25em; visibility: hidden; }
TAB[aria-selected="true"] p { color: var(--tc-hi); }
TAB[aria-selected="true"] p::before { visibility: visible; animation: tc-blink 1s steps(1) 4; }
TAB:hover p { color: var(--tc-zap); animation: tc-zap .5s steps(1) both, tc-buzz 2.4s steps(1) .5s infinite; }
TAB::after {                       /* the current: a zigzag under the label that flips back and forth */
  content: ""; position: absolute; left: 12%; right: 12%; bottom: 3px; height: 6px; pointer-events: none;
  background: var(--tc-zap); clip-path: ZIGZAG0; opacity: 0;
}
TAB:hover::after { opacity: 1; animation: tc-arc .24s steps(1) infinite; }
TAB p::after {                     /* sparks jumping off the end of the label */
  content: ""; position: absolute; right: -6px; top: 0; width: 2px; height: 2px; pointer-events: none; opacity: 0;
}
TAB:hover p::after { opacity: 1; animation: tc-spark .36s steps(1) infinite; }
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

/* ---- sidebar wordmark: a 90s jersey script, slanted, with a two-colour drop shadow ----------------- */
.tc-wm { container-type: inline-size; margin: 4px 0 0; }
.tc-wordmark { display: flex; align-items: center; gap: 8px; }
.tc-wordmark .tc-px { flex: none; font-size: 3px; }
.tc-wm-text {
  font: 24px/1.15 var(--tc-font); color: var(--tc-hi); text-transform: uppercase; letter-spacing: .02em;
  transform: skewX(-8deg); text-shadow: 2px 2px 0 var(--tc-teal), 4px 4px 0 var(--tc-purple);
}
/* The pixel font stays sharp at whole steps (24, 16, 12): pick the biggest that fits the sidebar. */
@container (max-width: 230px) { .tc-wm-text { font-size: 16px; } .tc-wordmark .tc-px { font-size: 2px; } }
@container (max-width: 150px) { .tc-wm-text { font-size: 12px; } }
.tc-stripes {
  height: 6px; margin: 10px 0 6px;
  background: linear-gradient(to bottom, var(--tc-teal) 0 2px, var(--tc-purple) 2px 4px, #e8762c 4px 6px);
}

/* ---- scoreboard: amber lights on black, the same in both themes ----------------------------------- */
.tc-board {
  display: flex; flex-wrap: wrap; gap: 3px; margin: 0 8px 10px 0; background: #2b2545;
  border: 3px solid #2b2545; box-shadow: 4px 4px 0 var(--tc-soft);
}
.tc-cell { position: relative; flex: 1 1 auto; min-width: 0; padding: 6px 12px 8px; background: #0d0b14; }
.tc-cell::after {                  /* the rows of bulbs */
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(to bottom, transparent 0 1px, rgba(13, 11, 20, .35) 1px 2px);
}
.tc-lbl { display: block; font: 12px/1.4 var(--tc-font); color: #c48f2e; text-transform: uppercase; letter-spacing: .06em; }
.tc-val {
  display: block; font: 16px/1.35 var(--tc-font); color: #ffb000; text-transform: uppercase; overflow-wrap: anywhere;
  text-shadow: 0 0 6px rgba(255, 176, 0, .5);
}
.tc-val small { font-size: 12px; color: #c48f2e; text-shadow: none; }
.tc-board-note { flex-basis: 100%; font-size: .8rem; color: #e9dcc0; background: #0d0b14; padding: 4px 12px 6px; }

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
.tc-px { display: inline-block; position: relative; vertical-align: bottom; }
.tc-px > i { position: absolute; left: -1em; top: -1em; width: 1em; height: 1em; }

/* ---- head-to-head ---------------------------------------------------------------------------- */
.tc-ring { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: end; gap: 8px; }
.tc-f { display: flex; flex-direction: column; align-items: center; text-align: center; min-width: 0; }
.tc-f1 { --tc-side: var(--tc-p1); --tc-side-2: var(--tc-p1d); }
.tc-f2 { --tc-side: var(--tc-p2); --tc-side-2: var(--tc-p2d); }
.tc-spr { position: relative; padding-top: 7em; font-size: 3px; }     /* 1em = one pixel of the player */
.tc-spr .tc-bl { display: block; }
.tc-f1 .tc-in { animation: tc-in-l .5s steps(5) both; }
.tc-f2 .tc-in { animation: tc-in-r .5s steps(5) both; }
.tc-bob { animation: tc-bob .6s steps(1) .6s 5; }
.tc-happy .tc-bob { animation: tc-jump .5s steps(3) 2.1s 4; }
.tc-sad .tc-bob { animation: tc-sag .5s steps(2) 2.1s both; }
.tc-wow .tc-bob { animation: tc-shake .3s steps(3) 2.1s 3; }
.tc-spr .tc-crown { position: absolute; left: 50%; transform: translateX(-50%); animation: tc-drop .5s steps(5) 2s both; }
.tc-name { font: 16px/1.25 var(--tc-font); margin-top: 6px; max-width: 100%; overflow-wrap: break-word; }
.tc-name::after { content: ""; display: block; width: 3em; height: 4px; margin: 4px auto 0; background: var(--tc-side); }
.tc-sub, .tc-detail { font-size: .8rem; line-height: 1.3; color: var(--tc-muted); min-height: 1.3em; }
.tc-score { font: 32px/1.15 var(--tc-font); margin-top: 6px; white-space: nowrap; }
.tc-unit { font-size: 12px; margin-left: 4px; color: var(--tc-muted); }
.tc-num { --tc-n: var(--to); counter-reset: tcn var(--tc-n); animation: tc-count 1.2s steps(24) .5s both; }
.tc-num::after { content: counter(tcn); }
.tc-mid { display: flex; flex-direction: column; align-items: center; gap: 8px; align-self: center; padding-top: 22px; }
.tc-vs {
  font: 32px/1 var(--tc-font); color: var(--tc-hi); transform: skewX(-8deg);
  text-shadow: 2px 2px 0 var(--tc-teal), 4px 4px 0 var(--tc-purple);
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
.tc-burst { position: absolute; left: 50%; bottom: 40px; width: 0; height: 0; pointer-events: none; }
.tc-burst > * {
  position: absolute; left: -6px; top: -6px; opacity: 0;
  animation: tc-fly 1s steps(8) var(--d, 1.65s) forwards;
}
.tc-confetti { width: 8px; height: 8px; background: var(--c); }

/* ---- the live court (Matchup): an arena scoreboard over the court, the last plays under it ------------- */
.tc-lc-board {
  display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto minmax(0, 1fr); grid-template-areas: "a x m y b";
  align-items: center; gap: 4px 14px; padding: 8px 12px; background: #0d0b14; border: 3px solid var(--tc-line);
}
.tc-lc-a { grid-area: a; min-width: 0; text-align: right; } .tc-lc-b { grid-area: b; min-width: 0; }
.tc-lc-x { grid-area: x; } .tc-lc-y { grid-area: y; } .tc-lc-m { grid-area: m; text-align: center; }
.tc-lc-name { display: block; font: 16px/1.25 var(--tc-font); color: #f3efe0; text-transform: uppercase; overflow-wrap: anywhere; }
.tc-lc-tag { display: block; min-height: 1.5em; font: 12px/1.5 var(--tc-font); color: #c48f2e; text-transform: uppercase; }
.tc-lc-pts {
  display: block; min-width: 3ch; text-align: center; font: 32px/1 var(--tc-font); color: #ffb000;
  text-shadow: 0 0 6px rgba(255, 176, 0, .5);
}
.tc-lc-x::after, .tc-lc-y::after { content: ""; display: block; height: 4px; margin-top: 6px; background: var(--tc-side); }
.tc-lc-m .tc-lbl { color: #c48f2e; }
.tc-lc-day { display: block; font: 16px/1.3 var(--tc-font); color: #ffb000; white-space: nowrap; }
.tc-lc-flash { animation: tc-lc-flash .3s steps(1) 4; }
.tc-lc-stage {
  position: relative; margin-top: 8px; border: 3px solid var(--tc-line); line-height: 0;
  background: linear-gradient(#1a1433 0 39%, #0d0b14 39% 48%, #d8a066 48%);
}
.tc-lc-stage canvas { display: block; width: 100%; height: auto; aspect-ratio: 16 / 9; image-rendering: pixelated; }
.tc-lc-stage::after {             /* the screen's scanlines */
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(to bottom, transparent 0 2px, rgba(0, 0, 0, .1) 2px 3px);
}
.tc-lc-ticker { list-style: none; margin: 10px 0 0; padding: 0; font: 12px/1.6 var(--tc-font); text-transform: uppercase; }
.tc-lc-ticker li { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; padding: 2px 0; color: var(--tc-muted); }
.tc-lc-ticker li:first-child { color: var(--tc-text); }
.tc-lc-ticker b { font-weight: 400; min-width: 3ch; }
.tc-lc-sw { flex: none; width: 10px; height: 10px; background: var(--tc-side); border: 2px solid var(--tc-line); }
.tc-lc-plus { margin-left: auto; color: var(--tc-text); }
.tc-lc-note { margin-top: 6px; font-size: .8rem; color: var(--tc-muted); }
.tc-lc-ctl { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.tc-lc-ctl button {
  font: 12px/1 var(--tc-font); text-transform: uppercase; letter-spacing: .04em; padding: 8px 14px; cursor: pointer;
  color: var(--tc-text); background: var(--tc-paper); border: 2px solid var(--tc-line); box-shadow: 3px 3px 0 var(--tc-shadow);
}
.tc-lc-ctl button:hover { color: var(--tc-on-hi); background: var(--tc-hi); }
.tc-lc-ctl button:active { transform: translate(2px, 2px); box-shadow: 1px 1px 0 var(--tc-shadow); }
.tc-lc-ctl button:focus-visible { outline: 3px solid var(--tc-hi); outline-offset: 2px; }
.tc-lc-off { display: none !important; }
.tc-pj-row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1fr); grid-template-areas: "a x y b";
  align-items: end; gap: 6px 18px;
}
.tc-pj-a { grid-area: a; min-width: 0; } .tc-pj-b { grid-area: b; min-width: 0; text-align: right; }
.tc-pj-x { grid-area: x; } .tc-pj-y { grid-area: y; }
.tc-pj-name { font: 16px/1.25 var(--tc-font); overflow-wrap: anywhere; }
.tc-pj-name::after { content: ""; display: block; width: 3em; height: 4px; margin-top: 4px; background: var(--tc-side); }
.tc-pj-b .tc-pj-name::after { margin-left: auto; }
.tc-pj-pts { font: 32px/1.1 var(--tc-font); white-space: nowrap; }
@container (max-width: 560px) {
  .tc-lc-board { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: "m m" "a b" "x y"; gap: 6px 14px; }
  .tc-lc-m { display: flex; justify-content: center; align-items: baseline; gap: 10px; padding-bottom: 4px;
             border-bottom: 1px solid #2b2545; }
  .tc-lc-name { font-size: 14px; overflow-wrap: break-word; }
  .tc-lc-a { text-align: left; } .tc-lc-b { text-align: right; }
  .tc-lc-pts { font-size: 26px; text-align: left; } .tc-lc-y .tc-lc-pts { text-align: right; }
  .tc-lc-ctl button { font-size: 11px; padding: 8px 10px; }
  .tc-lc-ticker li { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: baseline; }
  .tc-lc-ticker li > span:not(.tc-lc-plus) { overflow-wrap: anywhere; }
  .tc-pj-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: "a b" "x y"; }
  .tc-pj-y { text-align: right; }
  .tc-pj-pts { font-size: 24px; }
}

/* ---- title cards ----------------------------------------------------------------------------- */
.tc-flag { display: flex; align-items: center; gap: 16px; }
.tc-flag > div:last-child { min-width: 0; }
.tc-flag .tc-icon { flex: none; animation: tc-drop .5s steps(5) .2s both; }
.tc-icon-player { font-size: 2px; padding-top: 2px; }
.tc-kicker { font: 12px/1.5 var(--tc-font); color: var(--tc-muted); text-transform: uppercase; letter-spacing: .04em; }
.tc-big { font: 24px/1.25 var(--tc-font); overflow-wrap: break-word; animation: tc-pop .4s steps(4) .45s both; }
.tc-small { font-size: .9rem; margin-top: 2px; }

/* ---- Heat check: every team on its own patch of court ----------------------------------------------- */
.tc-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin: 2px 0 10px; font-size: .85rem; color: var(--tc-muted); }
.tc-legend > span { display: inline-flex; align-items: center; gap: 6px; }
.tc-legend .tc-px { flex: none; }
.tc-hc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); gap: 14px 12px; margin: 4px 8px 14px 0; }
.tc-hc-card {
  position: relative; display: flex; flex-direction: column; min-width: 0; color: var(--tc-text);
  background: var(--tc-panel); border: 3px solid var(--tc-line); box-shadow: 4px 4px 0 var(--tc-soft);
  animation: tc-rise .4s steps(4) calc(var(--i, 0) * 60ms) both;
}
.tc-hc-card.tc-me { border-color: var(--tc-hi); box-shadow: 4px 4px 0 var(--tc-hi); }
.tc-hc-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 4px 8px;
  font: 12px/1.5 var(--tc-font); text-transform: uppercase; }
.tc-hc-rank { color: var(--tc-muted); }
.tc-1p { color: var(--tc-on-hi); background: var(--tc-hi); padding: 0 4px; margin-right: 6px; }
.tc-scene {
  position: relative; height: 156px; overflow: hidden; border-block: 3px solid var(--tc-line);
  background: linear-gradient(#f4efe1, #f4efe1) left 0 bottom 22px / 100% 2px no-repeat,
              repeating-linear-gradient(90deg, #d9a066 0 18px, #c98c52 18px 20px) left 0 bottom 0 / 100% 22px no-repeat,
              radial-gradient(circle, rgba(255, 255, 255, .09) 1px, transparent 1.5px) 0 0 / 8px 8px;
  background-color: #2a2350;
}
.tc-scene::after {                 /* the screen's scanlines */
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(to bottom, transparent 0 2px, rgba(0, 0, 0, .12) 2px 3px);
}
.tc-st-fire .tc-scene, .tc-st-hot .tc-scene { background-color: #4a1a2c; }
.tc-st-fire .tc-scene { box-shadow: inset 0 -40px 60px -20px rgba(255, 138, 31, .55); }
.tc-st-rain .tc-scene { background-color: #26304a; }
.tc-st-storm .tc-scene { background-color: #1c2233; animation: tc-flash 2.8s steps(1) infinite; }
.tc-stage { position: absolute; left: 50%; bottom: 8px; width: 20em; height: 35em; margin-left: -12em; font-size: 3px; }
.tc-stage > * { position: absolute; }
.tc-stage > .tc-bl { left: 0; top: 0; }
.tc-stage > .tc-fire { font-size: 2em; left: -2em; top: -.5em; width: 14em; height: 18em; }
.tc-stage > .tc-embers { font-size: 2em; left: -2em; top: 11.5em; width: 14em; height: 6em; }
.tc-stage > .tc-dball { left: 16em; top: 20em; width: 9em; height: 9em;
  animation: tc-dribble .6s steps(3) calc(var(--i, 0) * -110ms) infinite; }
.tc-st-fire .tc-stage > .tc-dball { animation-duration: .4s; }
.tc-stage > .tc-dball.tc-rest { left: 17em; top: 26em; animation: none; }
.tc-cloud { --cw: #d7dbe6; --cg: #9aa3b5; }
.tc-st-storm .tc-cloud, .tc-storm-icon { --cw: #8d95a8; --cg: #5d6678; }
.tc-stage > .tc-cloud { left: 1em; width: 18em; height: 7em; }
.tc-stage > .tc-rain { left: 1em; width: 18em; height: 16em; }
.tc-stage > .tc-bolt { left: 15em; width: 5em; height: 6em; opacity: 0; animation: tc-bolt 2.8s steps(1) infinite; }
.tc-stage > .tc-crown { left: 4.5em; width: 11em; height: 7em; animation: tc-drop2 .5s steps(5) .5s both; }
.tc-hc-body { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px 8px; }
.tc-hc-name { font: 12px/1.4 var(--tc-font); text-transform: uppercase; overflow-wrap: break-word; }
.tc-hc-state { font: 12px/1.4 var(--tc-font); text-transform: uppercase; color: var(--tc-muted); }
.tc-hc-state.tc-hot-t { color: var(--tc-fire); }
.tc-hc-state.tc-cold-t { color: var(--tc-cold); }
.tc-hc-week { font-size: .8rem; line-height: 1.35; color: var(--tc-muted); }
.tc-spark { display: grid; grid-template-columns: repeat(var(--n), minmax(0, 1fr)); gap: 1px; height: 16px; margin: 4px 0 2px; }
.tc-spark > i { position: relative; }
.tc-spark > i::before {            /* a week still to play: a short tick on the middle line */
  content: ""; position: absolute; left: 0; right: 0; top: 7px; height: 2px; background: var(--tc-muted); opacity: .35;
}
.tc-spark > .tc-w::before { top: 0; height: 7px; background: var(--tc-good); opacity: 1; }
.tc-spark > .tc-l::before { top: 9px; height: 7px; background: var(--tc-bad); opacity: 1; }
.tc-spark > .tc-t::before { top: 6px; height: 4px; background: var(--tc-meh); opacity: 1; }
.tc-spark > .tc-now::before { top: 1px; height: 14px; background: transparent; border: 1px solid var(--tc-hi); opacity: 1;
  animation: tc-blink 1s steps(1) 4; }
.tc-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.tc-badge { font: 12px/1.4 var(--tc-font); text-transform: uppercase; padding: 0 4px; border: 2px solid currentColor; }

@container (max-width: 520px) {
  .tc-score, .tc-vs { font-size: 24px; }
  .tc-name { font-size: 12px; }
  .tc-spr { font-size: 2px; }
  .tc-big { font-size: 16px; }
}
/* A narrow title card (two side by side on a mid-size screen): the picture goes above the words, so a
   long team name gets the card's full width instead of breaking mid-word. */
@container (max-width: 380px) {
  .tc-flag { flex-direction: column; align-items: flex-start; gap: 8px; }
}

@keyframes tc-in-l { from { transform: translateX(-140%); opacity: 0; } }
@keyframes tc-rise { from { transform: translateY(16px); opacity: 0; } }
@keyframes tc-in-r { from { transform: translateX(140%); opacity: 0; } }
@keyframes tc-pop { 0% { transform: scale(2.4); opacity: 0; } 70% { transform: scale(.92); opacity: 1; } }
@keyframes tc-blink { 50% { opacity: 0; } }
@keyframes tc-bob { 50% { transform: translateY(-2px); } }
@keyframes tc-jump { 50% { transform: translateY(-12px); } }
@keyframes tc-sag { to { transform: translateY(4px) rotate(-8deg); } }
@keyframes tc-shake { 25% { transform: translate(-3px, 2px); } 50% { transform: translate(3px, -2px); } 75% { transform: translate(-2px, -1px); } }
@keyframes tc-drop { from { transform: translate(-50%, -36px); opacity: 0; } }
@keyframes tc-lc-flash { 50% { color: #ffffff; text-shadow: 0 0 10px #ffffff; } }
@keyframes tc-drop2 { from { transform: translateY(-12em); opacity: 0; } }
@keyframes tc-bounce { 50% { transform: translateY(-14px); } }
@keyframes tc-count { from { --tc-n: 0; } }
@keyframes tc-meter { from { flex-basis: calc(50% - 1px); } }
@keyframes tc-fly { 0% { transform: translate(0, 0); opacity: 1; } 100% { transform: translate(var(--dx), var(--dy)); opacity: 0; } }
@keyframes tc-dribble { 50% { transform: translateY(6em); } }
@keyframes tc-bolt { 0%, 76% { opacity: 0; } 78% { opacity: 1; } 81% { opacity: 0; } 83% { opacity: 1; } 87%, 100% { opacity: 0; } }
@keyframes tc-flash { 0%, 76% { background-color: #1c2233; } 78% { background-color: #4a5677; } 81% { background-color: #1c2233; }
  83% { background-color: #4a5677; } 87%, 100% { background-color: #1c2233; } }
@keyframes tc-zap {
  0% { text-shadow: 2px 0 var(--tc-zap2), -2px 0 var(--tc-zap); transform: translateX(1px); }
  20% { text-shadow: -2px 0 var(--tc-zap2), 2px 0 var(--tc-zap); transform: translateX(-1px); }
  40% { text-shadow: 0 0 6px var(--tc-zap); transform: none; opacity: .6; }
  60% { text-shadow: 1px 0 var(--tc-zap2), -1px 0 var(--tc-zap), 0 0 6px var(--tc-zap); opacity: 1; }
  80%, 100% { text-shadow: 0 0 4px var(--tc-zap); transform: none; opacity: 1; }
}
@keyframes tc-buzz { 0%, 90%, 100% { opacity: 1; } 92% { opacity: .55; } 95% { opacity: .85; } }
@keyframes tc-arc { 0% { clip-path: ZIGZAG0; } 50% { clip-path: ZIGZAG1; } }
@keyframes tc-spark {
  0% { box-shadow: 2px -4px var(--tc-zap), -4px 6px #ffffff, 6px 4px var(--tc-zap2); }
  33% { box-shadow: 4px 2px #ffffff, 0 -6px var(--tc-zap2), 8px -2px var(--tc-zap); }
  66% { box-shadow: 0 6px var(--tc-zap2), 6px -6px var(--tc-zap), -2px 0 #ffffff; }
}

@media (prefers-reduced-motion: reduce) {
  .tc-card, .tc-card *, .tc-hc-grid, .tc-hc-grid *, .tc-legend *, TAB p, TAB p::before, TAB p::after, TAB::after,
  [data-testid="stSpinner"] p::after { animation: none !important; }
  .tc-burst { display: none; }
  .tc-stage > .tc-bolt { opacity: 1; }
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


def css() -> str:
    """The stylesheet. It must not contain "<": Streamlit's sanitizer drops a style block that does (the
    integer syntax above is written with the CSS escape for it). Every player's layers and the effects are
    drawn here once (sprites.baller_css, sprites.fx_css)."""
    return (CSS.replace("LIGHTVARS", _vars(LIGHT)).replace("DARKVARS", _vars(DARK)).replace("FONT", FONT)
            .replace("PRIMARY", _PRIMARY).replace("BTN", _BTN).replace("TAB", _TAB)
            .replace("ZIGZAG0", _zigzag(0)).replace("ZIGZAG1", _zigzag(1))
            + "\n" + S.baller_css() + "\n" + S.fx_css())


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
    seed: str                      # picks the player's look; a team keeps it everywhere
    points: float | None = None    # the big number (projected or final)
    sub: str = ""                  # under the name: record, "you"
    detail: str = ""               # under the number: range, projection
    mood: str = "ready"            # ready, happy, sad, wow
    crown: bool = False


FACE_FOR_MOOD = {"ready": "ready", "happy": "grin", "sad": "cry", "wow": "wow"}


def crown_html(lk: S.Look, offset: int = 0) -> str:
    """A crown sitting on the player's head (offset: rows of space above the player)."""
    return (f'<span class="tc-px tc-crown" style="width:11em;height:7em;top:{offset + S.HAIR_TOP[lk.hair] - 6}em" '
            f'aria-hidden="true"><i></i></span>')


def _fighter(f: Fighter, side: int, unit: str = "PTS") -> str:
    lk = S.look(f.seed)
    crown = crown_html(lk, 7) if f.crown else ""
    return (f'<div class="tc-f tc-f{side} tc-{esc(f.mood)}">'
            f'<div class="tc-spr"><div class="tc-in"><div class="tc-bob">'
            f'{S.baller(lk, FACE_FOR_MOOD.get(f.mood, "ready"))}</div></div>{crown}</div>'
            f'<div class="tc-name">{esc(f.name)}</div><div class="tc-sub">{esc(f.sub)}</div>'
            f'{_count(f.points, unit)}<div class="tc-detail">{esc(f.detail)}</div></div>')


def versus(left: Fighter, right: Fighter, p_left: float | None, *, head: str = "", live: bool = False,
           banner: str = "", tone: str = "hi", unit: str = "PTS", meter_labels: tuple[str, str] | None = None) -> str:
    """Two players face off: names, points counting up, a win-chance meter that settles from 50/50, then a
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


def _burst(n: int = 12) -> str:
    """Confetti flying out from the bottom centre (positions are fixed, so it renders the same)."""
    parts = []
    colors = ["var(--tc-p1)", "var(--tc-p2)", "var(--tc-hi)", "var(--tc-teal)"]
    for i in range(n):
        a = math.pi * (0.15 + 0.7 * i / max(n - 1, 1))
        r = 90 + 50 * ((i * 7) % 3)
        dx, dy = -math.cos(a) * r * 1.6, -math.sin(a) * r
        style = f"--dx:{dx:.0f}px;--dy:{dy:.0f}px;--d:{1.65 + 0.04 * (i % 4):.2f}s"
        parts.append(f'<span class="tc-confetti" style="{style};--c:{colors[i % 4]}"></span>')
    return f'<div class="tc-burst" aria-hidden="true">{"".join(parts)}</div>'


def banner(kicker: str, big: str, small: str = "", *, icon: str = "trophy", tone: str = "hi",
           player: tuple[S.Look, S.Kit, str] | None = None, burst: bool = False) -> str:
    """A title card: a sprite (or a team's player: (look, kit, face)), a small label, a big line and a detail."""
    art = {"trophy": S.art(S.outlined(S.TROPHY), 5), "crown": S.art(S.outlined(S.CROWN), 6)}.get(icon, "")
    if player:
        lk, kit, face = player
        art = f'<div class="tc-icon-player">{S.baller(lk, face, kit)}</div>'
    extra = _burst() if burst else ""
    return (f'<div class="tc-card tc-flag-card"><div class="tc-flag"><div class="tc-icon">{art}</div>'
            f'<div><div class="tc-kicker">{esc(kicker)}</div><div class="tc-big tc-{esc(tone)}">{esc(big)}</div>'
            f'<div class="tc-small">{esc(small)}</div></div></div>{extra}</div>')


def scoreboard(cells: list[tuple[str, str]], note: str = "", label: str = "Scoreboard") -> str:
    """An arena scoreboard: (label, value) cells in amber lights, and an optional plain line under them."""
    body = "".join(f'<div class="tc-cell"><span class="tc-lbl">{esc(k)}</span><span class="tc-val">{esc(v)}</span></div>'
                   for k, v in cells)
    note_html = f'<div class="tc-board-note">{esc(note)}</div>' if note else ""
    summary = f"{label}: " + "; ".join(f"{k} {v}" for k, v in cells)
    return f'<div class="tc-board" role="group" aria-label="{esc(summary)}">{body}{note_html}</div>'


def wordmark(name: str) -> str:
    """The app's name in the sidebar, like the front of a 90s jersey, with a ball and the trim stripes."""
    ball = S.art(S.outlined(S.BALL), None)
    return (f'<div class="tc-wm"><div class="tc-wordmark" role="heading" aria-level="1">{ball}'
            f'<span class="tc-wm-text">{esc(name)}</span></div><div class="tc-stripes" aria-hidden="true"></div></div>')


def _day(d) -> str:
    return f"{d:%a %b} {d.day}".upper()


def today_cells(state) -> list[tuple[str, str]]:
    """The scoreboard over every tab: today, the week being played, how far into it."""
    real = state.real_today or state.today
    cells = [("Today", _day(real))]
    if real < state.cal.first_day:
        return cells + [("Opening night", _day(state.cal.first_day))]
    w = state.cal.week_of(real)
    if w is None:
        return cells + [("Season", "Final")]
    total, left = len(w.days()), (w.end - real).days + 1
    end = f"{w.end.day}" if w.end.month == w.start.month else f"{w.end:%b} {w.end.day}"
    return cells + [("Week", f"{w.number} · {w.start:%b} {w.start.day}–{end}".upper()),
                    ("Day", f"{total - left + 1} of {total}".upper()),
                    ("Left", f"{left} day{'s' if left != 1 else ''}".upper())]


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
    """The player seed for a team: stable for the team, different across leagues. An id read from a CSV as a
    float (5.0) gives the same seed as the whole number, so a team keeps its player on every tab."""
    try:
        f = float(team_id)
        if f == int(f):
            team_id = int(f)
    except (TypeError, ValueError, OverflowError):
        pass
    return f"{league_key}:{team_id}"


def team_kit(team_id, team_ids) -> S.Kit:
    """A team's own colours: one kit per team, in team order (the same on every tab)."""
    ids = sorted(team_ids)
    return S.KITS[(ids.index(team_id) if team_id in ids else 0) % len(S.KITS)]


def odds_banner(p: float) -> tuple[str, str]:
    """Banner text and tone for a chance to win, from the left side's point of view."""
    if p >= 0.55:
        return f"Favored · {p:.0%} to win", "good"
    if p <= 0.45:
        return f"Underdog · {p:.0%} to win", "bad"
    return f"Toss-up · {p:.0%} to win", "meh"
