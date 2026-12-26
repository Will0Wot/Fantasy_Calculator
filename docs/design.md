# Design: the 90s arcade look

The app looks like a 90s basketball arcade cabinet. A pixel font labels things, panels have hard shadows, the
accents are teal, purple and hardwood orange, and the moments that matter move: a matchup, a simulation, a
finished week, every team's streak. Numbers and explanations stay in a plain, readable font. No emoji: the
pictures are pixel art and the symbols come from the pixel font.

| Piece | Where it lives |
|---|---|
| Theme colours, fonts, square corners | `.streamlit/config.toml` (`[theme]`, `[theme.light]`, `[theme.dark]`) |
| The pixel font | `tradecalc/ui/pixelfont.py` → `tradecalc/static/tc-pixel.ttf` |
| Stylesheet, head-to-head cards, banners, scoreboard, wordmark | `tradecalc/ui/arcade.py` |
| Pixel art (players, fire, rain, crown, ball, trophy) and the favicon | `tradecalc/ui/sprites.py` → `tradecalc/static/favicon.png` |
| Heat check: the numbers / the court | `tradecalc/heatcheck.py` / `tradecalc/ui/court.py` |
| Tests | `tradecalc/tests/test_arcade.py`, `tradecalc/tests/test_heatcheck.py` |

## Font: TC Pixel

The app draws its own font, so nothing is downloaded from a font service and visitors' browsers make no
third-party requests. Glyphs are 5×7 bitmaps written as text in `pixelfont.py`: capitals and digits fill 7
rows, lowercase letters use 5, and descenders and accents take 2 more. Digits are all the same width so
columns of numbers line up, and the zero is slashed. The font covers ASCII, common Latin accents (é, ñ, ö, č,
ş…), and symbols the app uses (· – — … × ± ° → ▲ ▼ ► ★ ✓ ✗ ♥ €).

A font pixel is 125 units and the em is 8 pixels. **Use sizes that are multiples of 4px: 12, 16, 20, 24
or 32.** At 16px a font pixel is exactly 2 screen pixels, and 12px and 20px are exact on high-density
screens. Headings, tabs, buttons, expander titles, metric values, the scoreboard and the animated cards use
it; body text, captions, tables and long labels stay in the theme's sans-serif. Tab and button labels are
upper case. The sidebar wordmark picks 24, 16 or 12px, whichever fits the sidebar.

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
| hi (primary) | `#c2255c` | `#ffcf3f` | primary buttons, selected tab, VS, wordmark, your Heat check card |
| p1 / p2 | `#f2a600` / `#ee7fac` | `#d28e05` / `#e24d8b` | left / right side of a head-to-head |
| good / bad / meh | `#1d7a43` / `#c92a3e` / `#a35200` | `#3ddc84` / `#ff6b7a` / `#ffa53d` | verdicts, always with ✓ ✗ ≈ and a word |
| teal / purple | `#007a7e` / `#5b2a86` | `#2de2e6` / `#b18cff` | 90s trim: the wordmark's and VS's drop shadows, the stripes (decoration only) |
| zap / zap2 | `#006d77` / `#c2255c` | `#4ff4ff` / `#ff6fd0` | the electric tab hover (zap is text: 5.4:1 on light paper) |
| fire / cold | `#a83a0c` / `#1d57b0` | `#ffa24a` / `#8ec5ff` | a streak in words on the Heat check (≥ 4.7:1 on panel) |

- **p1/p2** passed the palette validator as a pair on both backgrounds (colour-blind ΔE 17.0 light, 14.6
  dark). In light mode they are below 3:1 against the page, so every filled shape has an ink outline and
  every value has a text label.
- **The scoreboard** is the same in both themes, like a real one: amber `#ffb000` lights on `#0d0b14` (10.7:1),
  labels `#c48f2e` (6.8:1). **The courts** on the Heat check are dark in both themes too (an arena at night), so
  the fire, rain and players read the same everywhere.
- **Charts** use the validated categorical palette (`chartCategoricalColors` in the config, re-checked
  against the backgrounds). Charts next to a head-to-head card use p1/p2, so the left team has the same
  colour in both. Heatmaps use a blue ramp that runs from the background colour to the brightest step.
