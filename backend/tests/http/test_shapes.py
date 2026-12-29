"""NFR-SEC-05: a request is held to its shape, in the service as at the API."""

from __future__ import annotations

import json

import pytest
from atria_spec import requests as spec

from atria.core import audited
from atria.core.errors import Invalid
from atria.http import shapes


def sent(method: str, resource: str, body: object) -> dict:
    raw = body if isinstance(body, str) else json.dumps(body)
    return {"httpMethod": method, "resource": resource, "body": raw}


BOOKING = {"appointmentTypeId": "t", "clinicianProfileId": "c", "startAt": "2026-12-30T09:00:00Z"}


@pytest.mark.parametrize(
    "extra",
    [
        {},
        {"reason": None},
        {"intake": {"consent": True, "answers": {"a": "yes", "b": 3, "c": False, "d": None}}},
        {"somethingNew": {"the": "service decides"}},
    ],
)
def test_what_a_screen_sends_goes_through(extra):
    shapes.hold(sent("POST", "/appointments", BOOKING | extra))


@pytest.mark.parametrize(
    ("body", "said"),
    [
        ({**BOOKING, "reason": ["a", "list"]}, "reason must be text"),
        ({**BOOKING, "reason": "x" * 2_001}, "reason is too long"),
        ({**BOOKING, "intake": "yes"}, "intake must be an object"),
        ({**BOOKING, "intake": {"consent": "yes"}}, "intake.consent must be true or false"),
        ({**BOOKING, "intake": {"answers": {"a": {}}}}, "intake.answers.a must be"),
        ({k: v for k, v in BOOKING.items() if k != "startAt"}, "startAt is required"),
        ([BOOKING], "must be a JSON object"),
        ("{not json", "not valid JSON"),
    ],
)
def test_anything_else_is_refused_in_plain_words(body, said):
    with pytest.raises(Invalid, match=said.replace(".", r"\.")):
        shapes.hold(sent("POST", "/appointments", body))


def test_true_is_not_a_number():
    with pytest.raises(Invalid, match="quotaPerMonth must be a whole number"):
        shapes.hold(sent("PUT", "/admin/staff/{id}/priority-allowance", {"quotaPerMonth": True}))


def test_each_item_of_a_list_is_held_too():
    with pytest.raises(Invalid, match="roles must be text"):
        shapes.hold(sent("PATCH", "/admin/staff/{id}/roles", {"roles": ["CLINICIAN", 4]}))


def test_a_huge_body_is_refused_whatever_the_route():
    with pytest.raises(Invalid, match="too large"):
        shapes.hold(sent("POST", "/anything", "x" * (spec.MAX_BODY_BYTES + 1)))


def test_every_write_has_a_shape_or_takes_no_body():
    """A new write cannot be added without saying what it takes."""
    writes = {r for r in (*audited.ROUTES, *audited.UNRECORDED) if r[0] != "GET"}
    assert writes - set(spec.BODIES) - spec.NO_BODY == set()
    assert not set(spec.BODIES) & spec.NO_BODY
    assert set(spec.BODIES.values()) == set(spec.SHAPES)


def words(shape):
    """Every word of JSON Schema a shape uses, however deep."""
    for word, held in shape.items():
        yield word
        if word == "properties":
            for inner in held.values():
                yield from words(inner)
        elif isinstance(held, dict):
            yield from words(held)


def test_the_shapes_use_only_what_both_checks_read():
    used = {w for shape in spec.SHAPES.values() for w in words(shape)}
    assert used <= {"type", "maxLength", "items", "properties", "additionalProperties", "required"}


@pytest.mark.parametrize("route", sorted(spec.BODIES))
def test_a_missing_body_is_refused_only_where_one_is_needed(route):
    """An arrival, a queue place or a cancellation has nothing to add."""
    event = sent(*route, "")
    if route in spec.BODY_OPTIONAL:
        shapes.hold(event)
    else:
        with pytest.raises(Invalid, match="a JSON body is required"):
            shapes.hold(event)
