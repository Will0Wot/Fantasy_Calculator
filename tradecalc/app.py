"""Streamlit app: matchup, heat check, league forecast, simulations, streaming, player values, injuries.

Run:  .venv/bin/streamlit run tradecalc/app.py
"""
from __future__ import annotations

import os
import sys
import time
from datetime import date, timedelta
from pathlib import Path

# Streamlit Cloud runs this file directly; make the `tradecalc` package importable.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import streamlit as st  # noqa: E402

st.set_page_config(page_title="Trade Calculator", layout="wide",
                   page_icon=str(Path(__file__).resolve().parent / "static" / "favicon.png"))

# Streamlit secrets -> environment: ESPN cookies for the default league, needed only if it's private.
try:
    for _k in ("ESPN_S2", "SWID"):
        if _k in st.secrets and not os.environ.get(_k):
            os.environ[_k] = str(st.secrets[_k])
except Exception:  # no secrets file locally
    pass

def _drop_stale_code() -> None:
    """Streamlit Cloud pulls a new commit and re-runs this file, but keeps the `tradecalc` modules
    it already imported, so new app code would call old functions (a TypeError after a signature
    change). If any source or config file changed since they were imported, drop them so they
    re-import from disk, and clear caches holding objects built by the old code."""
    root = Path(__file__).resolve().parent
    files = sorted(p for ext in ("*.py", "*.yaml", "*.json") for p in root.rglob(ext)
                   if not {"tests", "data"} & set(p.relative_to(root).parts))
    sig = "|".join(f"{p.relative_to(root)}:{p.stat().st_mtime_ns}:{p.stat().st_size}" for p in files)
    loaded = sys.modules.get("tradecalc")
    if loaded is not None and getattr(loaded, "_code_sig", None) != sig:
        for name in [m for m in sys.modules if m == "tradecalc" or m.startswith("tradecalc.")]:
            del sys.modules[name]
        st.cache_resource.clear()
        st.cache_data.clear()
    import tradecalc

    tradecalc._code_sig = sig


_drop_stale_code()

# After _drop_stale_code, so the first run after a code update already gets the new stylesheet.
from tradecalc.ui import arcade  # noqa: E402
from tradecalc.ui import sprites as S  # noqa: E402

arcade.inject(st)                 # retro arcade look: pixel font, chunky panels, animations

from tradecalc.clock import league_today, league_tz  # noqa: E402
from tradecalc.session import load_state  # noqa: E402

# Hosted (shared) copy: injury corrections are read-only so one visitor can't change everyone's model.
HOSTED = bool(os.environ.get("TRADECALC_HOSTED")) or str(Path(__file__).resolve()).startswith("/mount/src")
REFRESH_COOLDOWN_S = 600
STATE_TTL_S = 3600   # league data (rosters, injuries, scores, box scores) is rebuilt at least hourly


def _et(ts: float, fmt: str) -> str:
    """Format a timestamp in league (Eastern) time, whatever the server's clock is."""
    from datetime import datetime as _dt

    return _dt.fromtimestamp(ts, league_tz()).strftime(fmt) + " ET"


# --- league (ESPN) and state (shared by every visitor of that league) ---------------------------

from tradecalc.config import load_config  # noqa: E402
from tradecalc.platforms import (Credentials, LeagueNotFound, LeagueRef, UnsupportedLeague,  # noqa: E402
                                 home_ref, parse_espn_league)

HOME = home_ref(load_config())


def _ref_from_url() -> LeagueRef:
    """The ESPN league in the link (?platform=espn&league=123), else the home league. Old links with only
    ?team= keep opening the home league. The app opens ESPN leagues only: a link to another site's league
    (or to the old demo league) opens the home league instead."""
    plat, lid = st.query_params.get("platform"), st.query_params.get("league")
    if plat and plat != "espn":
        st.warning("This app opens ESPN leagues only, so the default league is shown.")
        return HOME
    if plat and lid:
        try:
            r = parse_espn_league(lid)
            season = st.query_params.get("season")
            return LeagueRef(r.platform, r.league_id, int(season) if season and season.isdigit() else None)
        except ValueError:
            st.warning(f"This link's league ({plat} {lid}) isn't valid, so the default league is shown.")
    return HOME


REF = _ref_from_url()
IS_HOME = (REF.platform, REF.league_id) == (HOME.platform, HOME.league_id)
CREDS = st.session_state.get("creds", {}).get(REF.key) or Credentials()


def league_picker(expanded: bool = False) -> None:
    """Sidebar: open another ESPN league by ID or link."""
    with st.sidebar.expander("Open a league", expanded=expanded):
        text = st.text_input("ESPN league ID or link", key="pick_league",
                             placeholder="e.g. 1331882803, or paste the league's page link")
        with st.popover("Private ESPN league?"):
            st.markdown(
                "A private league needs two cookies from your ESPN login. In a browser where you're signed in "
                "to ESPN: open developer tools → **Application** (Chrome) or **Storage** (Firefox/Safari) → "
                "Cookies → `espn.com`, and copy `espn_s2` and `SWID`.\n\n"
                "They stay in this browser tab's session only: the app never saves them, and anyone with them "
                "can see your league, so don't share them.")
            new = Credentials(st.text_input("espn_s2", type="password", key="pick_s2"),
                              st.text_input("SWID", type="password", key="pick_swid"))
        if st.button("Open league", type="primary", width="stretch"):
            try:
                r = parse_espn_league(text)
            except ValueError as e:
                st.error(str(e))
                return
            if new.espn_cookies():
                st.session_state.setdefault("creds", {})[r.key] = new
            st.query_params.clear()
            if (r.platform, r.league_id) != (HOME.platform, HOME.league_id):
                st.query_params.update(r.query())
            st.rerun()
        if not IS_HOME and st.button("Back to the default league", width="stretch"):
            st.query_params.clear()
            st.rerun()


@st.cache_resource
def shared() -> dict:
    """Per league: manual-refresh counter and time of the last manual refresh."""
    return {"nonce": {}, "last_refresh": {}}


@st.cache_resource(show_spinner="Loading league, stats and injuries…", max_entries=6, ttl=STATE_TTL_S)
def get_state(league_key: str, today: str, nonce: int, creds_key: str, _ref: LeagueRef, _creds: Credentials):
    """Cached per (league, day, manual-refresh counter, login) and expired after STATE_TTL_S, so the next
    visit after an hour rebuilds it. A private league's state is keyed by a hash of the visitor's cookies,
    so it is only ever served back to someone holding them. load_state re-downloads whatever its own
    caches consider stale (league data after espn_cache_ttl_hours, current-season box scores after an hour)."""
    warnings = []
    s = load_state(force=False, today=None if today.startswith("auto:") else today, warn=warnings.append,
                   ref=_ref, creds=_creds)
    return s, warnings


def _creds_key(c: Credentials) -> str:
    """A hash of the visitor's login (never the login itself) to key cached private-league data."""
    import hashlib

    ck = c.espn_cookies()
    who = repr(sorted(ck.items())) if ck else ""
    return hashlib.sha256(who.encode()).hexdigest()[:16] if who else ""


