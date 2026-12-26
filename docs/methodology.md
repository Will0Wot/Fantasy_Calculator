# Methodology

This document specifies every model in the calculator: estimators, equations, parameters and
how each was fitted and validated. Code references are relative to `tradecalc/`. Current
parameter values live in `config/league.yaml` (season model, calibration) and
`config/sim_params.yaml` (projection engine, refit with `tradecalc sim-fit`).

---

## 0. Architecture

Two models share data, the injury model and the league settings:

| | **Season model** (`model/`, `trade/`) | **Projection engine** (`sim/`) |
|---|---|---|
| Unit | player: fantasy points per game $\mu_i$ (per game where simulated, §2A.5), spread $\sigma_i$, availability $a_i(d)$ | player: possession-level profiles (§2A), minutes, availability; simulated box scores |
| Week | analytic: Gaussian team total | Monte Carlo over every NBA game |
| Used by | Matchup and Heat check tabs, Streaming, Players, quick league forecast; trades (command line) | Simulate tab, detailed league forecast; every remaining game's simulation feeds the season model (§2A.5), and so do its minutes |
| Speed | ~10 ms per trade (enumerates ~10⁵ trades) | ~1 s per 10,000 weeks |

Fantasy points are linear in the box score: $\mathrm{FP} = w^\top x$ with league weights
$w$ (PTS +1, REB +1, AST +2, STL +4, BLK +4, TO −2, FGM +2, FGA −1, FTM +1, FTA −1, 3PM +1).

---

## 1. Season model

### 1.1 Prior (preseason view of a player)

Three estimates of fantasy points per game are averaged (missing ones dropped):

$$
\text{prior}_i = \operatorname{mean}\{\, m_i\, c(r_i),\;\; \hat f^{\text{ESPN}}_i,\;\; m_i\, \hat f^{\text{min}}_i \,\}
$$

* **ADP curve** $c(r)$: monotone decreasing map from draft rank to FPPG, fitted on last season
  (rank → actual FPPG): 9-rank rolling mean, then isotonic regression weighted by games played
  (`model/prior.py`).
  * **No ADP, no curve value.** ESPN gives every player who goes undrafted in its mock drafts an ADP
    near the last pick, so in 2026-27, 476 players have ADPs between 130 and 150. Their order says
    nothing, and reading ranks 150–600 off the curve valued 27-a-game starters at 11.
  * An ADP counts only where its rank is close to the ADP itself ($r_i \le 1.1\,\text{ADP}_i + 5$).
    Players outside that, or with no ADP at all, have no ADP piece. They aren't given the curve's
    tail value.
* **ESPN projection** $\hat f^{\text{ESPN}}$: ESPN's season projection scored with league weights.
* **Minutes view** $\hat f^{\text{min}} = \mathbb E[\text{FP}\mid \hat m_i]$: projected minutes × the
  engine's per-minute rates (§2.1–2.2), so role (starter / bench) moves the prior.
* $m_i$: research-based production multiplier in the first / second year back from a major
  injury (§3); not applied to ESPN's projection, which already reflects it.

**A player who's out** is valued per game *once he's back*; availability (§1.4) counts the games he misses.

* **Healthy minutes.** The minutes view uses the minutes he plays healthy: his minutes views without
  today's depth chart, which lists injured players last. Otherwise Butler got a 4th-stringer's 12 minutes,
  and Ingram got 0.
* **Last healthy season replaces the ADP piece.** If he's out at least 14 more days, his FPPG in his last
  season with 20+ games (× $m_i$) stands in for the ADP piece. Drafters priced in the games he'll miss,
  which availability already counts.
* **Evidence.** Across 71 long absences (15+ team games) in 2021-22 to 2025-26, players averaging 20+
  came back at a median 92% of their earlier level (75–84% after 26–40 games out). Before this fix the
  model had Butler and Ingram at about 60%.

### 1.2 Updating with this season's games: minutes × points per minute

Fantasy points per game are split into minutes and points per minute, each updated at its own speed:

$$
\hat m_i = \frac{k_m\, m^{\text{prior}}_i + n_i\, \tilde m_i}{k_m + n_i}, \qquad
\hat r_i = \frac{k_r\, \dfrac{\text{prior}_i}{m^{\text{prior}}_i} + w_i\, \dfrac{\bar x_i}{\bar m_i}}{k_r + w_i}, \qquad
\mu_i = \hat m_i\, \hat r_i
$$

with $k_m = 6$, $k_r = 20$, and:

* $n_i$: games played; $\bar x_i$, $\bar m_i$: their mean FP and minutes.
* $\tilde m_i = 0.75\,\bar m_i + 0.25\,\bar m_i^{\text{last 5}}$: live minutes, with recent games weighted
  up.
* $w_i = n_i\,\bar m_i / m^{\text{prior}}_i$: games scaled by how many minutes they had.
* $m^{\text{prior}}_i$: the minutes behind the prior, the average of the minutes each of its pieces assumes
  (ESPN's projected minutes, the engine's).

**Why.** Minutes follow a player's role, so a few games are believable. Points per minute are mostly
shooting luck and even out slowly.

**Tested out of sample** on 2022-23 to 2025-26: fitted on three seasons, tested on the fourth, after
3 to 20 games.

* Rest-of-season MAE was 3.94 FPPG against 4.03 for the single-weight blend
  $(6\,\text{prior} + n\,\bar x)/(6 + n)$, lower in every season and at every checkpoint.
* On the audit's mock leagues, weekly win chances were slightly better calibrated (slope 0.91 vs 0.87),
  with equal season-win and trade accuracy (`docs/model_audit.md` §10).
* **Slow starters.** Established players whose first games ran below 80% of their prior (434 cases) finished
  the season at a median 87% of it, not at the 69% of their first games. The old blend wrote them down
  too far (bias −0.66 FPPG).
* Neither tested alternative helped: extra prior weight for players with a long record, or extra weight on
  recent minutes after a role change.

A player with no prior minutes falls back to $(k\,\text{prior}_i + n_i\, \bar x_i)/(k + n_i)$, $k = 6$.
The role-change flag ($|\text{MPG}_{\text{last 5}} - \text{MPG}_{\text{season}}| / \text{MPG}_{\text{season}} > 0.20$,
$n_i \ge 5$) is shown in the app.

