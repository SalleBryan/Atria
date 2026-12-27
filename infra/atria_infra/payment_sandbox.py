"""API resources for Fapshi payments."""

from __future__ import annotations

import pathlib

from atria_spec.payment_sandbox import (
    APPOINTMENT_PAYMENT_PATH,
    CASH_PATH,
    CASH_UNDO_PATH,
    CHECK_MINUTES_ENV,
    CHECK_ROLE_ENV,
    CHECK_SCHEDULES_ENV,
    HOST_ENV,
    PAYMENT_CHECK_PATH,
    PAYMENT_CLOSE_PATH,
    PAYMENT_PATH,
    PAYMENTS_PATH,
    SECRET_ENV,
    TABLE_ENV,
    TAKEN_INDEX,
    TAKEN_PATH,
    UNRESOLVED_INDEX,
    WEBHOOK_PATH,
)
from aws_cdk import CfnOutput, RemovalPolicy, Stack
from aws_cdk import aws_apigateway as apigateway
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_iam as iam
from aws_cdk import aws_kms as kms
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_scheduler as scheduler
from aws_cdk import aws_secretsmanager as secretsmanager
from constructs import Construct

from atria_infra.config import Environment
from atria_infra.stacks.platform import grant_audit_write, service_function

LIVE_SECRET_NAME = "atria/production/fapshi"  # noqa: S105  Secrets Manager reference only
SECRET_NAME = "atria/sandbox/fapshi"  # noqa: S105  Secrets Manager reference only