SH = shared()
NONCE = SH["nonce"].get(REF.key, 0)
with st.sidebar:
    st.html(arcade.wordmark("Trade Calculator"))
    use_today = st.checkbox("Use today's date", value=True)
    pretend = None if use_today else st.date_input("Pretend today is", value=date(2026, 11, 15)).isoformat()
    if st.button("Refresh data", help="Pull new games, injuries, rosters and this week's scores "
                                      "(also happens automatically every hour)", width="stretch"):
        ago = time.time() - SH["last_refresh"].get(REF.key, 0.0)
        if ago < REFRESH_COOLDOWN_S:
            st.info(f"Data was refreshed {ago / 60:.0f} min ago; try again in "
                    f"{(REFRESH_COOLDOWN_S - ago) / 60:.0f} min.")
        else:
            with st.spinner("Refreshing league and NBA data…"):
                try:
                    load_state(force=True, ref=REF, creds=CREDS)
                except Exception as e:  # noqa: BLE001
                    st.error(f"Refresh failed: {e}")
            SH["last_refresh"][REF.key] = time.time()
            SH["nonce"][REF.key] = NONCE = NONCE + 1

try:
    state, warnings = get_state(REF.key, pretend or f"auto:{league_today().isoformat()}", NONCE, _creds_key(CREDS),
                                REF, CREDS)
except (LeagueNotFound, UnsupportedLeague) as e:
    st.error(str(e))
    league_picker(expanded=True)
    st.stop()
except Exception as e:  # noqa: BLE001 - an ESPN outage or a league the app can't read
    st.error(f"Couldn't load this league from ESPN: {e}. Try again in a minute, or open another league.")
    league_picker(expanded=True)
    st.stop()
if warnings:      # data-source fallbacks (e.g. stats.nba.com blocks cloud servers): worth knowing, not alarming
    with st.sidebar.expander(f"Data notes ({len(warnings)})"):
        for w in warnings:
            st.caption(w)

cfg = state.cfg
P = state.players
LEAGUE_KEY = REF.key + (f"-{_creds_key(CREDS)}" if _creds_key(CREDS) else "")
team_ids = sorted(state.rosters)
team_label = {t: f"{state.team_name(t)} ({t})" for t in team_ids}

try:
    qp_team = int(st.query_params.get("team", cfg["league"].get("my_team_id") or 0))
except ValueError:
    qp_team = 0
if st.session_state.get("my_team_league") != LEAGUE_KEY:        # a new league: forget the old team
    st.session_state.my_team_league = LEAGUE_KEY
    st.session_state.my_team = qp_team if qp_team in team_ids else None
_tc1, _tc2 = st.columns([2, 3])
ME = _tc1.selectbox("Your team", team_ids, key="my_team", format_func=lambda t: state.team_name(t),
                    index=None, placeholder="Pick your team",
                    help="Matchups, simulations and pickups are shown from this team's point of view. "
                         "The page link remembers your choice, so bookmark it.")
_tc2.caption("")
_tc2.caption("Pick your team — every tab switches to it. Bookmark the link to come back to it.")
with st.sidebar:
    meta = state.league.meta
    st.caption(f"League: {meta.name if meta else state.league.settings.get('name', '')} · "
               f"ESPN · {len(team_ids)} teams")
    st.caption(f"Model date: {state.today:%b %d, %Y}")
    if SH["last_refresh"].get(REF.key):
        st.caption(f"Last manual refresh: {_et(SH['last_refresh'][REF.key], '%b %d %H:%M')}")
league_picker()
if ME is None:
    st.info("Pick your team to see your matchup, your streak and your pickups.")
    st.stop()
if st.query_params.get("team") != str(ME):
    st.query_params["team"] = str(ME)
with st.sidebar:
    if st.session_state.get("me") != (LEAGUE_KEY, ME):  # clear results computed for another team or league
        st.session_state.me = (LEAGUE_KEY, ME)
        st.session_state.pop("sim", None)


def owner(p) -> str:
    return state.team_name(p.on_team_id) if p.on_team_id else "FA"


def a_now(p) -> float:
    return state.a_next(p, max(state.today, league_today()))


# --- scoreboard: today, the week, how far into it ---------------------------------------------
_notes = [f"Model date set to {state.today:%a, %b %d} (sidebar)"] if pretend else []
if not pretend and (state.real_today or state.today) < state.cal.first_day:
    _notes.append(f"Projections start from opening night ({state.cal.first_day:%a, %b %d}).")
st.html(arcade.scoreboard(arcade.today_cells(state), " · ".join(_notes), label="Today"))

# --- tabs --------------------------------------------------------------------------------

(tab_match, tab_heat, tab_league, tab_sim, tab_stream, tab_players, tab_inj, tab_track, tab_more) = st.tabs(
    ["Matchup", "Heat check", "League forecast", "Simulate", "Streaming", "Players", "Injuries", "Season tracker",
     "How it works"])
with tab_more:                     # the help and the model's homework, one tab instead of four
    tab_help, tab_test, tab_audit, tab_method = st.tabs(["Help & accuracy", "Forecast tests", "Model audit",
                                                         "Methodology"])

from tradecalc import help_text as H  # noqa: E402


def how_it_works(md: str):
    with st.expander("How this works"):
        st.markdown(md)


@st.cache_resource(show_spinner="Building projection engine (rates, minutes, rotations, defense)…", max_entries=4,
                   ttl=STATE_TTL_S)
def get_world(league_key: str, today: str | None, nonce: int):
    from tradecalc.session import context
    from tradecalc.sim.live import live_world

    if getattr(state, "world", None) is not None:   # built once with the league state
        return state.world
    _, conn = context()
    return live_world(conn, cfg, state)

