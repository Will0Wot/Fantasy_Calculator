"""Open the live app in a headless browser so Streamlit Community Cloud sees a visit, and press the
wake-up button if the app went to sleep. Run every 4 hours by .github/workflows/keep-awake.yml.

A plain web request doesn't count as a visit: Streamlit only starts (and counts) an app when a browser
runs the page and opens its live connection, so this drives a real (headless) Chromium.

Exit code 0 once the app is up with the league loaded. Exit code 1, plus a screenshot (keep-awake.png),
when it doesn't come up within LOAD_TIMEOUT_S, so a red run means the live app is down."""
from __future__ import annotations

import os
import re
import sys
import time

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

URL = os.environ.get("APP_URL", "https://fun-fantasy-trades.streamlit.app/")
WAKE_BUTTON = re.compile(r"get this app back up", re.I)    # the sleep page's "Yes, get this app back up!"
APP_FRAME = re.compile(r"/~/\+/")                           # the app itself runs in an iframe at <app>/~/+/
LOAD_TIMEOUT_S = 8 * 60     # waking reinstalls packages and reloads the league: a few minutes
STAY_S = 15                 # stay a moment once it's up, like a real visit


def league_loaded(page) -> bool:
    """True once the app's tabs are on screen, which happens after the league has loaded."""
    frame = page.frame(url=APP_FRAME)
    if frame is None:
        return False
    try:
        return frame.locator('[data-testid="stTab"]').count() > 0
    except PlaywrightError:     # the frame reloaded while we looked
        return False


def press_wake_button(page) -> bool:
    try:
        button = page.get_by_role("button", name=WAKE_BUTTON)
        if button.count():
            button.first.click()
            return True
    except PlaywrightError:
        pass
    return False


def main() -> int:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.goto(URL, wait_until="domcontentloaded", timeout=120_000)
        start, woke = time.monotonic(), False
        while time.monotonic() - start < LOAD_TIMEOUT_S:
            if league_loaded(page):
                print(f"Up after {time.monotonic() - start:.0f}s{' (it was asleep; woke it)' if woke else ''}: {URL}")
                page.wait_for_timeout(STAY_S * 1000)
                browser.close()
                return 0
            if press_wake_button(page):
                print("The app was asleep: pressed the wake-up button.")
                woke = True
            page.wait_for_timeout(5_000)
        page.screenshot(path="keep-awake.png", full_page=True)
        browser.close()
    print(f"The app didn't come up within {LOAD_TIMEOUT_S // 60} minutes: {URL}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
