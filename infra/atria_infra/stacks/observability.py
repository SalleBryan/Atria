"""ObservabilityStack: alarms, one dashboard, and the audit trail of the account.

Alarms (NFR-OBS-02, NFR-OBS-05), each mailed to the alarms topic:

- the API: server errors, 95th percentile latency over minutes and over a
  week (NFR-PERF-01), authoriser failures;
- every function: errors, each with an alarm of its own;
- throttles in any function: one alarm for all of them, since an alarm is
  billed each month and the concurrency they run out of is shared;
- both tables: read and write throttles;
- every dead letter queue: any message at all, since each one is a booking
  event, a stream record or a reminder that was not delivered;
- SES: the account's bounce rate;
- SMS: the month's spend passing the environment's warning line.

CloudTrail records every control-plane action in every region into a bucket
of its own (NFR-SEC-08). WAF, the other half of that requirement, is
production's only (decision 2026-09-26, firewall.py).
"""

from __future__ import annotations

from typing import Any

from atria_spec.service_levels import NORMAL_WEEK, READS
from aws_cdk import Duration, RemovalPolicy, Stack
from aws_cdk import aws_cloudtrail as cloudtrail
from aws_cdk import aws_cloudwatch as cloudwatch
from aws_cdk import aws_cloudwatch_actions as cloudwatch_actions
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_sns as sns
from aws_cdk import aws_sns_subscriptions as subscriptions
from constructs import Construct

from atria_infra.config import Environment
from atria_infra.stacks.api import ApiStack
from atria_infra.stacks.async_stack import AsyncStack
from atria_infra.stacks.data import DataStack
from atria_infra.stacks.identity import IdentityStack

FIVE_MINUTES = Duration.minutes(5)