# ---------------------------------------------------------------------------- Matchup
with tab_match:
    how_it_works(H.matchup(cfg))
    from tradecalc.trade.matchup import p_win, p_win_monte_carlo, season_outlook, week_dist

    cur = state.cal.week_of(state.today) or state.cal.weeks[0]
    remaining = state.cal.remaining_weeks(state.today)
    wk_num = st.selectbox("Week", [w.number for w in remaining], index=0,
                          format_func=lambda n: f"Week {n}: {state.cal.weeks[n - 1].start:%b %d} – "
                                                f"{state.cal.weeks[n - 1].end:%b %d}")
    wk = state.cal.weeks[wk_num - 1]
    opp = state.cal.opponents[ME].get(wk.number)
    d1, d2 = week_dist(state.rosters[ME], wk, state, state.today), week_dist(state.rosters[opp], wk, state, state.today)
    (b1, last1), (b2, _) = state.banked(ME, wk), state.banked(opp, wk)
    d1, d2 = type(d1)(d1.M + b1, d1.V, d1.lineup), type(d2)(d2.M + b2, d2.V, d2.lineup)
    left_from = max(wk.start, state.today)
    st.caption(f"Days remaining in this projection: {left_from:%a %b %d} – {wk.end:%a %b %d}"
               + (f" · already scored through {last1:%a %b %d}: you {b1:,.0f}, them {b2:,.0f}" if (b1 or b2) else ""))
    pn = p_win(d1.M, d1.V, d2.M, d2.V, cfg['model'].get('matchup_shrink', 1.0))
    from tradecalc import playbyplay
    from tradecalc.trade.standings import records as _records
    from tradecalc.ui import livecourt

    rec = _records(state)
    flag, tone = arcade.odds_banner(pn)
    names = (state.team_name(ME), state.team_name(opp))
    seeds = (arcade.team_seed(REF.key, ME), arcade.team_seed(REF.key, opp))
    # The week as a basketball game: the days played replay, then tonight's points arrive as they happen (the
    # fragment looks again every playbyplay.POLL_S seconds while games are on; nothing else on the page reruns).
    _court_key = f"{REF.key}:{wk.number}:{ME}:{opp}:{state.today.isoformat()}"
    _tonight = st.session_state.setdefault("tc_tonight", {})

    def _look():
        return playbyplay.look(REF, cfg, CREDS, state, wk, ME, opp, _tonight, pretend=bool(pretend))

    try:
        with st.spinner("Warming up the court…"):
            _first = {"court": _look()}
    except Exception as e:  # noqa: BLE001 - ESPN unavailable: the projection below still works
        _first = None
        st.caption(f"The court couldn't load this week's box scores ({e}).")
    if _first:
        @st.fragment(run_every=_first["court"].poll_s)
        def _live_court():
            last = st.session_state.setdefault("tc_court_last", {})
            try:
                court = _first.pop("court", None) or _look()
            except Exception:  # noqa: BLE001 - show the last look again; the next one tries again
                court = last.get(_court_key)
                if court is None:
                    return
            last.clear()
            last[_court_key] = court
            st.html(livecourt.card(court, key=_court_key, week=wk, names=names, seeds=seeds,
                                   tags=(" · ".join(x for x in ("1P", rec.get(ME, "")) if x), rec.get(opp, ""))),
                    unsafe_allow_javascript=True)

        _live_court()
    st.html(livecourt.projection(names, (d1.M, d2.M), (d1.V ** 0.5, d2.V ** 0.5), pn, banner=flag, tone=tone,
                                 tags=(" · ".join(x for x in ("You", rec.get(ME, "")) if x), rec.get(opp, "")),
                                 right=f"{(wk.end - left_from).days + 1} days to play" if left_from <= wk.end else ""))
    if st.toggle("Check with Monte Carlo (10,000 simulated weeks)"):
        st.caption(f"Monte Carlo: {p_win_monte_carlo(d1, d2, state, cfg['trade']['monte_carlo_sims']):.1%}")

    def lineup_df(d):
        from tradecalc.trade.lineup import next_drops

        rows = []
        gone, day = next_drops(d.lineup.ids, state)      # who loses his roster spot when an injured player is back
        points = (d.lineup.q_day * d.lineup.mu_day).sum(axis=1)
        for pid, g, pts in zip(d.lineup.ids, d.lineup.g, points):
            p = P[pid]
            notes = p.flags + ([f"no roster spot once the injured are back (about {day:%b %d}): worth the least from then on"]
                               if pid in gone and day <= wk.end else [])
            rows.append({"Player": p.name, "Team": p.pro_team, "Pos": "/".join(p.positions), "Role": p.role,
                         "MIN": p.minutes, "FPPG": p.mu,
                         "Games left": state.cal.team_games_in_week(p.pro_team, wk, from_day=state.today),
                         "Week games": state.cal.team_games_in_week(p.pro_team, wk), "Starts": round(float(g), 1),
                         "Exp. pts": pts, "Notes": "; ".join(notes)})
        return pd.DataFrame(rows).sort_values("Exp. pts", ascending=False)

    fmt = {"FPPG": "{:.1f}", "MIN": "{:.1f}", "Exp. pts": "{:.0f}", "Starts": "{:.1f}"}
    l, r = st.columns(2)
    l.subheader("Your lineup")
    l.dataframe(lineup_df(d1).style.format(fmt), hide_index=True, width="stretch")
    r.subheader("Opponent")
    r.dataframe(lineup_df(d2).style.format(fmt), hide_index=True, width="stretch")

    st.subheader("Rest of season")
    out = season_outlook(ME, state.rosters, state)
    st.metric("Expected wins over remaining weeks", f"{out['e_wins']:.1f} of {sum(1 for x in out['weeks'] if x['p'] is not None)}")
    sched = pd.DataFrame([{"Week": x["week"], "Opponent": state.team_name(x["opp"]) if x["opp"] else "-",
                           "You": x["M"], "Them": x.get("M_opp"), "Win %": x["p"]} for x in out["weeks"]])
    st.bar_chart(sched.set_index("Week")["Win %"], height=220)
    st.dataframe(sched.style.format({"You": "{:.0f}", "Them": "{:.0f}", "Win %": "{:.0%}"}),
                 hide_index=True, width="stretch")

# ---------------------------------------------------------------------------- Heat check
with tab_heat:
    from tradecalc import heatcheck
    from tradecalc.ui import court

    forms = heatcheck.team_forms(state)
    st.markdown("Every team is a player. Win three weeks in a row and yours is **on fire**; lose two straight and "
                "it plays **under a cloud**. Ranked like the league: wins, then points.")
    hl = heatcheck.headline(forms)
    _done = max((len(f.results) for f in forms), default=0)

    def _cell(f, detail):
        return f"{f.name} · {detail}" if f else "Nobody yet"

    st.html(arcade.scoreboard([
        ("Leader", _cell(hl["leader"], hl["leader"].record if hl["leader"] else "")),
        ("Hottest", _cell(hl["hottest"], hl["hottest"].streak if hl["hottest"] else "")),
        ("Coldest", _cell(hl["coldest"], hl["coldest"].streak if hl["coldest"] else "")),
        (f"High score wk {_done}" if _done else "High score",
         _cell(hl["high"], f"{hl['high'].last_pts:,.0f}" if hl["high"] else "")),
    ], label="Heat check"))
    st.html(court.legend())
    st.html(court.court(forms, {f.team_id: S.look(arcade.team_seed(REF.key, f.team_id)) for f in forms},
                        {f.team_id: arcade.team_kit(f.team_id, team_ids) for f in forms},
                        len(state.cal.weeks), me=ME))
    st.caption(f"Streaks count finished weeks ({_done} of {len(state.cal.weeks)} played). The strip under each "
               "name is the season: a bar up for a win, down for a loss; the blinking box is this week, still being "
               "played. This week's chances are the Matchup tab's, for every team. High score and Brick: last "
               "week's most and fewest points.")

# ---------------------------------------------------------------------------- League forecast
@st.cache_resource(show_spinner=False, max_entries=6, ttl=3600)
def league_forecast(league_key: str, today_key: str, nonce: int, method: str, n: int):
    from tradecalc.trade.standings import forecast

    if method == "detailed":
        world, coaches_now = get_world(league_key, today_key, nonce)
        return forecast(state, n=n, seed=None, method="detailed", world=world, coaches_now=coaches_now)
    return forecast(state, n=n, seed=None, method="quick")


