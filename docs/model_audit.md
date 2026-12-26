# Model audit report

*Scope: the season model (Matchup tab, Trade builder, Trade finder, quick league forecast), the
projection engine (Simulate tab, detailed league forecast), the availability/injury layer, and the
backtest harness itself. Every formula is in `docs/methodology.md`; the raw results are in
`tradecalc/config/audit.json` (final model, last run December 26, 2026), `audit_baseline.json` (original model) and
`audit_box.json` (October 2026's code with the old per-minute engine), and are re-created with `tradecalc audit --baseline`.*

## 0. October 2026 update: RotoBot-style possession simulator

*The whole audit was run with the new engine and with the old per-minute engine (`config/audit_box.json`), on the same
code. The Model audit tab shows both. **Corrected December 25, 2026:** the new engine's preseason tests had seen the
season they were predicting (§12). Its numbers below come from that day's honest re-run. §4 and the tab have the
latest run (§13).*

**What changed**
1. **Games are simulated possession by possession** (methodology §2A), the way RotoBot describes its game
   simulations: who's on the floor, who shoots from where, who's guarding him, makes and misses, passes and
   rebounds. It's built from ESPN play-by-play (2021-22 on) and NBA tracking data.
2. **Every remaining game feeds the trade calculator** (§2A.5). Each morning every NBA game left in the season is
   simulated. Each player's projection for each game is then the average of his season-long number and that game's
   simulation. Matchups, trades, streaming and rest-of-season values all use it, and each night's bench order
   follows that night's projections.
3. **Availability, measured on five seasons of official injury reports.**
   - A player not on the report plays his next game 92% of the time (his season rate says 79%), fading back over
     about six games (§1.4). *Refitted in December 2026 on fantasy-level players only: 97% (§11).*
   - In the simulator, absences persist within a week (§2.5).
4. **Simulator weekly form** was refitted for the new engine (sd 0.30, §2A.3), so its weekly ranges hold.
5. **Players the simulator barely knows** (§2A.2, §2A.5):
   - Players who missed most of last season get their own older seasons.
   - Rookies phase in over about two games.

**Results: old per-minute engine (October) vs possession engine (corrected in December)**

| Metric | Goal | 2023-24 per-minute | 2023-24 possession | 2024-25 per-minute | 2024-25 possession | 2025-26 per-minute | 2025-26 possession |
|---|---|---|---|---|---|---|---|
| Weekly win chances (trade calculator): Brier | lower | 0.229 | 0.225 | 0.228 | 0.227 | 0.233 | 0.232 |
| Weekly win chances: calibration slope | 1.00 | 0.62 | 1.05 | 1.02 | 1.11 | 0.99 | 1.02 |
| Trades: slope of real on predicted Δwins | 1.00 | 0.99 | 1.35 | 0.72 | 0.79 | 0.97 | 1.03 |
| Trades: correlation | higher | 0.51 | 0.53 | 0.41 | 0.44 | 0.49 | 0.50 |
| ACCEPT trades: predicted gain (wins) | = real | 0.91 | 0.69 | 0.82 | 0.83 | 0.87 | 0.90 |
| ACCEPT trades: real gain (wins) | higher | 1.04 | 0.94 | 0.86 | 0.82 | 1.05 | 1.01 |
| DECLINE trades: real gain (wins) |  | −0.82 | −0.86 | −0.32 | −0.40 | −0.63 | −0.65 |
| Preseason rest-of-season wins: error | lower | 3.06 | 3.07 | 3.30 | 3.22 | 3.20 | 3.19 |
| Rest-of-season wins after week 6: error | lower | 1.95 | 2.04 | 2.06 | 1.98 | 2.51 | 2.38 |
| Plays tonight? (availability): Brier | lower | 0.134 | 0.134 | 0.151 | 0.151 | 0.151 | 0.151 |
| Simulator, same player-games: per-minute engine error | lower | 10.13 | 10.12 | 10.20 | 10.19 | 10.04 | 10.03 |
| Simulator, same player-games: possession engine error | lower | 10.09 | 10.08 | 10.18 | 10.18 | 10.02 | 10.02 |
| Player-weeks inside the simulator's 80% range | 80% | 77% | 80% | 77% | 78% | 80% | 82% |
| Simulator: weekly matchups, Brier | lower | 0.192 | 0.181 | 0.192 | 0.190 | 0.189 | 0.213 |
| Simulator: weekly matchups, calibration slope | 1.00 | 1.11 | 1.27 | 1.20 | 1.21 | 1.32 | 0.89 |
| League forecast preseason: rank correlation | higher | 0.52 | 0.55 | 0.20 | 0.26 | 0.06 | 0.17 |
| (benchmark) ESPN projections' ranking |  | 0.55 | 0.55 | 0.27 | 0.27 | 0.01 | 0.01 |
| League forecast after week 6: rank correlation | higher | 0.71 | 0.69 | 0.70 | 0.74 | 0.64 | 0.66 |
| After week 6: teams inside the 80% wins range | 80% | 82% | 81% | 82% | 84% | 77% | 75% |

- **Better in all three seasons:**
  - The trade calculator's weekly win chances (Brier).
  - Trade ranking (correlation 0.51/0.41/0.49 → 0.53/0.44/0.50).
  - Preseason team rankings (0.52/0.20/0.06 → 0.55/0.26/0.17). That's about as good as ESPN's own projections
    (0.55/0.27/0.01), not better: October's 0.75/0.54/0.57 was wrong (§12).
  - The simulator's player-game error on identical games (0.01–0.04 points better).
- **Mixed:**
  - Trades rated ACCEPT really gained 0.04–0.10 wins less in each season. That's within noise (about 200 such
    trades per season), while overall trade correlation went up.
  - The simulator's weekly matchups: Brier better in 2023-24 and 2024-25, worse in 2025-26 (0.189 → 0.213,
    slope 0.89).
  - Rest-of-season wins after week 6: better in two seasons out of three.
  - Preseason season-wins error: about the same (3.06/3.30/3.20 → 3.07/3.22/3.19).
  - Player-weeks inside the 80% range: closer to 80% in 2023-24 and 2024-25, a little over in 2025-26.