- Streamlit's `st.context.theme` reaches Python late and can be wrong right after a switch, so a few lines
  of script in `arcade.MODE_SCRIPT` read the page background and set `data-tc-mode` on the page. The
  stylesheet keys on that. Until it runs, `prefers-color-scheme` decides.

## Players

Every team is a pixel basketball player, 20×35 pixels: high-tops, tube socks, baggy shorts and a jersey with
a number. A hash of the league and team picks the look, so a team has the same player on every tab: hair
(crop, hi-top, bald with a headband, afro, headband), skin, hair colour, shades or not, and the number. The
hash picks from the first six skins and hair colours only, so the tones and styles the phone app's Locker added
later (`sprites.SKINS`, `HAIR`, `HAIR_COLORS`, `BEARDS`) never changed a team's look.

The player is drawn in layers, each defined once in the stylesheet with colour variables (`--sk` skin,
`--hr` hair, `--j`/`--jd`/`--jt` jersey, `--sh` shorts…). A player in the page is a few empty elements and its
colours; 12 players cost no more stylesheet than one.

- **Kits.** In a head-to-head, each player wears its side's colour (p1 or p2, like home and away). Everywhere
  else a team wears its own kit: 12 colourways (teal, purple, red, black, royal, orange, green, gold, maroon,
  sky, white, navy), one per team in team order.
- **Faces:** ready, happy, grin, sad, cry (a tear) and wow (an upset).

## Heat check

The Heat check tab shows every team's player on its own patch of hardwood, in standings order. The finished
weeks decide the weather:

| Streak | State | What you see |
|---|---|---|
| Won 3+ in a row | ON FIRE | a wall of flames behind the player, ball dribbled faster |
| Won 2 in a row | HOT HAND | flames at the feet |
| Lost 2 in a row | UNDER A CLOUD | a rain cloud over the head; the ball sits on the floor |
| Lost 3+ in a row | IN A SLUMP | a dark storm cloud, rain, lightning; the player cries |
| Anything else | WON / LOST / TIED LAST WEEK, BOUNCED BACK, STREAK SNAPPED | the player dribbling |

First place wears a crown. Your team's card has the hi-colour border and a 1P tag. Under each name: the season
as a strip (a bar up for a win, down for a loss; this week blinks; ticks for the weeks to come), this week's
chance against this week's opponent (the Matchup tab's number), and a HIGH SCORE or BRICK badge for last
week's most and fewest points. An arena scoreboard on top names the leader, the hottest and coldest streaks
and last week's high score. Cards are at least 148px wide, so a phone shows two per row.

## Motion

Animations are CSS only, except the Matchup tab's court (a canvas, below). Entrances play once, when a piece first appears: a new week or team replaces the
element and plays it again, and an ordinary rerun doesn't. Movement is stepped (`steps()`), like old
hardware.

Head-to-head timeline:

| Time | What happens |
|---|---|
| 0–0.5 s | players slide in from their sides |
| 0.35 s | VS pops in, then blinks; the ball bounces |
| 0.5–1.7 s | points count up from zero |
| 1.1–2.0 s | the win meter settles from 50/50 to the real chance |
| 2.0 s | the banner lands; the winner gets the crown and jumps, the loser sags (shocked if it was an upset) |

- **Tabs crackle when you point at them.** The label jolts with a red/cyan split and glows electric, then
  flickers now and then; a zigzag current runs under it, flipping back and forth, and sparks jump off the end.
  It lasts as long as the pointer stays. The selected tab's ► cursor blinks 4 times.
- **The Heat check loops on purpose:** fire flickers (3 frames), rain falls, balls dribble, and the storm
  flashes every 2.8 s. These are flip-books: one element whose pixel list changes per frame. The cards rise
  into place one after another.
- Everything else plays a few times and stops.
- **Reduce motion** (`prefers-reduced-motion`) turns every animation off, and each piece shows its final
  state (the storm shows its lightning). Numbers are never animation-only: each card has an `aria-label`
  summary and hidden text with the exact values.

## The court (Matchup)