with tab_league:
    import altair as alt

    from tradecalc.sim.params import PARAMS_PATH as _PP
    from tradecalc.trade.standings import last_place_line

    how_it_works(H.league_forecast(cfg))
    fkey = (pretend or league_today().isoformat(), NONCE)
    saved = SH.setdefault("forecast", {}).get(LEAGUE_KEY)  # this league's detailed forecast, shared for an hour
    have_detailed = bool(saved and saved[0] == fkey and time.time() - saved[1] < 3600)
    c1, c2 = st.columns([3, 2])
    if _PP.exists():
        if c2.button("Run detailed forecast (~30 s)" if not have_detailed else "Re-run detailed forecast",
                     help="Game-by-game engine, 2,000 seasons. The result is shared with everyone for an hour."):
            with st.spinner("Simulating every NBA game of the rest of the season, 2,000 times…"):
                world, coaches_now = get_world(LEAGUE_KEY, fkey[0], fkey[1])
                from tradecalc.trade.standings import forecast as _fc

                saved = SH["forecast"][LEAGUE_KEY] = (fkey, time.time(), _fc(
                    state, n=2000, seed=None, method="detailed", world=world, coaches_now=coaches_now))
            have_detailed = True
    if have_detailed:
        fc = saved[2]
        c1.success(f"Detailed game-by-game forecast · run {_et(saved[1], '%H:%M')}")
    else:
        fc = league_forecast(LEAGUE_KEY, fkey[0], fkey[1], "quick", 10000)
        c1.info("Quick forecast (season model). Press **Run detailed forecast** for the game-by-game engine.")

    champ, last = fc.iloc[0], fc.iloc[-1]
    b1, b2 = st.columns(2)
    b1.html(arcade.banner("Projected champion", champ["team"],
                          f"Wins the league in {champ['p_first']:.0%} of simulated seasons, averaging "
                          f"{champ['exp_wins']:.1f} wins.", icon="trophy", tone="hi", burst=True))
    _last = int(last["team_id"])
    b2.html(arcade.banner("Game over", last_place_line(fc),
                          f"Projected last with {last['exp_wins']:.1f} wins ({last['p_last']:.0%} chance of "
                          f"finishing dead last).", tone="bad",
                          player=(S.look(arcade.team_seed(REF.key, _last)), arcade.team_kit(_last, team_ids), "cry")))

    show = pd.DataFrame({
        "Team": [("► " if r.team_id == ME else "") + r.team for r in fc.itertuples()],
        "Record": fc["record"],
        "Projected wins": fc["exp_wins"],
        "Wins range (80%)": [f"{a:.0f}–{b:.0f}" for a, b in zip(fc.wins_p10, fc.wins_p90)],
        "Win league": fc["p_first"], "Top 3": fc["p_top3"], "Last place": fc["p_last"],
        "Avg finish": fc["avg_rank"],
    }, index=fc.index)
    show.index.name = "Rank"
    st.dataframe(show.style.format({"Projected wins": "{:.1f}", "Win league": "{:.0%}", "Top 3": "{:.0%}",
                                    "Last place": "{:.0%}", "Avg finish": "{:.1f}"}), width="stretch")
    st.caption(f"{fc.attrs['n']:,} simulated seasons · {fc.attrs['weeks_left']} weeks left · "
               f"{'game-by-game engine' if fc.attrs['method'] == 'detailed' else 'season model'} · "
               "no playoffs, so most wins takes the league (ties broken by total points). "
               "Finished weeks use real results; this week's points so far are included. Updates hourly.")

    st.markdown("**Where each team finishes** (share of simulated seasons)")
    rd = fc.attrs["rank_dist"]
    heat = pd.DataFrame([{"Team": state.team_name(t), "Finish": i + 1, "Share": v}
                         for t, dist in rd.items() for i, v in enumerate(dist)])
    order = list(fc["team"])
    st.altair_chart(
        alt.Chart(heat).mark_rect().encode(
            x=alt.X("Finish:O", title="Final rank"), y=alt.Y("Team:N", sort=order, title=None),
            color=alt.Color("Share:Q", scale=alt.Scale(range=arcade.SEQ_BLUE[arcade.theme_type(st)]),
                            legend=alt.Legend(format="%")),
            tooltip=["Team", "Finish", alt.Tooltip("Share:Q", format=".0%")]),
        width="stretch")

