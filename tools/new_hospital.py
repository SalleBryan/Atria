"""Open another hospital on this deployment, set up like one already on it (ADR 0049).

    python tools/new_hospital.py t-cm-practice-1 "Practice Hospital 1"
    python tools/new_hospital.py t-cm-practice-1 "Practice Hospital 1" --like t-cm-001

It copies the set-up: the settings, the units, the appointment types, the fees
and the intake forms. It copies no person and no visit, and what belongs to one
hospital alone (its address and telephone, its messages' sender names, its first
appointment, its running numbers) is left behind. Units, types, fees and forms
are given identifiers of their own.

Patients join it with the link it prints, and staff accounts are made as in any
hospital, through POST /admin/staff. Run again, it changes nothing: what is
there is kept, the join code too. The hospital a deployment is for is put in
the list of hospitals by the same command, with --list-only.
"""

from __future__ import annotations

import argparse
import sys
from typing import Any

import devkit
from atria_spec import hospital

sys.path.insert(0, "backend/src")

from atria.data import hospitals  # noqa: E402
from atria.data.repository import Repository  # noqa: E402

# What an existing hospital has that is its own and nobody else's.
ITS_OWN = (
    "pk", "sk", "tenantId", "name", "status", "joinCode", "firstAppointmentAt",
    "emailSenderName", "smsSenderId", "patientNumberPrefix", "directoryKey", "directorySort",
)  # fmt: skip
# Each kind of set-up, its identifier, and where another record names it.
KINDS = {
    "CLINIC": "clinicId",
    "FEE": "feeBandId",
    "FORM": "intakeFormId",
    "TYPE": "appointmentTypeId",
}


def renamed(identifier: object, tag: str) -> str:
    """The same identifier for this hospital: u-rhb-eye is u-practice1-eye."""
    kind, _, rest = str(identifier).partition("-")
    return f"{kind}-{tag}-{rest.removeprefix('rhb-')}"


def copied(item: dict[str, Any], kind: str, *, target: str, name: str) -> dict[str, Any]:
    """One record of the set-up, as the new hospital's own."""
    tag = target.split("-", 2)[-1].replace("-", "")
    new = {**item, "tenantId": target}
    for field in KINDS.values():
        if new.get(field):
            new[field] = renamed(new[field], tag)
    if kind == "CLINIC":  # where it is and the number to ring are the other hospital's
        new["address"] = name
        new["phone"] = ""
    if new.get("clinicIds"):
        new["clinicIds"] = [renamed(unit, tag) for unit in new["clinicIds"]]
    old, own = str(item[KINDS[kind]]), str(new[KINDS[kind]])
    new["pk"] = f"TENANT#{target}#{kind}#{own}"
    if new.get("directoryKey"):
        new["directoryKey"] = f"TENANT#{target}#{kind}"
        # Sorted by name where it has one, and always ending in its identifier.
        new["directorySort"] = str(item["directorySort"]).removesuffix(old) + own
    return new


def copy_set_up(repo: Repository, table: Any, *, source: str, target: str, name: str) -> str:  # noqa: ANN401
    """Write the new hospital, keep what is there already, and return its join code."""
    meta = {"pk": f"TENANT#{target}", "sk": "META"}
    existing = table.get_item(Key=meta).get("Item") or {}
    model = table.get_item(Key={"pk": f"TENANT#{source}", "sk": "META"}).get("Item") or {}
    if not model:
        raise SystemExit(f"there is no hospital {source} to set it up like")
    taken = {h.get("joinCode") for h in hospitals.Hospitals(repo).all()}
    code = str(existing.get("joinCode") or "")
    while not code or (code in taken and code != existing.get("joinCode")):
        code = hospitals.new_join_code()
    table.put_item(
        Item={
            **{k: v for k, v in model.items() if k not in ITS_OWN},
            "emailSenderName": "Atria",
            "smsSenderId": hospital.TENANT_SETTINGS["smsSenderId"],
            "name": name,
            "status": "ACTIVE",
            **existing,
            **meta,
            "type": "TENANT",
            "tenantId": target,
            "joinCode": code,
            **hospitals.listing(target),
        }
    )
    for kind in KINDS:
        found = repo.query_index("DirectoryIndex", "directoryKey", f"TENANT#{source}#{kind}")
        for item in found:
            records = [item]
            if kind == "FORM":  # the current version is listed; the version itself is not
                version = {"pk": item["pk"], "sk": f"V#{item['version']}"}
                records.append(table.get_item(Key=version)["Item"])
            for record in records:
                new = copied(record, kind, target=target, name=name)
                key = {"pk": new["pk"], "sk": new["sk"]}
                if "Item" not in table.get_item(Key=key):
                    table.put_item(Item=new)
        print(f"{kind.lower()}: {len(found)}")
    return code


def main() -> None:
    options = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    options.add_argument("tenant", help="its identifier, such as t-cm-practice-1")
    options.add_argument("name", nargs="?", help="its name, as patients will read it")
    options.add_argument("--like", default=devkit.TENANT_ID, help="the hospital to copy from")
    options.add_argument("--site", default="", help="the web address, to print the whole link")
    options.add_argument(
        "--list-only", action="store_true", help="only put an existing hospital in the list"
    )
    asked = options.parse_args()
    table = devkit.main_table()
    if asked.list_only:
        table.update_item(
            Key={"pk": f"TENANT#{asked.tenant}", "sk": "META"},
            UpdateExpression="SET directoryKey = :k, directorySort = :s",
            ExpressionAttributeValues={":k": hospitals.LISTED, ":s": asked.tenant},
            ConditionExpression="attribute_exists(pk)",
        )
        print(f"{asked.tenant} is in the list of hospitals")
        return
    if not asked.name:
        options.error("a new hospital needs a name")
    code = copy_set_up(
        Repository(table), table, source=asked.like, target=asked.tenant, name=asked.name
    )
    print(f"{asked.name}: {asked.site.rstrip('/')}/join/{code}")


if __name__ == "__main__":
    main()
