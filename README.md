# tradecalc

Fantasy basketball calculator for **head-to-head points leagues on ESPN**:
matchup odds, every team's streak, the league forecast, a streaming planner, player values and injuries.
(Trades are rated from the command line: `tradecalc evaluate` and `tradecalc find`.)
Each league's own rules (scoring, lineup slots, weeks, ties, pickup limits) are read from ESPN. The default
league is ESPN league 1331882803; `tradecalc/config/league.yaml` holds the model settings and that league's ID.

## Use it for your league

Open the app, then **Open a league** in the sidebar and enter your ESPN league ID, or paste your league page's
link. A private league also needs your `espn_s2` and `SWID` cookies (the app shows how to find them).

Pick your team and bookmark the page: the link (`?platform=espn&league=…&team=…`) opens straight to it. Category
and roto leagues are recognized and explained, but not modeled yet.

The app opens ESPN leagues only. Loaders for Sleeper and Yahoo leagues, and a computer-drafted demo league, are in
`tradecalc/platforms/` with their tests, but the app doesn't offer them: they haven't been tried on live leagues.
Old links to them open the default league.

**Privacy.**

- ESPN cookies stay in your browser session; the app never saves them.
- League data fetched with them is cached on the server for up to an hour, under a hash of the login, so it's
  only ever shown to someone holding the same login.
- Public league data (team names, rosters, scores) is cached the same way for everyone.

```bash
python3.12 -m venv .venv && .venv/bin/pip install -e ".[dev]"
```

| Command | What it does |
|---|---|
| `tradecalc check` | Verify ESPN, schedule, box scores and ADP; print week boundaries |
| `tradecalc refresh` | Pull new games, injuries and rosters |
| `tradecalc values [--team ID] [--top 50]` | Rest-of-season values and flags |
| `tradecalc evaluate "A + B for C" [--with ID] [--precise]` | One trade, both teams |
| `tradecalc find [--with ID] [--max-size 2] [--top 10]` | Trades that help you and the partner might accept |
| `tradecalc week [--week N] [--precise]` | This week's projected matchup and win probability |
| `tradecalc lineup [--week N] [--team ID]` | Simulated starts per player |
| `tradecalc injuries [--all]` | Injured / recently returned players and what the model assumes |
| `tradecalc backtest` | Model error table; saves the chosen `k` |
| `tradecalc sim-fit` | Fit the projection engine on the two latest seasons |
| `tradecalc simulate [--a ID] [--b ID] [--week N] [--sims 10000]` | Monte Carlo of any two fantasy teams |
| `tradecalc sim-validate` | Out-of-sample validation of the engine on last season |
| `tradecalc forecast-test` | Backtest the league forecast on mock leagues from last season |
| `tradecalc audit [--baseline] [--quick]` | Full model audit on 2023-24, 2024-25, 2025-26 + break tests (Model audit tab) |
| `tradecalc track [--excel FILE]` | Season tracker: record today's predictions and fill in finished weeks' results (`tracking/<season>/`) |
| `tradecalc injury-reports [--season S]` | Download and parse the NBA's official 5 PM injury report for every past game day (needs `pdfplumber`) |
| `tradecalc healthy-fit` | How often healthy players really played on those seasons, against the model's chances (about 20 s) |
| `tradecalc returns-check` | Players coming back from an injury on those seasons: games, points, their team's minutes, and the roster spot it costs (about 30 s) |

## App

```bash
.venv/bin/streamlit run tradecalc/app.py
```

Tabs: Matchup (this week played as a live pixel basketball game, its projected final, and the rest of the
season), Heat check (every team as a pixel player: on fire after a winning
streak, under a rain cloud after a losing one, plus this week's odds), League forecast, Simulate
(projection-engine Monte Carlo for any two teams), Streaming (weekly drop / pickup plan for any team), Players,
Injuries (with editable overrides and injury history), Season tracker, and How it works: Help & accuracy,
Forecast tests, Model audit (multi-season accuracy tests, before/after, break tests; report in
`docs/model_audit.md`) and Methodology (every formula: `docs/methodology.md`).

**Look and feel.** The app looks like a 90s basketball arcade game: its own pixel font (TC Pixel, drawn in
`tradecalc/ui/pixelfont.py`), teal and purple trim, an arena scoreboard, chunky panels and buttons that press
in, tabs that crackle with electricity when you point at them, and a light and a dark palette that follow the
device setting. Every team is a pixel basketball player in its own colours. The Matchup tab plays the week as a
game of basketball: every player's game is a basket worth his fantasy points (a big night is a dunk, a night of
threes a three), the days already played replay first, and while NBA games are on, new points arrive as live plays
every 40 seconds. Simulations and scorecard weeks play as an animated head-to-head. Turning on "reduce motion" on
your device shows everything still.
Details and rules for changing it: `docs/design.md`.