# ---------------------------------------------------------------------------- Simulate
with tab_sim:
    import altair as alt
    import numpy as np

    from tradecalc.sim.engine import run_matchup
    from tradecalc.sim.params import PARAMS_PATH

    from tradecalc.sim.params import load_params as _lp

    how_it_works(H.simulate(_lp() if PARAMS_PATH.exists() else None))
    st.markdown("Full projection engine: per-stat models, minutes from rotations and depth charts, "
                "teammate usage, opponent defense and pace, injuries, rest on back-to-backs, coach "
                "tendencies — simulated game by game, with daily lineups set from who is active.")
    if not PARAMS_PATH.exists():
        st.warning("Engine parameters not fitted yet. Run `tradecalc sim-fit` once, then reload.")
    else:
        rem = state.cal.remaining_weeks(state.today)
        weeks_left = [w.number for w in rem]

        def _opponent(team, week):
            o = state.cal.opponents.get(team, {}).get(week)
            return o if o is not None and o != team else next(x for x in team_ids if x != team)

        def _sync_b():  # Team A or week changed -> Team B becomes Team A's real opponent that week
            st.session_state.sim_b = _opponent(st.session_state.sim_a, st.session_state.sim_wk)

        if st.session_state.get("sim_wk") not in weeks_left:
            st.session_state.sim_wk = weeks_left[0]
        if st.session_state.get("sim_a") not in team_ids or st.session_state.get("sim_for") != ME:
            st.session_state.sim_a = ME          # follow "Your team" when it changes
            st.session_state.sim_for = ME
            _sync_b()
        if st.session_state.get("sim_b") not in team_ids or st.session_state.sim_b == st.session_state.sim_a:
            _sync_b()

        c1, c2, c3, c4 = st.columns([3, 3, 2, 2])
        ta = c1.selectbox("Team A", team_ids, format_func=team_label.get, key="sim_a", on_change=_sync_b,
                          help="Any team in the league. Team B switches to Team A's opponent that week.")
        wk_n = c3.selectbox("Week", weeks_left, key="sim_wk", on_change=_sync_b)
        tb = c2.selectbox("Team B", [x for x in team_ids if x != ta], format_func=team_label.get, key="sim_b",
                          help="Defaults to Team A's scheduled opponent; pick any other team for a what-if.")
        from tradecalc.sim import possession as _possession

        _opts = [500, 1000, 2000, 5000] if _possession.enabled() else [1000, 5000, 10000, 25000]
        n_sims = c4.select_slider("Simulations", _opts, value=_opts[2],
                                  help="Each simulation plays every game of the week possession by possession."
                                  if _possession.enabled() else None)
        if st.button("Run simulation", type="primary"):
            world, coaches_now = get_world(LEAGUE_KEY, pretend or league_today().isoformat(), NONCE)
            with st.spinner(f"Simulating {n_sims:,} weeks…"):
                res, sims = run_matchup(world, state, ta, tb, state.cal.weeks[wk_n - 1], n=n_sims, seed=None,
                                        coaches_now=coaches_now)
            st.session_state.sim = (ta, tb, wk_n, res, sims, world, state.today)
        sim_ = st.session_state.get("sim")
        if sim_ and (len(sim_) != 7 or sim_[6] != state.today or sim_[:3] != (ta, tb, wk_n)):
            st.info("The date, teams or week changed since the last run. Press **Run simulation** to update.")
            sim_ = None
        if sim_:
            ta_, tb_, wk_, res, sims, world, _ = sim_
            la, lb = state.team_name(ta_), state.team_name(tb_)
            A, B = res.totals[la], res.totals[lb]
            wkobj = state.cal.weeks[wk_ - 1]
            st.subheader(f"Week {wk_}: {la} vs {lb}")
            if res.days:
                st.caption(f"Simulated days: {res.days[0]:%a %b %d} – {res.days[-1]:%a %b %d} "
                           f"({len(res.days)} of {len(wkobj.days())})"
                           + (" · days before today use the actual points already scored: "
                              + ", ".join(f"{k} {v:,.0f}" for k, v in res.banked.items()) if any(res.banked.values()) else ""))
            else:
                st.caption("This week is over; totals are the actual points scored.")
            p_b = 1 - res.p_win - res.p_tie
            flag = f"{la} wins {res.p_win:.0%} of {len(A):,} sims" + (f" · {res.p_tie:.0%} ties" if res.p_tie >= 0.005 else "")
            tone = ("good" if (res.p_win > p_b) == (ta_ == ME) else "bad") if ME in (ta_, tb_) else "hi"
            st.html(arcade.versus(
                arcade.Fighter(la, arcade.team_seed(REF.key, ta_), A.mean(), "You" if ta_ == ME else "",
                               f"80%: {np.percentile(A, 10):,.0f}–{np.percentile(A, 90):,.0f}"),
                arcade.Fighter(lb, arcade.team_seed(REF.key, tb_), B.mean(), "You" if tb_ == ME else "",
                               f"80%: {np.percentile(B, 10):,.0f}–{np.percentile(B, 90):,.0f}"),
                res.p_win, head=f"Week {wk_} · average of {len(A):,} simulated weeks", banner=flag, tone=tone,
                meter_labels=(f"{res.p_win:.1%}", f"{p_b:.1%}")))
            k = min(len(A), 5000)
            dist = pd.DataFrame({"Points": np.concatenate([A[:k], B[:k]]), "Team": [la] * k + [lb] * k})
            # A light fill plus a full-colour stepped outline per team: the overlap stays readable and the
            # colours match the two sides of the card above.
            hist = alt.Chart(dist).encode(
                x=alt.X("Points:Q", bin=alt.Bin(maxbins=60)), y=alt.Y("count()", stack=None, title="Simulations"),
                color=alt.Color("Team:N", legend=alt.Legend(orient="top", symbolType="square", symbolOpacity=1),
                                scale=alt.Scale(domain=[la, lb], range=list(arcade.sides(st)))))
            st.altair_chart(hist.mark_area(opacity=0.2, interpolate="step")
                            + hist.mark_line(interpolate="step", strokeWidth=2), width="stretch")
            diff = pd.DataFrame({"Margin": (A - B)[:k]})
            st.caption(f"Margin ({la} − {lb}): mean {np.mean(A - B):+.0f}, 80% range "
                       f"{np.percentile(A - B, 10):+.0f} to {np.percentile(A - B, 90):+.0f}")
            st.altair_chart(alt.Chart(diff).mark_bar().encode(x=alt.X("Margin:Q", bin=alt.Bin(maxbins=60)),
                                                             y=alt.Y("count()", title="Simulations")).properties(height=160),
                            width="stretch")
            box = {}
            for (key, d), bm in sims.box_mean.items():
                box.setdefault(key, []).append(bm)
            cols = st.columns(2)
            for col, lab in zip(cols, (la, lb)):
                sub = res.players[res.players.fantasy_team == lab].sort_values("exp_fp_to_team", ascending=False)
                rows = []
                for r in sub.itertuples():
                    b_ = pd.DataFrame(box.get(r.key, [])).mean() if r.key in box else pd.Series(dtype=float)
                    rows.append({"Player": r.player, "NBA": r.nba_team, "G": r.games, "Active": r.p_active,
                                 "Starts": r.exp_starts, "MIN": b_.get("min", 0), "PTS": b_.get("pts", 0),
                                 "REB": b_.get("reb", 0), "AST": b_.get("ast", 0), "STL": b_.get("stl", 0),
                                 "BLK": b_.get("blk", 0), "TO": b_.get("tov", 0), "FP/G": r.fp_per_game,
                                 "FP to team": r.exp_fp_to_team})
                col.markdown(f"**{lab}**")
                col.dataframe(pd.DataFrame(rows).style.format(
                    {"Active": "{:.0%}", "Starts": "{:.1f}", "MIN": "{:.1f}", "PTS": "{:.1f}", "REB": "{:.1f}",
                     "AST": "{:.1f}", "STL": "{:.1f}", "BLK": "{:.1f}", "TO": "{:.1f}", "FP/G": "{:.1f}",
                     "FP to team": "{:.0f}"}), hide_index=True, width="stretch")
            st.caption("Per-game stat lines are averages over simulations in which the player is active. "
                       "'FP to team' counts only games he is started. 'G' = games left in the simulated days.")

            dep = getattr(world, "depth", None)
            if dep is not None and len(dep):
                from tradecalc.model.names import norm_name as _nn
                from tradecalc.teams import to_nba as _to_nba

                nba_teams = sorted({_to_nba(x) for x in res.players["nba_team"] if x})
                out_now = {_nn(p.name) for p in state.players.values() if p.injury_status in ("OUT", "OUT_FOR_SEASON", "INJURY_RESERVE")}
                srows = []
                for tm in nba_teams:
                    s5 = dep[(dep.team == tm) & (dep.depth == 1)]
                    row = {"Team": tm}
                    for pos in ("PG", "SG", "SF", "PF", "C"):
                        nm = s5.loc[s5.pos == pos, "name"]
                        nm = nm.iat[0] if len(nm) else ""
                        row[pos] = nm + (" (out)" if nm and _nn(nm) in out_now else "")
                    srows.append(row)
                with st.expander("Starting lineups used in this simulation (ESPN depth charts, as of today)"):
                    st.dataframe(pd.DataFrame(srows), hide_index=True, width="stretch")
                    st.caption("Listed starters get at least starter minutes; backups are capped by their depth slot. "
                               "Once games are played, real minutes take over. A starter who is out is replaced "
                               "by whoever the simulation gives his minutes to.")

            st.markdown("**Schedule this week**  ·  ● game left to play · ○ game already played · blank = no game")
            sim_days = set(res.days)
            grid = []
            for lab in (la, lb):
                for r in res.players[res.players.fantasy_team == lab].sort_values("exp_fp_to_team", ascending=False).itertuples():
                    row = {"Team": lab, "Player": r.player}
                    for d in wkobj.days():
                        plays = state.cal.team_plays(r.nba_team, d)
                        row[f"{d:%a %d}"] = ("●" if d in sim_days else "○") if plays else ""
                    row["Left"] = r.games
                    grid.append(row)
            st.dataframe(pd.DataFrame(grid), hide_index=True, width="stretch")

    # ---- one NBA game, possession by possession (RotoBot-style)
    st.divider()
    st.subheader("NBA game simulator")
    st.caption("Pick any NBA game: it is played 5,000 times, possession by possession: who is on the floor, "
               "who shoots and from where, who's guarding him, makes and misses, assists, rebounds, turnovers. "
               "Below: the win probability, the score range, and the most typical of the 5,000 games.")
    from tradecalc.teams import to_nba as _to_nba

    upcoming = sorted({(g["date"], _to_nba(g["away"]), _to_nba(g["home"])) for g in state.league.pro_games
                       if state.today <= g["date"] <= state.today + timedelta(days=13)})
    if not upcoming:
        st.info("No NBA games in the next two weeks.")
    else:
        pick = st.selectbox("Game", upcoming, format_func=lambda g: f"{g[0]:%a %b %d}: {g[1]} @ {g[2]}", key="gsim_game")
        if st.button("Simulate this game", key="gsim_run"):
            from tradecalc.sim import possession as _pos
            from tradecalc.sim.engine import live_avail
            from tradecalc.sim.possession.engine import game_detail

            world, coaches_now = get_world(LEAGUE_KEY, pretend or league_today().isoformat(), NONCE)
            model = world.possession or _pos.model_for(cfg["league"]["nba_season"], state.today.isoformat(),
                                                       lambda k: None)
            if model is None:
                st.warning("No play-by-play data available for the possession simulator yet.")
            else:
                for t in (pick[1], pick[2]):                    # injured stars still listed on the roster
                    world.rotation.setdefault(t, [])
                with st.spinner(f"Playing {_pos.sims():,} games…"):
                    gd = game_detail(world, pick[0], pick[2], pick[1], live_avail(world, state, coaches_now),
                                     model, n=_pos.sims())
                st.session_state.gsim = (pick, gd)
        gs = st.session_state.get("gsim")
        if gs and gs[0] == pick:
            gd = gs[1]
            h, a = gd.home, gd.away
            _w = get_world(LEAGUE_KEY, pretend or league_today().isoformat(), NONCE)[0]
            names = dict(zip(_w.players.index, _w.players["name"]))
            sh_, sa_ = gd.score[h], gd.score[a]
            g1, g2, g3 = st.columns(3)
            g1.metric(f"{h} win probability", f"{(sh_ > sa_).mean():.0%}")
            g2.metric("Projected score", f"{h} {np.median(sh_):.0f} – {np.median(sa_):.0f} {a}")
            g3.metric("Total points (80% range)", f"{np.median(sh_ + sa_):.0f}",
                      f"{np.quantile(sh_ + sa_, .1):.0f}–{np.quantile(sh_ + sa_, .9):.0f}", delta_color="off")
            i = gd.typical()
            st.markdown(f"**Most typical game** (simulation #{i + 1:,} of {gd.n:,}): "
                        f"**{a} {gd.score[a][i]:.0f} @ {h} {gd.score[h][i]:.0f}**")
            fmt_box = {"MIN": "{:.0f}", "PTS": "{:.0f}", "REB": "{:.0f}", "AST": "{:.0f}", "STL": "{:.0f}",
                       "BLK": "{:.0f}", "TOV": "{:.0f}", "3PM": "{:.0f}", "FP": "{:.0f}"}
            b1, b2 = st.columns(2)
            b1.markdown(f"**{a}**")
            b1.dataframe(gd.box(a, i, names).style.format(fmt_box), hide_index=True, width="stretch")
            b2.markdown(f"**{h}**")
            b2.dataframe(gd.box(h, i, names).style.format(fmt_box), hide_index=True, width="stretch")
            with st.expander("Every player over all simulations (averages and fantasy-point range)"):
                fmt_p = {"Plays": "{:.0%}", "MIN": "{:.1f}", "PTS": "{:.1f}", "REB": "{:.1f}", "AST": "{:.1f}",
                         "FP": "{:.1f}", "FP 10%": "{:.0f}", "FP 90%": "{:.0f}"}
                p1, p2 = st.columns(2)
                p1.dataframe(gd.players(a, names).style.format(fmt_p), hide_index=True, width="stretch")
                p2.dataframe(gd.players(h, names).style.format(fmt_p), hide_index=True, width="stretch")

