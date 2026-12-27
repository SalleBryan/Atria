"""Codes that confirm a mobile number are texted only where that is switched on (ADR 0043)."""

from __future__ import annotations

import json
from dataclasses import replace

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Template

import app as application
from atria_infra import config

HANDLER = "atria.services.identity.handler.handler"


def identity(name: str = "api") -> tuple[dict[str, str], str]:
    """The identity service's variables, and what it may do."""
    stack = application.main().node.find_child(config.DEV.stack_name(name))
    assert isinstance(stack, cdk.Stack)
    template = Template.from_stack(stack)
    (found,) = [
        f["Properties"]
        for f in template.find_resources("AWS::Lambda::Function").values()
        if f["Properties"]["Handler"] == HANDLER
    ]
    role = found["Role"]["Fn::GetAtt"][0]
    policies = [
        p["Properties"]["PolicyDocument"]
        for p in template.find_resources("AWS::IAM::Policy").values()
        if {"Ref": role} in p["Properties"]["Roles"]
    ]
    return found["Environment"]["Variables"], json.dumps(policies)


def test_development_sends_no_code() -> None:
    assert config.DEV.phone_codes is False
    variables, policy = identity()
    assert "PHONE_CODES" not in variables
    assert "sns:Publish" not in policy


def test_switched_on_it_texts_phones_and_not_topics(monkeypatch: pytest.MonkeyPatch) -> None:
    on = replace(config.DEV, phone_codes=True, sms_provider="smspro")
    monkeypatch.setitem(config.ENVIRONMENTS, "dev", on)
    variables, policy = identity()
    assert variables["PHONE_CODES"] == "on"
    assert variables["SMSPRO_SECRET"] == "atria/dev/smspro"  # noqa: S105  its name
    assert '"Effect": "Deny"' in policy
    assert "sns:Publish" in policy
    assert ":secret:atria/dev/smspro-??????" in policy
