"""Staging and production: what the owner must say, and what differs from development.

Verifies NFR-MNT-04 (their own deployments), NFR-CMP-04 (the region is a
parameter), NFR-SEC-08 (the firewall is production's only) and ADR 0047. Every
account, address and domain below is made up.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from typing import Any

import aws_cdk as cdk
import pytest
from atria_spec.payment_sandbox import ENABLED_ENV
from atria_spec.secrets import credential_in, environment_findings
from aws_cdk.assertions import Template

import app as application
from atria_infra import config

OWNER = {
    "ATRIA_ACCOUNT_ID": "111122223333",
    "ATRIA_REGION": "eu-west-3",
    "ATRIA_ALERT_EMAILS": "one@example.com, two@example.com",
    "ATRIA_NOTICE_SENDER": "atria@example.com",
    "ATRIA_WEB_DOMAIN": "app.example.com",
}
BOTH = ("staging", "production")


class Built:
    """One environment, synthesised."""

    def __init__(self, name: str) -> None:
        self.settings = config.get(name)
        app = application.main(name)
        self.stacks = {
            child.stack_name.removeprefix(f"atria-{name}-"): child
            for child in app.node.children
            if isinstance(child, cdk.Stack)
        }
        self.templates = {name: Template.from_stack(stack) for name, stack in self.stacks.items()}

    def all(self, kind: str) -> list[dict[str, Any]]:
        return [dict(r) for t in self.templates.values() for r in t.find_resources(kind).values()]

    def text(self) -> str:
        return json.dumps([t.to_json() for t in self.templates.values()])


@pytest.fixture(scope="module")
def built() -> Iterator[dict[str, Built]]:
    before = {name: os.environ.get(name) for name in OWNER}
    os.environ.update(OWNER)
    try:
        yield {name: Built(name) for name in BOTH}
    finally:
        for name, value in before.items():
            if value is None:
                del os.environ[name]
            else:
                os.environ[name] = value


# ------------------------------------------------------------- the owner's values
@pytest.mark.parametrize("name", BOTH)
def test_nothing_is_synthesised_until_the_owner_has_set_it_up(name: str) -> None:
    with pytest.raises(config.SetupError) as refused:
        config.get(name, {})
    message = str(refused.value)
    # All of them at once, so nobody finds them out one deployment at a time.
    for value in config.OWNER_VALUES:
        assert (value.variable in message) is (value not in config.OPTIONAL[name])
    assert "nothing was changed" in message


@pytest.mark.parametrize(
    ("variable", "wrong"),
    [
        ("ATRIA_ACCOUNT_ID", "1234"),
        ("ATRIA_REGION", "Paris"),
        ("ATRIA_ALERT_EMAILS", "one@example.com, somebody"),
        ("ATRIA_NOTICE_SENDER", "example.com"),
        ("ATRIA_WEB_DOMAIN", "https://app.example.com"),
    ],
)
def test_a_misshapen_value_is_named_and_never_repeated(variable: str, wrong: str) -> None:
    """The repository is public, and so are the logs of its deployments."""
    with pytest.raises(config.SetupError) as refused:
        config.get("production", {**OWNER, variable: wrong})
    assert f"{variable} does not look right" in str(refused.value)
    assert f"{wrong} " not in str(refused.value)


@pytest.mark.parametrize("name", BOTH)
def test_the_development_account_is_refused(name: str) -> None:
    with pytest.raises(config.SetupError, match="development account"):
        config.get(name, {**OWNER, "ATRIA_ACCOUNT_ID": config.DEV_ACCOUNT})


def test_an_unknown_environment_is_refused_by_name() -> None:
    with pytest.raises(KeyError, match="dev, production, staging"):
        config.get("test")


def test_development_needs_nothing_from_the_owner() -> None:
    assert config.get("dev", {}) is config.DEV


def test_staging_can_start_without_a_domain() -> None:
    without = config.get("staging", {k: v for k, v in OWNER.items() if k != "ATRIA_WEB_DOMAIN"})
    assert without.app_url == ""
    assert without.oauth_callback_urls == ("atria://auth/callback",)


# ------------------------------------------------------ both, against development
def test_development_keeps_its_settings() -> None:
    dev = config.DEV
    assert (dev.region, dev.removal_protection, dev.api_firewall) == ("us-east-1", False, False)
    assert (dev.own_account, dev.accounts_email_from_sender, dev.web_domain) == (False, False, "")


@pytest.mark.parametrize("name", BOTH)
def test_every_stack_is_there_in_the_owners_account_and_region(built: dict[str, Built], name: str) -> None:
    stacks = built[name].stacks
    expected = {
        *("platform", "data", "identity", "api", "async", "web"),
        *("observability", "cost-guard", "deploy-access"),
    }
    assert set(stacks) == expected | ({"firewall"} if name == "production" else set())
    assert {(s.account, s.region) for s in stacks.values()} == {("111122223333", "eu-west-3")}


@pytest.mark.parametrize("name", BOTH)
def test_nothing_of_development_is_in_them(built: dict[str, Built], name: str) -> None:
    text = built[name].text()
    for own in (
        "atria-dev",
        "atria/dev",
        config.DEV_ACCOUNT,
        config.DEV.notice_sender,
        "us-east-1",
        "localhost",
    ):
        assert own not in text, own


@pytest.mark.parametrize("name", BOTH)
def test_records_keys_and_accounts_outlive_their_stack(built: dict[str, Built], name: str) -> None:
    found = built[name]
    assert all(stack.termination_protection for stack in found.stacks.values())
    tables = {t["Properties"]["TableName"]: t for t in found.all("AWS::DynamoDB::GlobalTable")}
    for table in ("main", "care-context"):
        kept = tables[f"atria-{name}-{table}"]
        assert kept["DeletionPolicy"] == "Retain"
        assert all(r["DeletionProtectionEnabled"] is True for r in kept["Properties"]["Replicas"])
    for every in tables.values():
        for replica in every["Properties"]["Replicas"]:
            assert replica["PointInTimeRecoverySpecification"]["PointInTimeRecoveryEnabled"] is True
    assert {k["DeletionPolicy"] for k in found.all("AWS::KMS::Key")} == {"Retain"}
    [pool] = found.all("AWS::Cognito::UserPool")
    assert pool["DeletionPolicy"] == "Retain"
    assert pool["Properties"]["DeletionProtection"] == "ACTIVE"


@pytest.mark.parametrize("name", BOTH)
def test_no_password_goes_round_the_sign_in(built: dict[str, Built], name: str) -> None:
    for client in built[name].all("AWS::Cognito::UserPoolClient"):
        flows = client["Properties"]["ExplicitAuthFlows"]
        assert not [flow for flow in flows if "PASSWORD" in flow], flows


@pytest.mark.parametrize("name", BOTH)
def test_no_made_up_payment_can_be_started(built: dict[str, Built], name: str) -> None:
    assert not built[name].settings.fapshi_payments_enabled
    text = built[name].text()
    assert "sandbox.fapshi.com" not in text
    assert "atria/sandbox/fapshi" not in text
    assert f'"{ENABLED_ENV}": "false"' in text


@pytest.mark.parametrize("name", BOTH)
def test_codes_and_invitations_come_from_the_verified_sender(built: dict[str, Built], name: str) -> None:
    """Cognito's own sender stops at 50 emails a day for the account."""
    [pool] = built[name].all("AWS::Cognito::UserPool")
    email = pool["Properties"]["EmailConfiguration"]
    assert email["EmailSendingAccount"] == "DEVELOPER"
    assert "atria@example.com" in email["From"]