- **Matchup shrink:** with per-game projections, the live matchup shrink β refits to **0.778** (0.745 without).
  Refitted in December without the leak: 0.77, so it stays (§11).

**Measured directly**
- **Per-game projections** (next-week player-games, average miss):
  - The 50/50 average beat both the season model and the simulation alone, in all four seasons (§2A.5).
  - Season model / simulation / average: 9.81 / 9.86 / **9.71** (2022-23), 10.26 / 10.08 / **10.06**,
    10.25 / 10.18 / **10.11**, 10.13 / 10.04 / **9.97**.
- **Absences persist within a week.** Measured on 2022-23 and 2023-24:
  - Weekly games played vary 1.9× as much as independent games allow (2.8× with no injury report).
  - Fixing it, the actual/predicted spread of weekly margins went from 1.16–1.30 to 0.91–1.02.
  - The new engine's win-probability calibration on identical rosters went from 0.84 / 0.91 / 0.55 to
    1.26 / 1.01 / 0.98.
- **Not on the injury report:** 92.2% played against 78.7% predicted, with no back-to-back effect (92.2% vs
  92.3%). The miss-chance multipliers are 0.37, 0.62, 0.74, 0.82, 0.88, 0.94 for the next six games. Live
  only, so it's checked on the reports directly, not inside the audit. *Refitted in December 2026 (§11).*
- **Weekly form** (2022-23, known availability): sd 0.18 held 75% / 46% of player-weeks in the 80% / 50%
  ranges; 0.30 holds 79.5% / 50.3%.

**Bugs found and fixed**
- **Empty opening-week rotations.** Backtest worlds gave teams with fewer than 4 games an empty rotation (10
  teams in the first week of 2023-24).
- **Old engine fitted on the new one.** With the possession engine as the default, the per-minute engine's own
  constants (`rate_calibration`, form) were being fitted on possession simulations.
  - The committed parameters predate this, so the live app wasn't affected.
  - The next `tradecalc sim-fit` would have mis-scaled the season model's minutes view.
  - The first audit run had it too; its two affected tests were re-run on the fixed code.
- **File size.** The daily per-game projection file was 911 KB (committed every day); it's now 70 KB.

**Tried and rejected**
- **The season before last for everyone:** player-game error +0.02 in two test seasons out of three. Only used
  for players with almost no recent data.
- **Trusting thin play-by-play samples less:** the backtest favored the simulation even for thin samples. Only
  the rookie ramp was kept.
- **Weight 0.65 on the simulation instead of 0.5:** 0.01 points per game better. Kept 0.5.
- **A "stretch" correction because the simulation under-rates stars:** the 50/50 average isn't compressed
  (slope 0.94–0.97).

**Still open**
- **Bias when absences are known.** The new engine runs slightly high in two seasons: +0.5 and +0.9 points per
  game (+1.5 and +2.5 a week) in 2024-25 and 2025-26, −0.1 in 2023-24. With real, uncertain availability, its
  bias is −0.3 to −1.2.
- **2025-26 simulator matchups** were overconfident in the audit's test (slope 0.79), while the paired test on
  identical rosters gave 0.98. The audit's test redraws rosters each run, so ±0.01 of Brier is noise (slope 0.89 in
  December's run).

## 1. Summary

- **What works.**
  - Player point projections beat a season-average baseline in every test season.
  - The simulator's ranges are honest.
  - The simulator's weekly win probabilities are close to calibrated (slope 1.00–1.06 by season; 0.82–1.09 on
    a larger sample, §13).
  - The trade calculator's accounting holds: rosters, drops, free agents, lineups and zero-sum. Every break test passes.
- **What didn't, and is fixed.**
  - The trade calculator's weekly win chances were badly overconfident: a calibration slope of 0.39–0.49, where 1.0 is honest.
  - Its trade gains were overstated: predicted gains for ACCEPT trades were 1.19–1.40 wins, against 0.81–1.07 real.
  - The causes:
    - Raw games-played rates were used as probabilities.
    - Two sources of week-to-week variance were missing.
    - Bench players never filled in for a starter who sat.
  - All three are fixed. Calibration slopes are now 1.04 / 1.10 / 1.03, and ACCEPT trades now predict 0.70–0.91 wins against 0.85–1.00 real.
- **What still doesn't.**
  - Weekly head-to-head between balanced teams is close to a coin flip for any model; the best Brier is about 0.23.
  - The calculator ranks trades about as well as comparing total rest-of-season value. Its added value is honest magnitudes, not better ordering.
  - Before the season, the app ranks teams about as well as ESPN's own projections, not better. October's version of
    this report said it beat them in all three seasons; that test had seen the future (§12). From week 6 on it does
    better than ESPN's projections plus the wins so far (0.69 / 0.73 / 0.65 against 0.64 / 0.67 / 0.54).
- **Bugs found.**
  - A team kept every player after its injured one was back, and long absences counted twice (found December 2026, §13).
  - Preseason tests used the coming season's own play-by-play, so their results were too good (found December 2026, §12).
  - A crash in the live app. With the new availability calibration on, `build_state` reused the name `team_played` for an int inside the player loop. It never reached users, but would have on the first refresh.
  - Two backtest bugs that misreported accuracy:
    - The preseason world dropped players who were injured on opening night.
    - The free-agent pool peeked at who plays later in the season.
  - A plotting bug in the trade-test summary.
  - After the first push of this audit, a TypeError on the live site: Streamlit Cloud kept the old
    modules in memory (§6.7). Fixed so future pushes reload cleanly.

## 2. How it was tested

- **Seasons.** Three test seasons: 2023-24, 2024-25 and 2025-26. For each test season:
  - The projection engine is refitted on the two seasons before it.
  - Season-model calibration constants were fitted on 2022-23. The matchup shrink β is fitted rolling-origin, on every earlier season.
  - Every prediction uses only box scores dated before it.
- **Leagues.** Mock 12-team leagues are snake-drafted from ESPN's preseason projections and scored with this league's settings. The truth comes from real box scores:
  - Each team starts its best available lineup each day.
  - Real head-to-head results decide the wins.
