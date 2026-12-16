"""The app's Season tracker tab: the model's predictions, frozen before each week, next to what
really happened (tracking/<season>/*.csv, written by `tradecalc track`)."""
from __future__ import annotations

import altair as alt
import numpy as np
import pandas as pd

from tradecalc import tracking


def _luck_color(v) -> str:
    return "color: #2e9d50" if v > 0.05 else "color: #d1453b" if v < -0.05 else ""


def _surprises(items: list, names: dict) -> str:
    out = []
    for x in items:
        opp = names.get(x["opp"], "?")
        if x["result"] == "lost":
            out.append(f"Wk {x['week']}: lost to {opp} as a {x['p']:.0%} favorite")
        elif x["result"] == "won":
            out.append(f"Wk {x['week']}: beat {opp} as a {x['p']:.0%} underdog")
        else:
            out.append(f"Wk {x['week']}: tied {opp} ({x['p']:.0%} to win)")
    return "; ".join(out)


def standings_vs_expected(st, state, predictions: pd.DataFrame) -> None:
    """The real standings next to the record each team was supposed to have (trade/standings.py luck)."""
    from tradecalc.trade.standings import luck

    lk = luck(state, predictions)
    if not (lk.record != "0-0").any():
        return
    st.subheader("Standings: actual vs expected record")
    names = {t: state.team_name(t) for t in state.rosters}
    show = lk.assign(surprises=lk.surprises.map(lambda x: _surprises(x, names))).rename(columns={
        "team": "Team", "record": "Record", "exp_record": "Expected record", "vs_expected": "+/−",
        "surprises": "Weeks that went against the odds", "exp_wins": "Win chances added up",
        "allplay_wins": "All-play wins", "points_for": "Points for"})
    cols = ["Team", "Record", "Expected record", "+/−", "Weeks that went against the odds", "Win chances added up",
            "All-play wins", "Points for"]
    st.dataframe(show[cols].style.format({"+/−": lambda v: "0" if abs(v) < 1e-9 else f"{v:+g}",
                                          "Win chances added up": "{:.2f}", "All-play wins": "{:.2f}",
                                          "Points for": "{:,.0f}"})
                 .map(_luck_color, subset=["+/−"]), width="stretch", height="content")
    st.caption("**Expected record:** a win for every week the model favored the team before the week started (win "
               "chance over 50%), a loss otherwise, so \"supposed to be 2-0, actually 1-1\" means it lost a week it "
               "was favored in. **+/−:** wins above (green) or below (red) that record. **Win chances added up:** the "
               "same predictions counted as probabilities (a 60% favorite is 0.6 of a win). **All-play wins:** each "
               "week, the share of the other teams your score beat. Ties count half; ranked by wins, then points.")


def render(st, season: str, state=None, me: int | None = None, league_key: str = "") -> None:
    """Two views: one team's scorecard (defaults to `me`, the visitor's team) and the whole league.
    league_key picks the teams' mascots (the same ones the rest of the app shows)."""
    t = tracking.load(season)
    st.markdown("""
Every day the model's predictions are written down **before** the games are played: each team's
projected points and win chance for the coming week, every player's projection, and the league forecast.
When a week ends, the real scores are filled in next to them. Predictions made before a week starts are
never changed afterwards.
""")
    if t["matchups"].empty:
        st.info("No predictions recorded yet. Run `tradecalc track` (it runs automatically once a day).")
        return
    team_tab, league_tab = st.tabs(["🎯 Team scorecard", "🏆 Whole league"])
    with team_tab:
        team_scorecard(st, t, me, league_key)
    with league_tab:
        _league_view(st, t, state, season)