@pytest.mark.parametrize("name", BOTH)
def test_the_budget_counts_the_whole_account(built: dict[str, Built], name: str) -> None:
    [budget] = built[name].all("AWS::Budgets::Budget")
    assert "CostFilters" not in budget["Properties"]["Budget"]
    thresholds = [
        n["Notification"]["Threshold"] for n in budget["Properties"]["NotificationsWithSubscribers"]
    ]
    assert sorted(thresholds) == [50, 80, 100, 100]
    told = {s["Properties"]["Endpoint"] for s in built[name].all("AWS::SNS::Subscription")}
    assert told == {"one@example.com", "two@example.com"}


@pytest.mark.parametrize("name", BOTH)
def test_only_its_own_github_environment_may_deploy_it(built: dict[str, Built], name: str) -> None:
    [role] = [
        r
        for r in built[name].all("AWS::IAM::Role")
        if r["Properties"].get("RoleName") == f"atria-{name}-github-deploy"
    ]
    condition = role["Properties"]["AssumeRolePolicyDocument"]["Statement"][0]["Condition"]
    subject = condition["StringEquals"]["token.actions.githubusercontent.com:sub"]
    assert subject == f"{config.DEV.github_subject}:environment:{name}"
    assert "StringLike" not in condition


@pytest.mark.parametrize("name", BOTH)
def test_the_site_answers_at_the_owners_address(built: dict[str, Built], name: str) -> None:
    [domain] = built[name].all("AWS::Amplify::Domain")
    assert domain["Properties"]["DomainName"] == "app.example.com"
    [patient] = [
        c["Properties"]
        for c in built[name].all("AWS::Cognito::UserPoolClient")
        if c["Properties"]["ClientName"].endswith("-patient")
    ]
    assert patient["CallbackURLs"] == ["https://app.example.com/auth/callback", "atria://auth/callback"]


