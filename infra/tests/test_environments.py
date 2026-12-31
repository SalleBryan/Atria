"""Staging and production: what the owner must say, and what differs from development.

Verifies NFR-MNT-04 (their own deployments), NFR-SEC-08 (the firewall is
production's only), ADR 0047, and ADR 0048 (all three in one account, without
one reaching another). Every address and domain below is made up.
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
    "ATRIA_ALERT_EMAILS": "one@example.com, two@example.com",
    "ATRIA_NOTICE_SENDER": "atria@example.com",
    "ATRIA_WEB_DOMAIN": "app.example.com",
}
BOTH = ("staging", "production")
ALL = ("dev", *BOTH)

# Names that are not called after their own kind.
OWN_NAMES = {"AlarmName", "DomainPrefix", "TableName", "UserPoolName", "AliasName", "GroupName"}
INSIDE_ANOTHER = {
    "AWS::Amplify::Branch",
    "AWS::Amplify::Domain",
    "AWS::ApiGateway::Model",
    "AWS::ApiGateway::RequestValidator",
    "AWS::ApiGateway::Stage",
    "AWS::IAM::Policy",
}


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
        yield {name: Built(name) for name in ALL}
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
    assert (dev.accounts_email_from_sender, dev.web_domain) == (False, "")


@pytest.mark.parametrize("name", BOTH)
def test_every_stack_is_there_beside_developments(built: dict[str, Built], name: str) -> None:
    stacks = built[name].stacks
    expected = {
        *("platform", "data", "identity", "api", "async", "web"),
        *("observability", "cost-guard", "deploy-access"),
    }
    assert set(stacks) == expected | ({"firewall"} if name == "production" else set())
    assert {(s.account, s.region) for s in stacks.values()} == {(config.DEV_ACCOUNT, "us-east-1")}


@pytest.mark.parametrize("name", BOTH)
def test_nothing_of_development_is_in_them(built: dict[str, Built], name: str) -> None:
    text = built[name].text()
    for own in (
        "atria-dev",
        "atria/dev",
        config.DEV.notice_sender,
        config.DEV.bootstrap_qualifier,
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
def test_the_budget_counts_this_environment_alone(built: dict[str, Built], name: str) -> None:
    [budget] = built[name].all("AWS::Budgets::Budget")
    assert budget["Properties"]["Budget"]["CostFilters"] == {"TagKeyValue": [f"user:Environment${name}"]}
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


# --------------------------------------------------------- three in one account
def test_no_two_environments_make_a_thing_of_the_same_name(built: dict[str, Built]) -> None:
    """The second to be deployed would fail, or take over what the first made."""

    def named(name: str) -> set[tuple[str, str]]:
        found = set()
        for template in built[name].templates.values():
            for resource in template.to_json()["Resources"].values():
                kind = resource["Type"]
                for key, value in resource.get("Properties", {}).items():
                    own = key == "Name" or key == f"{kind.rsplit('::', 1)[1]}Name" or key in OWN_NAMES
                    # A branch, a stage or a model belongs to something with a name of its own.
                    if own and isinstance(value, str) and kind not in INSIDE_ANOTHER:
                        found.add((kind, value))
        return found

    names = {name: named(name) for name in ALL}
    assert all(len(found) > 30 for found in names.values())
    for one, other in (("dev", "staging"), ("dev", "production"), ("staging", "production")):
        assert not names[one] & names[other]


def test_what_an_account_holds_once_is_made_by_one_and_kept(built: dict[str, Built]) -> None:
    def github(name: str) -> list[dict[str, Any]]:
        return built[name].all("Custom::AWSCDKOpenIdConnectProvider")

    def sms_logs(name: str) -> list[dict[str, Any]]:
        return [
            g
            for g in built[name].all("AWS::Logs::LogGroup")
            if "DirectPublishToPhoneNumber" in json.dumps(g["Properties"]["LogGroupName"])
        ]

    for name in BOTH:
        assert not github(name)
        assert not sms_logs(name)
        assert "setSMSAttributes" not in built[name].text()
    kept = [*github("dev"), *sms_logs("dev")]
    assert len(kept) == 3
    # Removing development must not stop production's releases or its reports.
    assert {resource["DeletionPolicy"] for resource in kept} == {"Retain"}
    [role] = [r for r in built["dev"].all("AWS::IAM::Role") if "SMS delivery" in str(r["Properties"])]
    assert role["DeletionPolicy"] == "Retain"
    [allowed] = [p for p in built["dev"].all("AWS::IAM::Policy") if "logs:PutMetricFilter" in str(p)]
    assert allowed["DeletionPolicy"] == "Retain"


def test_no_more_read_the_accounts_texts_than_aws_allows(built: dict[str, Built]) -> None:
    readers = {name: len(built[name].all("AWS::Logs::SubscriptionFilter")) for name in ALL}
    assert readers == {"dev": 2, "staging": 0, "production": 2}  # two logs each, and two readers of a log


def test_a_release_of_one_cannot_deploy_another(built: dict[str, Built]) -> None:
    """One account, so the roles `cdk bootstrap` made are what keeps them apart."""
    account = config.DEV_ACCOUNT
    assumed, qualifiers = {}, {}
    for name in ALL:
        statements = [
            s
            for p in built[name].all("AWS::IAM::Policy")
            for s in p["Properties"]["PolicyDocument"]["Statement"]
            if "github" in p["Properties"]["PolicyName"].lower()
            or "DeployRole" in p["Properties"]["PolicyName"]
        ]
        [assumed[name]] = [s["Resource"] for s in statements if s["Action"] == "sts:AssumeRole"]
        qualifiers[name] = built[name].settings.bootstrap_qualifier
        assert assumed[name] == f"arn:aws:iam::{account}:role/cdk-{qualifiers[name]}-*-{account}-us-east-1"
        # Nor publish another's site, or read another's accounts.
        [site] = [s["Resource"] for s in statements if "amplify:StartDeployment" in s["Action"]]
        assert "apps/*" not in json.dumps(site)
        [pool] = [s["Resource"] for s in statements if "cognito-idp:DescribeUserPool" in s["Action"]]
        assert "userpool/*" not in json.dumps(pool)
        # And the stacks are deployed with the roles this one may assume.
        for stack in built[name].stacks.values():
            assert isinstance(stack.synthesizer, cdk.DefaultStackSynthesizer)
            assert f"cdk-{qualifiers[name]}-deploy-role" in stack.synthesizer.deploy_role_arn
    assert len(set(assumed.values())) == 3
    assert all(len(qualifier) <= 10 for qualifier in qualifiers.values())


def test_staging_does_not_pay_for_a_third_record_of_the_account(built: dict[str, Built]) -> None:
    assert [len(built[name].all("AWS::CloudTrail::Trail")) for name in ALL] == [1, 0, 1]


def test_one_alarm_for_what_the_accounts_texts_cost(built: dict[str, Built]) -> None:
    def threshold(name: str) -> list[float]:
        return [
            a["Properties"]["Threshold"]
            for a in built[name].all("AWS::CloudWatch::Alarm")
            if a["Properties"].get("MetricName") == "SMSMonthToDateSpentUSD"
        ]

    assert (threshold("dev"), threshold("staging"), threshold("production")) == ([5], [], [50])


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
