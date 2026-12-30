"""Build the web client for staging or production and publish it.

    python publish_web.py staging

The Deploy workflow runs this after a release's stacks are deployed. It is what
tools/web_env.py and tools/deploy_web.py do for development, told which
environment through the same configuration the stacks were made from. The
development tools themselves stay fixed on development, so no seed, smoke or
repair script can be pointed at a real hospital by a variable.
"""

from __future__ import annotations

import importlib
import pathlib
import sys
from typing import Any

from atria_infra import config

TOOLS = pathlib.Path(__file__).resolve().parent.parent / "tools"


def publish(settings: config.Environment) -> int:
    if str(TOOLS) not in sys.path:
        sys.path.insert(0, str(TOOLS))
    devkit: Any = importlib.import_module("devkit")
    web_env: Any = importlib.import_module("web_env")
    deploy_web: Any = importlib.import_module("deploy_web")
    devkit.PREFIX, devkit.REGION = settings.prefix, settings.region
    devkit.TENANT_ID = settings.default_tenant_id
    deploy_web.STACK, deploy_web.REGION = settings.stack_name("web"), settings.region
    try:
        devkit.tenant_name(settings.default_tenant_id)
    except SystemExit:
        # The tool's own advice is to seed made-up data, which is development's alone.
        raise SystemExit(
            f"The {settings.name} stacks are deployed, and the site is not published: "
            f"{settings.name} holds no hospital yet, so the site has no name to carry. "
            "Give it one (runbook 'Staging and production'), then run this again."
        ) from None
    return int(web_env.main() or deploy_web.main())


def main(arguments: list[str]) -> int:
    if len(arguments) != 1 or arguments[0] not in config.RELEASED:
        print(f"usage: python publish_web.py {'|'.join(config.RELEASED)}")
        return 2
    try:
        return publish(config.get(arguments[0]))
    except config.SetupError as missing:
        print(missing)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