@pytest.mark.parametrize("name", BOTH)
def test_no_secret_is_written_into_them(built: dict[str, Built], name: str) -> None:
    """BR-10, as tests/test_secrets.py holds development to it."""
    assert not credential_in(built[name].text())
    for function in built[name].all("AWS::Lambda::Function"):
        assert not environment_findings(function["Properties"].get("Environment", {}).get("Variables", {}))


# ---------------------------------------------------------- one against the other
def test_only_production_has_a_firewall(built: dict[str, Built]) -> None:
    assert not built["staging"].all("AWS::WAFv2::WebACL")
    production = built["production"]
    [acl] = production.all("AWS::WAFv2::WebACL")
    [link] = production.all("AWS::WAFv2::WebACLAssociation")
    assert acl["Properties"]["Scope"] == "REGIONAL"
    assert "/restapis/" in json.dumps(link["Properties"]["ResourceArn"])
    rules = {rule["Name"]: rule for rule in acl["Properties"]["Rules"]}
    limits = {
        name: rule["Statement"]["RateBasedStatement"]
        for name, rule in rules.items()
        if "RateBasedStatement" in rule["Statement"]
    }
    # The site's requests all arrive from Amplify, so they are told apart by the address it passes on.
    assert limits["TooManyFromTheSite"]["AggregateKeyType"] == "FORWARDED_IP"
    assert limits["TooManyDirect"]["AggregateKeyType"] == "IP"
    # A whole hospital is one address, and must fit under it.
    assert min(limit["Limit"] for limit in limits.values()) >= 6_000


def test_the_firewall_lets_through_what_the_api_checks_itself(built: dict[str, Built]) -> None:
    """The API takes a body up to 64 KB; the rule set would refuse one over 8 KB."""
    [acl] = built["production"].all("AWS::WAFv2::WebACL")
    [common] = [r for r in acl["Properties"]["Rules"] if r["Name"] == "AWSManagedRulesCommonRuleSet"]
    overrides = common["Statement"]["ManagedRuleGroupStatement"]["RuleActionOverrides"]
    assert {o["Name"]: o["ActionToUse"] for o in overrides} == {
        "SizeRestrictions_BODY": {"Count": {}},
        "NoUserAgent_HEADER": {"Count": {}},
    }


def test_production_keeps_its_logs_longer(built: dict[str, Built]) -> None:
    def kept(name: str) -> set[int]:
        # The two groups SNS writes delivery reports to hold phone numbers, and stay at a month.
        return {
            g["Properties"]["RetentionInDays"]
            for g in built[name].all("AWS::Logs::LogGroup")
            if "DirectPublishToPhoneNumber" not in json.dumps(g["Properties"]["LogGroupName"])
        }

    assert (kept("staging"), kept("production")) == ({30}, {365})
    assert built["production"].settings.trail_retention_days == 730


@pytest.mark.parametrize(("name", "data"), [("staging", "synthetic"), ("production", "sensitive-personal")])
def test_the_data_in_it_is_said_on_every_table(built: dict[str, Built], name: str, data: str) -> None:
    for table in built[name].all("AWS::DynamoDB::GlobalTable"):
        for replica in table["Properties"]["Replicas"]:
            tags = {tag["Key"]: tag["Value"] for tag in replica["Tags"]}
            assert (tags["DataClassification"], tags["Environment"]) == (data, name)
