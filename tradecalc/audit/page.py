"""The app's Model audit tab: before/after scoreboard, the written report, every test by season,
and the break tests. Data comes from config/audit.json (final model) and
config/audit_baseline.json (the original model, same tests, same mock leagues)."""
from __future__ import annotations

import altair as alt
import numpy as np
import pandas as pd

# (label, how to read it, getter) -- getters return None when a run lacks the number
_GOOD = {"lower": "lower is better", "one": "1.00 = honest", "higher": "higher is better", "zero": "0 = unbiased",
         "80": "80% = honest"}


def _g(r, *path):
    for p in path:
        if r is None:
            return None
        if isinstance(p, int):
            r = r[p] if isinstance(r, list) and len(r) > p else None
        else:
            r = r.get(p) if isinstance(r, dict) else None
    return r


def _lf(r, cp, key):
    for m in _g(r, "league_forecast", "metrics") or []:
        if m["checkpoint"] == cp:
            return m.get(key)
    return None


METRICS = [
    ("Weekly win chances (season model): Brier", "lower", lambda r: _g(r, "season_model", "matchups", "brier")),
    ("Weekly win chances (season model): calibration slope", "one", lambda r: _g(r, "season_model", "matchups", "slope")),
    ("Rest-of-season wins after week 6: error (wins)", "lower", lambda r: _g(r, "season_model", "season_wins", 1, "mae")),
    ("Plays tonight? (availability): Brier", "lower", lambda r: _g(r, "availability", "brier_model")),
    ("Simulator, same player-games: old per-minute engine, error", "lower", lambda r: _g(r, "engine_sims", "box", "MAE")),
    ("Simulator, same player-games: possession engine, error", "lower", lambda r: _g(r, "engine_sims", "possession", "MAE")),
    ("Simulator: player points per game, error", "lower", lambda r: _g(r, "engine_points", "summary", "engine", "MAE")),
    ("Simulator: player points per game, bias", "zero", lambda r: _g(r, "engine_points", "summary", "engine", "bias")),
    ("Simulator: player-weeks inside the 80% range", "80", lambda r: _g(r, "engine_ranges", "week_in80")),
    ("Simulator: weekly matchups, Brier", "lower", lambda r: _g(r, "engine_matchups", "brier")),
    ("Simulator: weekly matchups, calibration slope", "one", lambda r: _g(r, "engine_matchups", "slope")),
    ("League forecast preseason: rank correlation", "higher", lambda r: _lf(r, "preseason", "rank_corr")),
    ("League forecast preseason: ESPN-projection ranking (benchmark)", None, lambda r: _lf(r, "preseason", "rank_corr_naive")),
    ("League forecast after week 6: rank correlation", "higher", lambda r: _lf(r, "after week 6", "rank_corr")),
    ("League forecast after week 6: teams inside the 80% wins range", "80", lambda r: _lf(r, "after week 6", "in_80pct_range")),
]


def scoreboard(final: dict, base: dict | None) -> pd.DataFrame:
    rows = []
    for label, good, get in METRICS:
        row = {"Metric": label, "Goal": _GOOD.get(good, "")}
        for s, r in final["seasons"].items():
            b = _g(base, "seasons", s)
            ob, nf = get(b) if b else None, get(r)
            row[f"{s} original"] = ob
            row[f"{s} final"] = nf
        rows.append(row)
    return pd.DataFrame(rows)


def _calib_chart(final_rows, base_rows=None, title=""):
    d = [dict(x, model="final") for x in final_rows or []]
    d += [dict(x, model="original") for x in base_rows or []]
    if not d:
        return None
    df = pd.DataFrame(d)
    diag = alt.Chart(pd.DataFrame({"x": [0, 1], "y": [0, 1]})).mark_line(strokeDash=[4, 4], color="gray").encode(x="x", y="y")
    base = alt.Chart(df).encode(
        x=alt.X("predicted:Q", title="Predicted", scale=alt.Scale(domain=[0, 1]), axis=alt.Axis(format="%")),
        y=alt.Y("actual:Q", title="Actually happened", scale=alt.Scale(domain=[0, 1]), axis=alt.Axis(format="%")),
        color=alt.Color("model:N", scale=alt.Scale(domain=["original", "final"], range=["#bbbbbb", "#1f77b4"])))
    # size only on the points: on a line mark it sets the stroke width and breaks the layout
    pts = base.mark_line() + base.mark_circle(opacity=0.9).encode(
        size=alt.Size("n:Q", legend=None, scale=alt.Scale(range=[20, 300])),
        tooltip=["model", "bin", "n", alt.Tooltip("predicted:Q", format=".0%"), alt.Tooltip("actual:Q", format=".0%")])
    return (diag + pts).properties(height=300, title=title)