## Phone app

**https://will0wot.github.io/Fantasy_Calculator/** is the league's app for phones: this week's game played out
on the pixel court (live while NBA games are on), every matchup's score and win chance, anyone's odds for every
week of the season, the standings and the season forecast, and the Heat check. Pick your team once; the app remembers it.

- **Your team** (the Team tab): what you'd do in ESPN's app, live from ESPN.
  - **Roster:** any team's, with the lineup of any day this week. When someone in your lineup is out or has no game
    and a player on your bench has one, it says who to start and who to sit, in as few changes as possible, and opens
    ESPN on that day. "Check the week" looks at every day still to come.
  - **Players:** everyone in ESPN's pool, by name, position, average (season, last 7, 15 or 30 days), most rostered or
    trending, with free agents and waivers told apart and a watch list of your own. Each player has a page: averages,
    the last ten games and the games left this week.
  - **Adds, waiver claims and drops:** pick who goes, and see what it changes this week (points and your win chance)
    and whether your league's rules allow it: pickups left, roster size, centers, your place in the waiver line.
  - **Trade calculator** (under Trades): tap players on both rosters and see how the trade moves your win chance in every
    week left, in a table, how many more or fewer wins that makes, and why: what the players bring, who you'd have to drop
    or could add, and what it does to the other team. It works with the season model's own numbers for every player and
    both rosters as ESPN has them right then, and counts from the day the trade would come through.
  - **Trades:** like what you see? Send the offer to the other team in the app. They see the same table from their side,
    and accept, decline or counter it. The same screen has the trades under review (with ESPN's page to vote,
    or for the commissioner to rule), the trade block and the season's trades. Any trade can be shared as a card too.
  - **Moves:** the waiver order, everyone's pickups this week, and the last week's adds, claims and drops.
  - **The last tap is on ESPN.** ESPN lets no other app make a move, so the app opens ESPN's own page for it, with the
    player already picked, and says what's left to tap (ESPN may ask you to sign in first). This app never asks for your
    ESPN login. When the move is made, the app sees it by itself. There are no notifications: a trade offer shows when
    the app is opened.
- **Every week's odds** (the Scores tab), three ways:
  - **By week:** tap any of the season's weeks in the strip at the top for its matchups. A week to come leads with each
    team's chance to win, with the points it's projected for under it; a finished one has the score and the odds
    before it.
  - **By person:** pick anyone for their whole season: who they play each week still to come and their chance to win,
    then every week they've played, with the chance they had. A team on the Table tab opens the same page.
  - **Everyone:** one grid, a row a person and a column a week, each box as teal as a win is likely or as red as a loss,
    with the number in it. Swipe it sideways for the other weeks.
- **Head to head.** Tap a matchup in any of them to see both teams' players side by side, read live from ESPN, with the
  better of each pair marked. ◄ and ► go on to the week's next game, or to that person's next week. A week that's on has three views: every player's points this week, best against best
  (including anyone dropped or traded since, so they add up to the score); today's lineups by position, with tip-off
  times and who's on the bench or injured; and season averages with the games each has left. A finished week shows who
  scored what, a coming one compares the season averages.
- **Weekly recaps.** Every team gets one for every finished week: the final score, the win or loss, its five best
  players (points, games and stat line), the coins it earned and its trades. Your newest recap waits on the Game
  tab; any team's is a tap away on the Scores tab ("Recap ►").
- **Trades** play out at center court: the two players throw their cards across and the cards cross mid-court.
  A trade of yours shows on the Game tab until you've watched it; every week's trades are on the Scores tab.