- **Trades.** Random 1-1, 2-1, 1-2 and 2-2 trades are made at weeks 6 and 12. Each one is replayed with the same forced drops and free-agent signings the calculator assumes, then compared with what the real box scores give.
- **Size.** 1,620 weekly matchups and 400 trades per season for the trade calculator; 280 matchups and about 22,000 player-games of availability for the simulator; 10 mock leagues for the league forecast.

## 3. Trying to break it

Fourteen adversarial tests (`audit/breaks.py`, run in CI by `tests/test_breaks.py`), all passing:

| Test | Result |
|---|---|
| A better player never lowers your expected wins | 1.000 → 1.168 |
| Swapping identical clones changes nothing | Δ = 0.0000 for both teams |
| Two-team league is zero-sum | +0.228 / −0.228 |
| Trading back restores the odds | +0.092 then −0.092 |
| A roster of injured players can't win | 0 points, 0% |
| Lineup rules enforced (13 centers) | 28 starts in 7 days, the maximum allowed |
| A week with no games | 50%, no crash |
| Zero variance | no division by zero |
| Doubling all scoring weights | probabilities unchanged |
| A superteam | > 99.9% |
| One 80-point game from a 20-point player | projection 20 → 28.6 (passes the < 30 test, see §7) |
| 2-for-1 trades create no phantom value | equal to the same roster change without trading |
| No peeking at the future (box scores) | every box score after the date set to 999: projections identical |
| No peeking at the future (play-by-play, added December 2026) | none returned before opening day; at midseason, only the games played (§12) |

The break tests didn't find the real bugs. Reading the code and the backtests did (§1).

## 4. Scoreboard: original model vs final model (same tests, same mock leagues)

| Metric | Goal | 2023-24 original | 2023-24 final | 2024-25 original | 2024-25 final | 2025-26 original | 2025-26 final |
|---|---|---|---|---|---|---|---|
| Weekly win chances (trade calculator): Brier | lower | 0.238 | 0.225 | 0.244 | 0.227 | 0.239 | 0.232 |
| Weekly win chances: calibration slope | 1.00 | 0.39 | 1.04 | 0.41 | 1.10 | 0.49 | 1.03 |
| Trades: slope of real on predicted Δwins | 1.00 | 0.71 | 1.34 | 0.45 | 0.79 | 0.62 | 1.02 |
| Trades: correlation | higher | 0.48 | 0.53 | 0.41 | 0.44 | 0.50 | 0.51 |
| ACCEPT trades: predicted gain (wins) | = real | 1.19 | 0.70 | 1.29 | 0.84 | 1.40 | 0.91 |
| ACCEPT trades: real gain (wins) | higher | 0.97 | 0.95 | 0.81 | 0.85 | 1.06 | 1.00 |
| DECLINE trades: real gain (wins) |  | −0.66 | −0.86 | −0.32 | −0.45 | −0.65 | −0.64 |
| Preseason rest-of-season wins: error | lower | 3.18 | 3.07 | 3.35 | 3.21 | 3.18 | 3.19 |
| Rest-of-season wins after week 6: error | lower | 2.14 | 2.04 | 2.26 | 1.98 | 2.41 | 2.36 |
| Plays tonight? (availability): Brier | lower | 0.147 | 0.134 | 0.164 | 0.151 | 0.165 | 0.151 |
| Simulator, same player-games: per-minute engine error | lower | – | 10.09 | – | 10.19 | – | 10.02 |
| Simulator, same player-games: possession engine error | lower | – | 10.08 | – | 10.20 | – | 10.05 |
| Player-weeks inside the simulator's 80% range | 80% | 77% | 80% | 77% | 79% | 80% | 82% |
| Simulator: weekly matchups, Brier | lower | 0.175 | 0.193 | 0.191 | 0.204 | 0.204 | 0.203 |
| Simulator: weekly matchups, calibration slope | 1.00 | 0.94 | 1.06 | 0.90 | 1.00 | 0.82 | 1.00 |
| League forecast preseason: rank correlation | higher | 0.42 | 0.56 | 0.08 | 0.29 | 0.11 | 0.16 |
| (benchmark) ESPN projections' ranking |  | 0.55 | 0.55 | 0.27 | 0.27 | 0.01 | 0.01 |
| League forecast after week 6: rank correlation | higher | 0.71 | 0.69 | 0.70 | 0.73 | 0.66 | 0.65 |
| After week 6: teams inside the 80% wins range | 80% | 83% | 82% | 88% | 84% | 80% | 75% |

Both columns use the fixed backtest harness, so the differences come from the model alone. With
the old harness, the preseason league forecast looked much worse: rank correlation 0.29 on 2023-24.

## 5. What works

1. **Player projections.** Per-game error is 9.5–9.7 fantasy points, against 9.9–10.1 for a "season average
   blended with last season" baseline, in all three seasons. Every component helps when tested on
   its own. For example, removing injury and teammate-absence information raises the bias from about 0 to −1.9.
2. **Simulator ranges.** With the possession engine, 79–82% of player-games and 79–82% of player-weeks land
   inside the 80% range.
3. **Simulator matchups.** Brier 0.19–0.20, calibration slope 1.00–1.06 (§4).
4. **Rest-of-season FPPG blend.** (k·prior + n·live)/(k+n) beats the prior alone, last season alone and
   this season alone at every sample size. The error is flat for k between 6 and 9, so k stays at 6.
5. **Accounting.** Every property and break test passes. Trade deltas are exactly zero-sum in a two-team
   league, and a trade followed by its reverse cancels.
6. **The verdict is useful.** ACCEPT trades really gained 0.85–1.00 wins on average, and DECLINE trades lost
   0.45–0.86.

## 6. What didn't work, and what was changed

Each change below was fitted on a season before the test seasons, then judged on the test seasons.

### 6.1 Availability calibration (`model/availability.py: calibrated_rate`)

- **Problem.** The raw "games-played rate" was used as a probability. Players with low past rates played far more than
  predicted: 36% predicted vs 70% actual in the bottom bin. Players with high rates played less: 97% vs 94%.
  The model's Brier equalled the naive "everyone at the league rate" benchmark (0.147 vs 0.147).
- **Evidence.** On 2022-23, actual in-season availability ≈ 0.524 + 0.378 × rate: only 38% of a player's
  deviation from average carries forward. Preseason, last season's rate barely predicts this season's
  (slope 0.05) for fantasy-relevant players.