The Matchup tab plays the week's head-to-head as a game of basketball on a 320×180 canvas, drawn at whole pixels
like the rest of the app: an arena with both teams' fans, an LED ribbon, the floor with each team's key in its
side's colour, two hoops with nets, and two players a side. They are the team's own Heat check player and a
teammate, wearing the number of whoever just scored. Real NBA players never appear: only their names, numbers and
lines.

- **A possession is a player's game.** `playbyplay.py` reads ESPN's box score for each day already played (one
  request a day, filtered to this matchup) and turns every active player's game into one possession worth his
  fantasy points. Bench and IR points don't count, exactly as on ESPN, and when ESPN's day total differs from
  the players' sum the difference is a "stat correction" play, so the court always ends on ESPN's score. Days
  are ordered by tip-off. A busy week groups each team's smaller nights ("4 more") to keep the replay short; each
  team's biggest night of a day always keeps its own possession.
- **The play fits the night.** 45+ points is a dunk (the rim bends, the screen shakes, SLAM!); a night of threes
  is a three (FROM DOWNTOWN at 30+); a rebounder's night is a putback; under 10 a free throw; 0 a brick; below 0
  a turnover (STOLEN!).
- **Live.** While one of the two teams' NBA games is on (10 minutes before the first tip until 3½ hours after
  the last), the card is a fragment that looks again every 40 seconds. Each player's new points since the last
  look are a new possession shaped by what he just did: a three, free throws, a bucket, a block (REJECTED!), a
  steal, a rebound, an assist. The visitor's session remembers what it has seen, and the browser remembers what
  each court has shown (`window.__tcCourts`), so a redraw plays only the new possessions. A long queue plays a
  little faster to catch up. Until today's games are over the card keeps checking; the LED says when the next
  tip is.
- **Replay first.** On load the days already played replay at 1.5–3× (a banner for each day, a jump ball on the
  first), then the court idles: dribbling at the top of the key while more is to come, a jump ball before the
  week starts, the winner jumping and the loser crying when it's final. Replay and Skip buttons sit under it.
- **Streaks.** Three scores in a row without an answer and the team's player catches fire, and his shots leave a
  fire trail, until the other team scores. The LED flashes ON FIRE.
- **Reduce motion** jumps straight to the current score and draws one still frame.
- Without the script the card still reads: the scoreboard, the floor's colours and the last three plays. Every
  play is listed for screen readers.

## The phone app (mobile/)

