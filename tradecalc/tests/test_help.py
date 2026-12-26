from tradecalc import help_text as H
from tradecalc.config import load_config


def test_help_text_renders_with_and_without_validation():
    cfg = load_config()
    val = {"run_on": "2026-10-16", "n_player_games": 100,
           "points": {"baseline": {"MAE": 10.0, "RMSE": 13.0}, "engine": {"MAE": 9.7, "RMSE": 12.3},
                      "engine_rates_x_actual_min": {"MAE": 7.7}},
           "coverage": {"game_in80": 0.79, "game_in50": 0.5, "week_in80": 0.8, "week_in50": 0.51, "game_bias": 0.0},
           "matchups": {"n": 10, "brier": 0.2, "buckets": [{"range": "(0.4, 0.6]", "n": 10, "predicted": 0.5, "actual": 0.5}]}}
    for md in (H.matchup(cfg), H.simulate({"form_sd": 0.18}), H.simulate(None), H.players(cfg), H.injuries(cfg),
               H.help_overview(cfg), H.help_accuracy(cfg, val), H.help_accuracy(cfg, None), H.help_glossary(),
               H.streaming(cfg)):
        assert isinstance(md, str) and len(md) > 100
        assert "Trade builder" not in md and "Trade finder" not in md       # those tabs are gone
    assert "9.70" in H.help_accuracy(cfg, val) and "sim-validate" in H.help_accuracy(cfg, None)


def test_streaming_help_states_the_leagues_pickup_limit():
    def limit(**streaming):
        return H.streaming({"streaming": streaming}).split("**League limit.** ")[1].split("\n\n")[0]

    assert limit(moves_per_week=7.0, moves_scaled=True).startswith("Your league allows 7 pickups in a week with NBA games every day, and fewer")
    assert limit(moves_per_week=1, moves_scaled=False) == "Your league allows 1 pickup per matchup; you can plan for more."
    assert limit(moves_per_week=4, moves_unlimited=True).startswith("Your league has no weekly pickup limit")
    assert "allows 7 pickups in a week with NBA games every day" in H.streaming(load_config())      # the home league


def test_methodology_math_renders_in_streamlit():
    """Streamlit's markdown only treats $$ as a display block when the delimiters are on their own
    lines; `$$a = ...` spanning lines breaks the rest of the page (it did, from section 1.4 on)."""
    import re
    from pathlib import Path

    text = (Path(__file__).resolve().parents[2] / "docs" / "methodology.md").read_text()
    for line in text.splitlines():
        if "$$" in line:
            assert line.strip() == "$$", f"display math delimiter not on its own line: {line[:60]}"
    body = re.sub(r"\n\$\$\n.*?\n\$\$\n", "\n", text, flags=re.S)       # inline math must pair up per paragraph
    for para in body.split("\n\n"):
        assert para.replace("\\$", "").count("$") % 2 == 0, f"unbalanced $ in: {para[:80]}"
