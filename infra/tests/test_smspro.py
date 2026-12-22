"""SMSPRO is off until a deployment chooses it, and then holds one secret (ADR 0024)."""

from __future__ import annotations

import json
from dataclasses import replace

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template

import app as application
from atria_infra import config


def template(name: str) -> Template:
    stack = application.main().node.find_child(config.DEV.stack_name(name))
    assert isinstance(stack, cdk.Stack)
    return Template.from_stack(stack)


def test_development_texts_through_sns_and_holds_no_gateway_secret() -> None:
    assert config.DEV.sms_provider == "sns"
    sender = template("async")
    sender.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "Handler": "atria.services.notify.sender.handler",
            "Environment": {"Variables": {"SMS_PROVIDER": "sns", "SMSPRO_SECRET": Match.absent()}},
        },
    )
    assert "smspro_reports" not in json.dumps(template("api").to_json())


def test_choosing_smspro_gives_the_sender_its_secret_and_opens_the_report_route(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setitem(config.ENVIRONMENTS, "dev", replace(config.DEV, sms_provider="smspro"))
    built = application.main()
    stacks = {n: built.node.find_child(config.DEV.stack_name(n)) for n in ("async", "api")}
    for name, handler in (("async", "sender"), ("api", "smspro_reports")):
        stack = stacks[name]
        assert isinstance(stack, cdk.Stack)
        found = Template.from_stack(stack)
        found.has_resource_properties(
            "AWS::Lambda::Function",
            {
                "Handler": f"atria.services.notify.{handler}.handler",
                "Environment": {"Variables": {"SMSPRO_SECRET": "atria/dev/smspro"}},
            },
        )
        assert ":secret:atria/dev/smspro-??????" in json.dumps(found.find_resources("AWS::IAM::Policy"))
        if name == "api":
            found.has_resource_properties(
                "AWS::ApiGateway::Method",
                {
                    "HttpMethod": "POST",
                    "AuthorizationType": "NONE",
                    "ResourceId": {"Ref": Match.string_like_regexp(".*webhookssmspro.*")},
                },
            )
            found.has_output("SmsproWebhookUrl", {"Value": Match.any_value()})
