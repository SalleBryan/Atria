"""Hold a request's body to its shape, whoever let it through (NFR-SEC-05).

API Gateway checks the same shapes before a service runs. It skips a body sent
under another content type, and knows nothing of a request that never passed
through it, so the service checks again. The shapes are the specification's
(atria_spec.requests); this reads the few words of JSON Schema they use.
"""

from __future__ import annotations

from typing import Any

from atria_spec import requests as spec

from atria.core.errors import Invalid
from atria.http import requests

KINDS: dict[str, tuple[type, ...]] = {
    "string": (str,),
    "boolean": (bool,),
    "integer": (int,),
    "number": (int, float),
    "array": (list,),
    "object": (dict,),
    "null": (type(None),),
}
WORDS = {
    "string": "text",
    "boolean": "true or false",
    "integer": "a whole number",
    "number": "a number",
    "array": "a list",
    "object": "an object",
}


def hold(event: dict[str, Any]) -> None:
    """Refuse a body that is too large, missing, or not of the kind this route takes."""
    raw = event.get("body")
    if len(str(raw or "").encode()) > spec.MAX_BODY_BYTES:
        raise Invalid("the request is too large")
    route = (str(event.get("httpMethod", "")).upper(), str(event.get("resource", "")))
    name = spec.BODIES.get(route)
    if name is not None and (raw or route not in spec.BODY_OPTIONAL):
        check(requests.json_body(event), spec.SHAPES[name])


def check(value: object, shape: spec.Shape, where: str = "") -> None:
    allowed = shape["type"] if isinstance(shape["type"], list) else [shape["type"]]
    if not any(_is(value, kind) for kind in allowed):
        kinds = " or ".join(WORDS[kind] for kind in allowed if kind != "null")
        raise Invalid(f"{where or 'the body'} must be {kinds}", detail=_at(where))
    if isinstance(value, str) and len(value) > shape.get("maxLength", len(value)):
        raise Invalid(f"{where} is too long", detail=_at(where))
    if isinstance(value, list) and "items" in shape:
        for item in value:
            check(item, shape["items"], where)
    if isinstance(value, dict):
        missing = [name for name in shape.get("required", ()) if value.get(name) is None]
        if missing:
            raise Invalid(f"{missing[0]} is required", detail={"missing": missing})
        known = shape.get("properties", {})
        for name, held in value.items():
            inner = known.get(name) or shape.get("additionalProperties")
            if inner:
                check(held, inner, f"{where}.{name}" if where else name)


def _is(value: object, kind: str) -> bool:
    if isinstance(value, bool):
        return kind == "boolean"  # Python counts True as a number; JSON does not
    return isinstance(value, KINDS[kind])


def _at(where: str) -> dict[str, object]:
    return {"field": where} if where else {}
