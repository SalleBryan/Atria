"""What the identity service needs to text a code to a number (ADR 0043)."""

from __future__ import annotations

from aws_cdk import Stack
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_

from atria_infra.config import Environment
from atria_infra.smspro import grant_smspro, smspro_environment


def phone_codes_environment(settings: Environment) -> dict[str, str]:
    if not settings.phone_codes:
        return {}
    return {
        "PHONE_CODES": "on",
        "SMS_PROVIDER": settings.sms_provider,
        **smspro_environment(settings),
    }


def grant_phone_codes(function: lambda_.Function, settings: Environment) -> None:
    """Texting a number, and nothing where codes are off.

    A phone number has no ARN to scope to, so publishing is allowed broadly and
    publishing to a topic is denied, as for the sender (stacks/async_stack.py).
    """
    if not settings.phone_codes:
        return
    grant_smspro(function, function, settings)
    function.add_to_role_policy(iam.PolicyStatement(actions=["sns:Publish"], resources=["*"]))
    function.add_to_role_policy(
        iam.PolicyStatement(
            effect=iam.Effect.DENY,
            actions=["sns:Publish"],
            resources=[Stack.of(function).format_arn(service="sns", resource="*")],
        )
    )