# ---------------------------------------------------------------------------- Players
with tab_players:
    how_it_works(H.players(cfg))
    c1, c2, c3 = st.columns(3)
    own = c1.selectbox("Owner", ["All", "Free agents"] + team_ids,
                       format_func=lambda t: t if isinstance(t, str) else team_label[t])
    pos = c2.multiselect("Position", ["PG", "SG", "SF", "PF", "C"])
    q = c3.text_input("Search")
    rows = []
    for p in P.values():
        if own == "Free agents" and p.on_team_id:
            continue
        if isinstance(own, int) and p.on_team_id != own:
            continue
        if pos and not set(pos) & set(p.positions):
            continue
        if q and q.lower() not in p.name.lower():
            continue
        rows.append({"Player": p.name, "Team": p.pro_team, "Pos": "/".join(p.positions), "Owner": owner(p),
                     "Role": p.role, "MIN": p.minutes,
                     "FPPG": p.mu, "Prior": p.prior, "GP": p.n, "Avail.": a_now(p),
                     "Games left": p.games_remaining, "ROS value": p.ros_value, "Notes": "; ".join(p.flags)})
    df = pd.DataFrame(rows).sort_values("ROS value", ascending=False)
    st.dataframe(df.style.format({"FPPG": "{:.1f}", "Prior": "{:.1f}", "MIN": "{:.1f}", "Avail.": "{:.0%}",
                                  "ROS value": "{:,.0f}"}),
                 hide_index=True, width="stretch", height=600)
    rep = ", ".join(f"{k}: {v.name} ({v.mu:.1f})" for k, v in state.replacement.items())
    st.caption(f"Replacement level (best free agent): {rep}")

# ---------------------------------------------------------------------------- Injuries
with tab_inj:
    how_it_works(H.injuries(cfg))
    st.markdown("How the model treats each injured or recently-returned player. "
                "Research behind the assumptions: `docs/injury_research.md`.")
    only_rostered = st.checkbox("Rostered players only", value=True)
    base_day = max(state.today, league_today())
    rows = []
    for p in P.values():
        v = p.injury
        if not v or not (v.current or v.history) or (only_rostered and not p.on_team_id):
            continue
        rows.append({"Player": p.name, "Owner": owner(p), "FPPG": p.mu,
                     "Now": state.a_next(p, base_day),
                     "+30 days": state.a_next(p, base_day + timedelta(days=30)),
                     "+90 days": state.a_next(p, base_day + timedelta(days=90)),
                     "ROS value": p.ros_value, "Assumptions": "; ".join(p.flags)})
    if rows:
        df = pd.DataFrame(rows).sort_values("ROS value", ascending=False)
        st.dataframe(df.style.format({"FPPG": "{:.1f}", "Now": "{:.0%}", "+30 days": "{:.0%}",
                                      "+90 days": "{:.0%}", "ROS value": "{:,.0f}"}),
                     hide_index=True, width="stretch", height=420)
    st.caption("'Now / +30 / +90 days': chance he plays his team's next game on or after that date.")

    st.subheader("Injury corrections")
    ov_path = cfg.path(cfg["data"].get("injury_overrides_csv", "data/injury_overrides.csv"))
    hi_path = cfg.path(cfg["data"].get("injury_history_csv", "data/injury_history.csv"))
    ov = pd.read_csv(ov_path, dtype=str) if ov_path.exists() else pd.DataFrame(
        columns=["name", "status", "games_out", "return_date"])
    hi = pd.read_csv(hi_path, dtype=str) if hi_path.exists() else pd.DataFrame(columns=["name", "injury", "returned"])
    if HOSTED:
        st.caption("Corrections the league's model is using. They're read-only here because this copy is shared: "
                   "ask the commissioner to change them (they edit the files in the project and redeploy).")
        c1, c2 = st.columns(2)
        c1.markdown("**Current injury overrides**")
        c1.dataframe(ov, hide_index=True, width="stretch")
        c2.markdown("**Injury history**")
        c2.dataframe(hi, hide_index=True, width="stretch")
    else:
        st.caption("Saved to tradecalc/data/. Overrides change a current injury; history adds a past "
                   "injury the model should know about (blank 'returned' = start of this season).")
        from tradecalc.model.injury import load_profiles

        prof_keys = list(load_profiles().profiles)
        c1, c2 = st.columns(2)
        with c1:
            st.markdown("**Current injury overrides**")
            ov_new = st.data_editor(ov, num_rows="dynamic", width="stretch", key="ov",
                                    column_config={"status": st.column_config.SelectboxColumn(
                                        options=["ACTIVE", "DAY_TO_DAY", "OUT", "OUT_FOR_SEASON"])})
        with c2:
            st.markdown("**Injury history**")
            hi_new = st.data_editor(hi, num_rows="dynamic", width="stretch", key="hi",
                                    column_config={"injury": st.column_config.SelectboxColumn(options=prof_keys)})
        if st.button("Save corrections and recalculate"):
            ov_new.dropna(how="all").to_csv(ov_path, index=False)
            hi_new.dropna(how="all").to_csv(hi_path, index=False)
            for k in list(SH["nonce"]) + [REF.key]:          # injury corrections apply to every league
                SH["nonce"][k] = SH["nonce"].get(k, 0) + 1
            st.rerun()

