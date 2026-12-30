"""CostGuardStack: budgets and anomaly detection.

This is in the first infrastructure commit on purpose. Development is synthetic
data and a handful of requests, so any real spend means a mistake, and the
cheapest time to find that out is immediately (ADR 0014).
"""

from __future__ import annotations

from typing import Any

from aws_cdk import Stack
from aws_cdk import aws_budgets as budgets
from aws_cdk import aws_iam as iam
from aws_cdk import aws_sns as sns
from aws_cdk import aws_sns_subscriptions as subscriptions
from constructs import Construct

from atria_infra.config import Environment

# Warn early, warn again, then warn on the forecast.
THRESHOLDS = (50, 80, 100)


class CostGuardStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, settings: Environment, **kwargs: Any) -> None:
        super().__init__(scope, construct_id, **kwargs)
        self.settings = settings

        self.alerts = sns.Topic(
            self,
            "CostAlerts",
            topic_name=f"{settings.prefix}-cost-alerts",
            display_name="Atria cost alerts",
            enforce_ssl=True,
        )
        # enforce_ssl gives the topic a policy of its own, which replaces the
        # default one, so AWS Budgets has to be let in by name.
        self.alerts.add_to_resource_policy(
            iam.PolicyStatement(
                actions=["sns:Publish"],
                principals=[iam.ServicePrincipal("budgets.amazonaws.com")],
                resources=[self.alerts.topic_arn],
                conditions={"StringEquals": {"aws:SourceAccount": self.account}},
            )
        )
        for address in settings.budget_alert_emails:
            self.alerts.add_subscription(subscriptions.EmailSubscription(address))

        subscribers = [
            budgets.CfnBudget.SubscriberProperty(address=self.alerts.topic_arn, subscription_type="SNS")
        ]
        notifications = [
            budgets.CfnBudget.NotificationWithSubscribersProperty(
                notification=budgets.CfnBudget.NotificationProperty(
                    comparison_operator="GREATER_THAN",
                    notification_type="ACTUAL",
                    threshold=threshold,
                    threshold_type="PERCENTAGE",
                ),
                subscribers=subscribers,
            )
            for threshold in THRESHOLDS
        ]
        notifications.append(
            budgets.CfnBudget.NotificationWithSubscribersProperty(
                notification=budgets.CfnBudget.NotificationProperty(
                    comparison_operator="GREATER_THAN",
                    notification_type="FORECASTED",
                    threshold=100,
                    threshold_type="PERCENTAGE",
                ),
                subscribers=subscribers,
            )
        )

        self.budget = budgets.CfnBudget(
            self,
            "MonthlyBudget",
            budget=budgets.CfnBudget.BudgetDataProperty(
                budget_name=f"{settings.prefix}-monthly",
                budget_type="COST",
                time_unit="MONTHLY",
                budget_limit=budgets.CfnBudget.SpendProperty(amount=settings.monthly_budget_usd, unit="USD"),
                # Credits and refunds are left out: counted in, they bring the
                # spend to zero and the budget never warns.
                cost_types=budgets.CfnBudget.CostTypesProperty(include_credit=False, include_refund=False),
                # An account of its own is watched whole, so nothing depends on a tag.
                cost_filters=None
                if settings.own_account
                else {"TagKeyValue": [f"user:Project${settings.tags.get('Project', 'Atria')}"]},
            ),
            notifications_with_subscribers=notifications,
        )