The phone app is the same look in a phone's shape: a static site, no Streamlit. `tradecalc/mobile.py` builds it
from the website's own pieces, so the two can't drift apart: the stylesheet is `arcade.css()` with
`mobile/app.css` after it, the court is `livecourt.js` itself, and the players' looks and kits come from the
same seeds (the snapshot's `app` section).

- **Layout.** A scoreboard-black top bar (always dark, so the status bar's white text reads on it) with the
  league, the week and the day (on a phone the day has a line of its own under the buttons, so "● Live" fits
  too); seven tabs at the bottom (Game, Team, Scores, Table, Heat, Shop, Locker), each a 9×9
  pixel picture that crackles with the same electric animation as the website's tabs when tapped. On a phone each tab is
  as wide as its word, with the rest shared out. Both bars pad themselves with the screen's safe areas (the notch, the
  home bar). One column on a phone, two from 700px.
- **Back** (`backButton`, `closeTop`). Whatever covers the page (`COVERS`) closes from the top, a step at a time, on the
  phone's Back button or a swipe back, as on Escape. While something is open the browser's history holds one extra step
  for Back to use up; closing it another way takes that step out again, so with nothing open Back leaves as usual.
- **The Team tab** (`mobile/team.js`, `window.TCTeam`; its rules `mobile/moves.js`, `window.TCMoves`) does what an owner
  does in ESPN's app. `app.js` hands it its helpers and passes on taps, typing and the timer; everything it draws goes
  through `put()`, which only touches a part of the page that changed.
  - **It only reads.** ESPN's public league data answers without a login; making a move needs the owner's ESPN session,
    which no other site gets. So each move ends on ESPN's own page (`links`): `rosterfix` with the player picked for an add
    or a claim, `team/trade` with the other side's players ticked, `team` for a day's lineup, a drop or an offer to accept,
    `tradereview` to vote or, for the commissioner, to rule. The app holds no ESPN password or cookie.
  - **What it asks for** (`ask`), and how long an answer is kept: the league's rules, waiver order and trades under review
    in one light request (a minute), a team's roster on a day (two minutes; a coming day's request returns the lineup
    already set for it), 25 players a page, a player's last ten games, and a day of moves at a time. ESPN refuses a player
    list with a limit and no sort, and one that asks for zero games.
  - **The rules** come from the league's own settings (`parseRules`): pickups a week, roster and injured-reserve spots,
    position limits, waiver type and time, the trade deadline, review time and votes. `addChecks` and `dealChecks` turn
    them into the list under a move: a cross stops it, an exclamation mark warns.
  - **What a move changes.** An add or a drop: each player's games left this week times the season average, and the win
    chance moved by that many points (`shift`). A trade goes through the calculator; without its numbers, both rosters'
    averages are added up (`weigh`), an open spot counting as a good free agent and one player too many costing the lowest
    average. Injured reserve isn't a spot a trade fills.
  - **The trade calculator** (`mobile/trade.js`, `window.TCTrade`) is the season model's math in the phone: who starts each
    night with the bench filling in, a week's points and win chance, who gets dropped or added, and who loses their spot
    once an injured player is back. `trade.json` (`tradecalc/tradedata.py`, every morning) carries each player's chance to play
    and points in every game left. `test_trade_calc.py` checks it against `trade/evaluate.py` on made-up leagues: change
    one and the other has to follow. Both rosters are ESPN's of that minute, so its "Now" can differ a little from the
    Scores tab after a pickup. It counts from the day the trade would come through (`tradeDay`).
    The bar under the pick lists shows the wins as you tap; the trade's own screen has the verdict (0.3 wins or more is
    good or bad, under 0.1 is even), the table and up to three lines of why. The points in those lines add up to the
    difference, and Change is the difference between the two percentages shown.
  - **The lineup check** (`bestLineup`) picks who plays, best first, as long as everyone still fits; then, of all the ways
    to seat them, the one with the fewest changes. Players whose game has started stay where they are.
  - **Moves on their way.** Tapping through to ESPN leaves a note on this phone (`tc.doing.<season>.<team>`). On the way
    back, and every so often after, `settle()` asks which team has the player now; when the move is made it says so and
    clears the note. A claim waits for the waiver run, a trade for its review.
  - **Offers** live on the accounts server (`/api/trades`, `/send`, `/answer`, `/cancel`), since ESPN shows proposals only
    to the two teams. One document a team (`of:<league>:<season>:<team>`) that only its own account writes, so two teams
    acting at once can't overwrite each other: `sent`, and `ans` for the offers it got. An offer is open, accepted,
    declined, countered, cancelled, expired (after 7 days), gone (someone in it has changed teams) or done. The server
    checks with ESPN that both sides still have the players when an offer is sent and whenever the list is read.
    `/api/me` carries how many wait, which lights the dot on the tab and a card on the Game tab.
  - **The trade block** keeps players on ESPN after they've left a team, so `onBlock` counts only those still there.