def _league_view(st, t: dict, state, season: str) -> None:
    m, p, s = t["matchups"], t["players"], t["standings"]
    if state is not None:
        standings_vs_expected(st, state, m)
    pre = m[m.kind == "pre-week"].copy()
    graded = pre[pre.get("won").notna()] if "won" in pre else pre.iloc[0:0]
    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Last snapshot", str(m.as_of.max()))
    c2.metric("Weeks predicted", int(pre.week.nunique()))
    c3.metric("Weeks graded", int(graded.week.nunique()))
    if len(graded):
        fav = graded[graded.win_prob != 0.5]
        c4.metric("Favourite won", f"{((fav.win_prob > 0.5) == (fav.won > 0.5)).mean():.0%}",
                  help="Share of team-weeks where the team the model favoured won.")
    st.download_button("⬇️ Download Excel workbook (summary + all predictions and results)", tracking.excel(t),
                       file_name=f"model_vs_actual_{season}.xlsx",
                       mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

    sm = tracking.summary(t)
    if len(sm):
        st.subheader("How close so far")
        st.dataframe(sm.style.format({"value": lambda v: f"{v:.3f}" if isinstance(v, float) and abs(v) < 10 else
                                      f"{v:,.1f}" if isinstance(v, float) else v}), hide_index=True,
                     width="stretch")

    st.subheader("Weekly matchups: prediction vs result")
    weeks = sorted(pre.week.unique())
    wk = st.selectbox("Week", weeks, index=len(weeks) - 1, format_func=lambda w: f"Week {w}", key="trk_week")
    g = pre[pre.week == wk].copy()
    cols = ["team", "opp", "proj_points", "proj_sd", "win_prob"]
    names = {"team": "Team", "opp": "Opponent", "proj_points": "Projected pts", "proj_sd": "± (1 s.d.)",
             "win_prob": "Win chance", "actual_points": "Actual pts", "opp_actual_points": "Opponent actual",
             "won": "Won", "as_of": "Predicted on"}
    if "actual_points" in g:
        cols += ["actual_points", "opp_actual_points", "won"]
    g = g[cols + ["as_of"]].rename(columns=names).sort_values("Win chance", ascending=False)
    st.dataframe(g.style.format({"Projected pts": "{:,.0f}", "± (1 s.d.)": "{:,.0f}", "Win chance": "{:.0%}",
                                 "Actual pts": "{:,.0f}", "Opponent actual": "{:,.0f}", "Won": "{:.1f}"}, na_rep="–"),
                 hide_index=True, width="stretch")

    if len(graded):
        a, b = st.columns(2)
        lim = [float(min(graded.proj_points.min(), graded.actual_points.min())) * 0.95,
               float(max(graded.proj_points.max(), graded.actual_points.max())) * 1.05]
        diag = alt.Chart(pd.DataFrame({"x": lim, "y": lim})).mark_line(strokeDash=[4, 4], color="gray").encode(x="x", y="y")
        pts = alt.Chart(graded).mark_circle(size=60, opacity=0.7).encode(
            x=alt.X("proj_points:Q", title="Projected points", scale=alt.Scale(domain=lim)),
            y=alt.Y("actual_points:Q", title="Actual points", scale=alt.Scale(domain=lim)),
            color=alt.Color("week:O", title="Week"), tooltip=["week", "team", "proj_points", "actual_points"])
        a.altair_chart((diag + pts).properties(height=300, title="Team points: projected vs actual"),
                       width="stretch")
        bins = pd.cut(graded.win_prob, [0, .2, .4, .6, .8, 1.0], include_lowest=True)
        cal = graded.groupby(bins, observed=True).agg(predicted=("win_prob", "mean"), actual=("won", "mean"),
                                                      n=("won", "size")).reset_index(drop=True)
        cd = alt.Chart(pd.DataFrame({"x": [0, 1], "y": [0, 1]})).mark_line(strokeDash=[4, 4], color="gray").encode(x="x", y="y")
        cp = alt.Chart(cal).mark_line(point=True).encode(
            x=alt.X("predicted:Q", title="Predicted win chance", scale=alt.Scale(domain=[0, 1]), axis=alt.Axis(format="%")),
            y=alt.Y("actual:Q", title="Actually won", scale=alt.Scale(domain=[0, 1]), axis=alt.Axis(format="%")),
            tooltip=["n", alt.Tooltip("predicted:Q", format=".0%"), alt.Tooltip("actual:Q", format=".0%")])
        b.altair_chart((cd + cp).properties(height=300, title="Win chances: predicted vs actual"),
                       width="stretch")
        st.caption("On the dashed line the model is exactly right; with few weeks graded the dots will bounce around.")

    if len(s):
        st.subheader("League forecast over the season")
        piv = s.pivot_table(index="before_week", columns="team", values="exp_wins")
        st.line_chart(piv, height=300)
        st.caption("Each team's projected final wins, as predicted before each week. "
                   + ("Final wins are filled in when the season ends." if "final_wins" not in s else ""))

    if len(p):
        st.subheader("Players: projection vs actual")
        pw = sorted(p.week.unique())
        pk = st.selectbox("Week ", pw, index=len(pw) - 1, format_func=lambda w: f"Week {w}", key="trk_pweek")
        q = p[p.week == pk].copy()
        keep = ["team", "player", "pro_team", "status", "proj_fppg", "proj_games", "proj_points"]
        if "actual_points" in q:
            keep += ["games_played", "actual_fppg", "actual_points"]
            q["miss"] = q.proj_points - q.actual_points
            keep.append("miss")
        st.dataframe(q[keep].rename(columns={"team": "Fantasy team", "player": "Player", "pro_team": "NBA",
                                             "status": "Status", "proj_fppg": "Proj FPPG", "proj_games": "Exp. games",
                                             "proj_points": "Proj pts", "games_played": "Games",
                                             "actual_fppg": "Actual FPPG", "actual_points": "Actual pts",
                                             "miss": "Proj − actual"})
                     .style.format({"Proj FPPG": "{:.1f}", "Exp. games": "{:.1f}", "Proj pts": "{:.0f}",
                                    "Games": "{:.0f}", "Actual FPPG": "{:.1f}", "Actual pts": "{:.0f}",
                                    "Proj − actual": "{:+.0f}"}, na_rep="–"),
                     hide_index=True, width="stretch", height=360)
    with st.expander("Raw files"):
        for name, df in t.items():
            if len(df):
                st.download_button(f"{name}.csv ({len(df):,} rows)", df.to_csv(index=False), file_name=f"{name}_{season}.csv",
                                   key=f"trk_csv_{name}")


# --- team scorecard: one team's weeks, projection vs result, and where the difference came from ----------

# Colors by job (validated for colour-blind separation in light and dark): the two series of the weekly
# chart, the two parts of a player's gap, and the diverging pair for above / below projection.
_SC = {"light": {"proj": "#f47230", "actual": "#257de0", "games": "#6a4ce2", "scoring": "#00b894", "up": "#257de0",
                 "down": "#ec4647", "mid": "#e4e0d6", "ink": "#1e1a33", "ink2": "#59536f", "rule": "#c9bf9f",
                 "surface": "#f6f1e3"},
       "dark": {"proj": "#e76624", "actual": "#338ced", "games": "#9887ef", "scoring": "#00a888", "up": "#338ced",
                "down": "#eb6263", "mid": "#3a3946", "ink": "#f3efe0", "ink2": "#b3acd6", "rule": "#3a3466",
                "surface": "#13112a"}}   # surfaces and inks match the arcade theme (.streamlit/config.toml)
_PART = {"from_games": "Games played vs expected", "from_scoring": "Points per game vs projection"}


def _palette(st) -> dict:
    try:
        return _SC["dark" if st.context.theme.type == "dark" else "light"]
    except Exception:  # noqa: BLE001 - older Streamlit: no theme info
        return _SC["light"]


def _signed(v, fmt="{:+,.0f}") -> str:
    return "–" if v is None or pd.isna(v) else fmt.format(v)


def _weeks_chart(w: pd.DataFrame, C: dict):
    """Projected points (with its ±1 s.d. range) and actual points per week; W/L above each played week.
    Click a week to open it below."""
    w = w.copy()
    w["lo"], w["hi"] = w.proj_points - w.proj_sd, w.proj_points + w.proj_sd
    top = float(np.nanmax(np.r_[w.hi.values, w.actual_points.values])) if len(w) else 1.0
    low = float(np.nanmin(np.r_[w.lo.values, w.actual_points.values])) if len(w) else 0.0
    pad = (top - low) * 0.12
    dom = [max(low - pad, 0), top + pad]
    w["y0"], w["y1"], w["label_y"] = dom[0], dom[1], np.fmax(w.hi, w.actual_points.fillna(-1))
    w["gap"] = w["diff"].map(lambda v: _signed(v))
    w["chance"] = w.win_prob.map(lambda p: f"{p:.0%}")
    w["result_text"] = w.result.map({"W": "Won", "L": "Lost", "T": "Tied"}).fillna("Not played yet")
    x = alt.X("week:O", title="Week", axis=alt.Axis(labelAngle=0))
    y_scale = alt.Scale(domain=dom, zero=False)
    pick = alt.selection_point(name="pick", fields=["week"], on="click")
    hover = alt.selection_point(name="hover", fields=["week"], on="pointerover", clear="pointerout", empty=False)
    long = pd.concat([w.assign(series="Projected", pts=w.proj_points),
                      w[w.graded].assign(series="Actual", pts=w.actual_points)], ignore_index=True)
    color = alt.Color("series:N", scale=alt.Scale(domain=["Projected", "Actual"], range=[C["proj"], C["actual"]]),
                      legend=alt.Legend(orient="top", title=None))
    hit = alt.Chart(w).mark_rect(color=C["ink2"]).encode(
        x=x, y=alt.Y("y0:Q", scale=y_scale, title="Fantasy points"), y2="y1:Q",
        opacity=alt.condition(hover, alt.value(0.08), alt.value(0.0)),
        tooltip=[alt.Tooltip("week:O", title="Week"), alt.Tooltip("opp:N", title="Opponent"),
                 alt.Tooltip("proj_points:Q", title="Projected", format=",.0f"),
                 alt.Tooltip("proj_sd:Q", title="± (1 s.d.)", format=",.0f"),
                 alt.Tooltip("actual_points:Q", title="Actual", format=",.0f"),
                 alt.Tooltip("gap:N", title="Actual − projected"), alt.Tooltip("chance:N", title="Win chance before"),
                 alt.Tooltip("result_text:N", title="Result")]).add_params(pick, hover)
    band = alt.Chart(w).mark_area(color=C["proj"], opacity=0.16).encode(x=x, y=alt.Y("lo:Q", scale=y_scale), y2="hi:Q")
    lines = alt.Chart(long).mark_line(strokeWidth=2).encode(x=x, y=alt.Y("pts:Q", scale=y_scale), color=color)
    dots = alt.Chart(long).mark_point(size=90, filled=True, stroke=C["surface"], strokeWidth=2).encode(
        x=x, y=alt.Y("pts:Q", scale=y_scale), color=color,
        size=alt.condition(pick, alt.value(150), alt.value(70)))
    labels = alt.Chart(w[w.graded]).mark_text(dy=-12, fontWeight="bold", color=C["ink2"]).encode(
        x=x, y=alt.Y("label_y:Q", scale=y_scale), text="result:N")
    return (hit + band + lines + dots + labels).properties(height=320)


def _path_chart(path: pd.DataFrame, C: dict):
    p = path.copy()
    p["day"] = [("Before" if k == "pre-week" else pd.Timestamp(d).strftime("%a %b %-d")) for d, k in zip(p.as_of, p.kind)]
    p["chance"] = p.win_prob.map(lambda v: f"{v:.0%}")
    x = alt.X("day:N", sort=list(p.day), title=None, axis=alt.Axis(labelAngle=0))
    y = alt.Y("win_prob:Q", title="Win chance", scale=alt.Scale(domain=[0, 1]), axis=alt.Axis(format="%"))
    half = alt.Chart(pd.DataFrame({"y": [0.5]})).mark_rule(strokeDash=[4, 4], color=C["rule"]).encode(y="y:Q")
    line = alt.Chart(p).mark_line(strokeWidth=2, color=C["actual"]).encode(x=x, y=y)
    dots = alt.Chart(p).mark_point(size=70, filled=True, color=C["actual"], stroke=C["surface"], strokeWidth=2).encode(
        x=x, y=y, tooltip=[alt.Tooltip("day:N", title="Day"), alt.Tooltip("chance:N", title="Win chance"),
                           alt.Tooltip("banked_points:Q", title="Points scored by then", format=",.0f")])
    return (half + line + dots).properties(height=230)


def _players_chart(pl: pd.DataFrame, C: dict):
    """Each player's gap that week, split into games and scoring, with a tick at the net."""
    q = pl[pl["diff"].notna()].copy()
    order = list(q.sort_values("diff", ascending=False).player)
    long = q.melt(id_vars=["player", "diff", "why", "proj_points", "actual_points"],
                  value_vars=["from_games", "from_scoring"], var_name="part", value_name="pts")
    long["part"] = long.part.map(_PART)
    y = alt.Y("player:N", sort=order, title=None)
    tip = [alt.Tooltip("player:N", title="Player"), alt.Tooltip("part:N", title="Part"),
           alt.Tooltip("pts:Q", title="Points", format="+,.0f"), alt.Tooltip("diff:Q", title="Net vs projection", format="+,.0f"),
           alt.Tooltip("proj_points:Q", title="Projected", format=",.0f"), alt.Tooltip("actual_points:Q", title="Actual", format=",.0f"),
           alt.Tooltip("why:N", title="Why")]
    bars = alt.Chart(long).mark_bar(height=14).encode(
        y=y, x=alt.X("pts:Q", title="Points above (right) or below (left) his projection", stack="zero"),
        color=alt.Color("part:N", scale=alt.Scale(domain=list(_PART.values()), range=[C["games"], C["scoring"]]),
                        legend=alt.Legend(orient="top", title=None)), tooltip=tip)
    net = alt.Chart(q).mark_tick(color=C["ink"], thickness=2, size=20).encode(
        y=y, x="diff:Q", tooltip=[alt.Tooltip("player:N"), alt.Tooltip("diff:Q", title="Net", format="+,.0f")])
    zero = alt.Chart(pd.DataFrame({"x": [0]})).mark_rule(color=C["rule"]).encode(x="x:Q")
    return (zero + bars + net).properties(height=max(24 * len(order), 160))


def _heatmap(sp: pd.DataFrame, C: dict):
    tot = sp.groupby("player")["diff"].sum().sort_values(ascending=False)
    m = float(max(sp["diff"].abs().max(), 1.0))
    return alt.Chart(sp).mark_rect(stroke=C["surface"], strokeWidth=2).encode(
        x=alt.X("week:O", title="Week", axis=alt.Axis(labelAngle=0)),
        y=alt.Y("player:N", sort=list(tot.index), title=None),
        color=alt.Color("diff:Q", scale=alt.Scale(domain=[-m, 0, m], range=[C["down"], C["mid"], C["up"]]),
                        legend=alt.Legend(title="Actual − projected", orient="top", format="+,.0f")),
        tooltip=[alt.Tooltip("player:N", title="Player"), alt.Tooltip("week:O", title="Week"),
                 alt.Tooltip("proj_points:Q", title="Projected", format=",.0f"),
                 alt.Tooltip("actual_points:Q", title="Actual", format=",.0f"),
                 alt.Tooltip("diff:Q", title="Actual − projected", format="+,.0f"),
                 alt.Tooltip("proj_games:Q", title="Games expected", format=".1f"),
                 alt.Tooltip("games_played:Q", title="Games played", format=".0f")]).properties(
        height=max(22 * len(tot), 160))


def _league_chart(lt: pd.DataFrame, team: int, C: dict):
    q = lt.assign(selected=lt.team_id == team)
    return alt.Chart(q).mark_bar(height=16, cornerRadiusEnd=4).encode(
        y=alt.Y("team:N", sort="-x", title=None),
        x=alt.X("diff_per_week:Q", title="Points a week above (right) or below (left) projection"),
        color=alt.condition("datum.diff_per_week >= 0", alt.value(C["up"]), alt.value(C["down"])),
        opacity=alt.condition("datum.selected", alt.value(1.0), alt.value(0.35)),
        tooltip=[alt.Tooltip("team:N", title="Team"), alt.Tooltip("weeks:Q", title="Weeks"),
                 alt.Tooltip("diff_per_week:Q", title="Per week vs projection", format="+,.0f"),
                 alt.Tooltip("diff:Q", title="Season vs projection", format="+,.0f"),
                 alt.Tooltip("wins:Q", title="Wins", format=".1f"),
                 alt.Tooltip("chance_wins:Q", title="Win chances added up", format=".1f")]).properties(
        height=max(26 * len(q), 160))


def week_card(row, team_name: str, opp_name: str, team: int, league_key: str = "") -> str:
    """One week as a head-to-head: the final scores count up (or the projections, before the week is over),
    the meter shows the pre-week win chance, and the winner gets the crown. An upset leaves the favorite
    shocked."""
    from tradecalc.ui import arcade as A

    p = float(row.win_prob) if pd.notna(row.win_prob) else None
    seed_me, seed_opp = A.team_seed(league_key, team), A.team_seed(league_key, row.get("opp_id"))
    if not row.graded:
        flag, tone = A.odds_banner(p) if p is not None else ("", "hi")
        sd = f"± {row.proj_sd:,.0f}" if pd.notna(row.get("proj_sd")) else ""
        return A.versus(A.Fighter(team_name, seed_me, row.proj_points, "", sd),
                        A.Fighter(opp_name, seed_opp, row.opp_proj, "", ""),
                        p, head=f"Week {int(row.week)} · projected points · not finished", banner=flag, tone=tone)
    res = row.result
    mood = {"W": ("happy", "sad"), "L": ("sad", "happy"), "T": ("ready", "ready")}[res]
    if row.upset:                                   # the favorite didn't see it coming
        mood = ("happy", "wow") if res == "W" else ("wow", "happy")
    flag = {"W": "Win", "L": "Loss", "T": "Tie"}[res] + (" · upset!" if row.upset else "") + \
        f" · {row.actual_points:,.0f}–{row.opp_actual_points:,.0f}"
    tone = {"W": "good", "L": "bad", "T": "meh"}[res]
    opp_proj = f"projected {row.opp_proj:,.0f}" if pd.notna(row.opp_proj) else ""
    return A.versus(
        A.Fighter(team_name, seed_me, row.actual_points, "", f"projected {row.proj_points:,.0f}", mood[0],
                  crown=res == "W"),
        A.Fighter(opp_name, seed_opp, row.opp_actual_points, "", opp_proj, mood[1], crown=res == "L"),
        p, head=f"Week {int(row.week)} · final score", banner=flag, tone=tone,
        meter_labels=(f"Pre-week chance {p:.0%}", f"{1 - p:.0%}") if p is not None else None)


def team_scorecard(st, t: dict, me: int | None = None, league_key: str = "") -> None:
    """Pick a team: every week's projection next to the result, then any week player by player, the
    outliers, and how the team compares with the rest of the league."""
    from tradecalc import scorecard as SC

    C = _palette(st)
    m = t["matchups"]
    names = SC.latest_names(m)
    teams = sorted(names, key=lambda k: names[k].lower())
    if not teams:
        st.info("No predictions recorded yet.")
        return
    if st.session_state.get("sc_team") not in teams:
        st.session_state.sc_team = me if me in teams else teams[0]
    team = st.selectbox("Team", teams, key="sc_team", format_func=names.get,
                        help="Defaults to your team; pick any team to see its scorecard.")
    w = SC.team_weeks(t, team)
    s = SC.season_summary(w)
    if not s["weeks"]:
        st.info(f"{names[team]} has no finished weeks yet.")
        return

    c1, c2, c3, c4 = st.columns(4)
    dw = s["wins"] - s["exp_wins"]
    c1.metric("Record", s["record"], f"{dw:+g} vs expected {s['exp_record']}" if dw else f"as expected ({s['exp_record']})",
              delta_color="normal" if dw else "off",
              help="Expected record: a win for every week the model favored this team before it started (over 50%).")
    c2.metric("Points vs projection", _signed(s["diff"]), f"{s['diff'] / s['proj']:+.1%} over {s['weeks']} weeks",
              help="Actual points minus the projection frozen before each week, added up.")
    c3.metric("Beat the projection", f"{s['beat']} of {s['weeks']} weeks")
    bw, bd = s["best"]
    ww, wd = s["worst"]
    c4.metric("Best week vs projection", f"Wk {bw}: {_signed(bd)}", f"worst: Wk {ww}, {_signed(wd)}",
              delta_color="off")

    st.markdown("##### Every week: projected vs actual")
    event = st.altair_chart(_weeks_chart(w, C), width="stretch", on_select="rerun", selection_mode="pick",
                            key=f"sc_weeks_{team}")
    st.caption("The orange band is the projection's likely range (±1 standard deviation): about two weeks in three "
               "should land inside it. Hover a week for the numbers, click it to open it below.")

    options = list(w.week)
    played = list(w[w.graded].week)
    key = f"sc_week_{team}"
    picked = ((event or {}).get("selection", {}) or {}).get("pick") or []
    pick_now = int(picked[0]["week"]) if picked and "week" in picked[0] else None
    if pick_now is not None and pick_now in options and st.session_state.get(f"{key}_last") != pick_now:
        st.session_state[key] = pick_now                      # a click on the chart picks the week
    st.session_state[f"{key}_last"] = pick_now
    if st.session_state.get(key) not in options:
        st.session_state[key] = played[-1] if played else options[-1]
    wk = st.selectbox("Week", options, key=key,
                      format_func=lambda n: f"Week {n}" + ("" if n in played else " (not played yet)"))
    row = w[w.week == wk].iloc[0]
    pl = SC.week_players(t, team, wk)

    opp = row.get("opp") or "?"
    st.html(week_card(row, names[team], opp, team, league_key))
    if row.graded:
        verdict = {"W": "won", "L": "lost", "T": "tied"}[row.result]
        upset = " — an upset" if row.upset else ""
        st.caption(f"Week {wk} vs {opp}: projected {row.proj_points:,.0f} to {row.opp_proj:,.0f} "
                   f"({row.win_prob:.0%} to win). Final: {row.actual_points:,.0f} to {row.opp_actual_points:,.0f}, "
                   f"{verdict}{upset}. Pick another week above, or click one in the chart, to replay it.")
    else:
        st.caption(f"Week {wk} vs {opp}: projected {row.proj_points:,.0f} to {row.opp_proj:,.0f} "
                   f"({row.win_prob:.0%} to win). Not finished yet.")

    left, right = st.columns([3, 2])
    with left:
        path = SC.in_week_path(t, team, wk)
        if len(path) > 1:
            st.markdown("##### Win chance through the week")
            st.altair_chart(_path_chart(path, C), width="stretch")
    with right:
        if row.graded and len(pl):
            story = SC.week_story(row, pl)
            st.markdown(f"##### Where the {_signed(story['total'])} came from")
            st.metric("Games played vs expected", _signed(story["games"]),
                      help="Each player's projection per game × (games he played − games he was expected to play): "
                           "injuries, rest, or a player listed out who played anyway.")
            st.metric("Points per game vs projection", _signed(story["scoring"]),
                      help="(His points per game − his projection per game) × games played: hot and cold weeks.")
            st.metric("Lineup and roster moves", _signed(story["lineup"]),
                      help="What the player lines can't see: games on your bench that didn't count, and players picked "
                           "up or dropped during the week.")

    if row.graded and len(pl):
        up, down = SC.outliers(pl)
        if len(up) or len(down):
            st.markdown("##### Outliers")
            o1, o2 = st.columns(2)
            with o1:
                st.markdown("**Beat their projection**")
                for r in up.itertuples():
                    st.markdown(f"- **{r.player}** {r.diff:+,.0f} ({r.actual_points:,.0f} vs {r.proj_points:,.0f})"
                                + (f": {r.why}" if r.why else ""))
                if not len(up):
                    st.caption("Nobody beat his projection by 10+.")
            with o2:
                st.markdown("**Fell short**")
                for r in down.itertuples():
                    st.markdown(f"- **{r.player}** {r.diff:+,.0f} ({r.actual_points:,.0f} vs {r.proj_points:,.0f})"
                                + (f": {r.why}" if r.why else ""))
                if not len(down):
                    st.caption("Nobody fell short of his projection by 10+.")
        st.markdown("##### Player by player")
        st.altair_chart(_players_chart(pl, C), width="stretch")
        st.caption("Bars split each player's gap into games (played more or fewer than expected) and points per game; "
                   "the black tick is the net. Player numbers count every game he played, including bench games that "
                   "didn't count for the team.")
    if len(pl):
        tbl = pl.rename(columns={"player": "Player", "pro_team": "NBA", "status": "Status before",
                                 "proj_games": "Games expected", "games_played": "Games", "proj_fppg": "Proj per game",
                                 "actual_fppg": "Actual per game", "proj_points": "Projected", "actual_points": "Actual",
                                 "diff": "Actual − projected", "why": "Why"})
        cols = ["Player", "NBA", "Status before", "Games expected", "Games", "Proj per game", "Actual per game",
                "Projected", "Actual", "Actual − projected", "Why"]
        with st.expander("Table: every player this week", expanded=not row.graded):
            st.dataframe(tbl[cols].style.format({"Games expected": "{:.1f}", "Games": "{:.0f}", "Proj per game": "{:.1f}",
                                                 "Actual per game": "{:.1f}", "Projected": "{:,.0f}", "Actual": "{:,.0f}",
                                                 "Actual − projected": "{:+,.0f}"}, na_rep="–"),
                         hide_index=True, width="stretch")

    st.markdown("##### The season, player by player")
    sp = SC.season_players(t, team)
    if len(sp):
        weeks_on = sp.groupby("player").week.nunique()
        short = int((weeks_on < 2).sum())
        show_all = short > 0 and st.toggle(f"Include the {short} player{'s' if short != 1 else ''} who were on the team "
                                           "for only one week", key=f"sc_all_{team}")
        shown = sp if show_all else sp[sp.player.map(weeks_on) >= 2]
        st.altair_chart(_heatmap(shown if len(shown) else sp, C), width="stretch")
        tot = sp.groupby("player").agg(diff=("diff", "sum"), games=("games_played", "sum"),
                                       exp=("proj_games", "sum")).sort_values("diff", ascending=False)
        best, worst = tot.index[0], tot.index[-1]
        st.caption(f"Blue: scored more than projected that week; red: less (hover for the numbers). Over the season "
                   f"{best} is {tot['diff'].iloc[0]:+,.0f} against his projections, {worst} {tot['diff'].iloc[-1]:+,.0f}. "
                   "A player is listed for the weeks he was on this team the morning the week started.")

    st.markdown("##### Compared with the league")
    lt = SC.league_table(t)
    if len(lt):
        st.altair_chart(_league_chart(lt, team, C), width="stretch")
        mine = lt[lt.team_id == team].iloc[0]
        rank = int(lt.index[lt.team_id == team][0]) + 1
        st.caption(f"{names[team]} is {mine.diff_per_week:+,.0f} a week against its projections, #{rank} of {len(lt)}. "
                   f"Its win chances added up to {mine.chance_wins:.1f} wins; it has {mine.wins:g}. When most teams beat "
                   "their projections, the model is running low for everyone, not just them.")

    with st.expander("Table: every week"):
        wt = w.rename(columns={"week": "Week", "opp": "Opponent", "proj_points": "Projected", "proj_sd": "± (1 s.d.)",
                               "win_prob": "Win chance", "actual_points": "Actual", "opp_actual_points": "Opponent actual",
                               "result": "Result", "diff": "Actual − projected"})
        st.dataframe(wt[["Week", "Opponent", "Projected", "± (1 s.d.)", "Win chance", "Actual", "Opponent actual", "Result",
                         "Actual − projected"]].style.format({"Projected": "{:,.0f}", "± (1 s.d.)": "{:,.0f}",
                                                              "Win chance": "{:.0%}", "Actual": "{:,.0f}",
                                                              "Opponent actual": "{:,.0f}",
                                                              "Actual − projected": "{:+,.0f}"}, na_rep="–"),
                     hide_index=True, width="stretch")