**Outlier games are not capped.** Winsorizing single games (at $\text{ref}\,(1 \pm z\,\text{cv})$ around the
prior or the running estimate, $z \in \{1.5, 2, 2.5, 3\}$) raised rest-of-season MAE by 2–9% in every
season 2022-23 to 2025-26: big games are mostly real signal (a bench player promoted to starter
routinely beats twice his preseason projection). Capping only games more than 25–45 points above
the running estimate changed MAE by at most ±0.1%.

### 1.3 Per-game spread

$$
\sigma_i = \frac{k\, \text{cv}\, \mu_i + n_i\, s_i}{k + n_i}, \qquad \text{cv} = 0.42
$$

$s_i$ = sample s.d. of the player's FP this season; cv = median coefficient of variation among the
top-156 players by FPPG (CV falls steeply with FPPG, so it is estimated on rosterable players).

### 1.4 Availability $a_i(d)$: probability of playing a game on date $d$

**Base rate** (calibrated by the audit, `model/availability.py: calibrated_rate`):

$$
\begin{gathered}
a^{(0)}_i = \alpha_0 + \beta_0\, h_i \\
a^{(1)}_i = \alpha_1 + \beta_1\, \frac{10\, h_i + n_i}{10 + G_t} \\
a_i = (1 - \omega)\, a^{(0)}_i + \omega\, a^{(1)}_i, \quad \omega = \min(G_t/10, 1)
\end{gathered}
$$

$h_i$ = games-played rate over the last two seasons with each season's longest absence removed;
$G_t$ = team games played this season. Fitted on 2021-22 → 2022-23:
$(\alpha_0, \beta_0) = (0.735, 0.047)$ (preseason: last season's rate barely predicts this season's
for fantasy-relevant players), $(\alpha_1, \beta_1) = (0.524, 0.378)$ (in-season: ~38% of a deviation
from average persists). Capped at 0.95.

*Tested and not adopted:* a logit form with expected minutes $\hat m_i$,
$\operatorname{logit} a^{(1)}_i = 1.158 + 0.362\operatorname{logit}(\text{rate}) + 0.827(\hat m_i/30 - 1)$
(`in_logit` in the config). It lowered the held-out availability Brier score in all three test seasons
(0.134 → 0.133, 0.151 → 0.150, 0.151 → 0.149) and fixed the under-prediction for the most durable
players, but trade decisions got slightly worse (correlation of predicted with real Δwins down in all
three seasons; real gain of the top third of predicted trades 1.36 / 1.17 / 1.33 → 1.36 / 1.12 / 1.13),
and the simulator's low team totals were only partly fixed.

**Injuries** (§3) modify $a_i(d)$: out ⇒ 0 until the return window; the probability of being
back ramps linearly from 0 at ESPN's return date $R$ to $\text{rtp}$ at $R + w$,
$w = \operatorname{clip}(0.3 \cdot \text{days out}, 4, 30)$; day-to-day ⇒ 0.5 until $R$; profile
multipliers apply in date windows (ramp-up weeks, year-1 / year-2 games effects).

**The chance of returning this season rises as the return date nears.**

* A profile's rtp (Achilles 75%, ACL 85%) is for the whole recovery. With a return date $R$ set, only
  the part of the recovery still ahead is at risk:
  $\text{rtp}_{\text{now}} = 1 - (1 - \text{rtp})\,\min\!\big(1, (R - \text{today}) / \text{typical days}\big)$.
* Before this, Brandon Ingram was due back in 5 days and already on a G League rehab assignment, but had a
  25% chance of missing the season on every remaining game.

**After a long absence.** With $L_i$ the most team games he has missed in a row this season (for a player who is
out, counted up to his expected return; for one who isn't playing without being listed as out, only with 20+
expected minutes: below that it's the coach's choice):

* One absence counts for at most 20 missed games: $G_t$ above becomes $G_t - \max(L_i - 20, 0)$. Missing 40 in a
  row isn't twice the risk of missing 20.
* The injury profile's first-year games cut and ramp-up are raised to the power $\max(1 - L_i/20,\, 0)$: they
  describe the same injury as the games he already missed, so they fade as those add up.
* He starts below his level. On a day $t$ days after his return, his points and minutes are multiplied by

$$
1 - \Big(0.10 + 0.20\,\tfrac{\min(L_i, 30)}{30}\Big)\, e^{-t/(0.3 \cdot 2.13\, L_i)}
$$

  that is 12% below after 3 missed games and 30% below after 30, with the gap closing over about a third of the time
  he was out. Fitted on 1,155 returns, 2022-23 to 2025-26 (model audit §13; `tradecalc returns-check` repeats it).

**Not on the injury report** (live only). A player with no injury designation today is much safer for
his next few games than his season rate says, because rest days and new injuries show up on the report
first. His chance of missing the $j$-th upcoming team game (0 = next) is scaled:

$$
1 - a_i(d_j) = \big(1 - a^{\text{rate}}_i(d_j)\big)\, f_j, \qquad f_0 = 0.17, \quad
f_j = 1 - 0.48 \cdot 0.70^{\,j-1}
$$

* Fitted on the NBA's official reports 2022-23 to 2025-26 (§3.1): every day, the 170 best players who
  weren't on that afternoon's report, and whether they played their teams' next games
  (`audit/healthy.py`; `tradecalc healthy-fit` repeats it).
* They played their next game 97.2% of the time (96.8% to 97.6% by season), where the season rate said 84.3%.
* The factors: ×0.17 for the next game, then ×0.52, 0.66, 0.76, 0.84, 0.88 (measured: 0.17, 0.52, 0.66, 0.75,
  0.82, 0.90): back to the season rate after about seven games.
* The first version (×0.37, then 0.59, 0.73, 0.83 ...) was fitted on every rotation player. Bench players also
  sit when the coach decides, which made fantasy-level players look riskier than they are (model audit §11).

In the engine the back-to-back rest factor goes inside the first bracket. Backtests have no live status
and don't use it.

**The season's last days.** Once the standings are settled, teams rest healthy players, who are on no
report until that day. Seen 1 to 13 days ahead, healthy players played 57% of the games on the season's
final day and 75% over the four days before it, against 87% in the two weeks before that. So the base rate
of every player is multiplied by $1 - 0.48$ on the final day and by $1 - 0.20$ on each of the four days
before it (`final_days`), live and in backtests.

**Second opinion on games**: expected remaining games
$E_i = \sum_j a_i(d_j)$ are blended with ESPN's projected games played $E^{\text{ESPN}}_i$ (scaled to
games left): $E'_i = (1-\lambda)E_i + \lambda E^{\text{ESPN}}_i$, $\lambda = 0.5\max(0, 1 - G_t/41)$,
implemented by rescaling the base rate (bounded to ×[0.7, 1.3]).