def _fmt(v, kind="f2"):
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return "–"
    return {"f2": f"{v:.2f}", "f3": f"{v:.3f}", "pct": f"{v:.0%}", "f1": f"{v:.1f}"}[kind]


def engine_comparison(final: dict, box: dict) -> pd.DataFrame:
    """The same tests with the possession engine (final) and with the old per-minute engine (October 2026's run)."""
    rows = []
    for label, good, get in METRICS:
        row = {"Metric": label, "Goal": _GOOD.get(good, "")}
        for s, r in final["seasons"].items():
            row[f"{s} per-minute"] = get(_g(box, "seasons", s))
            row[f"{s} possession"] = get(r)
        rows.append(row)
    return pd.DataFrame(rows)


def render(st, final: dict | None, base: dict | None, report_md: str | None, box: dict | None = None) -> None:
    if not final:
        st.info("No audit results yet. Run `tradecalc audit --baseline` to create config/audit.json.")
        return
    seasons = list(final["seasons"])
    st.markdown(f"""
Every part of the model was re-run on **{len(seasons)} past seasons ({", ".join(seasons)})** as if it were
that season: parameters were fitted only on earlier seasons, and predictions only used what was known on the
prediction date. Then the predictions were compared with what really happened in the box scores.
**Original** = the model before this audit; **final** = the model after the fixes (same tests, same mock leagues).
*Run on {final.get('run_on', '?')}. Re-run with `tradecalc audit --baseline`.*
""")
    st.subheader("Scoreboard")
    sb = scoreboard(final, base)
    num = [c for c in sb.columns if c not in ("Metric", "Goal")]
    st.dataframe(sb.style.format({c: lambda v: _fmt(v, "f3") for c in num}, na_rep="–"),
                 hide_index=True, width="stretch")
    st.caption("Brier score: average squared error of a probability (0.25 = always saying 50%). Calibration slope: "
               "1 means a 70% call wins 70% of the time; below 1 the model is overconfident, above 1 too timid.")

    if report_md:
        with st.expander("Full audit report: what works, what doesn't, what changed", expanded=False):
            st.markdown(report_md)

    st.subheader("Every test, by season")
    s = st.radio("Season", seasons, horizontal=True, index=len(seasons) - 1, key="audit_season")
    r = final["seasons"][s]
    b = _g(base, "seasons", s)
    st.caption(f"Fitted on {', '.join(r.get('fit_on', []))}; tested on {s}.")

    t1, t2, t3, t4, t5 = st.tabs(["Weekly win chances", "Availability", "Simulator", "Season & league",
                                  "Player projections"])
    with t1:
        m = _g(r, "season_model", "matchups") or {}
        c1, c2, c3 = st.columns(3)
        c1.metric("Matchups tested", f"{m.get('n', 0):,}")
        c2.metric("Brier (final)", _fmt(m.get("brier"), "f3"),
                  delta=None if not b else f"{m.get('brier', 0) - _g(b, 'season_model', 'matchups', 'brier'):+.3f} vs original",
                  delta_color="inverse")
        c3.metric("Calibration slope (final)", _fmt(m.get("slope")),
                  delta=None if not b else f"original {_fmt(_g(b, 'season_model', 'matchups', 'slope'))}", delta_color="off")
        ch = _calib_chart(m.get("calibration"), _g(b, "season_model", "matchups", "calibration"),
                          "Predicted vs real win rate")
        if ch is not None:
            st.altair_chart(ch, width="stretch")
        bc = m.get("by_checkpoint") or []
        if bc:
            st.dataframe(pd.DataFrame(bc).rename(columns={"checkpoint": "predicted at week"}).round(3), hide_index=True)
        beta = _g(final, "matchup_shrink", s)
        st.caption("Each dot: matchups grouped by predicted win chance; on the dashed line, a 70% call wins 70% "
                   "of the time. Mock 12-team leagues drafted from ESPN's preseason projections; every remaining matchup is "
                   "predicted at weeks 0, 6 and 12 and compared with the real box-score result."
                   + (f" Matchup shrink β for this season, fitted on earlier seasons only: {beta:.2f}." if beta else ""))
    with t2:
        a = r.get("availability") or {}
        c1, c2, c3 = st.columns(3)
        c1.metric("Player-games", f"{a.get('n', 0):,}")
        c2.metric("Brier (final)", _fmt(a.get("brier_model"), "f3"),
                  delta=None if not b else f"original {_fmt(_g(b, 'availability', 'brier_model'), 'f3')}", delta_color="off")
        c3.metric("Benchmark: everyone plays at the league rate", _fmt(a.get("brier_naive"), "f3"))
        st.caption("Grey: the original model used raw games-played rates as probabilities. Blue: calibrated.")
        ch = _calib_chart(a.get("calibration"), a.get("calibration_raw"),
                          "Chance to play a game: predicted vs real")
        if ch is not None:
            st.altair_chart(ch, width="stretch")
    with t3:
        ep = _g(r, "engine_points", "summary") or {}
        if ep:
            st.markdown("**Points per game, by model version** (mean absolute error, bias, RMSE)")
            st.dataframe(pd.DataFrame(ep).T.round(2), width="stretch")
        bs = _g(r, "engine_points", "by_stage")
        if bs:
            st.dataframe(pd.DataFrame(bs).round(2), hide_index=True, width="stretch")
        rg = r.get("engine_ranges") or {}
        c1, c2, c3 = st.columns(3)
        c1.metric("Games inside 80% range", _fmt(rg.get("game_in80"), "pct"))
        c2.metric("Weeks inside 80% range", _fmt(rg.get("week_in80"), "pct"))
        c3.metric("Weeks inside 50% range", _fmt(rg.get("week_in50"), "pct"))
        es = r.get("engine_sims") or {}
        if es.get("box") and es.get("possession"):
            st.markdown(f"**Old per-minute engine vs possession engine on the same {es.get('n', 0):,} player-games**")
            st.dataframe(pd.DataFrame({"per-minute": es["box"], "possession": es["possession"]}).T.round(3),
                         width="stretch")
        em = r.get("engine_matchups") or {}
        ch = _calib_chart(em.get("calibration"), _g(b, "engine_matchups", "calibration"),
                          f"Simulator: predicted vs real win rate ({em.get('n', 0)} matchups)")
        if ch is not None:
            st.altair_chart(ch, width="stretch")
        if box:
            with st.expander("The whole audit with the old per-minute engine (same tests, same mock leagues)"):
                cmp_ = engine_comparison(final, box)
                num = [c for c in cmp_.columns if c not in ("Metric", "Goal")]
                st.dataframe(cmp_.style.format({c: lambda v: _fmt(v, "f3") for c in num}, na_rep="–"),
                             hide_index=True, width="stretch")
                st.caption("Per-minute = the engine before the possession simulator, with no per-game projections "
                           f"in the season model, run on {box.get('run_on', '?')}. Possession = the model above, run on "
                           f"{final.get('run_on', '?')}.")
    with t4:
        sw = _g(r, "season_model", "season_wins")
        if sw:
            st.markdown("**Expected rest-of-season wins vs real** (the season model)")
            st.dataframe(pd.DataFrame(sw).rename(columns={"checkpoint": "predicted at week", "mae": "error (wins)",
                                                          "corr": "rank correlation"}).round(2), hide_index=True)
        lf = _g(r, "league_forecast", "metrics")
        if lf:
            st.markdown("**League forecast** (simulator, 10 mock leagues)")
            st.dataframe(pd.DataFrame(lf).set_index("checkpoint").round(3).T, width="stretch")
    with t5:
        sf = _g(r, "season_fppg", "table")
        if sf:
            st.markdown("**Rest-of-season fantasy points per game: error (MAE) after N games**, by method")
            st.dataframe(pd.DataFrame(sf).round(2), hide_index=True, width="stretch")
            st.caption(f"Best blend weight k in this season: {_g(r, 'season_fppg', 'best_k')}. "
                       "The blend columns weight ESPN's preseason projection and this season's average as "
                       "(k·prior + n·live)/(k+n). The live model (last column, from Nov 2026) updates minutes and points "
                       "per minute separately: minutes quickly, points per minute slowly (methodology §1.2).")

    st.subheader("Trying to break the model")
    br = final.get("breaks") or []
    if br:
        df = pd.DataFrame(br)
        st.markdown(f"**{int(df.passed.sum())} of {len(df)} passed.** Each test feeds the model an input designed to "
                    "expose a bug (impossible lineups, clones, zero-sum checks, looking into the future).")
        df["result"] = np.where(df.passed, "✓ pass", "✗ FAIL")
        st.dataframe(df[["result", "name", "idea", "detail"]].rename(columns={"name": "test", "idea": "what it does",
                                                                              "detail": "outcome"}),
                     hide_index=True, width="stretch")