- **The Shop** (sixth tab). Every finished week pays coins: 20 for playing it (10 when it's a second loss in a
  row or more, so less but never nothing, and never taken away), 80 for a win, 40 for a tie, 25 more for two wins
  in a row, 50 more for three or more, 25 for the week's top score and 25 for an upset win (under 45% to win
  before the week). Coins buy your pixel player's look: jerseys (some shimmer), shoes, Shop hairstyles and dyes,
  Shop skins (a ghost, a robot, a golden statue…), shades, a headband, a chain, sweatbands and a glow. What you
  buy shows on your player all over the app (on the court: skin, hair, its colour, shades and beard). Coins are
  the same for everyone.
- **The Locker** (seventh tab) is your profile: a pixel locker room in your team's colours. The mirror opens
  **Dress up**, your locker keeps six saved outfits ("fits", one tap to wear), and the trophy shelf fills up with
  achievements. Who your player is costs nothing: 10 skin tones, 13 hairstyles, 8 natural hair colours, a beard
  (stubble, goatee, full beard or chops) and a number from 0 to 99. Dress up works like a doll maker: pick a part
  on the left, its choices run beside it, and your player on a pedestal wears each one as you tap it. Things
  you don't own yet can be tried on, with their price, and bought in two taps; there's undo, a shuffle, and a
  save into one of the six slots. A newly connected account makes its player first ("Create your player"). The
  five basic hairstyles and the number the Shop used to sell are free now: whoever bought them got the coins
  back and kept the look.
- **Accounts:** everyone creates their own account in the app, with a username and a password, and signs in with
  it on any phone. The phone's password manager can save it. Then you connect the account to your ESPN team, once:
  type your team's code, three words like `rocket-maple-tiger` that the commissioner sends each owner. No code?
  You can instead set your team's ESPN abbreviation to a 4-letter code the app shows, for a minute. Forgot your
  password? Your team's code sets a new one. The connection follows your ESPN account to every future season. The
  Locker has your level and an XP bar (every coin you earn is XP, plus achievements), a reward track (free items
  at levels 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25 and 30) and 26 achievements. Each level pays coins. Everyone
  sees your player and what it wears.
- **The Shop** grades its 110 items common, rare, epic, legendary and mythic. The better grades unlock with your
  level (rare at 3, epic at 5, legendary at 8, mythic at 12). Hats, face pieces, capes and wings, pets, skins,
  patterned and animated jerseys, rocket boots and particle auras join the jerseys and shoes. **Drops** are
  collab sets from invented partners (Moon Base 9, Pixel Pizza Co., Koi Garden, Dino Park, Tape Deck Records).
- **Friends**, even from other leagues: every account has a friend code (8 letters, also sent as a link from the
  Locker). Add a friend's code and they accept; then the Locker lists your friends with how their week is going
  ("Leading 612–580 vs …"), and each friend's page shows their player, level, team, record, rank, this week's matchup
  and roster, read live from ESPN. Someone who plays in another public ESPN basketball league makes an account and
  connects their own team by pasting its ESPN link (proved the same way, with the abbreviation code); they follow
  their friends here, and this league as a spectator. For a friend in this league, **Watch their game** opens their
  matchup on the court.
- **Sharing**, like a sports app's share button: your score (Game tab), the week's scoreboard (Scores), the standings or
  the forecast (Table), any recap or trade, your player (Locker), a level up, and an invite (Menu > Invite friends) each
  become a square picture card in the app's pixel style, with a caption that invites people in ("make fantasy more
  fun") and a link that opens the app at the same thing: a recap link plays that recap, a game link opens that game,
  an invite link opens account creation. On a phone, **Share…** opens the phone's own share menu with the picture
  (Messages, WhatsApp, Instagram, Snapchat…). **Copy picture** puts the card itself on the clipboard (paste it into
  Discord or any chat), **Copy link** the caption and link, and X, Facebook, WhatsApp, Reddit and email buttons work
  anywhere; the picture can also be saved. For anyone connected to a team, the link is the card's own short link,
  so pasting it in Discord, Messages, WhatsApp, X or Facebook shows the card; other links unfurl into the league's
  name over its players.