# ---------------------------------------------------------------------------- Forecast tests
with tab_test:
    import altair as alt

    from tradecalc.sim.forecast_test import load_report

    rep = load_report()
    st.markdown("### Does the league forecast work? Tested on a real past season")
    if not rep:
        st.info("No test results yet. Run `tradecalc forecast-test` to create them.")
    else:
        st.markdown(f"""
Your league has no history yet, so the forecast was tested on **{rep['n_leagues']} mock 12-team leagues built from
the real {rep['test_season']} NBA season**. Each league was snake-drafted from ESPN's *preseason* projections,
with your league's scoring and lineups. The **actual** final standings come from what those exact rosters really
scored, using real box scores and each manager starting his best available players every day.

The forecast was then made at four points in the season (**preseason** and after weeks **6, 12 and 18**) using
**only information available on that date**, and compared with how each league actually finished. The engine was
fitted on {rep['fit_seasons'][0]} and {rep['fit_seasons'][1]}, so {rep['test_season']} is a fair, unseen test.
""")
        mb, ma = pd.DataFrame(rep["metrics_before"]), pd.DataFrame(rep["metrics_after"])
        st.markdown("#### The headline")
        c = st.columns(4)
        for col, (_, b_), (_, a_) in zip(c, mb.iterrows(), ma.iterrows()):
            col.metric(a_["checkpoint"].capitalize(), f"{a_['in_80pct_range']:.0%}",
                       f"{(a_['in_80pct_range'] - b_['in_80pct_range']) * 100:+.0f} pts vs before",
                       help="Share of teams whose actual wins landed inside the forecast's 80% range (target 80%).")
        st.caption("**Teams whose real win total landed inside the forecast's 80% range.** An honest forecast hits "
                   "about 80%. The first version (\"before\") was badly overconfident; the current one (\"after\") "
                   "adds season-long luck (injury spells, players having a good or bad year).")

        cov = pd.concat([mb.assign(Version="Before"), ma.assign(Version="After (current)")])
        order = list(ma["checkpoint"])
        base = alt.Chart(cov).encode(x=alt.X("checkpoint:N", sort=order, title=None))
        bars = base.mark_bar().encode(
            xOffset="Version:N", y=alt.Y("in_80pct_range:Q", title="Inside 80% range", axis=alt.Axis(format="%"),
                                         scale=alt.Scale(domain=[0, 1])),
            color=alt.Color("Version:N", scale=alt.Scale(domain=["Before", "After (current)"],
                                                         range=["#94a3b8", "#3b82f6"]), legend=alt.Legend(orient="top")),
            tooltip=["Version", "checkpoint", alt.Tooltip("in_80pct_range:Q", format=".0%")])
        rule = alt.Chart(pd.DataFrame({"y": [0.8]})).mark_rule(strokeDash=[6, 4], color="#16a34a").encode(y="y:Q")
        st.altair_chart((bars + rule).properties(height=260), width="stretch")

        st.markdown("#### Scorecard")
        pretty = pd.DataFrame({
            "When": ma["checkpoint"],
            "Order accuracy (rank corr.)": ma["rank_corr"], "Naive baseline": ma["rank_corr_naive"],
            "Avg miss in wins": ma["wins_MAE"], "Before": mb["wins_MAE"],
            "Inside 80% range": ma["in_80pct_range"], "Before ": mb["in_80pct_range"],
            "Champion odds error": ma["brier_champion"], "Coin flip": ma["brier_coinflip"],
            "Champion in predicted top 3": ma["champ_in_pred_top3"],
        })
        st.dataframe(pretty.style.format({
            "Order accuracy (rank corr.)": "{:.2f}", "Naive baseline": "{:.2f}", "Avg miss in wins": "{:.1f}",
            "Before": "{:.1f}", "Inside 80% range": "{:.0%}", "Before ": "{:.0%}", "Champion odds error": "{:.3f}",
            "Coin flip": "{:.3f}", "Champion in predicted top 3": "{:.0%}"}), hide_index=True, width="stretch")
        st.caption("Order accuracy: 1 = perfect order, 0 = no better than random. Naive baseline = add up each team's "
                   "preseason projections (plus wins so far, in-season). Champion odds error is a Brier score: lower "
                   "is better, and a 1-in-12 guess for every team scores the coin-flip value.")

        st.markdown("#### Projected vs actual wins")
        rows = pd.DataFrame(rep["rows_after"])
        rows_b = pd.DataFrame(rep["rows_before"])
        cp_labels = {0: "preseason", 6: "after week 6", 12: "after week 12", 18: "after week 18"}
        c1, c2 = st.columns([2, 2])
        cp = c1.select_slider("Forecast made", options=sorted(rows.checkpoint.unique()), value=0,
                              format_func=lambda v: cp_labels.get(v, v), key="ft_cp")
        ver = c2.radio("Version", ["After (current)", "Before"], horizontal=True, key="ft_ver")
        dv = (rows if ver.startswith("After") else rows_b)
        dv = dv[dv.checkpoint == cp].copy()
        dv["inside"] = (dv.actual_wins >= dv.p10) & (dv.actual_wins <= dv.p90)
        dv["Result"] = dv["inside"].map({True: "inside 80% range", False: "outside"})
        lim = [0, 24]
        pts = alt.Chart(dv).mark_circle(size=60, opacity=0.8).encode(
            x=alt.X("exp_wins:Q", title="Projected wins", scale=alt.Scale(domain=lim)),
            y=alt.Y("actual_wins:Q", title="Actual wins", scale=alt.Scale(domain=lim)),
            color=alt.Color("Result:N", scale=alt.Scale(domain=["inside 80% range", "outside"],
                                                        range=["#3b82f6", "#ef4444"]), legend=alt.Legend(orient="top")),
            tooltip=["league", "team", alt.Tooltip("exp_wins:Q", format=".1f"), "p10", "p90", "actual_wins"])
        bars_ = alt.Chart(dv).mark_rule(opacity=0.25).encode(x="exp_wins:Q", y="p10:Q", y2="p90:Q",
                                                             color=alt.Color("Result:N", legend=None))
        diag = alt.Chart(pd.DataFrame({"x": lim, "y": lim})).mark_line(strokeDash=[4, 4], color="#64748b").encode(x="x", y="y")
        st.altair_chart((bars_ + pts + diag).properties(height=380), width="stretch")
        st.caption(f"Each dot is one team in one mock league ({len(dv)} teams). Vertical lines are the forecast's 80% "
                   f"range; dots on the dashed line were predicted exactly. "
                   f"{dv.inside.mean():.0%} inside the range at this point.")

        st.markdown("#### Are the champion odds honest?")
        ch = rows.copy()
        ch["is_champ"] = (ch.actual_rank == 1).astype(float)
        ch["bucket"] = pd.cut(ch.p_first, [-0.001, 0.05, 0.15, 0.3, 0.5, 1.0],
                              labels=["0–5%", "5–15%", "15–30%", "30–50%", "50–100%"])
        cal = ch.groupby("bucket", observed=True).agg(teams=("is_champ", "size"), predicted=("p_first", "mean"),
                                                       actual=("is_champ", "mean")).reset_index()
        st.dataframe(cal.rename(columns={"bucket": "Forecast said 'wins the league'", "teams": "Teams",
                                         "predicted": "Average forecast", "actual": "Actually won"})
                     .style.format({"Average forecast": "{:.0%}", "Actually won": "{:.0%}"}),
                     hide_index=True, width="stretch")
        st.caption("All checkpoints together. Honest odds: teams given ~30% should win about 30% of the time. "
                   "Small groups bounce around, so read the trend rather than single rows.")

        st.markdown("#### Look inside one mock league")
        c1, c2 = st.columns(2)
        lg = c1.selectbox("League", sorted(rows.league.unique()), format_func=lambda i: f"Mock league {i + 1}", key="ft_lg")
        cp2 = c2.select_slider("Forecast made", options=sorted(rows.checkpoint.unique()), value=0,
                               format_func=lambda v: cp_labels.get(v, v), key="ft_cp2")
        one = rows[(rows.league == lg) & (rows.checkpoint == cp2)].sort_values("avg_rank").copy()
        one["Predicted rank"] = range(1, len(one) + 1)
        one["Inside range"] = np.where((one.actual_wins >= one.p10) & (one.actual_wins <= one.p90), "✓", "✗")
        tbl = pd.DataFrame({"Predicted rank": one["Predicted rank"], "Team": [f"Team {t + 1}" for t in one.team],
                            "Projected wins": one.exp_wins, "80% range": [f"{a:.0f}–{b:.0f}" for a, b in zip(one.p10, one.p90)],
                            "Win league": one.p_first, "Actual wins": one.actual_wins, "Actual rank": one.actual_rank,
                            "Inside range": one["Inside range"]})
        st.dataframe(tbl.style.format({"Projected wins": "{:.1f}", "Win league": "{:.0%}", "Actual wins": "{:.0f}"}),
                     hide_index=True, width="stretch")
        with st.expander("Rosters in this mock league"):
            ros = rep["leagues"][lg]
            st.dataframe(pd.DataFrame({f"Team {i + 1}": r for i, r in enumerate(ros)}), hide_index=True,
                         width="stretch")

        with st.expander("How the season-luck setting was tuned (on the season before)"):
            tu = pd.DataFrame([{"Season form setting": r["talent_sd"],
                                **{f"Inside 80% · {c}": v for c, v in zip(r["checkpoints"], r["coverage"])}}
                               for r in rep["tuning"]])
            st.dataframe(tu.style.format({c: "{:.0%}" for c in tu.columns if c.startswith("Inside")}),
                         hide_index=True, width="stretch")
            st.caption(f"Each setting was tried on mock leagues from {rep['fit_seasons'][1]}; the one closest to 80% "
                       f"overall ({rep.get('chosen_talent_sd')}) is used, then checked on {rep['test_season']} above.")

        st.markdown(f"""
#### What this shows
- **The ranges are honest now.** About 72–82% of teams finish inside the forecast's 80% range at every point in
  the season, up from 38–65% before the season-luck fix.
- **The order gets good fast.** By week 6 the forecast orders teams far better than adding up projections, and by
  week 18 it's very accurate (rank correlation ~0.9; the actual champion is in its top 3 in 9 of 10 leagues).
- **Preseason is mostly a coin flip, and the forecast says so.** With balanced drafts, October standings depend on
  injuries and breakouts nobody knows yet. Champion odds preseason are about as good as an even guess; treat
  early-season favorites as "slightly ahead", not "likely".

*Tested {rep['run_on']} · {rep['n_leagues']} leagues · {rep['n_sims']} simulated seasons per forecast · re-run with
`tradecalc forecast-test`. Limits: mock leagues, not your league; managers never trade or pick up free agents in the
test; lineups use a simple position rule.*
""")

