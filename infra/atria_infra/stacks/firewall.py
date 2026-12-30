"""FirewallStack: AWS WAF in front of the API, in production only (NFR-SEC-08).

Development and staging hold synthetic data and run without it to limit cost
(user decision, 2026-09-26). The site needs nothing here: Amplify puts AWS's
managed rules in front of it. The API needs its own because the phone apps call
it directly.

Three of AWS's own rule sets, and a limit for each network address, which is
what holds back people who are not signed in: the limit for each person
(ADR 0046) only counts those who are.
"""

from __future__ import annotations

from typing import Any

from aws_cdk import Stack
from aws_cdk import aws_wafv2 as wafv2
from constructs import Construct

from atria_infra.config import Environment
from atria_infra.stacks.api import ApiStack

# What each rule set guards against, and the rules in it that only count here.
MANAGED_RULES: dict[str, tuple[str, ...]] = {
    # Addresses AWS knows to be hostile.
    "AWSManagedRulesAmazonIpReputationList": (),
    # Requests that only an attack makes.
    "AWSManagedRulesKnownBadInputsRuleSet": (),
    # The common attacks on web applications.
    "AWSManagedRulesCommonRuleSet": (
        # Refuses a body over 8 KB. The API takes 64 KB and checks it itself (ADR 0046).
        "SizeRestrictions_BODY",
        # A payment or text provider's report may come without naming its client.
        "NoUserAgent_HEADER",
    ),
}
FORWARDED = "x-forwarded-for"


def _seen(name: str) -> wafv2.CfnWebACL.VisibilityConfigProperty:
    return wafv2.CfnWebACL.VisibilityConfigProperty(
        cloud_watch_metrics_enabled=True, metric_name=name, sampled_requests_enabled=True
    )


class FirewallStack(Stack):
    def __init__(
        self, scope: Construct, construct_id: str, settings: Environment, api: ApiStack, **kwargs: Any
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)
        acl = wafv2.CfnWebACL

        rules = [
            acl.RuleProperty(
                name=name,
                priority=priority,
                override_action=acl.OverrideActionProperty(none={}),
                statement=acl.StatementProperty(
                    managed_rule_group_statement=acl.ManagedRuleGroupStatementProperty(
                        vendor_name="AWS",
                        name=name,
                        rule_action_overrides=[
                            acl.RuleActionOverrideProperty(
                                name=rule, action_to_use=acl.RuleActionProperty(count={})
                            )
                            for rule in only_count
                        ],
                    )
                ),
                visibility_config=_seen(name),
            )
            for priority, (name, only_count) in enumerate(MANAGED_RULES.items())
        ]

        # Everybody on the site reaches the API from Amplify's few addresses, so
        # those requests are counted by the address Amplify passes on. A phone
        # app comes from its own address, and passes none on.
        from_the_site = acl.RateBasedStatementProperty(
            limit=settings.requests_per_address,
            evaluation_window_sec=300,
            aggregate_key_type="FORWARDED_IP",
            forwarded_ip_config=acl.ForwardedIPConfigurationProperty(
                header_name=FORWARDED, fallback_behavior="NO_MATCH"
            ),
        )
        passes_one_on = acl.StatementProperty(
            size_constraint_statement=acl.SizeConstraintStatementProperty(
                field_to_match=acl.FieldToMatchProperty(single_header={"Name": FORWARDED}),
                comparison_operator="GT",
                size=0,
                text_transformations=[acl.TextTransformationProperty(priority=0, type="NONE")],
            )
        )
        direct = acl.RateBasedStatementProperty(
            limit=settings.requests_per_address,
            evaluation_window_sec=300,
            aggregate_key_type="IP",
            scope_down_statement=acl.StatementProperty(
                not_statement=acl.NotStatementProperty(statement=passes_one_on)
            ),
        )
        for name, statement in (("TooManyFromTheSite", from_the_site), ("TooManyDirect", direct)):
            rules.append(
                acl.RuleProperty(
                    name=name,
                    priority=len(rules),
                    action=acl.RuleActionProperty(block={}),
                    statement=acl.StatementProperty(rate_based_statement=statement),
                    visibility_config=_seen(name),
                )
            )

        self.web_acl = acl(
            self,
            "ApiFirewall",
            name=f"{settings.prefix}-api",
            description="In front of the Atria API",
            scope="REGIONAL",
            default_action=acl.DefaultActionProperty(allow={}),
            rules=rules,
            visibility_config=_seen(f"{settings.prefix}-api"),
        )
        wafv2.CfnWebACLAssociation(
            self,
            "InFrontOfTheApi",
            resource_arn=api.api.deployment_stage.stage_arn,
            web_acl_arn=self.web_acl.attr_arn,
        )