- **Sound**, like a 90s arcade basketball game: the dribble, the swish, the clank off the rim, slam dunks, the
  crowd, the referee's whistle and the final buzzer on the court; coins, the register and the trade and recap
  jingles everywhere else. Two tunes of the app's own ("Tip-off" and, in the Shop, "Pro shop") are off until
  Menu > Sound turns the music on; the speaker in the top bar switches everything off, and Menu > Sound test
  plays every sound. All of it is made in the phone (no recordings), it starts at the first tap (browsers don't
  allow sound before one), and an iPhone on silent stays silent.

**Put it on your home screen** and it opens full screen with its own icon, like any app:

- **iPhone:** open the link in Safari, tap the Share button (the square with the arrow), then
  **Add to Home Screen**.
- **Android:** open the link in Chrome, tap ⋮, then **Install app** (or **Add to Home screen**).

How it works: a static site in `mobile/` built by `python -m tradecalc.mobile` (standard library only) with the
morning snapshot (`discord-bot/data/snapshot.json`, which also carries the app's extras: team looks, the Heat
check, tip-off times, coins, recaps and trades). Projections, odds and the forecast come from that morning's
numbers; the trade calculator does the season model's math in the phone (`mobile/trade.js`, held to the same results by
`tradecalc/tests/test_trade_calc.py`) with its numbers for every player (`discord-bot/data/trade.json`, written by
`tradecalc/tradedata.py`); scores and the court come straight from ESPN in the phone's browser, so the league must be public on
ESPN. The recaps and trades come from `tradecalc track` (below); the Shop's catalog is `tradecalc/shop.py` and
the coin rules `tradecalc/coins.py`.
`.github/workflows/pages.yml` publishes it on GitHub Pages whenever its files change and after each morning's
Season tracker run. It keeps working offline with the last numbers it saw. To try it locally:

```bash
.venv/bin/python -m tradecalc.mobile
```

```bash
.venv/bin/python -m http.server 8642 --directory mobile/dist
```

## Projection engine
Game-by-game simulation with per-stat models, minutes from rotations/depth charts, teammate usage,
opponent defense and pace, injuries, back-to-back rest and coach tendencies. Method and validation:
`docs/projection_engine.md`.

All commands accept `--today YYYY-MM-DD` to pretend it is another day.

## Data
- ESPN public API: league settings, rosters, matchup schedule, NBA schedule, injuries, ADP, projections.
  If the league goes private again, put `ESPN_S2` and `SWID` in `.env` (see `.env.example`).
- stats.nba.com via `nba_api`: box scores, cached in `tradecalc/data/cache.sqlite`.
- `tradecalc/data/adp.csv`, `adp_prev.csv`, `adp_2025.csv`: ADP (or ESPN draft rank) CSVs; columns `name,adp`.
  Replace the historical ones with genuine ADP (e.g. FantasyPros) for a cleaner ADP curve.
- ESPN's public NBA injury report: current injuries with expected return dates (logged each refresh).
- `tradecalc/data/injury_overrides.csv`: `name,status,games_out,return_date` to override a current injury.
- `tradecalc/data/injury_history.csv`: `name,injury,returned` to add a past injury.

## Injuries
Each injury is classified into a research-based profile (`tradecalc/config/injury_profiles.yaml`)
that sets return timing, P(returns this season), and year-1/year-2 effects on production,
games played and volatility. Research, sources and derivations: `docs/injury_research.md`.

## Things to check
- Week boundaries are inferred (week 1 = Oct 20-25, All-Star week 18 = Feb 15-28). If ESPN's schedule
  page differs, set `weeks.overrides` in league.yaml.

## Tests
```bash
.venv/bin/pytest
```

## Development and releases

- **Branches.** Work happens on a branch (e.g. `dev/multi-league`) and is merged to `main` only when the tests
  pass. `main` is what Streamlit Cloud serves, and the daily tracker job also commits to it.
- **Tests.** `.venv/bin/pytest` runs the suite: model, platform adapters on recorded responses, streaming and
  trade rules. It takes seconds and needs no network.
  `TRADECALC_APP_SMOKE=1 .venv/bin/pytest tradecalc/tests/test_app_smoke.py` runs the whole app on the default
  ESPN league with real data.
