"""What a function needs to talk to SMSPRO, and the route its reports arrive on (ADR 0024)."""

from __future__ import annotations

import pathlib

from aws_cdk import CfnOutput, Stack
from aws_cdk import aws_apigateway as apigateway
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_secretsmanager as secretsmanager
from constructs import Construct

from atria_infra.config import Environment
from atria_infra.stacks.platform import grant_table_write, service_function

WEBHOOK_PATH = "/webhooks/smspro"


def smspro_environment(settings: Environment) -> dict[str, str]:
    return {"SMSPRO_SECRET": settings.smspro_secret_name} if settings.smspro_enabled else {}


def grant_smspro(scope: Construct, function: lambda_.Function, settings: Environment) -> None:
    """Read the one secret. It is made by hand, so a deploy never holds its value."""
    if settings.smspro_enabled:
        secretsmanager.Secret.from_secret_name_v2(
            scope, "SmsproCredentials", settings.smspro_secret_name
        ).grant_read(function)


class SmsproReports(Construct):
    """The signed delivery reports, into the message log (FR-MSG-04)."""

    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        *,
        settings: Environment,
        build_dir: pathlib.Path,
        layer: lambda_.ILayerVersion,
        api: apigateway.RestApi,
        main_table: dynamodb.ITable,
        environment: dict[str, str],
    ) -> None:
        super().__init__(scope, construct_id)
        reports = self.service = service_function(
            self,
            "Function",
            settings=settings,
            build_dir=build_dir,
            layer=layer,
            handler="atria.services.notify.smspro_reports.handler",
            description="Records what SMSPRO reports about each text",
            environment={**environment, **smspro_environment(settings)},
            timeout_seconds=15,
        )
        grant_table_write(main_table, reports)
        grant_smspro(self, reports, settings)

        from atria_infra.stacks.api import proxy_integration

        # No authoriser: the function checks SMSPRO's signature on the body.
        api.root.resource_for_path(WEBHOOK_PATH).add_method(
            "POST",
            proxy_integration(api, reports),
            authorization_type=apigateway.AuthorizationType.NONE,
        )
        CfnOutput(Stack.of(self), "SmsproWebhookUrl", value=api.url_for_path(WEBHOOK_PATH))
