"""A release's web client is built and published for the environment it was deployed to."""

from __future__ import annotations

import sys
from types import SimpleNamespace

import pytest

import publish_web
from atria_infra import config

STAGING = config.get(
    "staging",
    {
        "ATRIA_ACCOUNT_ID": "111122223333",
        "ATRIA_REGION": "eu-west-3",
        "ATRIA_ALERT_EMAILS": "one@example.com",
        "ATRIA_NOTICE_SENDER": "atria@example.com",
    },
)


def tools(
    monkeypatch: pytest.MonkeyPatch, *, hospital: bool
) -> tuple[SimpleNamespace, SimpleNamespace, list[str]]:
    """The development tools, standing in for the real ones, which call AWS when run."""
    done: list[str] = []

    def tenant_name(_tenant: str) -> str:
        if not hospital:
            raise SystemExit("run tools/seed_dev.py")
        return "A hospital"

    def step(name: str) -> int:
        done.append(name)
        return 0

    devkit = SimpleNamespace(PREFIX="atria-dev", REGION="us-east-1", TENANT_ID="", tenant_name=tenant_name)
    deploy_web = SimpleNamespace(STACK="atria-dev-web", REGION="us-east-1", main=lambda: step("deploy"))
    monkeypatch.setitem(sys.modules, "devkit", devkit)
    monkeypatch.setitem(sys.modules, "web_env", SimpleNamespace(main=lambda: step("settings")))
    monkeypatch.setitem(sys.modules, "deploy_web", deploy_web)
    return devkit, deploy_web, done


def test_the_tools_are_pointed_at_the_released_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    devkit, deploy_web, done = tools(monkeypatch, hospital=True)
    assert publish_web.publish(STAGING) == 0
    assert (devkit.PREFIX, devkit.REGION) == ("atria-staging", "eu-west-3")
    assert (deploy_web.STACK, deploy_web.REGION) == ("atria-staging-web", "eu-west-3")
    assert done == ["settings", "deploy"]


def test_without_a_hospital_nothing_is_published_and_no_seed_is_advised(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _devkit, _deploy, done = tools(monkeypatch, hospital=False)
    with pytest.raises(SystemExit) as stopped:
        publish_web.publish(STAGING)
    assert done == []
    assert "holds no hospital yet" in str(stopped.value)
    assert "seed" not in str(stopped.value)


def test_development_is_not_published_this_way(capsys: pytest.CaptureFixture[str]) -> None:
    assert publish_web.main(["dev"]) == 2
    assert "staging|production" in capsys.readouterr().out