**Rest on back-to-backs** (engine only, §2.5).

### 1.5 Daily lineups with fill-ins

Each day $d$, with $A_d$ the players whose NBA team plays, the number of usable slots $S_d$ is the
size of the best legal lineup if all of $A_d$ played: the assignment problem

$$
\begin{aligned}
&\max_{x}\; \sum_{i \in A_d}\sum_{s} x_{is}\, \mu_i \\
&\text{s.t.}\; \sum_s x_{is} \le 1,\;\; \sum_i x_{is} \le 1, \\
&\phantom{\text{s.t.}}\; x_{is} = 0 \text{ if } i \text{ is not eligible for slot } s
\end{aligned}
$$

(PG, SG, SF, PF, C, G, F, 3×UTIL; Hungarian algorithm, `scipy.optimize.linear_sum_assignment`).

**Fill-ins (added by the audit).** ESPN locks each player at his own tip-off, so a manager who learns
a starter is out benches him and starts the next-best player. With players ranked by $\mu$ and
$\psi$ = share of absences known before lock (`lineup.fill_in`, 1.0), player $i$ *looks available*
with probability $r_i = 1 - \psi(1 - a_i)$ and starts if fewer than $S_d$ higher-ranked players look
available. With $K_{<i}$ that count (a Poisson-binomial variable),

$$
P(i \text{ starts and plays on } d) = a_i(d)\; P(K_{<i} < S_d),
$$

computed exactly by a recursion over $k \in \{0, \dots, S_d\}$ ($k = S_d$ absorbing), vectorized over
the days of the week (`trade/lineup.py: _fill_in_week`). Each night is ranked by that night's
projection $\mu_i(d)$ (§2A.5), so a good matchup can move a bench player into the lineup. Position rules enter through $S_d$ only
(the fill-in order ignores them; ESPN rosters with G/F/3×UTIL slots are flexible). The original
model started players on expected value $a_i\mu_i$ and left the slot empty when a starter sat, which
undervalued depth. Started games per player: $g_i = \sum_d r_i P(K_{<i} < S_d)$.

**Roster spots** (`trade/lineup.py: roster_spots`). ESPN allows 13 active players plus one who is out in the IR slot.
A team holding $e > 0$ more players than its active roster has to let players go once its injured are back. The
candidates are the $e$ players worth the least, $\sum_{d \ge D} a_i(d)\,\mu_i(d)$, from the day $D$ the last of
them is due back. The $m$-th lowest ($m = 1, \dots, e$) still has his spot on day $d$ if at least $e - m + 1$ of the
others are out that day (never when that is more than the IR slots):

$$
s_i(d) = P\Big(\sum_{j \ne i} O_j(d) \ge e - m + 1\Big), \qquad O_j(d) \sim \text{Bernoulli}\big(1 - P(j \text{ is back by } d)\big)
$$

and $a_i(d)$ is multiplied by $s_i(d)$. In the detailed simulator each simulation draws one $u_i \sim U(0,1)$ for the
whole season and drops him from the first day with $u_i \ge s_i(d)$. Injuries that haven't happened yet are left out
for every team alike.

### 1.6 Weekly team distribution

With $q_{id} = a_i(d) P(K_{<i} < S_d)$, the weekly mean is $M = \sum_i \mu_i \sum_d q_{id}$. The game-level
variance is

$$
V_{\text{games}} = \sum_i \sigma_i^2 \sum_d q_{id} \;+\; \sum_d \operatorname{Var}\!\Big(\sum_i \mu_i Z_{id}\Big),
$$

where $Z_{id}$ indicates "starts and plays". The second term is exact: the same recursion carries the
first two moments of the accumulated points for each $k$, so the negative correlation between a
starter sitting and his fill-in playing is included (verified against brute-force enumeration in
`tests/test_lineup.py`, and the normal approximation matches Monte Carlo within 2 points of
probability on random matchups).

The audit found $V_{\text{games}}$ too small. Two terms were added (`trade/matchup.py`):