class ObservabilityStack(Stack):
    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        settings: Environment,
        *,
        api: ApiStack,
        async_: AsyncStack,
        data: DataStack,
        identity: IdentityStack,
        **kwargs: Any,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)
        self.settings = settings

        self.alarms_topic = sns.Topic(
            self,
            "Alarms",
            topic_name=f"{settings.prefix}-alarms",
            display_name="Atria alarms",
            enforce_ssl=True,
        )
        # enforce_ssl gives the topic a policy of its own, which replaces the
        # default one, so CloudWatch has to be let in by name.
        self.alarms_topic.add_to_resource_policy(
            iam.PolicyStatement(
                actions=["sns:Publish"],
                principals=[iam.ServicePrincipal("cloudwatch.amazonaws.com")],
                resources=[self.alarms_topic.topic_arn],
                conditions={"StringEquals": {"aws:SourceAccount": self.account}},
            )
        )
        for address in settings.budget_alert_emails:
            self.alarms_topic.add_subscription(subscriptions.EmailSubscription(address))

        rest_api = api.api
        alarms = [
            cloudwatch.Alarm(
                self,
                "ApiServerErrors",
                alarm_name=f"{settings.prefix}-api-5xx",
                alarm_description="The API returned server errors",
                metric=rest_api.metric_server_error(period=Duration.minutes(5)),
                threshold=1,
                evaluation_periods=1,
                treat_missing_data=cloudwatch.TreatMissingData.NOT_BREACHING,
            ),
            cloudwatch.Alarm(
                self,
                "ApiLatency",
                alarm_name=f"{settings.prefix}-api-latency",
                alarm_description="The API is slow at the 95th percentile",
                metric=rest_api.metric_latency(period=Duration.minutes(5), statistic="p95"),
                threshold=2_000,
                evaluation_periods=2,
                treat_missing_data=cloudwatch.TreatMissingData.NOT_BREACHING,
            ),
            # The one above hears a bad ten minutes; this hears a slow week. It
            # judges the whole API by the limit for reads, as an alarm cannot
            # add up the GET routes. tools/weekly_latency.py gives the answer.
            cloudwatch.Alarm(
                self,
                "ApiWeeklyLatency",
                alarm_name=f"{settings.prefix}-api-weekly-latency",
                alarm_description=(
                    f"The API missed {READS.within_ms} ms at the 95th percentile on "
                    f"{NORMAL_WEEK.active_days} of {NORMAL_WEEK.days} days; "
                    "tools/weekly_latency.py shows which reads (NFR-PERF-01)"
                ),
                metric=rest_api.metric_latency(period=Duration.days(1), statistic=f"p{READS.share * 100:g}"),
                threshold=READS.within_ms,
                evaluation_periods=NORMAL_WEEK.days,
                datapoints_to_alarm=NORMAL_WEEK.active_days,
                comparison_operator=cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
                treat_missing_data=cloudwatch.TreatMissingData.NOT_BREACHING,
                # A day of a few requests is mostly cold starts, and says nothing.
                evaluate_low_sample_count_percentile="ignore",
            ),
            cloudwatch.Alarm(
                self,
                "AuthoriserErrors",
                alarm_name=f"{settings.prefix}-authoriser-errors",
                alarm_description="The authoriser is failing, so every request is refused",
                metric=api.authoriser.metric_errors(period=Duration.minutes(5)),
                threshold=1,
                evaluation_periods=1,
                treat_missing_data=cloudwatch.TreatMissingData.NOT_BREACHING,
            ),
        ]
        functions: dict[str, lambda_.IFunction] = {
            "authoriser": api.authoriser,
            "identity": api.identity_service,
            "staff": api.staff_service,
            "booking": api.booking_service,
            "directory": api.directory_service,
            "availability": api.availability_service,
            "audit": api.audit_service,
            "settings": api.settings_service,
            "patients": api.patient_service,
            # Erasure that fails keeps details a person asked to have removed.
            "purge": api.purge_service,
            # Until a day is closed its no-shows and refunds are not in the ledger.
            "closing": api.closing_service,
            # Without the first of these nobody can sign in.
            "pre-token": identity.pre_token,
            "post-confirmation": identity.post_confirmation,
            "custom-message": identity.custom_message,
            "sign-in-log": identity.sign_in_log,
            **api.optional_services,
            "dispatcher": async_.dispatcher,
            "sender": async_.sender,
            "delivery-status": async_.status,
        }
        for name, function in functions.items():
            if name != "authoriser":  # its errors are alarmed above, as a refusal of every request
                alarms.append(
                    self._alarm(
                        f"{name.title()}Errors",
                        f"{settings.prefix}-{name}-errors",
                        f"The {name} function is failing",
                        function.metric_errors(period=FIVE_MINUTES),
                    )
                )
        # Without a function name Lambda sums the metric over every function in
        # the account and region, so this also hears from other projects there.
        alarms.append(
            self._alarm(
                "FunctionThrottles",
                f"{settings.prefix}-function-throttles",
                "A Lambda function in this account is being throttled; "
                "the Throttles metric by function name shows which",
                lambda_.Function.metric_all_throttles(period=FIVE_MINUTES, statistic="Sum"),
            )
        )
        # A loop or a flood, heard while it is still cheap: a budget is hours behind.
        alarms.append(
            self._alarm(
                "FunctionsAtOnce",
                f"{settings.prefix}-functions-at-once",
                f"This account is running {settings.functions_at_once_alarm} functions or more at once; "
                "the ConcurrentExecutions metric by function name shows which",
                lambda_.Function.metric_all_concurrent_executions(period=FIVE_MINUTES, statistic="Maximum"),
                threshold=settings.functions_at_once_alarm,
            )
        )

        for label, table in (("Main", data.main_table), ("CareContext", data.care_context_table)):
            for kind in ("Read", "Write"):
                alarms.append(
                    self._alarm(
                        f"{label}{kind}Throttles",
                        f"{settings.prefix}-{label.lower()}-table-{kind.lower()}-throttles",
                        f"The {label} table is throttling {kind.lower()}s",
                        cloudwatch.Metric(
                            namespace="AWS/DynamoDB",
                            metric_name=f"{kind}ThrottleEvents",
                            dimensions_map={"TableName": table.table_name},
                            statistic="Sum",
                            period=FIVE_MINUTES,
                        ),
                    )
                )

        dead_letters = {
            "outbox": async_.outbox_dead_letters,
            "stream": async_.stream_failures,
            "reminder": async_.reminder_failures,
            "delivery-report": async_.report_failures,
            "sign-in": identity.sign_in_failures,
        }
        for name, queue in dead_letters.items():
            alarms.append(
                self._alarm(
                    f"{name.title()}DeadLetters",
                    f"{settings.prefix}-{name}-dead-letters",
                    f"Messages wait in the {name} dead letter queue; redrive them (tools/redrive.py)",
                    queue.metric_approximate_number_of_messages_visible(
                        period=FIVE_MINUTES, statistic="Maximum"
                    ),
                )
            )

        alarms.append(
            self._alarm(
                "SesBounceRate",
                f"{settings.prefix}-ses-bounce-rate",
                "The SES bounce rate is above 5 per cent; SES reviews an account at 5 and pauses it at 10",
                cloudwatch.Metric(
                    namespace="AWS/SES",
                    metric_name="Reputation.BounceRate",
                    statistic="Maximum",
                    period=Duration.hours(1),
                ),
                threshold=0.05,
            )
        )
        if settings.sms_spend_alarm_usd is not None:
            alarms.append(
                self._alarm(
                    "SmsSpend",
                    f"{settings.prefix}-sms-spend",
                    f"SMS spend this month has passed {settings.sms_spend_alarm_usd} USD",
                    cloudwatch.Metric(
                        namespace="AWS/SNS",
                        metric_name="SMSMonthToDateSpentUSD",
                        statistic="Maximum",
                        period=Duration.hours(1),
                    ),
                    threshold=settings.sms_spend_alarm_usd,
                )
            )

        for alarm in alarms:
            alarm.add_alarm_action(cloudwatch_actions.SnsAction(self.alarms_topic))

        if settings.trail:
            trail_bucket = s3.Bucket(
                self,
                "TrailBucket",
                block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
                encryption=s3.BucketEncryption.S3_MANAGED,
                enforce_ssl=True,
                versioned=True,
                lifecycle_rules=[s3.LifecycleRule(expiration=Duration.days(settings.trail_retention_days))],
                removal_policy=RemovalPolicy.RETAIN,
            )
            self.trail = cloudtrail.Trail(
                self,
                "Trail",
                trail_name=f"{settings.prefix}-trail",
                bucket=trail_bucket,
                is_multi_region_trail=True,
                include_global_service_events=True,
                enable_file_validation=True,
                management_events=cloudtrail.ReadWriteType.ALL,
            )

        self.dashboard = cloudwatch.Dashboard(
            self,
            "Dashboard",
            dashboard_name=f"{settings.prefix}-overview",
            default_interval=Duration.hours(12),
        )
        self.dashboard.add_widgets(
            cloudwatch.GraphWidget(
                title="API requests and errors",
                left=[rest_api.metric_count()],
                right=[rest_api.metric_client_error(), rest_api.metric_server_error()],
                width=12,
            ),
            cloudwatch.GraphWidget(
                title="API latency",
                left=[
                    rest_api.metric_latency(statistic="p50"),
                    rest_api.metric_latency(statistic="p95"),
                ],
                width=12,
            ),
            cloudwatch.GraphWidget(
                title="Function errors",
                left=[function.metric_errors(label=name) for name, function in functions.items()],
                width=12,
            ),
            cloudwatch.GraphWidget(
                title="Dead letter queues",
                left=[
                    queue.metric_approximate_number_of_messages_visible(label=name)
                    for name, queue in dead_letters.items()
                ],
                width=12,
            ),
        )

    def _alarm(
        self,
        construct_id: str,
        name: str,
        description: str,
        metric: cloudwatch.IMetric,
        *,
        threshold: float = 1,
    ) -> cloudwatch.Alarm:
        """An alarm that fires on one period at or over the threshold, and not on silence."""
        return cloudwatch.Alarm(
            self,
            construct_id,
            alarm_name=name,
            alarm_description=description,
            metric=metric,
            threshold=threshold,
            evaluation_periods=1,
            comparison_operator=cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
            treat_missing_data=cloudwatch.TreatMissingData.NOT_BREACHING,
        )