- **CI** (`.github/workflows/ci.yml`) runs the suite and the Discord bot's tests on every push. On pull requests
  and `main` it also runs the app smoke test.
- **Model changes** are backtested before they ship: `tradecalc audit`, with the results written up in
  `docs/model_audit.md`. The plan and its status are in `docs/production_plan.md`.

## Deploying for the league (Streamlit Community Cloud)

The live app: **<https://fun-fantasy-trades.streamlit.app>** (deployed from `main`; every push updates it).

1. Push this folder to a GitHub repository (private is fine).
2. On share.streamlit.io: **Create app** → pick the repository, branch `main`, main file `tradecalc/app.py`,
   and Python 3.12 under *Advanced settings*. Deploy. The address can be changed under the app's
   *Settings → General → App URL* (the old one stops working).
3. Share the app link. Each person picks their team in the sidebar; the link remembers it (`?team=<id>`).

Notes
- The local cache (`tradecalc/data/cache.sqlite`) is not committed. Finished seasons' NBA data ships as small
  compressed files in `tradecalc/data/seed/` (box scores, team logs, ages/usage, on/off), loaded into the cache on
  first start, because stats.nba.com often blocks cloud servers. Everything else (ESPN rosters, injuries, depth
  charts, this season's games) is downloaded live. This season's box scores fall back to ESPN automatically when
  stats.nba.com is unreachable. After a season ends: `tradecalc seed-export`, then commit the new seed files.
- **Staying awake.** A free app sleeps after about 12 hours without visitors. `.github/workflows/keep-awake.yml`
  opens it in a headless browser every 4 hours (a plain web request doesn't count as a visit), presses the
  wake-up button if it fell asleep anyway, and waits for the league to load: a red run means the live app is
  down. If the address changes, update `APP_URL` in that workflow.
- "Today" is the league's clock (US Eastern, `league.timezone`), not the server's, which is UTC on Streamlit Cloud.
- League data is rebuilt at least hourly (cache expiry), or right away with **Refresh data**.
- On the hosted copy, injury corrections are read-only. To change them, edit
  `tradecalc/data/injury_overrides.csv` / `injury_history.csv` locally, commit and push; the app redeploys.
- The default league is public, so the app needs no secrets. If it goes private, add `ESPN_S2` and `SWID` under
  the app's *Settings → Secrets*. Visitors' own private leagues use their own cookies instead.
- Refit the simulator every few weeks: `tradecalc sim-fit` (and `tradecalc sim-validate`), then commit and push
  `tradecalc/config/sim_params.yaml` and `validation.json`.

## Discord bot

Posts the standings (next to the record each team was supposed to have), the projected final standings and
the week's matchup odds in your league's Discord channel at the start of every fantasy week, and answers
`/odds team opponent`, `/standings`, `/forecast` and `/matchups` anytime, with the app's own numbers. The morning GitHub job refreshes its data (`tradecalc discord`); a free Cloudflare Worker answers
the commands. One-time setup: [`discord-bot/README.md`](discord-bot/README.md).

## Season tracker (prediction vs actual)

`.github/workflows/track.yml` runs `tradecalc track` every morning on GitHub Actions (9:17 AM ET,
before any tip-off) and commits `tracking/<season>/matchups.csv`, `players.csv` and `standings.csv`.
Predictions made before a week starts are frozen; results are filled in when the week ends. The same run
writes the phone app's weekly recaps from ESPN's day-by-day box scores: `player_weeks.csv` (every player's
games, points and stats for each team in each finished week; they add up to the team's score) and
`trades.csv` (every traded player: players who changed teams overnight without a free-agent or waiver pickup
to explain it). Finished days are kept in the cache, so each morning fetches only the last few days. The app's
**Season tracker** tab has two views:
- **Team scorecard:** any team's weeks, projected against actual. Click a week to see it player by player: each
  player's gap, split into games (missed or extra) and points per game, plus the outliers. It also shows the
  season as a player-by-week heatmap and how the team compares with the league.
- **Whole league:** the standings next to the record each team was supposed to have (a win for every week it was
  favored), every week that went against the odds, and the running scorecard. It downloads everything as one Excel
  workbook.
Run it by hand from the repo's Actions tab ("Run workflow") or locally with `tradecalc track`.