$$
\begin{gathered}
U = \sum_i \Big(\mu_i\, s_i \sum_d q_{id}\Big)^2, \quad s_i = \sqrt{\tfrac{k}{k + n_i}} \\
\text{(uncertain true level, shared by a player's games)}
\end{gathered}
$$

$$
\begin{gathered}
R = \sum_i v_i^2\, G_i (G_i - 1)\, \bar a_i (1 - \bar a_i) \\
\text{(absences cluster within a week)}
\end{gathered}
$$

$G_i = \sum_d P(K_{<i} < S_d)$ is the number of starts he would get if healthy, $\bar a_i$ his average
availability over them, and $v_i = (\mu_i - \mu_{(11)})^+$ his value over the best player outside
the top 10 (a sitting starter is replaced, so only the gap is lost). Then

$$
V = V_{\text{games}} + \tau^2 U + \rho R .
$$

### 1.7 Matchup and season

$$
P(\text{win}_w) = \Phi\!\left(\beta\, \frac{M_{\text{you}} - M_{\text{opp}}}{\sqrt{V_{\text{you}} + V_{\text{opp}}}}\right),
\qquad \mathbb E[\text{wins}] = \sum_{w \ge \text{now}} P(\text{win}_w)
$$

Points already scored in the current week (ESPN, days before today) are added to $M$.
$\tau = 0.3$ and $\rho = 2.0$ were fitted on 2022-23 mock leagues (§5) by weekly log-loss and
calibration slope. $\beta$ is the probit slope (no intercept) of real results on
$z = (M_{\text{you}} - M_{\text{opp}})/\sqrt{V_{\text{you}} + V_{\text{opp}}}$; because $M$ and $V$ do not
depend on $\beta$ it is refitted **rolling-origin** in the audit: before each test season, on every
earlier season from 2022-23. Fits: 0.91 (2022-23 only), 0.75 (through 2023-24), 0.75 (through
2024-25); live value $\beta = 0.745$ (2022-23 to 2025-26). 2022-23 alone is a poor fitting season:
its "last season" is 2021-22, when COVID protocols distorted games played.

### 1.8 Trade evaluation

For trade $T$, rosters are swapped, then each team's active roster (non-IR) is restored to 13:
excess ⇒ drop lowest ROS value $\mu_i \sum_j a_i(d_j)$; shortfall ⇒ sign the best free agent by
ROS value; incoming OUT players fill an empty IR slot, and a team that would have to drop someone first moves an
injured player of its own there. When he's back, the roster-spot rule (§1.5) takes a player off the team. Then

$$
\Delta = \mathbb E[\text{wins}\mid \text{after}] - \mathbb E[\text{wins}\mid \text{before}]
$$

for both teams, recomputing every affected week (including weeks against the partner).
Verdict: ACCEPT if $\Delta_{\text{you}} \ge 0.10$, DECLINE if $\le -0.10$. Explanation reasons are
ranked by their value in season fantasy points (production gap × games, games gap × FPPG,
lineup crunch × weeks, games lost to injury × FPPG, ROS value of forced drops).

### 1.9 Trade finder

Enumerate all 1-for-1, 2-for-1, 1-for-2, 2-for-2 trades per partner (~9,500); prune by ROS value
(you may lose ≤ 5% of value sent; partner ≤ 15%); fully evaluate the best 300; keep
$\Delta_{\text{you}} \ge 0.10$ and $\Delta_{\text{partner}} \ge -0.10$; rank by $\Delta_{\text{you}}$.

### 1.10 Streaming planner (`trade/streaming.py`)

For team $t$ and week $w$, a move is "on day $D$, drop $x$ (or move an injured $x$ to a free IR slot,
or use an open spot) and add free agent $y$". The week is split at $D$: days before it are played by
the old roster, days from $D$ by the new one, each with the daily fill-in lineups of §1.5:

$$
M = \sum_k \big[M(R_k, d_k) - M(R_k, d_{k+1})\big]
$$

where $M(R, d)$ is the expected counted points of roster $R$ from day $d$ to the end of the week
($V$ likewise). This week's win chance follows §1.7, with points already scored added in. Candidates:
the roster's 5 lowest rest-of-season values (plus IR / open-spot options) × the 30 free agents with the
most expected points this week plus the 10 best long-term (ESPN status FREEAGENT; waivers skipped)
× every remaining day the free agent plays. The 12 moves adding the most points are then ranked by

$$
\Delta = \Delta P(\text{win } w) + \Delta\, \mathbb E[\text{wins after } w \mid \text{move kept}] + C_{\text{claim}}
$$

and the best is taken if $\Delta > 0.005$; repeated, on the same day or later, while the team has pickups left. The
second term stops one-week rentals that cost more later than they win now.

**Pickup limit.** ESPN's usual limit depends on the days with NBA games. With $L$ pickups for a week with games every
day and $g$ days with games, a team gets $\lfloor L\,g/7 + \tfrac12 \rfloor$ that week, waiver claims included, to use on
any days. Here $L = 7$: 7 in a full week, 6 in a week with a day off. The plan starts from what ESPN says the team has
already used. (In weeks 1 to 9 of 2026-27 the most any team used was exactly the number of days with games, every week.)

**Waiver claims.** A dropped player $x$ goes on waivers, and a rival claims him if he would be the
best player available. With $v$ = rest-of-season value and $v^\ast$ = the best free agent's value after
the pickup of $y$, the claim probability is

$$
\pi(x) = \operatorname{clip}\!\Big(\tfrac12 + \frac{v_x - v^\ast}{0.10\, v^\ast},\; 0,\; 1\Big)
$$

(a coin flip within ±5% of the best free agent). The claimant is the rival with the best ESPN waiver
priority whose weakest active player is worth less than $x$; he replaces that player.

**IR stash.** An injured $x$ is also claimed by the first rival (in waiver order) with a free IR slot. The
stash costs that rival nothing, so the test is per game: $\pi(x)$ uses his FPPG when healthy against the
best healthy free agent's. He joins the rival's roster without displacing anyone. Then

$$
C_{\text{claim}} = \pi(x)\,\big(\mathbb E[\text{your wins after } w \mid \text{rival has } x] - \mathbb E[\text{your wins after } w]\big),
$$

which is non-zero only in the weeks you play that rival. A player no better than the best free agent
has $\pi = 0$: rivals could already add an equivalent player. Example (week 1, 2026-27): dropping
Kyrie Irving for the best pickup would add 3% this week but cost 0.27 wins later without him, and
Bagchasers Anonymous (first on waivers, 68% claim chance) would gain him for your weeks 6 and 17
(−0.03): total −0.27, so it is not suggested.

**Players who are never dropped.** A player is never considered for a stream, whatever the expected
wins say, if both hold:

* his FPPG (when healthy) is at least 15% above the best free agent who can play now
  (`streaming.protect_margin`);
* he isn't done for the season.

The reasons:

* he's worth something in a trade, and dropping him gets nothing;
* if he's hurt, a rival with a free IR slot stashes him for free;
* injury timelines are the least certain input the model has.

The app lists these players and explains each one, for example "34.1 pts/game when healthy, more than any
free agent (best 25.2); stash him on IR when a slot opens, or trade him".

Before this rule and the fixes in §1.1–1.2, week 3 of 2026-27 planned drops of three injured players for
Neemias Queta (24.5): Jimmy Butler (39.1 FPPG last season), Brandon Ingram (35.6) and Jalen Suggs (33.8).
After them, every team's chosen drop is a bench player, and 16 injured or older players who would have
been candidates are kept with a reason.

Unsigned players (no NBA team, no games left) are not free agents for streaming, and don't set the bar.
Kevin Porter Jr., projected at 31.7 but with no team, did.

---

## 2. Projection engine

### 2.1 Per-stat rates (empirical Bayes)

For each stat $s$ (per-minute FGA, FTA, REB, AST, STL, BLK, TOV; 3PA share of FGA; 2P%, 3P%, FT%)
with numerator $x$ and exposure $e$ (minutes or attempts):

$$
\pi_i = \frac{K_s\, \bar r_{g(i)} + x^{\text{prev}}_i}{K_s + e^{\text{prev}}_i}, \qquad
\hat r_i = \frac{(K_s + 0.5\, e^{\text{prev}}_i)\,\pi_i + x^{\text{cur}}_i}{K_s + 0.5\, e^{\text{prev}}_i + e^{\text{cur}}_i}
$$

$\bar r_{g}$ = position-group mean (G/F/C). $K_s$ is chosen by **split-half prediction** (odd games
predict even games, exposure-weighted squared error over a grid) on each fit season and averaged:
e.g. FGA 25 min, REB 38 min, STL 200 min, 3P% 300 attempts. (Adding the season before last to the prior
was tested and made projections slightly worse, so it is not used.)

### 2.2 Minutes

Expected minutes $\hat m_i$: EWMA ($\alpha = 0.25$) of this season's minutes, blended with a prior
$\hat m^{0}_i$ with weight $n/(n+3)$. Preseason prior = mean of available views: last season's
last-20-game MPG (same team; if last season was < 55% of the games of the season before — e.g. an
injury — that healthier season's MPG instead), the typical minutes of his ESPN depth-chart slot,
ESPN projected minutes. Current depth chart then bounds it: starters ≥ 26, depth 2 ≤ 30,
depth 3 ≤ 22, deeper ≤ 12 (not for players who are out: ESPN lists them last). Each team's top 13 is trimmed
bench-first to the 281 minutes real rotations carry (fitted).

**Healthy teams.** Those 281 minutes include players who miss the game. When everyone is healthy, a coach leaves the
end of his bench out of many games, so a player's chance to play is at most $\min(1,\; 0.36 + 0.0375\,\hat m_i)$: 58% of
the games at 6 minutes, 81% at 12, all of them from 17 on. If the rotation's expected minutes,
$\sum_i a_i(d)\,\hat m_i$, still add up to more than the $241 \times 0.933$ a game has, 30% of the excess comes off the
bottom of the rotation and the rest off everyone alike. Fitted on 2022-23 to 2025-26 (model audit §13).

**Players who are out.** After 8+ missed team games a player isn't part of the rotation until the first day he may be
back: his teammates' minutes already show his absence. From then on he has his healthy minutes, eased in like his
points (§1.4), and his teammates make room.

Per simulation, minutes follow a regression fitted on two seasons of as-of context
($R^2 \approx 0.1$; single-game minutes are noisy):

$$
\begin{aligned}
m = \hat m + c &+ \beta_{\text{same}} A_{\text{same}} + \beta_{\text{other}} A_{\text{other}} + \beta_{\text{b2b}} \mathbb 1_{\text{b2b}} \\
&+ \beta_{\star}\, (|\text{margin}| - 12)^+ \mathbb 1_{\hat m \ge 30} \\
&+ \beta_{\text{bench}}(|\text{margin}| - 12)^+ \mathbb 1_{\hat m < 20} + \varepsilon
\end{aligned}
$$

$A$ = expected minutes of absent teammates (same position group / other); $\varepsilon \sim N(0, \sigma(\hat m))$
by minutes bucket (4.3–5.8). Truncated to [0, 48]; then each team's simulated minutes are rescaled to
$241 \times 0.933$ (share of team minutes played by the modelled rotation, fitted).

### 2.3 Usage redistribution

$$
r_{is} = \hat r_{is}\,(1 + \gamma_s\, \text{miss}_{s}), \qquad \text{miss}_s = \frac{\sum_{j \text{ absent}} \hat r_{js}\hat m_j}{\sum_{j \in \text{rotation}} \hat r_{js}\hat m_j}
$$

$\gamma_s$ by WLS of (game rate / baseline − 1) on miss share: FGA 0.37, FTA 0.55, AST 0.33, REB 0.11.

### 2.4 Opponent and pace

Team defensive factor per stat: $f_{ts} = \frac{K + n\, o_{ts}}{K + n}$ where $o_{ts}$ is the opponent
per-possession rate allowed relative to league; $K$ by split-half (3P% allowed: $K = 320$ games, i.e.
essentially noise; steals/turnovers forced: $K \approx 5$–$8$). Prior: last season's factor.
Game pace = own + opponent − league; pace ratio multiplies counting stats. Absent opposing
defenders: efficiency × $(1 + \sum_j \delta_j \hat m_j / 48 / \text{DRtg}_{\text{lg}})$, $\delta_j$ = last season's
on/off DRtg difference shrunk by $\text{MIN}/(\text{MIN} + 2000)$.

### 2.5 Availability in the engine

$P(\text{play}) = a_i(d) \times$ rest factor: logistic model of a healthy rotation player sitting one game,

$$
\begin{aligned}
\operatorname{logit} P(\text{sit}) = \theta_0 &+ \theta_1 \text{b2b} + \theta_2 (\text{age}-28)^+ + \theta_3\, \text{b2b}(\text{age}-28)^+ \\
&+ \theta_4 \tfrac{\hat m}{30} + \theta_5\, \text{b2b}\tfrac{\hat m}{30}
\end{aligned}
$$

plus a shrunk coach effect on back-to-backs; the factor is $P(\text{no sit}\mid \text{game}) / P(\text{no sit}\mid \text{average game})$.

**Absences persist within the week** (weekly fantasy matchups, `absence_weeks`). A player's play/miss
draws for his games that week share a normal component (Gaussian copula): he plays game $g$ if
$\sqrt{\rho}\,Z_i + \sqrt{1-\rho}\,\varepsilon_{ig} < \Phi^{-1}(a_i(d_g))$, so each game keeps its probability
but a player who misses Monday is likely to miss Wednesday. On 2022-23 and 2023-24, the variance of
weekly games played minus expected was 1.9× what independent games give for players not on Monday's
injury report ($\rho = 0.59$, used live) and 2.8× with no injury report at all ($\rho = 0.85$, used in
backtests). Without it both engines' weekly margins were too tight: the actual margin's spread was
1.25–1.30× the predicted one on 2025-26; with it (and §2A.3's weekly form), 0.96–1.02.

### 2.6 Game simulation (`sim/engine.py: simulate_games`)

Per NBA game and draw: margin $\sim N(\mu_m, 14.05)$, $\mu_m$ from season net ratings × pace + 1.5 home;
pace shock $\sim N(1, 0.039)$; joint absences of both rotations; minutes (§2.2); then

$$
\begin{gathered}
\text{FGA} \sim \text{Pois}(\lambda), \qquad \text{3PA} \sim \text{Bin}(\text{FGA}, p_3^a) \\
\text{2PM} \sim \text{Bin}(\text{FGA}-\text{3PA}, p_2), \qquad \text{3PM} \sim \text{Bin}(\text{3PA}, p_3)
\end{gathered}
$$

$$
\begin{gathered}
\text{FTA} \sim \text{NB}(\lambda_{FT}, r = 3.4), \qquad \text{FTM} \sim \text{Bin}(\text{FTA}, p_{FT}) \\
\text{REB, AST, STL, BLK} \sim \text{NB}, \qquad \text{TOV} \sim \text{Pois}
\end{gathered}
$$

$$
\text{PTS} = 2\,\text{2PM} + 3\,\text{3PM} + \text{FTM}
$$

$\lambda = \hat r \cdot m \cdot (\text{usage}) \cdot f \cdot \text{pace} \cdot \kappa \cdot \phi_i \cdot \zeta_i$:
$\kappa = 0.965$ global rate calibration (fitted on the prior season with true availability);
$\phi_i \sim N(1, 0.18)$ a weekly form factor shared by a player's games in the week (sized so weekly
player ranges cover 80% on the fit season); $\zeta_i$ the ESPN anchor (§2.8). NB sizes $r$ by method
of moments given the expected count.

### 2.7 Fantasy week

Per draw and day, the manager starts the best eligible lineup **among players active that day**
(ranked by expected FP; one assignment per distinct availability pattern), sums starters' FP and
compares teams. Points already scored this week are added.

### 2.8 ESPN anchor (tested by the audit, switched off)

The anchor scales counting stats so a player's FPPG moves toward ESPN's preseason projection,
fading with games played:

$$
\begin{gathered}
\zeta_i = \operatorname{clip}\!\left(\frac{(1-w)\,\text{FP}^{\text{eng}}_i + w\,\text{FP}^{\text{ESPN}}_i}{\text{FP}^{\text{eng}}_i}, 0.6, 1.6\right) \\
w = w_0\,\frac{10}{10 + n_i}
\end{gathered}
$$

On the tuning season (2023-24) every $w_0 > 0$ made the preseason team ranking worse
(Spearman 0.29 at $w_0 = 0$, 0.26 at 0.5, 0.20 at 0.8 and 1.0), so $w_0 = 0$
(`model.espn_anchor.weight`). The real cause of the weak preseason ranking was a backtest bug (§5).

### 2.9 Season layer (league forecasts)

Per simulated season: form $\exp(z\, s_i - s_i^2/2)$, $z \sim N(0,1)$, $s_i = 0.20\sqrt{20/(20 + n_i)}$;
and a two-state weekly injury chain with long-absence share $\pi = 0.175$ and mean spell 3.5 weeks
(measured on box scores): $P(\text{stay out}) = 1 - 1/3.5$,
$P(\text{start}) = \pi(1 - P_{\text{stay}})/(1 - \pi)$; per-game availability outside spells is scaled by
$1/(1-\pi)$ so mean availability is unchanged. Form size tuned on the prior season so 80% win ranges
cover 80%.

---

## 2A. Possession simulator (default engine, `sim/possession/`)

RotoBot describes its game simulations as "every possession built from real play-by-play: where each
player shoots from, how often he makes it, who he passes to, and who's guarding him", 5,000 games per
matchup. This engine follows that design and replaces §2.6's box-score draws; minutes (§2.2),
availability (§2.5), the weekly fantasy lineup (§2.7) and the season layer (§2.9) are shared.

### 2A.1 Data

ESPN play-by-play for every regular-season game since 2021-22 (`ingest/pbp.py`), checked against
box scores: field goals, threes, free throws, rebounds, assists, steals, blocks and turnovers match
to within 0.2% per player. Shots are placed in five zones from ESPN's court coordinates (basket at
$(25, 0)$, distance $\sqrt{(x-25)^2 + y^2}$): RA ($\le 4$ ft), PAINT, MID, C3 (corner three), AB3. NBA
tracking tables (`ingest/tracking.py`) give each defender's contested shots by distance band versus
the shooters' normal rates, and offensive-by-defensive matchup possessions.

### 2A.2 Player profiles (`profiles.py`)

With $e_i$ = team possessions while player $i$ is on the floor (team possessions $\times$ his share of team
minutes), each rate is an empirical-Bayes estimate toward his position group (G/F/C), with last season at
half weight:

$$
\hat r_i = \frac{x_i^{\text{cur}} + \tfrac12 x_i^{\text{prev}} + K\, \bar r_{g(i)}}{e_i^{\text{cur}} + \tfrac12 e_i^{\text{prev}} + K}
$$

for shot opportunities (FGA + fouled-shot trips) per possession ($K = 50$), trip share (80), zone mix
(Dirichlet, 15), make rate by zone (RA 120, PAINT 80, MID 120, C3 200, AB3 300 attempts), assisted share by
zone (10), and-ones (80), FT% (30), turnovers (200), assists (80), steals (800), blocks (300), offensive and
defensive rebound shares (120). Every $K$ was fitted by split-half prediction (odd games predict even
games) on 2021-22 and 2022-23. Team defense: forced-turnover factor and shot-zone allowance factors
(shrunk with 2,500 possessions / 1,500 shots).

Players with fewer than 500 (weighted) possessions in this and last season (a missed season, a rookie's
first games) also get their own two seasons before that, at ¼ and ⅛ weight. Everyone else is unchanged:
adding older seasons for everyone made predictions slightly worse (player-game error +0.02 on two of three
test seasons).

Defenders (`defense.py`): for zone $z$ with tracking band $b(z)$,

$$
\delta_j(z) = \Big[\operatorname{logit}\big(\text{FG\%}_{\text{allowed}}\big) - \operatorname{logit}\big(\text{FG\%}_{\text{normal}}\big)\Big]\cdot \frac{n_j}{n_j + K_b}
$$

with $K$ = 250 (inside 6 ft), 300 (inside 10 ft), 600 (beyond 15 ft), 1,500 (threes: mostly luck). Only
the two seasons before the simulated one are used.

### 2A.3 One possession

With $O$, $D$ the five players on the floor for offense and defense:

1. **Lineups.** Inclusion probability $\pi_i = m_i / 48$ from the simulated minutes (rescaled so
   $\sum \pi = 5$), drawn by systematic sampling in a random order, redrawn every 4 possessions (stints).
2. **Turnover** with probability $\min\big(\sum_{i \in O} t_i \cdot f^{\text{tov}}_D, 0.35\big)$; the player
   $\propto t_i$; a steal with probability $\sum_{j \in D} s_j / p_{\text{tov}}$, by $j \propto s_j$.
3. **Shooter** $\propto o_i^{\,1.5}$ among $O$. The exponent above 1 means high-usage players take more than a
   proportional share; fitted on 2022-23 (1.5 minimized player-game error).
4. **Fouled before the shot** with probability equal to his trip share: 2 free throws (3 on a three-point attempt, 9% of the
   time). Otherwise **zone** $z \propto p_i(z)\, f_D(z)$.
5. **Who's guarding him:** $P(j) \propto \big(a_{ij} + 20\, \text{sim}(\text{pos}_i, \text{pos}_j)\, m_j/48\big)$, where
   $a_{ij}$ = past matchup possessions; for RA / PAINT shots this is mixed 50/50 with rim presence
   (contests inside 6 ft per game).
6. **Make:** $\operatorname{logit} p = \operatorname{logit}\hat{\text{fg}}_i(z) + \delta_j(z) + h$, with $h$ a small home edge.
7. **Block** (misses): $P = b_z \cdot \frac{\sum_{j \in D} \beta_j}{\bar B} / (1 - p)$, credited $\propto \beta_j$.
8. **Assist** (makes): $P = \text{as}_i(z) \cdot \frac{\sum_{k \in O \setminus i} a_k}{\bar A_i}$, where $\bar A_i$ is the
   passing he usually has on the floor; the passer $k \propto a_k \frac{n_{ki} + c}{\mathbb E[n_{ki}] + c}$, i.e. the
   passer's own rate tilted by the pair's history relative to what that rate predicts ($c = 10$).
9. **And-one** $\propto$ his and-one rate $\times$ a zone weight; free throws by his FT%.
10. **Rebound** after a miss: offense gets it with probability $\frac{\sum_O \text{or}_i}{\sum_O \text{or}_i + \sum_D \text{dr}_j}$
    (0.45$\times$ after a missed free throw), credited to a player with probability $\sum_O \text{or} + \sum_D \text{dr}$; an
    offensive rebound continues the possession (a putback by the rebounder 30% of the time).

Possessions per team $\approx 0.965 \times$ game pace $\times \mathcal N(1, 0.035)$; tied games add overtime (~10.5
possessions per team). Each player gets a weekly form multiplier on his share of shots, passes and
rebounds (lognormal, sd 0.30), shared by his games that week; chosen on 2022-23 so weekly 50% / 80% ranges
hold 50% / 80% of player-weeks (sd 0.18 held 46% / 75%; single games: 80.1% inside the 80% range). The
single-game simulator draws it too. League scale factors (fitted on 2022-23 so each stat's
league total matches box scores): turnovers 0.956, free-throw trips 1.08, steals 0.93, blocks 0.87, three-point
share 1.04. Each simulation's box score gives every player's fantasy points.

### 2A.4 Validation

Tuning used 2022-23 only. On the three held-out seasons, both engines simulated the same 7 sampled weeks per
season (6,400–7,000 player-games each, 600 simulations, each engine built only from data before the week):

| Season | Average miss: per-minute → possession | RMSE | Bias | Inside 80% range |
|---|---|---|---|---|
| 2023-24 | 10.09 → 10.08 | 12.86 → 12.92 | −0.53 → −0.58 | 79.5% → 80.6% |
| 2024-25 | 10.19 → 10.20 | 12.99 → 12.99 | −1.19 → −1.07 | 78.7% → 79.3% |
| 2025-26 | 10.02 → 10.05 | 12.83 → 12.86 | −1.07 → −0.14 | 79.2% → 81.1% |

The two are level on single games (until December 2026's minutes rule, §2.2, which both use, the possession
engine was 0.01–0.04 points better), and correlate the same with what happened (0.63–0.69). With availability
known in advance, player-weeks land inside the 80% range 79–82% of the time. The full audit with each engine
(`docs/model_audit.md` §0) is better with the possession engine on most measures, including weekly win chances
and trade ranking. Before a season it ranks teams about as well as ESPN's own projections (rank correlation
0.56 / 0.29 / 0.16 against 0.55 / 0.27 / 0.01). Speed: about 0.6 s per game for 5,000 simulations, and about a minute for every game left
in a season at 300.

