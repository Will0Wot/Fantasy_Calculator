"""The whole app on the home ESPN league (public, no login), as a first-time visitor would use it.

Slow and needs the network (ESPN and NBA data), so it only runs with TRADECALC_APP_SMOKE=1: in CI on
pull requests and main, or locally before a release."""
import os
from pathlib import Path

import pytest

APP = str(Path(__file__).resolve().parents[1] / "app.py")
pytestmark = pytest.mark.skipif(not os.environ.get("TRADECALC_APP_SMOKE"), reason="set TRADECALC_APP_SMOKE=1")


def test_home_league_first_visit_then_every_tab():
    from streamlit.testing.v1 import AppTest

    at = AppTest.from_file(APP, default_timeout=1200)
    at.run()
    assert not at.exception, [e.value for e in at.exception]
    assert len(at.tabs) >= 13
    assert any("ESPN" in c.value for c in at.sidebar.caption)
    assert not any("Sleeper" in str(e.value) or "Yahoo" in str(e.value) for e in at.sidebar.selectbox)
    at.selectbox(key="my_team").select(2).run()                         # another member picks their team
    assert not at.exception, [e.value for e in at.exception]
    assert dict(at.query_params) == {"team": "2"}


def test_a_bad_league_link_explains_itself():
    from streamlit.testing.v1 import AppTest

    at = AppTest.from_file(APP, default_timeout=600)
    at.query_params.update({"platform": "espn", "league": "not-a-number"})
    at.run()
    assert not at.exception
    assert any("isn't valid" in w.value for w in at.warning)


@pytest.mark.parametrize("q", [{"platform": "demo", "league": "demo"},
                               {"platform": "sleeper", "league": "1180313591236747264"},
                               {"platform": "yahoo", "league": "12345"}])
def test_other_sites_open_the_default_league(q):
    """The app is ESPN-only: old links to the demo, Sleeper or Yahoo leagues open the home league."""
    from streamlit.testing.v1 import AppTest

    at = AppTest.from_file(APP, default_timeout=600)
    at.query_params.update(q)
    at.run()
    assert not at.exception, [e.value for e in at.exception]
    assert any("ESPN leagues only" in w.value for w in at.warning)
    assert len(at.tabs) >= 13
