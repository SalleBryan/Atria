"""DeployAccessStack: what lets GitHub Actions deploy, and nothing more (BR-11).

GitHub signs each workflow run with a short-lived OpenID Connect token, and
AWS trades it for credentials. No access key is stored in GitHub, so there is
no long-lived secret to leak or rotate (BR-10).

The role trusts one repository, and only a job running in the GitHub
environment of the same name as this one, which is where required reviewers are
set in GitHub. A fork, a pull request, another repository or a job for another
environment cannot assume it.

The role can assume the roles this environment's own `cdk bootstrap` created,
which carry what an infrastructure deployment needs, so what CI deploys is
exactly what `cdk deploy` from a developer's machine deploys. The other
environments share the account and have others (ADR 0048). Beyond that it may
publish the web client (tools/deploy_web.py, 2026-09-30): read the user pool's
settings and the hospital's name, which the build needs (tools/web_env.py),
read the hosting stack's outputs, and run a manual deployment on Amplify. Nothing else.
"""

from __future__ import annotations

from typing import Any, cast

from aws_cdk import CfnOutput, CustomResource, Duration, RemovalPolicy, Stack
from aws_cdk import aws_iam as iam
from constructs import Construct

from atria_infra.config import Environment
from atria_infra.stacks.data import DataStack
from atria_infra.stacks.hosting import BRANCH, HostingStack
from atria_infra.stacks.identity import IdentityStack

GITHUB_ISSUER = "token.actions.githubusercontent.com"


class DeployAccessStack(Stack):
    def __init__(
        self,
        scope: Construct,
        construct_id: str,
        settings: Environment,
        data: DataStack,
        identity: IdentityStack,
        hosting: HostingStack,
        **kwargs: Any,
    ) -> None:
        super().__init__(scope, construct_id, **kwargs)

        provider = self._github(settings)

        self.role = iam.Role(
            self,
            "DeployRole",
            role_name=f"{settings.prefix}-github-deploy",
            description=f"GitHub Actions deploys from {settings.github_repository}",
            max_session_duration=Duration.hours(1),
            assumed_by=iam.WebIdentityPrincipal(
                provider.open_id_connect_provider_arn,
                conditions={
                    "StringEquals": {
                        f"{GITHUB_ISSUER}:aud": "sts.amazonaws.com",
                        f"{GITHUB_ISSUER}:sub": f"{settings.github_subject}:environment:{settings.name}",
                    }
                },
            ),
        )
        self.role.add_to_policy(
            iam.PolicyStatement(
                actions=["sts:AssumeRole"],
                resources=[
                    f"arn:aws:iam::{settings.account}:role/cdk-{settings.bootstrap_qualifier}-*-{settings.account}-{settings.region}"
                ],
            )
        )

        # Publishing the web client after the stacks deploy (Deploy workflow).
        region, account = settings.region, settings.account
        self.role.add_to_policy(
            iam.PolicyStatement(
                # Listing pools and APIs cannot be narrowed to one resource.
                actions=["cognito-idp:ListUserPools", "apigateway:GET"],
                resources=["*"],
            )
        )
        self.role.add_to_policy(
            iam.PolicyStatement(
                actions=["cognito-idp:DescribeUserPool", "cognito-idp:ListUserPoolClients"],
                resources=[identity.user_pool.user_pool_arn],
            )
        )
        self.role.add_to_policy(
            iam.PolicyStatement(
                actions=["cloudformation:DescribeStacks"],
                resources=[f"arn:aws:cloudformation:{region}:{account}:stack/{settings.prefix}-web/*"],
            )
        )
        self.role.add_to_policy(
            iam.PolicyStatement(
                actions=[
                    "amplify:CreateDeployment",
                    "amplify:StartDeployment",
                    "amplify:GetJob",
                    "amplify:ListJobs",
                    "amplify:StopJob",
                ],
                resources=[
                    f"arn:aws:amplify:{region}:{account}:apps/{hosting.app.attr_app_id}/branches/{BRANCH}*"
                ],
            )
        )

        # The hospital's name, from its own tenant record. The table also holds
        # patients, so the role may read this one item, and of it the name only.
        self.role.add_to_policy(
            iam.PolicyStatement(
                actions=["dynamodb:GetItem"],
                resources=[data.main_table.table_arn],
                conditions={
                    "ForAllValues:StringEquals": {
                        "dynamodb:LeadingKeys": [f"TENANT#{settings.default_tenant_id}"],
                        "dynamodb:Attributes": ["pk", "sk", "name"],
                    },
                    "StringEquals": {"dynamodb:Select": "SPECIFIC_ATTRIBUTES"},
                },
            )
        )
        self.role.add_to_policy(
            iam.PolicyStatement(
                actions=["kms:Decrypt"],
                resources=[data.main_key.key_arn],
                conditions={"StringEquals": {"kms:ViaService": f"dynamodb.{region}.amazonaws.com"}},
            )
        )

        CfnOutput(self, "DeployRoleArn", value=self.role.role_arn)

    def _github(self, settings: Environment) -> iam.IOpenIdConnectProvider:
        """GitHub as somebody AWS lets in, which an account can say only once."""
        if not settings.holds_account_settings:
            return iam.OpenIdConnectProvider.from_open_id_connect_provider_arn(
                self, "GitHub", f"arn:aws:iam::{settings.account}:oidc-provider/{GITHUB_ISSUER}"
            )
        provider = iam.OpenIdConnectProvider(
            self, "GitHub", url=f"https://{GITHUB_ISSUER}", client_ids=["sts.amazonaws.com"]
        )
        # The other environments' releases sign in with it as well.
        made = cast(CustomResource, provider.node.find_child("Resource"))
        made.apply_removal_policy(RemovalPolicy.RETAIN)
        return provider
