"""API Gateway refuses a body of the wrong shape before any function runs (NFR-SEC-05).

The shapes are the specification's (atria_spec.requests), and the service holds
a request to the same ones again (backend atria.http.shapes).

Called once, after every route is declared, so a route cannot be added without
its shape: infra/tests/test_stacks.py asks each write for one, or for a line in
NO_BODY.
"""

from __future__ import annotations

import hashlib
import json

from atria_spec import requests as spec
from aws_cdk import aws_apigateway as apigateway
from constructs import Construct


def check_bodies(scope: Construct, api: apigateway.RestApi) -> None:
    validator = apigateway.CfnRequestValidator(
        scope, "BodyShape", rest_api_id=api.rest_api_id, name="body-shape", validate_request_body=True
    )
    models: dict[str, apigateway.CfnModel] = {}
    for method in api.methods:
        route = (method.http_method, method.resource.path)
        name = spec.BODIES.get(route)
        if name is None or route in spec.BODY_OPTIONAL:
            continue
        if name not in models:
            models[name] = apigateway.CfnModel(
                scope,
                f"Shape{name}",
                rest_api_id=api.rest_api_id,
                name=name,
                content_type="application/json",
                schema={
                    "$schema": "http://json-schema.org/draft-04/schema#",
                    "title": name,
                    **spec.SHAPES[name],
                },
            )
        resource = method.node.default_child
        if not isinstance(resource, apigateway.CfnMethod):  # pragma: no cover
            raise TypeError("a method is one CloudFormation resource")
        resource.request_models = {"application/json": models[name].ref}
        resource.request_validator_id = validator.ref
    # A deployment is a snapshot, taken anew only when what names it changes.
    if api.latest_deployment is not None:
        checked = sorted(str(item) for item in spec.BODIES.items() if item[0] not in spec.BODY_OPTIONAL)
        said = json.dumps([spec.SHAPES, checked], sort_keys=True)
        api.latest_deployment.add_to_logical_id({"shapes": hashlib.sha256(said.encode()).hexdigest()})

    # In the words of every other refusal. What is wrong is for whoever writes
    # the client, never for a person: no Atria screen sends such a body.
    api.add_gateway_response(
        "WrongShape",
        type=apigateway.ResponseType.BAD_REQUEST_BODY,
        status_code="400",
        response_headers={"Cache-Control": "'no-store'"},
        templates={
            "application/json": '{"code":"invalid_request","message":"That could not be read. '
            'Check what you entered, then try again.","requestId":"$context.requestId"}'
        },
    )
    api.add_gateway_response(
        "TooMany",
        type=apigateway.ResponseType.THROTTLED,
        status_code="429",
        response_headers={"Cache-Control": "'no-store'", "Retry-After": "'5'"},
        templates={
            "application/json": '{"code":"too_many_requests","message":"Atria is very busy. Wait a few '
            'seconds, then try again.","detail":{"retryAfterSeconds":5},"requestId":"$context.requestId"}'
        },
    )
