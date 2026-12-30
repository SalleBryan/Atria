"""NFR-MNT-05: each endpoint has an integration test.

The infrastructure's tests hold atria.core.audited against the routes the API
serves, so a new route has to be named there, and then has to be tested here.
"""

from __future__ import annotations

from atria.core import audited


def test_every_route_was_answered_through_its_handler(answered):
    untested = {*audited.ROUTES, *audited.UNRECORDED} - answered
    assert not untested, (
        "no test sends these through the service's handler and gets a good answer: "
        + ", ".join(" ".join(route) for route in sorted(untested))
    )