### 2A.5 From game simulations to fantasy projections (`sim/possession/forecast.py`)

Each morning the GitHub job (`tradecalc possession`) adds yesterday's play-by-play, rebuilds the
profiles, and simulates every game left in the season (300 times each, about a minute for the whole
season). For each player-game it saves $\hat f_i(d)$, his average fantasy points in the simulations
where he plays (`data/possession/projections_<season>.parquet`). The season model then projects each
game as

$$
\mu_i(d) = (1 - w)\,\mu_i + w\,\hat f_i(d), \qquad w = 0.5
$$

(`engine.game_weight`), so a game reflects that night's opponent, who's out on both teams, back-to-backs
and minutes. It is used everywhere $\mu_i$ was: the weekly mean $M = \sum_i \sum_d q_{id}\, \mu_i(d)$,
each night's bench order (§1.5), rest-of-season value $\sum_j a_i(d_j)\,\mu_i(d_j)$, trades and streaming.
Next-week player-game error (average miss, fantasy points; season model alone / simulation alone /
50-50 average):

| Season | Season model | Simulation | 50/50 |
|---|---|---|---|
| 2022-23 (tuning) | 9.81 | 9.86 | **9.71** |
| 2023-24 | 10.26 | 10.08 | **10.06** |
| 2024-25 | 10.25 | 10.18 | **10.11** |
| 2025-26 | 10.13 | 10.04 | **9.97** |