- **Fix.** A linear calibration, preseason and in-season, blended by team games played.
- **Effect.** Brier fell 8–9% in every season (0.147 → 0.134, 0.164 → 0.151, 0.165 → 0.151). Every
  reliability bin is now within about 5 points.

### 6.2 Missing weekly variance (`trade/matchup.py`)

- **Problem.** The weekly normal approximation treated each game as independent. On 2022-23, the real team-week
  residual s.d. was ≈ 185 points against 118 modelled.
- **Fix.** Two terms were added:
  - τ²U: a player's true level is uncertain, and the error is shared by all his games that week. It shrinks as he plays games.
  - ρR: absences cluster, since one injury costs several games.
- **Fitted values.** τ = 0.3, ρ = 2.0, on 2022-23.

### 6.3 Bench fill-ins (`trade/lineup.py: _fill_in_week`)

- **Problem.** The lineup started players on expected value. A started player who sat left his slot empty, so the
  model valued depth at zero. ESPN locks each player at his own tip-off: a manager benches a player who
  has been ruled out and starts the next-best one. The backtest truth does this too.
- **Fix.** An exact Poisson-binomial recursion, vectorized over the days of the week. It gives each
  player's P(starts and plays) when he only starts if fewer than S higher-ranked players are available.
  The same recursion carries the first two moments of the points, so the weekly variance includes the negative
  correlation between a starter sitting and his fill-in playing.
- **Verification.** The recursion matches brute-force enumeration exactly (unit test), and the normal
  approximation matches Monte Carlo within 2 points of probability.
- **Effect on 2022-23.** Trade correlation 0.42 → 0.45; the slope of real on predicted weekly points change 0.70 → 0.77.
- **Cost.** The trade finder takes 3.6 s per partner instead of 2.4 s.

### 6.4 Matchup shrink β, fitted rolling-origin

- **Problem.** After 6.1–6.3, β = 1 was calibrated on 2022-23 (slope 0.98), but the held-out seasons came
  out overconfident: slopes 0.56–0.75. 2022-23 is a poor season to fit on alone. Its "last season" is
  2021-22, when COVID protocols distorted games played.
- **Fix.** β is the probit slope of results on the model's z-score. Since M and V don't depend on β, it is
  refitted before each test season on every earlier season: 0.91, then 0.75, then 0.75. Live: 0.745,
  fitted on 2022-23 through 2025-26.
- **Effect.** Calibration slopes 0.62 / 1.02 / 0.99. 2023-24 stays somewhat overconfident because only
  2022-23 was available to fit on. Trade slopes 0.99 / 0.72 / 0.97, and ACCEPT predictions are now close to reality and slightly conservative.

### 6.5 Backtest harness fixes (these change what the tests report, not the live app)

- **Preseason world dropped injured players.** The simulator's preseason world held only players who
  appeared in their team's first 5 games. A star hurt on opening night therefore scored 0 for the whole season.
  Fixed: every fantasy-relevant player ESPN projected is in the world, and availability decides how much he plays.
  Preseason rank correlation on 2023-24 went from 0.29 to 0.51, against 0.55 for ESPN's ranking.
  The live simulator builds rosters from ESPN and was never affected.
- **Free-agent look-ahead.** The season-model harness's free-agent pool only held players who played later
  that season, which flattered free agents. Removed.
- **ESPN games blend.** The harness now applies ESPN's projected-games blend exactly as the live model does.
- **Season form re-tuned.** With the preseason world fixed, the league forecast's season-long form spread
  was re-tuned on 2024-25 (80% ranges covering 80%): 0.30 → 0.20. On 2025-26 the 80% wins ranges
  cover 74–85% across checkpoints, and the champion Brier beats a coin flip at every checkpoint
  (Forecast tests tab).
- **Plot bug.** The trade scatter used `DataFrame.shape` instead of the `shape` column.

### 6.6 Live-app bug

In `build_state`, `team_played` was a dict of team games played and was then reassigned to an int
inside the player loop. With the availability calibration on, the second player would have crashed
the app. Renamed.

### 6.7 Deploy bug: TypeError after a push

Streamlit Cloud pulls a new commit and re-runs `app.py`, but keeps the `tradecalc` modules it had
already imported. After this audit was pushed, the new `app.py` passed the matchup shrink to the old
four-argument `p_win` and the Matchup tab crashed with a TypeError. The app now fingerprints its source
and config files on every run; when they change, it drops the stale `tradecalc` modules and clears the
caches, so a push takes effect without a manual reboot. Verified headless: unchanged code keeps
the loaded modules, and a changed file reloads them.

## 7. Tried and rejected

| Idea | Result | Decision |
|---|---|---|
| Pull simulator FPPG toward ESPN's projection ("anchor"), weight 0 / 0.5 / 0.8 / 1.0 | preseason rank corr 0.29 / 0.26 / 0.20 / 0.20 (2023-24) | off (weight 0) |
| Heavier ESPN projected-games weight preseason, 0.5 / 0.75 / 1.0 | 0.291 / 0.298 / 0.319 (before the world fix); 0.505 vs 0.515 after | kept 0.5 (gain within noise) |
| Absence-streak availability: a player who has missed N straight games plays less, by streak × horizon | a strong pattern (21+ straight missed: plays only 10–33% of the expected games) but the season-model Brier got worse (0.2309 → 0.2331 to 0.2360) | not used; the live app has ESPN's injury report for this |
| Add players hurt at the prediction date back into in-season simulator worlds, with streak-based availability | week-6 rank corr 0.715 → 0.678, week 12 0.794 → 0.788 | not adopted |
| Winner's-curse discount on the free agent a 2-for-1 signs | real/predicted for the best free agents: 0.93, 0.99, 1.14 by season: no stable effect | not adopted |
| 2-for-1 trades are overrated (2022-23: predicted +0.2, real −0.56) | didn't replicate: −0.15, +1.04, +0.41 in the test seasons | sampling noise |
| Season before last in the rates prior | slightly worse projections | not used |
| Cap single-game outliers at ref × (1 ± z·cv), z = 1.5–3, around the prior or the running estimate | rest-of-season FPPG error **2–9% worse** in every season 2022-23 to 2025-26: big games are mostly real (a bench player promoted to starter routinely beats twice his projection) | not adopted |
| Cap only games more than 25 / 35 / 45 points above the running estimate | error changed by at most ±0.1% | not adopted (no effect) |
| Availability on a logit scale with expected minutes (fitted on 2022-23) | availability Brier better in all 3 seasons (0.134 → 0.133, 0.151 → 0.150, 0.151 → 0.149); simulator low bias shrank (−32/−22/−40 → −31/−7/−34 pts a week) but persists; trade decisions slightly worse (correlation down in all 3 seasons; real gain of the top third of predicted trades 1.36/1.17/1.33 → 1.36/1.12/1.13) | not adopted (code kept, `in_logit` in the config) |

