#!/usr/bin/env python
"""The Atria CDK application.

    cdk synth                       synthesise the dev environment
    cdk deploy --all                deploy every stack
    cdk deploy atria-dev-api        deploy one
    cdk synth -c environment=staging
                                    choose the environment: dev, staging or
                                    production. The last two need the owner's
                                    values (atria_infra/config.py)

Stacks land as their milestones do. Present: platform, data, identity, api,
async, web (Amplify Hosting), observability, cost guard, deploy access. The
network stack in the Technical Document is not needed: nothing runs in a VPC.
Production has one more, the firewall in front of the API.
"""

from __future__ import annotations

import sys

import aws_cdk as cdk

from atria_infra import config
from atria_infra.stacks.api import ApiStack
from atria_infra.stacks.async_stack import AsyncStack
from atria_infra.stacks.cost_guard import CostGuardStack
from atria_infra.stacks.data import DataStack
from atria_infra.stacks.deploy_access import DeployAccessStack
from atria_infra.stacks.firewall import FirewallStack
from atria_infra.stacks.hosting import HostingStack
from atria_infra.stacks.identity import IdentityStack
from atria_infra.stacks.observability import ObservabilityStack
from atria_infra.stacks.platform import PlatformStack
from build import build


def main(environment: str = "") -> cdk.App:
    app = cdk.App()
    name = environment or app.node.try_get_context("environment") or "dev"
    env = config.get(str(name))
    target = cdk.Environment(account=env.account, region=env.region)
    # Before any stack: each one takes the roles it is deployed with from here.
    app.node.set_context("@aws-cdk/core:bootstrapQualifier", env.bootstrap_qualifier)

    # The Lambda assets are built before synthesis, so `cdk synth` and
    # `cdk deploy` need no separate build step and no Docker.
    build_dir = build()

    platform = PlatformStack(app, env.stack_name("platform"), settings=env, build_dir=build_dir, env=target)
    data = DataStack(app, env.stack_name("data"), settings=env, env=target)
    identity = IdentityStack(
        app,
        env.stack_name("identity"),
        settings=env,
        platform=platform,
        data=data,
        build_dir=build_dir,
        env=target,
    )
    api = ApiStack(
        app,
        env.stack_name("api"),
        settings=env,
        data=data,
        identity=identity,
        platform=platform,
        build_dir=build_dir,
        env=target,
    )
    async_stack = AsyncStack(
        app,
        env.stack_name("async"),
        settings=env,
        data=data,
        platform=platform,
        build_dir=build_dir,
        env=target,
    )
    if env.api_firewall:
        FirewallStack(app, env.stack_name("firewall"), settings=env, api=api, env=target)
    hosting = HostingStack(app, env.stack_name("web"), settings=env, api=api, env=target)
    ObservabilityStack(
        app,
        env.stack_name("observability"),
        settings=env,
        api=api,
        async_=async_stack,
        data=data,
        identity=identity,
        env=target,
    )
    CostGuardStack(app, env.stack_name("cost-guard"), settings=env, env=target)
    DeployAccessStack(
        app,
        env.stack_name("deploy-access"),
        settings=env,
        data=data,
        identity=identity,
        hosting=hosting,
        env=target,
    )

    if env.removal_protection:
        for stack in app.node.children:
            if isinstance(stack, cdk.Stack):
                stack.termination_protection = True

    for key, value in env.tags.items():
        cdk.Tags.of(app).add(key, value)

    return app


if __name__ == "__main__":
    try:
        main().synth()
    except config.SetupError as missing:
        sys.exit(str(missing))