The best single weight on the test seasons was 0.65, worth only 0.01 points per game, so 0.5 was kept.
The average is not compressed (regressing actual on it gives slopes 0.94–0.97).

A player the simulator barely knows (under 150 possessions of play-by-play, about two games: a rookie's
first games) only has a position average there, so his level phases in:
$\lambda_i = \min(1, e_i / 150)$, level $= \lambda_i \bar f_i + (1 - \lambda_i)\mu_i$, and each game is
$\hat f_i(d)$ rescaled to that level (the game-to-game pattern stays the simulation's).

## 3. Injury model

ESPN injury report (status, return date, type, news) + history (injury log kept by the app, ESPN
season outlooks, long absences in last season's box scores, manual CSV). Text is matched to ~20
profiles (`config/injury_profiles.yaml`) built from published NBA studies, each giving typical days
out, $P(\text{return this season})$, and year-1 / year-2 multipliers on production, games and spread,
plus a ramp-up window. Details and sources: `docs/injury_research.md`. A player's normal
games-played rate excludes each season's longest absence so injuries are not double counted.

### 3.1 Historical injury reports (collected for backtesting)

`ingest/injury_reports.py` (`tradecalc injury-reports`) downloads the NBA's official pre-game injury
report (the 5 PM ET PDF, about two hours before most tip-offs) for every game day of 2021-22 to
2025-26: 816 reports, about 92,000 rows (game, team, player, status, reason), stored in
`data/seed/injury_reports_<season>.csv.gz`. Checks: every report parsed, every team mapped, 90–96% of
names match a box-score player (the rest mostly missed the whole season), and players listed Out
played 0.1% of the time. How often players really played, by their 5 PM status (G League
assignments excluded):

| Status | 2021-22 | 2022-23 | 2023-24 | 2024-25 | 2025-26 | all | rows |
|---|---|---|---|---|---|---|---|
| Out | 0.3% | 0.2% | 0.1% | 0.0% | 0.1% | 0.1% | 41,658 |
| Doubtful | 5.0% | 4.7% | 1.5% | 2.6% | 1.8% | 3.0% | 1,524 |
| Questionable | 52% | 51% | 56% | 50% | 55% | 52% | 11,561 |
| Probable | 92% | 87% | 90% | 91% | 92% | 90% | 4,335 |
| Available | 81% | 84% | 82% | 89% | 88% | 85% | 4,191 |

The live model gets ESPN's feed, which only says "day-to-day", and uses 50% for all of them: right for
Questionable, far too high for Doubtful and too low for Probable.

---

## 4. League forecast

Repeat $N$ times (10,000 quick / 2,000 detailed): finished weeks = real results; each remaining
week draws every team's score (season model: $N(M, V)$ × a persistent team form; engine: §2.6–2.9),
decides scheduled matchups (tie = ½), ranks by wins then points. Outputs: mean wins, 10th–90th
percentile, $P(\text{1st})$, $P(\text{top 3})$, $P(\text{last})$, mean rank.

---

## 5. Validation protocol (`tradecalc audit`, `audit/`)

**Out of sample by construction.** For test season $S \in \{2023\text{-}24, 2024\text{-}25, 2025\text{-}26\}$,
engine parameters are fitted on $S-2, S-1$; the availability calibration, $\tau$ and $\rho$ were fitted on
2022-23 only, which is before every test season, and $\beta$ on every season before $S$ (§1.7);
every prediction uses only data dated before it. One leakage test overwrites all post-date box scores
with 999 and checks projections are unchanged; another checks that no play-by-play from after the date is
returned. Two settings of the league forecast (ESPN anchor,
ESPN games weight) were chosen on 2023-24, so for those two only 2024-25 and 2025-26 are fully held out.

**Mock leagues.** 12 teams × 13 players, snake draft by ESPN's preseason projection (pick among best 3,
p = .6/.25/.15), league scoring and slots, 24-week round robin. Ground truth from real box scores:
each day the best available lineup among players who actually played (greedy by position group,
ranked by FPPG through the prior day). As-of states (`audit/hist_state.py`) are built with the real
trade-calculator code; the free-agent pool holds every player known at that date (ESPN projection
or games played), without peeking at who plays later in the season.

**Harness bugs found and fixed by the audit.** (1) The engine's preseason world held only players
who appeared in their team's first 5 games, so a star injured on opening night scored 0 all season;
fixing it raised the preseason rank correlation on 2023-24 from 0.29 to 0.51 (ESPN's ranking: 0.55).
(2) The season-model harness's free-agent pool only contained players who played later that season
(a look-ahead that flattered free agents); removed. (3) The harness now applies ESPN's projected-games
blend exactly as the live model does. (4) Found in December 2026: with no play-by-play before opening day, the
possession engine fell back to the tested season's saved counts, the whole season it was about to predict.
Preseason results from October to December 2026 were too good because of it (`docs/model_audit.md` §12).

| Test | Metric |
|---|---|
| 5.1 Season model, rest-of-season FPPG | MAE after N = 5/10/20/30 games: prior, live, blend over $k$ |
| 5.2 Engine point projections | MAE / RMSE / bias per player-game vs FPPG baseline (prior season shrunk, $k=6$) |
| 5.3 Engine ranges | share of actual FP inside simulated 50% / 80% intervals (game and player-week) |
| 5.4 Availability | Brier of P(play) for rotation players; calibration table |
| 5.5 Weekly matchups (engine, random rosters; season model, mock leagues) | Brier, log-loss, logistic calibration slope (1 = honest, < 1 = overconfident), reliability table |
| 5.6 League forecast | Spearman of predicted vs final order, MAE wins, 80%-range coverage, champion Brier vs 1/12 |
| 5.7 **Trade counterfactuals** | random trades at weeks 6 and 12; realized Δwins = real wins of the post-trade rosters (same drops / FA signings) minus real wins of the originals; OLS slope of realized on predicted (1 = calibrated), correlation, mean realized for ACCEPT |
| 5.8 Properties | monotonicity, zero-sum, reversibility, lineup legality, degenerate inputs, scale invariance, no leakage |

Metric definitions: Brier $= \frac1n\sum (p - y)^2$ (coin flip on balanced matchups ≈ 0.25);
log-loss $= -\frac1n \sum y\log p + (1-y)\log(1-p)$; calibration slope = coefficient on
$\operatorname{logit} p$ in a logistic regression of $y$; coverage = share inside the stated interval;
trade slope = OLS coefficient of realized on predicted Δwins (regression dilution from noisy
predictions pushes it below 1 even for an unbiased model, so ≈ 0.8–1.2 is the realistic target).

## 6. Known limitations

* Weekly head-to-head between balanced teams is close to a coin flip (best achievable Brier on
  balanced mock leagues ≈ 0.23); probabilities are honest, but no model makes them extreme.
* Trade **ranking** skill (correlation of predicted with realized Δwins ≈ 0.4–0.5) is about the same
  as comparing total rest-of-season value; the model's added value is calibrated magnitudes and the
  lineup / schedule / roster-spot accounting, not better ranking.
* Mock leagues have no trades, waivers or streaming; mock drafts only take players who played at
  least one game that season; lineups use a greedy position rule.
* Backtests don't use injury reports (the historical ones in §3.1 are used to measure availability
  rules, e.g. §1.4's "not on the injury report" and §2.5's within-week persistence), so in-season
  backtest worlds leave out players who are hurt at the prediction date (adding them back with a
  fitted absence-streak availability was tested: neutral to slightly worse, not adopted). Live,
  ESPN's injury report handles this.
* Minutes are the dominant error source (knowing true minutes cuts per-game MAE ~20%).
* Fill-ins assume every absence is known before lock ($\psi = 1$); a manager who doesn't set lineups
  daily gets less from depth (`lineup.fill_in` < 1).