## 8. What still doesn't work, and suggested next steps

1. **Weekly matchups are inherently close to coin flips.** Brier is about 0.23 against 0.25 for always saying 50%.
   The model's probabilities are now honest, but they'll never be extreme.
2. **Trade ranking.** The correlation of predicted with real Δwins (0.44–0.53) is about that of simply comparing
   total rest-of-season value (0.46–0.51). Most of the outcome is noise: injuries and hot streaks after
   the trade. Treat the verdict as "is the price fair", and the size of the number as an honest estimate.
3. **Preseason rankings are no better than ESPN's.** The possession simulator ranks teams at 0.56 / 0.29 / 0.16
   before the season, against 0.55 / 0.27 / 0.01 for ESPN's projections. This section used to call it fixed, at
   0.75 / 0.54 / 0.57; that test had seen the future (§12). By week 6 it's at 0.65–0.73, ahead of ESPN's projections
   plus the wins so far (0.54–0.67).
4. **Simulator team totals ran 2–4% low with the per-minute engine** (−34 to −72 points a week on random
   fantasy rosters). The possession engine's are close: −26, −11 and −1 points a week in 2023-24, 2024-25 and
   2025-26 (it is calibrated to league stat totals; same teams before and after the last change, §13). The per-minute engine's remain low; it is no longer the default.
5. **One huge game moves a projection a lot** (an 80-point game takes a 20-point player to 28.6). Capping
   was tested and makes projections worse (§7); the current behaviour is the better one on the data.
6. **Injury reports: now collected.** The NBA's official 5 PM report for every game day of 2021-22 to
   2025-26 (816 reports, ~92,000 rows) is in `data/seed/` (methodology §3.1). First finding: players listed
   Doubtful played 3% of the time, Questionable 52%, Probable 90%, while the model gives every
   "day-to-day" player 50% because ESPN's feed doesn't say which. *Next:* read the official report live
   for the finer status, and backtest injury durations and return ramps against these reports.
7. **Lineup management.** Fill-ins assume every absence is known before lock (ψ = 1). For a manager who
   doesn't set lineups daily, depth is worth less; set `lineup.fill_in` below 1.

## 9. Configuration changes (`tradecalc/config/league.yaml`)

| Setting | Before | After |
|---|---|---|
| `model.availability_calibration` | none (raw rates) | pre 0.735 + 0.047·h; in-season 0.524 + 0.378·rate |
| `model.proj_uncertainty` (τ) | none | 0.3 |
| `model.absence_cluster` (ρ) | none | 2.0 |
| `model.matchup_shrink` (β) | 1 (none) | 0.745 |
| `lineup.fill_in` (ψ) | none (no fill-ins) | 1.0 |
| `model.espn_anchor.weight` | none | 0.0 (tested, rejected) |
| `SEASON_LAYER.talent_sd` (sim/engine.py, league forecast season form) | 0.30 | 0.20 (re-tuned on 2024-25 after the preseason-world fix) |
| `engine.mode` (October 2026) | box (per-minute) | possession (§0) |
| `engine.game_weight` | none | 0.5: each game = ½ season model + ½ that game's simulation |
| `engine.absence_rho` / `absence_rho_backtest` | none (independent games) | 0.59 live / 0.85 in backtests |
| possession `form_sd` (`sim/possession/engine.py`) | 0.18 | 0.30 |
| `model.matchup_shrink` (β), with per-game projections | 0.745 | 0.778 |
| `model.minutes_k`, `rate_k`, `recent_minutes_weight` (November 2026) | single blend, k = 6 | minutes × points per minute: 6, 20, 0.25 (§10) |
| `streaming.protect_margin` | none | 0.15: never drop a player 15% better per game than the best healthy free agent (§10) |
| `long_absence_games` (injury_profiles.yaml, December 2026) | none | 20: one absence counts for at most 20 missed games (§13) |
| `DIP`, `DIP_LONG`, `DIP_GAMES`, `DIP_DAYS` (model/availability.py) | none | a returning player starts 10–30% lower, for about a third of the time he was out (§13) |
| `coach_uses`, `BENCH_FIRST` (sim/engine.py) | none | the end of the bench sits out some games and gives up minutes first (§13) |

## 10. November 2026: recommendations an experienced manager would make

*Prompted by a simple question: would anyone really drop Kyrie Irving for a bench player? The week 3 streaming
plans for all 12 teams in the league were checked against each player's track record. Three of the chosen
moves dropped a player who had averaged 34–39 fantasy points a game the season before, each for Neemias
Queta (24.5): Jimmy Butler (39.1), Brandon Ingram (35.6) and Jalen Suggs (33.8). Five causes were found. Each
was fixed and tested. The scripts are in the commit's history.*

### 10.1 Injured players were valued at a fraction of their level

A player who is out is valued per game once he's back. His three prior pieces (methodology §1.1) were all
pulled down by the injury itself:

| Player | Last season | Prior before | Prior after | Main cause |
|---|---|---|---|---|
| Jimmy Butler (ACL, back ~Jan 2) | 39.1 | 23.8 | 34.1 | 12 bench minutes (depth chart lists him last), ADP 137.6 |
| Brandon Ingram (Achilles surgery, back ~Nov 8) | 35.6 | 20.9 | 30.4 | **0** minutes in the engine piece |
| Kawhi Leonard (knee, back ~Nov 23) | 48.7 | 36.3 | 47.1 | 17 minutes |
| Anthony Edwards (meniscus, back ~Dec 21) | 45.6 | 38.3 | 40.2 | 25 minutes |