# ---------------------------------------------------------------------------- Streaming
with tab_stream:
    how_it_works(H.streaming(cfg))
    from tradecalc import streaming_page

    streaming_page.render(st, state, ME, team_ids, team_label)

# ---------------------------------------------------------------------------- Season tracker
with tab_track:
    from tradecalc import tracking_page

    st.header("Season tracker: prediction vs actual")
    if IS_HOME:
        tracking_page.render(st, cfg["league"]["nba_season"], state, ME, REF.key)
    else:
        st.info("The season tracker freezes each week's prediction the morning before the week starts, then "
                "scores it against the result: an honest record of how the model did. It needs a place to keep "
                "those predictions all season, so for now it follows only "
                f"{load_config()['league'].get('name') or 'the default league'}. Following any league is planned "
                "(docs/production_plan.md).")

# ---------------------------------------------------------------------------- Model audit
DOCS = Path(__file__).resolve().parent.parent / "docs"


def _doc(name: str) -> str | None:
    try:
        return (DOCS / name).read_text()
    except FileNotFoundError:
        return None


with tab_audit:
    from tradecalc.audit import page as audit_page
    from tradecalc.audit.suite import AUDIT_PATH, BASELINE_PATH, BOX_PATH
    from tradecalc.audit.suite import load as load_audit

    st.header("Model audit")
    audit_page.render(st, load_audit(AUDIT_PATH), load_audit(BASELINE_PATH), _doc("model_audit.md"),
                      box=load_audit(BOX_PATH))

# ---------------------------------------------------------------------------- Methodology
with tab_method:
    md = _doc("methodology.md")
    if md:
        st.download_button("Download as Markdown", md, file_name="methodology.md")
        st.markdown(md)
    else:
        st.info("docs/methodology.md not found.")

# ---------------------------------------------------------------------------- Help & accuracy
with tab_help:
    from tradecalc.sim.live import load_validation

    st.markdown(H.help_overview(cfg))
    with st.expander("How injuries affect the model", expanded=False):
        st.markdown(H.injuries(cfg))
    st.markdown(H.help_accuracy(cfg, load_validation()))
    st.markdown(H.help_glossary())