class PaymentSandbox(Construct):
    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        *,
        settings: Environment,
        build_dir: pathlib.Path,
        layer: lambda_.ILayerVersion,
        api: apigateway.RestApi,
        authorizer: apigateway.IAuthorizer,
        main_table: dynamodb.ITable,
        main_key: kms.IKey,
    ) -> None:
        super().__init__(scope, construct_id)
        credentials = secretsmanager.Secret.from_secret_name_v2(
            self, "Credentials", SECRET_NAME if settings.payment_sandbox_enabled else LIVE_SECRET_NAME
        )
        payments = dynamodb.Table(
            self,
            "Payments",
            partition_key=dynamodb.Attribute(name="pk", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="sk", type=dynamodb.AttributeType.STRING),
            billing_mode=dynamodb.BillingMode.PAY_PER_REQUEST,
            # Atria's only record of who paid (NFR-REL-02: every table).
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            removal_policy=RemovalPolicy.DESTROY
            if settings.payment_sandbox_enabled
            else RemovalPolicy.RETAIN,
            deletion_protection=not settings.payment_sandbox_enabled,
        )
        # Only a payment no check could settle carries this key, so the desk's
        # list is as short as its troubles and costs as little to read (ADR 0035).
        payments.add_global_secondary_index(
            index_name=UNRESOLVED_INDEX,
            partition_key=dynamodb.Attribute(name="unresolvedOf", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="unresolvedAt", type=dynamodb.AttributeType.STRING),
        )
        # What was taken, by the moment it was: a day's money is one short read (ADR 0036).
        payments.add_global_secondary_index(
            index_name=TAKEN_INDEX,
            partition_key=dynamodb.Attribute(name="takenOf", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="takenAt", type=dynamodb.AttributeType.STRING),
        )
        # One check is scheduled as each payment starts, in place of a clock
        # that asks about all of them: nothing runs when nobody is paying.
        checks = scheduler.CfnScheduleGroup(self, "Checks", name=f"{settings.prefix}-payment-checks")
        check_role = iam.Role(
            self,
            "CheckRole",
            assumed_by=iam.ServicePrincipal(
                "scheduler.amazonaws.com",
                conditions={"StringEquals": {"aws:SourceAccount": Stack.of(self).account}},
            ),
            description="EventBridge Scheduler starts a due payment check",
        )
        service = self.service = service_function(
            self,
            "FapshiSandbox",
            settings=settings,
            build_dir=build_dir,
            layer=layer,
            handler="atria.services.payment_sandbox.handler.handler",
            description="Starts and verifies Fapshi payments",
            environment={
                TABLE_ENV: payments.table_name,
                SECRET_ENV: credentials.secret_name,
                HOST_ENV: settings.fapshi_host,
                # Read only: an appointment and its fee band, to price its checkout.
                "MAIN_TABLE": main_table.table_name,
                CHECK_MINUTES_ENV: ",".join(str(m) for m in settings.payment_check_minutes),
                CHECK_SCHEDULES_ENV: checks.name or "",
                CHECK_ROLE_ENV: check_role.role_arn,
            },
            memory_mb=256,
            timeout_seconds=20,
        )
        service.add_to_role_policy(
            iam.PolicyStatement(
                actions=["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"],
                resources=[payments.table_arn],
            )
        )
        service.add_to_role_policy(
            iam.PolicyStatement(
                actions=["dynamodb:Query"],
                resources=[f"{payments.table_arn}/index/{name}" for name in (UNRESOLVED_INDEX, TAKEN_INDEX)],
            )
        )
        # It may arrange its own checks and hand the scheduler the one role
        # above, which may start this function and nothing else.
        service.grant_invoke(check_role)
        service.add_to_role_policy(
            iam.PolicyStatement(
                actions=["scheduler:CreateSchedule"],
                resources=[
                    Stack.of(self).format_arn(
                        service="scheduler", resource="schedule", resource_name=f"{checks.name}/*"
                    )
                ],
            )
        )
        service.add_to_role_policy(
            iam.PolicyStatement(
                actions=["iam:PassRole"],
                resources=[check_role.role_arn],
                conditions={"StringEquals": {"iam:PassedToService": "scheduler.amazonaws.com"}},
            )
        )
        credentials.grant_read(service, ["AWSCURRENT"])
        # Paying an appointment reads it and its fee; nothing here writes bookings or the ledger.
        service.add_to_role_policy(
            iam.PolicyStatement(
                actions=["dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query"],
                resources=[main_table.table_arn],
            )
        )
        main_key.grant_decrypt(service)
        # Staff who open or start a patient's payment leave an audit entry.
        grant_audit_write(main_table, service)

        # One invoke statement for the whole API, as for every function (stacks/api.py).
        from atria_infra.stacks.api import proxy_integration

        integration = proxy_integration(api, service)
        if settings.payment_sandbox_enabled:
            payment = api.root.resource_for_path(PAYMENT_PATH)
            for method in ("POST", "GET"):
                payment.add_method(
                    method,
                    integration,
                    authorizer=authorizer,
                    authorization_type=apigateway.AuthorizationType.CUSTOM,
                )
        appointment_payment = api.root.resource_for_path(APPOINTMENT_PAYMENT_PATH)
        for method in ("POST", "GET"):
            appointment_payment.add_method(
                method,
                integration,
                authorizer=authorizer,
                authorization_type=apigateway.AuthorizationType.CUSTOM,
            )
        for path, method in (
            (PAYMENTS_PATH, "GET"),
            (PAYMENT_CHECK_PATH, "POST"),
            (PAYMENT_CLOSE_PATH, "POST"),
            (CASH_PATH, "POST"),
            (CASH_UNDO_PATH, "POST"),
            (TAKEN_PATH, "GET"),
        ):
            api.root.resource_for_path(path).add_method(
                method,
                integration,
                authorizer=authorizer,
                authorization_type=apigateway.AuthorizationType.CUSTOM,
            )
        webhook = api.root.resource_for_path(WEBHOOK_PATH)
        webhook.add_method("POST", integration, authorization_type=apigateway.AuthorizationType.NONE)
        CfnOutput(Stack.of(self), "FapshiWebhookUrl", value=api.url_for_path(WEBHOOK_PATH))