The fixes:

- The engine piece uses his minutes when healthy, the minutes views without today's depth chart.
- When he's out at least 14 more days, the ADP piece is replaced by his last healthy season's FPPG. Drafters priced
  in the games he'll miss, and availability already counts those.
- The research injury multiplier is still applied once.

**Evidence.** Within-season absences of 15+ team games, 2021-22 to 2025-26, by players averaging 20+ before them:

| | Cases | Median after / before, first 10 games | Rest of season | Minutes, first 10 |
|---|---|---|---|---|
| 15–25 games out | 60 | 0.955 | 0.937 | 0.931 |
| 26–40 games out | 10 | 0.838 | 0.747 | 0.847 |
| All | 71 | 0.923 | 0.933 | 0.918 |

The model now values these players at 85–98% of their last season, within this range after the injury
multiplier. Before, it valued them at 59–75%.

**Return chance.** A profile's chance of missing the season (Achilles 25%, ACL 15%) was applied at full strength
no matter how close the return was, so Ingram, back in 5 days from a G League rehab stint, lost a quarter of
every remaining game. Only the share of the recovery still ahead is at risk now (methodology §1.4).

### 10.2 Undrafted players read the ADP curve as if ranked 150th–600th

ESPN's current-season ADP gives every player who goes undrafted in its mock drafts an ADP near the last pick:
476 players sit between 130 and 150. The code ranked them by these near-equal ADPs, so the curve valued them
far below their level:

| Player | ADP | Curve value | Points per game |
|---|---|---|---|
| Kelly Oubre Jr. | 139.8 | 11.0 | 27.3 last season |
| Grayson Allen | 139.5 | 11.0 | 30.5 last season |
| Zach Edey | 128.3 | 30.3 (a real pick) | |

Players without any ADP got the curve's tail value (11) averaged into their prior too. An ADP now counts only
where its rank is close to the ADP itself (rank ≤ 1.1·ADP + 5); otherwise the prior is ESPN's projection and the
engine's piece. This bug lowered the prior of most players outside the top 130 by roughly 2–5 FPPG, in every
feature, not just streaming.

### 10.3 A few bad games outweighed a long record

The old update, $(6\,\text{prior} + n\,\bar x)/(6+n)$, let 7 bad games take Mikal Bridges from 31.8 to 22.5 (33.3 last
season, five straight 82-game seasons). Two alternatives were fitted on three of the seasons 2022-23 to 2025-26
and tested on the fourth, at 3, 5, 7, 10, 15 and 20 games in. Each season has about 400–500 players with an ESPN
or last-season prior. Mean absolute error of rest-of-season FPPG:

| Method | 2022-23 | 2023-24 | 2024-25 | 2025-26 | Mean |
|---|---|---|---|---|---|
| Old: one weight, k = 6 | 3.675 | 4.057 | 3.892 | 4.505 | 4.032 |
| Best single weight (k = 9) | 3.539 | 4.033 | 3.920 | 4.572 | 4.016 |
| Weight grows with games of history | 3.574 | 4.034 | 3.908 | 4.549 | 4.016 |
| **Minutes × points per minute (adopted)** | **3.456** | **4.001** | **3.816** | **4.409** | **3.921** |

Each piece moves at its own speed: minutes are worth 6 games of prior and points per minute 20 games. The last 5
games get 25% of the live minutes. This method was best in every season and at every checkpoint, by 2.2% on average.

A longer track record alone didn't help. Neither did more weight on recent minutes after a role change: a 50%
weight was no better than 25%, and 75–100% was worse.

**Slow-starting veterans.** 434 player-checkpoints had a 90+ game record, a prior of 25+, and first games under 80% of
the prior. They finished at a median 87% of the prior, while their first games ran at 69%.

| Method | MAE | Bias |
|---|---|---|
| Old | 4.04 | −0.66 (wrote them down too far) |
| New | 3.83 | +0.67 |

Bridges is now projected at 25.9, not 22.5.

The prior's minutes must match the prior's own pieces. Falling back to last season's minutes gave Joan Beringer,
whose 7.9 garbage-time minutes last season sat under an 18.3-minute prior, 2.6 points a minute, or 26.1 a game.
He's now at 20.4.

**Team-level check.** The audit's season-model tests (methodology §5) on 4 mock leagues per season, 2023-24 to
2025-26, old vs new: weekly Brier 0.2303 → 0.2299, calibration slope 0.87 → 0.91, season-win MAE unchanged
(2.11 / 1.79 at weeks 7 / 13), trade correlation unchanged (0.429). Per-player accuracy improved, and nothing
downstream got worse.

### 10.4 Streaming rules

- **IR stash claims.** A dropped injured player was assumed unclaimed unless he beat a rival's weakest
  *current* player. Now the first rival with a free IR slot claims him whenever he's better per game than
  the best healthy free agent: the stash costs that rival nothing.
- **Never drop a clearly better player.** A player 15% better per game, when healthy, than the best free
  agent who can play now is never dropped for a stream, unless he's done for the season. The app shows
  each one kept and why ("stash him on IR when a slot opens, or trade him").
- **Unsigned players aren't free agents.** Kevin Porter Jr. had no NBA team and no games left, yet was
  projected at 31.7 and set the "best free agent" bar.
- **Track record shown.** Each drop candidate's points per game this season and last season is shown
  next to the move.

**Result, week 3 (Nov 3, 2026).** Every team's chosen drop is a bench player:

- Bones Hyland (16.1), Jaylen Wells (22.1), Aaron Wiggins (22.4), Moritz Wagner (18.1), Quenton Jackson (21.8);
- Julian Champagnie (25.1), Jared McCain (20.8), Tari Eason (23.8), Aaron Nesmith (20.2), Coby White (27.5,
  day-to-day), Kelly Oubre Jr. (19.8, day-to-day).

Sixteen injured or older players who would have been drop candidates are now kept with a reason, among them
Butler, Ingram, Suggs, Kawhi Leonard, Tyrese Haliburton and Damian Lillard.

## 11. December 2026: weekly projections that ran low

**What was wrong.** In weeks 2–9 of 2026-27, teams scored 50 points a week more than the app had projected
on Monday (about 4%). Two causes:

- **Healthy players were expected to sit too often.** Players ESPN listed as active were given a 90% chance per
  game over the week, and played 94%. The 92% behind that rule (§0) had been measured on every NBA rotation
  player. Bench players also sit when the coach decides, so fantasy-level players looked riskier than they are.
- **Pickups.** A projection covers the roster as it is. Teams then added 2.8 players a week, worth 93 points,
  and dropped players still projected for 66.

**What changed**
1. **Healthy players' next games**, refitted on the 170 best players only: a chance of missing the next game of
   0.17× the season rate's (was 0.37×), back to normal after about seven games (methodology §1.4).
2. **The season's last five days.** Teams rest healthy players then, and nothing in the model knew. In all four
   seasons healthy players played only 51–71% of their games on the final day and 71–80% over the four days
   before. Week 24's projections drop by about a fifth; no other week changes.
3. **2022-23's projected games are ignored.** ESPN's saved projections for that season cover about half a season
   (39 games a player; 69 to 73 in other years), which made its players look fragile. It's only used for fitting.

`tradecalc healthy-fit` repeats the fit and the check on single games.

**Results: teams' weekly totals, seen on Monday.** Past seasons: six mock 12-team leagues drafted every Monday from
what was known that afternoon, injury report included, and scored with real box scores (weeks 2–24). This season:
the real rosters. None of this season's results were used in the fit. The past-season rows use the season model alone,
so the leak in §12 doesn't touch them.

| | Average gap (real − projected) | Typical miss | Inside the 80% range | Win chances: Brier |
|---|---|---|---|---|
| 2022-23 | +36 → **+26** | 113.1 → **104.9** | 77% → 79% | 0.2027 → **0.2019** |
| 2023-24 | +35 → **+27** | 111.7 → **108.1** | 77% → 78% | 0.2020 → **0.2009** |
| 2024-25 | −4 → −12 | 104.0 → **99.2** | 82% → 82% | 0.1973 → **0.1968** |
| 2025-26 | +4 → −6 | 109.5 → **104.3** | 77% → 78% | 0.1894 → **0.1891** |
| 2026-27, weeks 2–9 | +50 → **+32** | 96.3 → **90.6** | | 0.2221 → 0.2212 |

- **Fitted on earlier seasons only,** the typical miss is 108.4, 99.9 and 104.4 in the last three seasons: the same gain.
- **During the week** (Tuesday to Sunday), the typical miss on the points still to come fell from 64.4 to 61.0 in past
  seasons, and win chances improved on every day of the week. This season: average gap +20 → +4, miss 61.2 → 59.0.
- **Single games,** fitted on earlier seasons only: the chances' squared error is lower for this week's games, next
  week's and those 4–8 weeks out in 8 of 9 season and window pairs (2023-24's next week is 0.5% worse).
- **The whole audit, before and after** (same data and mock leagues, without the leak in §12):
  - Weekly win chances over four seasons: Brier 0.2309 → 0.2302 (95% range of the change: −0.0013 to 0.0000).
  - All of the gain is in the final week (0.2776 → 0.2654). In the three test seasons, no other week's win chances
    move by more than 0.3 points.
  - Trades, season wins, the simulator and the league forecast are unchanged within noise. All 14 break tests pass.

**Tried and rejected**
- **Games lost building up from mid-season.** Healthy players do miss more games the further ahead you look, as long
  injuries add up. Counting that made single games 4–8 weeks out more accurate (squared error 0.5% to 2.1% lower than
  now) and win chances that far ahead slightly better (Brier 0.2368 against 0.2380; 0.2387 before), but it made teams'
  totals too low from three weeks out (by 44 to 52 points a week): managers replace players who are out for long. On
  mock teams that swap injured players every Monday, the version kept has the smaller typical miss (141 points a week
  against 145; 151 before).
- **Adding points for pickups** to weeks that haven't started. About 25 points a team would remove most of what's left
  of this season's gap, but that rests on eight weeks of one league and can't be checked on earlier seasons. It would be
  the same for both teams, so no win chance would change, and the total would no longer be the roster's own. The app
  already counts every pickup the next morning.

**Still open**
- Before a week starts, real totals should still run about 2% above the projection, because of pickups.
- Single games more than a month away are still 3 to 7 points too likely to be played (see above).
- The matchup shrink β stays at 0.778. Refitted on the new results it comes out at 0.77, with a 95% range of 0.69 to
  0.85 (resampling whole mock leagues), and the win chances would be equally accurate.

## 12. December 2026: preseason tests that had seen the future

**What was wrong.** A test on a past season may only use what was known on the day. Before opening day there's no
play-by-play yet, and the simulator then fell back to a saved file of the season's counts: the whole season it was
about to predict. On a computer without the raw play-by-play files, the same happened on any date. The existing
no-peeking test only covered box scores.

**What it touched.** Past-season predictions made before week 1, since the possession simulator arrived in October 2026.
- Predictions from weeks 6 and 12 are identical with and without the leak.
- The live app was never affected: there, the games to come haven't been played yet.
- The Forecast tests tab was last run before the possession simulator, so its numbers stand.

**Corrected results** (October's report → honest re-run on December's code)

| | 2023-24 | 2024-25 | 2025-26 |
|---|---|---|---|
| Ranking teams before the season: rank correlation | 0.75 → **0.55** | 0.54 → **0.26** | 0.57 → **0.17** |
| The same for ESPN's own projections | 0.55 | 0.27 | 0.01 |
| Season wins predicted before the season: error | 2.83 → **3.07** | 3.06 → **3.22** | 3.04 → **3.19** |
| Weekly win chances: Brier | 0.224 → **0.225** | 0.224 → **0.227** | 0.230 → **0.232** |

So before a season the app ranks teams about as well as ESPN's projections, not better. The possession simulator still
beats the old per-minute engine in all three seasons on weekly win chances (by less than reported) and on trade ranking.

**What changed**
- A finished season's counts are never used for a date inside that season (`sim/possession/__init__.py`).
- A unit test and a break test (§3) now guard it.
- The numbers in §0, §1, §4, §5 and §8, in methodology §2A.4 and on the Model audit tab come from the honest re-run.
- No live setting changes. The matchup shrink β, fitted on these tests, refits to 0.77 against 0.778 in use (§11).

