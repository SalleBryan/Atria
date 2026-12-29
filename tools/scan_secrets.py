"""Scan what is deployed and what is committed for secrets (BR-10).

    python tools/scan_secrets.py                what is deployed, and every tracked file
    python tools/scan_secrets.py --files        the files alone: needs no AWS account
    python tools/scan_secrets.py --files --since origin/main
                                                and every version of a file committed since,
                                                so one added and then removed is found too

CI runs the last form on every push (NFR-SEC-03).

BR-10: Secrets Manager holds every sensitive key; nothing is hardcoded in
environment configuration. The infrastructure tests hold the templates to that
(infra/tests/test_secrets.py). This checks the two places a template cannot
see: the environment of every function actually running in the account, which
someone could have edited by hand in the console, and every file git tracks.

The rule is atria_spec.secrets, shared with the tests. Read only: nothing is
changed, and no secret value is ever printed, only where one was found.

Development only, same reasoning as tools/smoke_me.py.
"""

from __future__ import annotations

import argparse
import pathlib
import subprocess
import sys

from atria_spec.secrets import credential_in, environment_findings

ROOT = pathlib.Path(__file__).resolve().parent.parent
# Files that configure secrets by name without holding one.
ENV_FILES = (".env", ".env.local", ".env.production")


def deployed_functions() -> dict[str, dict[str, str]]:
    """Every function of this environment, by name, with its environment."""
    import boto3
    import devkit

    client = boto3.client("lambda", region_name=devkit.REGION)
    found = {}
    for page in client.get_paginator("list_functions").paginate():
        for function in page["Functions"]:
            if function["FunctionName"].startswith(devkit.PREFIX):
                found[function["FunctionName"]] = function.get("Environment", {}).get(
                    "Variables", {}
                )
    return found


def git(*arguments: str, given: bytes | None = None) -> bytes:
    return subprocess.run(  # noqa: S603  the callers below pass fixed commands
        ["git", *arguments],  # noqa: S607  git from PATH, as every developer runs it
        cwd=ROOT,
        input=given,
        capture_output=True,
        check=True,
    ).stdout


def text_findings(where: str, name: str, content: bytes) -> list[str]:
    """What is wrong with one file, or one version of it. Never the value itself."""
    found = []
    if pathlib.PurePosixPath(name).name in ENV_FILES:
        found.append(f"{where}: an environment file is committed")
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        return found  # a picture or a font
    return found + [f"{where}: holds a {kind}" for kind in credential_in(text)]


def tracked_findings() -> list[str]:
    names = [name for name in git("ls-files", "-z").decode().split("\0") if name]
    findings = []
    for name in names:
        try:
            content = (ROOT / name).read_bytes()
        except OSError:
            continue  # removed from the working tree
        findings.extend(text_findings(f"file {name}", name, content))
    print(f"tracked files scanned: {len(names)}")
    return findings


def committed_findings(since: str) -> list[str]:
    """Every version of every file committed since that point.

    A key committed and then removed is gone from the files and still in the
    history, which anybody can read once it is pushed.
    """
    listed = git("rev-list", "--objects", f"{since}..HEAD", "--").decode().splitlines()
    names = dict(line.split(" ", 1) for line in listed if " " in line)
    # One git process reads them all: "<id> <type> <size>", the content, a line end.
    read = git("cat-file", "--batch", given="\n".join(names).encode() + b"\n") if names else b""
    findings, versions, at = [], 0, 0
    while at < len(read):
        end = read.index(b"\n", at)
        object_id, kind, size = read[at:end].decode().split(" ")
        content = read[end + 1 : end + 1 + int(size)]
        at = end + 1 + int(size) + 1
        if kind != "blob":
            continue  # a folder
        versions += 1
        name = names[object_id]
        findings.extend(text_findings(f"history {name} ({object_id[:10]})", name, content))
    print(f"file versions committed since {since} scanned: {versions}")
    return findings


def deployed_findings() -> list[str]:
    import boto3
    import devkit

    findings = []
    functions = deployed_functions()
    for name, variables in sorted(functions.items()):
        found = environment_findings(variables)
        findings.extend(f"function {name}: {finding}" for finding in found)
    print(f"deployed functions scanned: {len(functions)}")

    secrets = boto3.client("secretsmanager", region_name=devkit.REGION)
    held = [
        entry["Name"]
        for page in secrets.get_paginator("list_secrets").paginate()
        for entry in page["SecretList"]
        if entry["Name"].startswith(("atria", devkit.PREFIX))
    ]
    print(f"secrets held in Secrets Manager for Atria: {held or 'none yet'}")
    return findings


def main() -> int:
    parser = argparse.ArgumentParser(description="Look for secrets where none may be.")
    parser.add_argument("--files", action="store_true", help="the files alone, without AWS")
    parser.add_argument("--since", help="also every version committed since this point")
    chosen = parser.parse_args()

    findings = tracked_findings()
    if chosen.since:
        findings += committed_findings(chosen.since)
    if not chosen.files:
        findings += deployed_findings()

    print()
    if findings:
        for finding in findings:
            print(f"  FAIL {finding}")
        print(f"\nBR-10 does not hold: {len(findings)} findings")
        return 1
    print("BR-10 holds: no secret found")
    return 0


if __name__ == "__main__":
    sys.exit(main())
