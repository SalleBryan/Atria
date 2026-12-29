"""The development sandbox can read only its own table and one secret."""

from __future__ import annotations

import json
from dataclasses import replace

import aws_cdk as cdk
from atria_spec.payment_sandbox import (
    CHECK_MINUTES_ENV,
    CHECK_ROLE_ENV,
    CHECK_SCHEDULES_ENV,
    SECRET_ENV,
    TABLE_ENV,
)
from aws_cdk.assertions import Match, Template

import app as application
from atria_infra import config


def _api_template() -> Template:
    app = application.main()
    stack = app.node.find_child(config.DEV.stack_name("api"))
    assert isinstance(stack, cdk.Stack)
    return Template.from_stack(stack)


def test_sandbox_routes_and_permissions() -> None:
    template = _api_template()
    tables = template.find_resources("AWS::DynamoDB::Table")
    assert len(tables) == 1
    table_id = next(iter(tables))
    template.resource_count_is("AWS::SecretsManager::Secret", 0)
    for method in ("GET", "POST"):
        template.has_resource_properties(
            "AWS::ApiGateway::Method",
            {
                "AuthorizationType": "CUSTOM",
                "HttpMethod": method,
                "ResourceId": {"Ref": Match.string_like_regexp(".*adminpaymentsandboxid.*")},
            },
        )
    template.has_resource_properties(
        "AWS::ApiGateway::Method",
        {
            "AuthorizationType": "NONE",
            "HttpMethod": "POST",
            "ResourceId": {"Ref": Match.string_like_regexp(".*webhooksfapshi.*")},
        },
    )
    for method in ("GET", "POST"):
        template.has_resource_properties(
            "AWS::ApiGateway::Method",
            {
                "AuthorizationType": "CUSTOM",
                "HttpMethod": method,
                "ResourceId": {"Ref": Match.string_like_regexp(".*appointmentsidpayment.*")},
            },
        )
    variables = {
        SECRET_ENV: "atria/sandbox/fapshi",  # noqa: S105  Secrets Manager reference only
        TABLE_ENV: {"Ref": table_id},
        "MAIN_TABLE": Match.any_value(),
        "FAPSHI_HOST": "sandbox.fapshi.com",
        CHECK_MINUTES_ENV: "10,60,1440",
        CHECK_SCHEDULES_ENV: "atria-dev-payment-checks",
        CHECK_ROLE_ENV: Match.any_value(),
        "CALLS_TABLE": Match.any_value(),
        "CALLS_PER_MINUTE": Match.any_value(),
        "WRITES_PER_MINUTE": Match.any_value(),
    }
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "Handler": "atria.services.payment_sandbox.handler.handler",
            "Environment": {"Variables": Match.exact(variables)},
        },
    )
    policies = template.find_resources("AWS::IAM::Policy")
    sandbox_policy = next(
        policy for name, policy in policies.items() if "PaymentSandbox" in name and "CheckRole" not in name
    )
    grants = sandbox_policy["Properties"]["PolicyDocument"]["Statement"]
    data_grants = [grant for grant in grants if "dynamodb:" in json.dumps(grant["Action"])]
    assert len(data_grants) == 5
    # Its callers' requests are counted (NFR-SEC-05): added to, never read.
    [count_grant] = [g for g in data_grants if "CallsTable" in json.dumps(g["Resource"])]
    assert count_grant["Action"] == "dynamodb:UpdateItem"
    data_grants.remove(count_grant)
    # The unresolved payments and what was taken are each read through an index of their own.
    [index_grant] = [g for g in data_grants if "/index/" in json.dumps(g["Resource"])]
    assert index_grant["Action"] == "dynamodb:Query"
    data_grants.remove(index_grant)
    # Staff who open or ask for a payment are on the audit log: added to, never changed.
    [audit_grant] = [g for g in data_grants if "#AUDIT#" in json.dumps(g.get("Condition", {}))]
    assert audit_grant["Action"] == "dynamodb:PutItem"
    data_grant = next(g for g in data_grants if g["Resource"] == {"Fn::GetAtt": [table_id, "Arn"]})
    # Apart from that the main table is read only: an appointment and its fee band.
    main_grant = next(g for g in data_grants if g not in (data_grant, audit_grant))
    assert set(main_grant["Action"]) == {"dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query"}
    # The main table is encrypted with its own key, so reading it needs decrypt, nothing more.
    kms_grants = [g for g in grants if "kms:" in json.dumps(g["Action"])]
    assert kms_grants
    assert all("kms:Decrypt" in json.dumps(g["Action"]) for g in kms_grants)
    assert not any("kms:Encrypt" in json.dumps(g["Action"]) for g in kms_grants)
    secret_grant = next(grant for grant in grants if "secretsmanager:GetSecretValue" in grant["Action"])
    assert set(data_grant["Action"]) == {"dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"}
    assert data_grant["Resource"] == {"Fn::GetAtt": [table_id, "Arn"]}
    assert ":secret:atria/sandbox/fapshi-??????" in json.dumps(secret_grant["Resource"])
    assert "AWSCURRENT" in json.dumps(secret_grant["Condition"])
    template.has_output("FapshiWebhookUrl", {"Value": Match.any_value()})


def test_each_payment_arranges_its_own_check() -> None:
    """No clock asks about every payment: the scheduler may start this function, and only it."""
    template = _api_template()
    template.has_resource_properties("AWS::Scheduler::ScheduleGroup", {"Name": "atria-dev-payment-checks"})
    [table] = template.find_resources("AWS::DynamoDB::Table").values()
    indexes = {
        index["IndexName"]: [key["AttributeName"] for key in index["KeySchema"]]
        for index in table["Properties"]["GlobalSecondaryIndexes"]
    }
    assert indexes == {
        "UnresolvedIndex": ["unresolvedOf", "unresolvedAt"],
        "TakenIndex": ["takenOf", "takenAt"],
    }
    policies = template.find_resources("AWS::IAM::Policy")
    [role_policy] = [p for name, p in policies.items() if "CheckRole" in name]
    [grant] = role_policy["Properties"]["PolicyDocument"]["Statement"]
    assert grant["Action"] == "lambda:InvokeFunction"
    assert "FapshiSandbox" in json.dumps(grant["Resource"])
    for path in (
        "payments",
        "paymentsidcheck",
        "paymentsidclose",
        "paymentstaken",
        "appointmentsidpaymentcash",
        "appointmentsidpaymentcashundo",
    ):
        template.has_resource_properties(
            "AWS::ApiGateway::Method",
            {
                "AuthorizationType": "CUSTOM",
                "ResourceId": {"Ref": Match.string_like_regexp(f"^Api{path}[A-F0-9]+$")},
            },
        )


def test_each_environment_has_its_own_fapshi_host() -> None:
    assert config.DEV.fapshi_host == "sandbox.fapshi.com"
    assert replace(config.DEV, name="production").fapshi_host == "live.fapshi.com"


def test_only_development_can_enable_the_sandbox() -> None:
    assert config.DEV.payment_sandbox_enabled
    assert not replace(config.DEV, fapshi_sandbox=False).payment_sandbox_enabled
    assert not replace(config.DEV, name="production").payment_sandbox_enabled