- **The Scores tab** (`renderScores`; `S.sview`) shows the season by week, by person or everyone at once, all from the
  snapshot, so it works offline; only a week that's on also reads ESPN's live totals.
  - **The strip** (`.m-strip`) has a chip a week, or a chip a person (you first, then the standings), and stays under the
    top bar while the page scrolls. The one you're on is lit and slides to the middle; a new pick starts from its top.
  - **One season, one source.** `P.season` (plays.js) works out a team's every week: who it plays, its chance (for a
    played week, the chance it had going in), the result and the score. The person's list, the grid, the Game tab's
    weeks to come and the ◄ ► of a matchup all read it, so they can't disagree.
  - **Odds as colour** (`oddsBox`, `.m-od`): teal for a likely win, red for a likely loss, deeper the surer, nothing
    between 45% and 55%. Not green and red: that pale, they look the same to colour-blind eyes. The number is always
    printed, and the deepest tints keep the text at 4.8:1 or better in both themes. A played week has no tint: its letter
    (W, L or T) says how it went.
  - **The grid** is a real table in a box that scrolls sideways, with the names held at the left. It opens on this week and
    remembers where you left it. The names in the boxes are `P.briefs` (a team's first word), cut at a whole letter.
  - **Only what changed is drawn again.** A live score coming in leaves the strip, the scroll and the focus alone, and the
    cards don't make their entrance twice (`.m-still`). The odds bars fill in a third of a second, so flipping through the
    weeks never shows a bar that isn't there yet.
- **Head to head** (app.js: a matchup, opened; plays.js: `parseMatchup`, `parseRosters`, `faceoff`) opens from any matchup:
  a card, a week in a person's season or a box in the grid. ◄ ► step through the week's games or, from a person
  (`data-walk`), through that person's weeks; the view you picked stays, and closing it lands on the matchup you got to. The card isn't one big button (Watch and Recap sit on it, and buttons can't nest): a clear
  button covers it and the two chips sit above that. One ESPN request brings a matchup's lineups for a day and each
  player's points for the week (the last day of a finished week, else today), so the players always add up to the score;
  the season averages are a second one, made only when that view is opened. Answers are kept 30 seconds (averages 10
  minutes, finished weeks for good), and an open sheet follows the live score. Rows pair the two sides by rank, except
  today's lineups, which pair by ESPN's slots; the better number gets its side's colour under it. Only what changed is
  drawn again.
- **The Shop** dresses your team's player. The catalog (`tradecalc/shop.py`) is built into `app.js`; each item
  fills one slot (jersey, shoes, hair, hair colour, skin, shades, headband, chain, sweatbands, glow…). The
  jersey and shoes are the kit's colour variables, so a purchase recolours the same sprite; the gear the
  website's player doesn't have (headband over any hair, chain, sweatbands) is three more box-shadow layers
  (`tc-l4`–`tc-l6`) drawn in variables too. The special jerseys flip their colour variables in `steps()`
  keyframes (custom properties animate discretely), and a glow is a stepped `drop-shadow`. Your player wears it
  all everywhere a sprite of your team appears; the court takes the skin, hair, its colour, the shades and the
  beard (its jerseys stay in the two sides' colours). Without accounts, owned items and what's worn live in
  `localStorage` (`tc.shop.<season>.<team>`); coins come with the snapshot (`tradecalc/coins.py`), so nobody can
  grant themselves more. Buying takes two taps; the coins fly from the wallet to the item.
- **The Locker** (the seventh tab) is the profile, laid out as an original pixel locker room in the team's
  colours (CSS shapes, no images): a mirror with bulbs (opens Dress up), lockers (yours carries your number and
  opens the saved outfits), a trophy shelf (one to three cups as achievements come in; scrolls to them), a bench
  and your player, who hops when tapped. Below: the ID card (level, gamer tag, title, XP), the six fit slots, the
  next reward, the reward track, achievements, seasons, the commissioner's team codes and the account.
  - **The body** is who the player is, free for everyone: `{skin, hair, hc, beard, num}`, each optional (the
    team's own look fills the rest). The choices are `shop.BODY` (indices into `sprites.SKINS` and
    `HAIR_COLORS`, names in `HAIR` and `BEARDS`). Shop items go over it: a Shop skin (`[skin, shade]`), Shop
    hair and dyes. The beard is one more layer (`tc-lw`, after the mouth) with its stubble colour (`--bd`)
    mixed from the hair and the skin.
  - **Dress up** (`#dress`) is a full-screen doll maker: parts down the left (9×9 glyphs from
    `mobile.GLYPHS`), a scrolling strip of choices (heads for skin, hair, colour, beard, hat and face; the whole
    player for the rest), and the player on a pedestal under a spotlight. Each tap is worn and saved at once
    (taps within 400 ms go as one request; newer taps win). Not-owned items are tried on with their price and
    bought in two taps. Undo keeps 40 steps (a run of number taps is one), the dice shuffles the body and an
    outfit from what you own, and save puts the look in one of six slots (`shop.FITS`; replacing or emptying
    one takes two taps). "Create your player" is the same screen with only the body's parts and a Ready
    button: it opens after connecting an account, and once per phone for a player nobody has made yet.
    Celebrations (a level up, achievements) wait until Dress up closes.
  - **Under a hat** the headband goes and the hair is cut at the hat's last row (`brim` in the catalog,
    `clip-path` on the hair layer), so long hair and locs still show below a cap. Hats marked `hair` (cat ears,
    headphones, the halo) keep all of it.
  - **Retired items** (`shop.RETIRED`): the five basic hairstyles and the number the Shop used to sell are free
    body choices now. The server takes them out of every closet, refunds them (less spent) and moves the look
    into the body, so nobody loses what they had.
- **Recaps and trades** open full screen like a game's results screen. Each part enters in turn (a CSS delay
  per act): the week and its dates, both faces with the scores counting up, the stamp (WIN, LOSS, TIE), the top
  five with growing bars, the coins, then the trades. A trade is an original center-court scene: the two
  players step in, each throws a card listing what the other side gets, the cards cross with a spark, "TRADE!"
  lights up and both grin. Skip finishes every animation at once; with reduced motion the page starts at its
  end (each element's resting style is its final state).
- **Accounts** (`discord-bot/src/accounts.js`, on the Discord bot's Worker under `/api/`, with a KV store) are the
  service's own: a username and a password.
  - **Passwords:** the phone stretches the password with PBKDF2-SHA256 (210,000 rounds, salted with the league
    and the username) and sends only that key. The server keeps a randomly salted SHA-256 of it, so the slow
    work stays off the Worker's few milliseconds of CPU, and the password never leaves the phone.
  - **Connecting ESPN:** each account is connected once to the ESPN member who owns a team; levels, coins and
    the closet come from that, so they carry over seasons. There's one account per member.
  - **Team codes:** three of 512 words (`src/words.js`) for each team, made by the commissioner with
    `discord-bot/codes.mjs` or in the Locker. Only a SHA-256 of league, team and code is kept, and wrong
    guesses are rate-limited per address and per team. The commissioner is whoever's account is connected to
    `COMMISSIONER_TEAM`.
  - **The ESPN backup:** no stored state. The server returns a signed challenge (team, random nonce, 15-minute
    expiry) and the 4-letter code derived from the nonce.
  - **A forgotten password:** reset with the team's code, in two steps. The code gives back the username and a
    15-minute ticket, then the new key goes in, and every other session ends. The owner sets the team's ESPN abbreviation to the code, and the server reads ESPN's public `mTeam`
  view. A match signs in as the team's `primaryOwner`. Because the code depends on the nonce, someone asking
  for the same team gets a different code and can't ride on another person's change. A session is a signed
  token (a year), cancelled by "sign out everywhere", which bumps a counter in the account. The server keeps
  score from the snapshot and `discord-bot/data/catalog.json` (`shop.catalog()`; a test keeps the two equal):
  - XP is every coin the member's teams ever earned plus achievement XP, and level n takes 40·n·(n−1).
  - Each level pays 20 × the level in coins; levels and two achievements give items.
  - Purchases are checked against level, wallet and ownership.
  - One public "looks" document holds every team's outfit and body, which `app.js` dresses players in on every
    phone.
  - `/api/wear` takes `{on, body}` and checks the body against `catalog.body`; `/api/fit` saves or empties one
    of the six slots. An app from before the Locker sends `{on, num}`; the number goes into the body.

  With `API_URL` empty, the app builds without accounts (purchases stay on the phone, no levels).
- **Shop art** (`tradecalc/shop_art.py`): every hat, face piece, back piece, pet, patterned jersey, special
  shoe and particle aura is a text grid placed on the 20 × 35 player (it may reach outside it: wings, pets),
  painted as box-shadow pixels like the rest of the player. Several grids make a stepped flip-book.
  - Layers, back to front: back piece (`tc-lb`, behind the body; pixels the body always covers aren't drawn),
    body, pattern (`tc-l7`, only on the jersey's own cells), feet (`tc-lf`), hair (cut at a hat's brim), face,
    beard (`tc-lw`), shades, face piece (`tc-l9`), hat (`tc-l8`), chain, number, aura (`tc-lx`), pet (`tc-lp`).
  - The art is about 180 KB of CSS before compression, about 15 KB compressed.
- **Friends** (`discord-bot/src/accounts.js`, app.js: friends) are accounts that agreed to see each other's teams.
  - **Codes and requests:** each account gets a friend code (8 consonants, so it never spells a word) the first time
    it asks; `/api/friends/add` sends a request (or, when the other side asked first, makes you friends),
    `/answer` accepts or turns one down, `/remove` ends it. Friendships live apart from the accounts
    (`fr:<league>:<uid>` = `{ code, list, inb, out }`, `fc:<league>:<code>` = uid), so a request never rewrites
    anyone's account. `/api/me` carries `friendsIn`, which lights a dot on the Locker tab.
  - **Other leagues:** an account that doesn't play here can connect a team from any public ESPN basketball
    league: the app reads the league from a pasted ESPN link (`leagueId=`, `teamId=`), `/api/link/league` lists its
    teams, and `/api/link/start` with `{ team, league }` and `/check` prove ownership with the abbreviation code, as
    here. That account keeps `ext` (league, team, names) instead of `member`: no coins, levels or Shop, which come
    from this league's snapshot. Its player is picked from its league and team ids (`seedLook`).
  - **What friends see:** `/api/friends` returns each friend's card (tag, level, team and, for this league's
    players, their outfit) with their record, rank and this week's game, and `/api/friends/team` a friend's (or
    your own) full page with the roster. Both read ESPN's `mTeam`, `mRoster`, `mMatchupScore`, `mSettings` and
    `mStatus` views for each league once a minute at most (`parseLeague`): live points, or category wins in a
    category league, lineup slots (starting, bench, injured reserve), positions from eligible slots, ESPN's NBA team
    ids and injury status.
  - **Links:** `#friend-<code>` opens the Locker with the code ready to send, or account creation for a newcomer; the
    Locker's "Send it" shares a card with the code (sharing, below).
- **Sharing** turns a score, the week's scoreboard, the standings or forecast, a recap, a trade, your player, a level
  up or an invite into a 1080 × 1080 picture card drawn on a canvas in the arcade's dark palette and the TC Pixel font
  (`document.fonts.load` first), whatever the app's theme.
  - **Players on a card** are not redrawn from data: the player's HTML goes into an off-screen host (`#px-host`, 20px
    a pixel), and each layer's computed `box-shadow` is read back as pixels (`shadowsOf`: crisp shadows only, colour
    first or last), so every outfit, body, pet and hat shows exactly as in the app. Hair under a hat is cut at its
    `--brim`, as the CSS `clip-path` does.
  - **The Share screen** (`#share`, over any show) has the card, the caption with its link, **Share…** (the Web
    Share API, with the PNG when `navigator.canShare({files})` allows, else the caption and link), **Copy picture**
    (a `ClipboardItem` with the PNG and the caption as text, so chat apps paste the picture and text fields the
    words), **Copy link**, Save picture, and X, Facebook, WhatsApp, Reddit and email links. The card is drawn when
    the screen opens, so a tap on Share… or Copy picture still counts as the user's own gesture.
  - **Picture links:** a link only unfurls into a picture if the page behind it names one, so for an account
    connected to a team the app posts the card to the accounts server (`POST /api/share`: a 1080 × 1080 PNG,
    600 KB at most, 40 per address every 10 minutes) and gets back `/s/<id>`, a page whose Open Graph and Twitter
    tags point at `/s/<id>.png` (Discord, Messages, WhatsApp, X and Facebook show the card) and which sends a person
    on to the app at the same `#…` after three seconds. The id is the picture's SHA-256, so the same card gets the
    same link; KV keeps it a year. Only connected accounts can post (no strangers parking pictures), the page is
    plain HTML under a no-script Content-Security-Policy, and the `#…` is checked so a link can only lead into the
    app.
  - **Links open at the thing shared:** `#watch-9-1-6` (that game, if it's this week's; your own game stays yours),
    `#scores-9`, `#recap-8-1`, `#trade-<id>`, `#table` or any tab, and `#join` (account creation for a newcomer, the
    Locker for someone signed in). `route()` reads the hash at start and on `hashchange`, then clears it. A newcomer
    who came for a recap or a trade sees it first and the welcome after.
  - **Link previews:** Open Graph and Twitter tags point at `og-image.png` (1200 × 630, about 13 KB): the league's
    name in TC Pixel over six of its players on the court, drawn by `mobile.og_image()` with the standard library.
    Scrapers need absolute addresses, so the page carries `APP_URL`. The picture is left out of the offline cache.
- **Sound** (`mobile/sound.js`, `window.TCSound`) is synthesized with Web Audio: pulse waves like an old
  console's sound chip (12.5%, 25%, 50%), a triangle bass and filtered hiss, so there are no recordings to
  download or license and every sound is original. Each effect schedules its own notes; the court reports its
  moments through `window.tcSfx(event, info)` (a dribble, a basket by kind and points, a clank, the tip-off, a
  new day, the final buzzer, and whether a game is playing, which brings up the crowd's murmur), and on the
  website nothing listens, so the shared court stays silent there. The two tunes are 8-bar loops written out as
  `note:steps` text, played by a look-ahead scheduler; they duck under a game or a recap. A recap's sounds are
  scheduled in time with its acts and cut short by Skip or Close. Browsers only allow sound after a tap: the
  first one opens the audio (sounds asked for while it opens play right after). Settings live in
  `localStorage` (`tc.sound`: effects on, music off by default); the audio is suspended whenever the app is
  hidden or switched off. The audio session is "ambient", so it mixes with the phone's own music and an iPhone
  on silent stays silent. `TCSound.check(name)` renders any sound offline to measure its peak and loudness.
- **The court** is mounted by the app (`window.tcCourt.mount`) on a card it builds like `livecourt.card()`.
  Every 40 seconds while one of the two teams' games is on, the app reads ESPN's box score and hands the court
  the new plays with `court.feed()`, which plays only what's new: the court is never rebuilt mid-game.
- **The play-by-play** is `mobile/plays.js`, a line-by-line port of `playbyplay.py`. They must agree: a test
  runs both on the same box scores (folded weeks, stat corrections, a night read from team totals, several
  looks at tonight's games) and compares every play.
- **The icon** is a pixel ball over the hardwood on the Heat check's night colours, drawn in `mobile.py`. The
  ball stays inside the middle 80% (a test checks it), so Android can crop the icon to any shape.
- **Offline.** `sw.js` keeps the app's files (named with a version made from their contents, so a new build
  replaces them all at once and the app offers "A new version is ready") and the last snapshot. ESPN's answers
  are never kept by the worker; the app keeps finished days' box scores in the phone's storage so a replay
  doesn't fetch them again.
- **Trying it without ESPN.** `discord-bot/dev.mjs` runs the accounts server on this computer with a pretend ESPN
  (`dev-espn.mjs`): invented players on this league's teams, waivers, reviews and all, that answers the app's requests
  the way ESPN does, refusals included. `POST /dev/move` does what an owner would do on ESPN's site, so a claim or a trade can be
  followed to its end without touching the real league.
- **Paths are relative.** The app is served from `/Fantasy_Calculator/`, not the site's root.

## Rules that keep it working

Streamlit sanitizes `st.html`, which sets these rules:

- **No SVG.** It is removed. Sprites are drawn with CSS `box-shadow`, one shadow per pixel, in `em` so
  `font-size` scales them. Colours can be CSS variables, which is how a kit follows the side.
- **No `<` anywhere in the stylesheet.** A style block that contains one is dropped whole. The counter's
  `@property` syntax is written `"\3c integer>"` for that reason. A test checks this.
- **Escape every name.** Team and player names come from the league sites. Every string passes through
  `arcade.esc()`, and a test feeds in a `<script>` tag.
- Two scripts use `unsafe_allow_javascript`: the theme watcher and the Matchup court (`ui/livecourt.js`).
  Both are fixed text that contains no data. The court's data (names, plays, scores) travels as JSON in the
  card's `data-court` attribute, and the script puts text on the page only through `textContent`.
- **No `<` followed by a letter, digit, `_`, `/` or `!` in a script.** DOMPurify drops a script whose text looks
  like markup, so comparisons are written with spaces (`a < b`). A test checks the court's script.
- **The court's JSON escapes `<`, `>` and `&`** (as `\u003c` and so on) before it is escaped for the
  attribute: DOMPurify drops an attribute that contains `-->` or a closing `</script>`. A test feeds in names
  like `</script><script>…`.
- The favicon is the app's ball, written by `sprites.py`. A test fails if the committed file doesn't match:

```bash
.venv/bin/python -m tradecalc.ui.sprites
```