## 13. December 2026: players coming back from injury

**What was wrong.** Checking a trade for an injured star turned up two mistakes:
- **Nobody lost his place when an injured player came back.** A team has 13 active spots and one for an injured player
  (IR). The app went on counting all 14 players after the injured one was back. So for the rest of the season, a team
  holding an injured player looked too strong: such teams won 50% of the test's matchups against teams without one, and
  were given 62%.
- **A long absence counted twice.** It lowered the player's games-played rate, and his injury profile then cut his
  games again. After 25 or more missed games in a row, players really played 65% of the games left; the app said 54%.
  In the simulator, such a player came back with a backup's minutes.

**What changed**
1. **Roster spots** (methodology §1.5). Once the injured are due back, the least valuable player stops counting, for
   every team. In a trade, a team moves its own injured player to a free IR slot before it drops anyone.
2. **Games after a return** (§1.4). One absence counts for at most 20 missed games, and the injury's own first-year cut
   fades as he misses games.
3. **Points and minutes after a return** (§1.4). He starts 10–30% below his level, more after a longer absence, and
   closes the gap over about a third of the time he was out.
4. **Minutes in the simulator** (§2.2). A player who has been out joins his team's rotation on the day he may be back,
   with his healthy minutes, and his teammates make room. Healthy teams then had more minutes to give than a game has.
   So the end of the bench now sits out some games, as it really does, and gives up minutes first.

**Results** (2022-23 to 2025-26, before → after). `tradecalc returns-check` repeats all of these.

*Games.* 1,155 absences by fantasy-level players, and the games left after each return:

| Games missed in a row | Really played | Chance given | Error of the chances (log loss × 1000) |
|---|---|---|---|
| 3–4 | 66% | 76% → 76% | 654.6 → 655.1 |
| 5–7 | 66% | 74% → 74% | 649.9 → 650.8 |
| 8–14 | 71% | 70% → 72% | 596.7 → **594.7** |
| 15–24 | 67% | 65% → 68% | 648.8 → **641.7** |
| 25+ | 65% | 54% → **62%** | 671.2 → **647.2** |

After 15 or more missed games the chances got better in all four seasons.

*Points per game after a return,* squared error against his level before the absence. With the lower start fitted on
the other three seasons it is still better in all four:

| | 2022-23 | 2023-24 | 2024-25 | 2025-26 |
|---|---|---|---|---|
| No lower start (before) | 7.240 | 6.081 | 6.359 | 5.892 |
| Fitted without that season | 7.232 | 6.034 | 6.293 | 5.815 |
| In the app | 7.217 | 6.034 | 6.292 | 5.815 |

*Roster spots.* Mock teams, projected minus really scored, points a week:

| Weeks ahead | Teams with nobody injured | Teams holding an injured player |
|---|---|---|
| that week | +42 | +60 → **+47** |
| 1–2 | −15 | +59 → **+28** |
| 3–5 | −10 | +78 → **+33** |
| 6–9 | +16 | +134 → **+81** |
| 10+ | +81 | +164 → **+112** |

A team holding an injured player against one that isn't: chance given 62% → 56%, really won 50%. The squared error of
those win chances fell from 0.252 to 0.240, and it fell in all four seasons.

*Minutes in the simulator,* the next seven days, average miss in minutes:

| Usual minutes | Under 12 | 12–22 | 22–30 | 30+ |
|---|---|---|---|---|
| Before → after | 5.19 → **4.56** | 5.70 → **4.68** | 4.44 → **3.94** | 3.53 → **3.23** |

**The minutes rule.** How often healthy players get into their team's next games, by their usual minutes (103,137
player-games):

| Usual minutes | 0–6 | 6–9 | 9–12 | 12–15 | 15–18 | 18–22 | 22+ |
|---|---|---|---|---|---|---|---|
| Gets into the game | 44% | 58% | 70% | 80% | 85% | 88% | 89–90% |

The simulator had let every healthy player into every game. A first version made healthy teams give up all their extra
minutes at the end of the bench. The audit caught that it rated role players too low: the average miss per game rose
from 10.06 to 10.15 points. In the version kept, 30% comes off the end of the bench and the rest off everyone.

**The whole audit, before and after** (same data and mock leagues)
- *Weekly win chances* over four seasons: Brier 0.2302 → 0.2300 (95% range of the change: −0.0004 to 0.0000).
- *Team totals* in that test are 7 points a week higher (1,216 → 1,223, real 1,125), and the typical miss is 3 points
  larger (172 → 175). It knows no injuries, so its totals are too high to begin with, and the simulator now rates
  regulars slightly higher.
- *Trades, season wins and the league forecast* are unchanged within noise (§4). All 14 break tests give the same results.
- *The simulator, single games.* On the same 20,421 player-games the average miss is 10.09 → 10.10 (range of the change:
  −0.003 to +0.024). Regulars (22+ minutes) are closer to their real level (0.8 points too low → 0.3) with the same miss.
  Role players with 12–18 minutes got 0.5% worse. The per-minute engine, which shares the new rule, is now level with the
  possession engine on single games (10.09 / 10.19 / 10.02 against 10.08 / 10.20 / 10.05).
- *The simulator, weekly matchups.* §4's test draws new teams on each run, and moved by up to 0.014 on that alone. On the
  same 2,520 matchups, Brier is 0.1847 → 0.1850 (range of the change: 0.000 to +0.001) and the calibration slope 0.94 both
  times (1.09 / 0.93 / 0.82 by season). Team totals went from 27 points a week too low to 13, and their typical miss from
  110.7 to 109.2.
- The matchup shrink β refits to 0.767, against 0.778 in use, so it stays.
- The numbers in §1, §3, §4, §5 and §8, in methodology §2A.4 and on the Model audit tab come from this run.

**Still open**
- After 3–7 missed games the app is still 8 to 10 points too optimistic about a player's later games.
- Mock teams holding an injured player are still given 56% against a real 50%. That test doesn't know real return dates.
- In 4% of simulated games a team uses seven players or fewer (really 0.1%), because players' absences are drawn one by
  one and nobody is called up. One player then gets 44+ minutes too often (15% of games, really 3%).
