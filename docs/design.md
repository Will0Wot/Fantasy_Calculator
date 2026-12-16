# Design: the arcade look

The app looks like an arcade cabinet. A pixel font labels things, panels have hard shadows, and the moments
that matter move: a matchup, a simulation, a finished week, a trade verdict. Numbers and explanations stay
in a plain, readable font.

| Piece | Where it lives |
|---|---|
| Theme colours, fonts, square corners | `.streamlit/config.toml` (`[theme]`, `[theme.light]`, `[theme.dark]`) |
| The pixel font | `tradecalc/ui/pixelfont.py` → `tradecalc/static/tc-pixel.ttf` |
| Stylesheet and animated pieces | `tradecalc/ui/arcade.py` |
| Pixel art (mascots, crown, coin, ball, trophy) | `tradecalc/ui/sprites.py` |
| Tests | `tradecalc/tests/test_arcade.py` |

## Font: TC Pixel

The app draws its own font, so nothing is downloaded from a font service and visitors' browsers make no
third-party requests. Glyphs are 5×7 bitmaps written as text in `pixelfont.py`: capitals and digits fill 7
rows, lowercase letters use 5, and descenders and accents take 2 more. Digits are all the same width so
columns of numbers line up, and the zero is slashed. The font covers ASCII, common Latin accents (é, ñ, ö, č,
ş…), and symbols the app uses (· – — … × ± ° → ▲ ▼ ► ★ ✓ ✗ ♥ €).

A font pixel is 125 units and the em is 8 pixels. **Use sizes that are multiples of 4px: 12, 16, 20, 24
or 32.** At 16px a font pixel is exactly 2 screen pixels, and 12px and 20px are exact on high-density
screens. Headings, tabs, buttons, metric values and the animated cards use it; body text, captions,
tables and long labels stay in the theme's sans-serif.

To change a glyph, edit `GLYPHS`, then rebuild the file. A test fails if the committed file doesn't match.

```bash
.venv/bin/python -m tradecalc.ui.pixelfont
```

## Colour

Two palettes, both selected by hand (dark is not an inverted light):

| Token | Light ("cartridge") | Dark ("arcade") | Use |
|---|---|---|---|
| paper | `#f6f1e3` | `#13112a` | page background |
| panel | `#ebe2c8` | `#201c44` | cards, sidebar, inputs |
| text / muted | `#1e1a33` / `#59536f` | `#f3efe0` / `#b3acd6` | all text (≥ 6:1 on paper) |
| line / shadow | `#2b2545` / `#2b2545` | `#4d4685` / `#05040d` | borders, hard shadows |
| hi (primary) | `#c2255c` | `#ffcf3f` | primary buttons, selected tab, VS |
| p1 / p2 | `#f2a600` / `#ee7fac` | `#d28e05` / `#e24d8b` | left / right side of a head-to-head |
| good / bad / meh | `#1d7a43` / `#c92a3e` / `#a35200` | `#3ddc84` / `#ff6b7a` / `#ffa53d` | verdicts, always with ✓ ✗ ≈ and a word |

- **p1/p2** passed the palette validator as a pair on both backgrounds (colour-blind ΔE 17.0 light, 14.6
  dark). In light mode they are below 3:1 against the page, so every filled shape has an ink outline and
  every value has a text label.
- **Charts** use the validated categorical palette (`chartCategoricalColors` in the config, re-checked
  against the new backgrounds). Charts next to a head-to-head card use p1/p2, so the left team has the same
  colour in both. Heatmaps use a blue ramp that runs from the background colour to the brightest step.
- Streamlit's `st.context.theme` reaches Python late and can be wrong right after a switch, so a few lines
  of script in `arcade.MODE_SCRIPT` read the page background and set `data-tc-mode` on the page. The
  stylesheet keys on that. Until it runs, `prefers-color-scheme` decides.

## Motion

Animations are CSS only. They play once, when a piece first appears: a new week, team or trade replaces the
element and plays it again, and an ordinary rerun doesn't. Movement is stepped (`steps()`), like old
hardware.

Head-to-head timeline:

| Time | What happens |
|---|---|
| 0–0.5 s | mascots slide in from their sides |
| 0.35 s | VS pops in, then blinks; the ball bounces |
| 0.5–1.7 s | points count up from zero |
| 1.1–2.0 s | the win meter settles from 50/50 to the real chance |
| 2.0 s | the banner lands; the winner gets the crown and jumps, the loser sags (shocked if it was an upset) |

A trade check stamps the verdict at 1.2 s and shakes the card. ACCEPT throws coins.

- Nothing loops for long. The selected tab's cursor blinks 4 times, and mascots bob 5 times.
- **Reduce motion** (`prefers-reduced-motion`) turns every animation off, and each piece shows its final
  state. Numbers are never animation-only: each card has an `aria-label` summary and hidden text with the
  exact values.

## Mascots

Each team gets a pixel basketball with a headband. The headband takes its side's colour: p1 on the left,
p2 on the right. A hash of the league and team picks one of four looks (plain, shades, mohawk, both), so a
team has the same mascot on every tab. Moods are ready, happy, sad (with a tear) and wow (an upset).

## Rules that keep it working

Streamlit sanitizes `st.html`, which sets these rules:

- **No SVG.** It is removed. Sprites are drawn with CSS `box-shadow`, one shadow per pixel, in `em` so
  `font-size` scales them. Colours can be CSS variables, which is how a headband follows the theme.
- **No `<` anywhere in the stylesheet.** A style block that contains one is dropped whole. The counter's
  `@property` syntax is written `"\3c integer>"` for that reason. A test checks this.
- **Escape every name.** Team and player names come from the league sites. Every string passes through
  `arcade.esc()`, and a test feeds in a `<script>` tag.
- Only the theme watcher uses `unsafe_allow_javascript`. Its script is fixed and contains no data.
