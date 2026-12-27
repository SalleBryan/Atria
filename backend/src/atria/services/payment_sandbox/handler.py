"""Create and reconcile synthetic checkouts in the isolated sandbox table."""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import logging
import os
import re
import time
from typing import Any
from uuid import UUID

from atria_spec.payment_sandbox import (
    APPOINTMENT_PAYMENT_PATH,
    CASH_PATH,
    CASH_UNDO_PATH,
    CURRENCY,
    PAYMENT_CHECK_PATH,
    PAYMENT_CLOSE_PATH,
    PAYMENT_PATH,
    PAYMENTS_PATH,
    PERMISSION,
    REFERENCE_PREFIX,
    TABLE_ENV,
    TAKEN_PATH,
    TEST_AMOUNT,
    WEBHOOK_HEADER,
    WEBHOOK_PATH,
)

from atria.core import permissions
from atria.core.errors import AtriaError, Conflict, Forbidden, Invalid, NotFound
from atria.data.keys import Key
from atria.data.repository import Item, Repository
from atria.http import access, audit, requests, responses
from atria.services.payment_sandbox.fapshi import (
    TRANSACTION_ID,
    Credentials,
    Fapshi,
    ProviderError,
    SandboxUnavailableError,
    Transaction,
)

LOG = logging.getLogger(__name__)
PROVIDER_TERMINAL = {"SUCCESSFUL", "EXPIRED"}
# Cash recorded by mistake and undone never had a provider to ask (ADR 0036).
TERMINAL = {*PROVIDER_TERMINAL, "INITIATION_REJECTED", "UNDONE"}
WEBHOOK_REFERENCE = re.compile(rf"{REFERENCE_PREFIX}[a-f0-9]{{64}}")


def _attempt_id(event: dict[str, Any]) -> str:
    value = requests.path_parameter(event, "id")
    try:
        parsed = UUID(value)
    except ValueError:
        raise Invalid("use a new synthetic UUIDv4 for each checkout") from None
    if parsed.version != 4 or str(parsed) != value:
        raise Invalid("use a new synthetic UUIDv4 for each checkout")
    return value


def _payment_key(tenant_id: str, attempt_id: str) -> Key:
    digest = hashlib.sha256(f"{tenant_id}:{attempt_id}".encode()).hexdigest()
    return Key(f"{REFERENCE_PREFIX}{digest}", "PAYMENT")


def _view(attempt_id: str, row: Item) -> dict[str, object]:
    result = {
        "id": attempt_id,
        "currency": CURRENCY,
        "amount": TEST_AMOUNT,
        "status": row["status"],
    }
    for field in ("transId", "checkoutUrl"):
        if field in row:
            result[field] = row[field]
    return result


def _save(repo: Repository, key: Key, current: Item, fields: Item) -> Item:
    """Apply the observation only to the row version read before the provider call."""
    try:
        return repo.update_existing(
            key,
            set_values={**fields, "version": current["version"] + 1},
            expect=("version", current["version"]),
            what="sandbox payment",
        )
    except Conflict:
        return repo.require(key, what="sandbox payment", consistent=True)


def _create(
    repo: Repository, key: Key, amount: int = TEST_AMOUNT, fields: Item | None = None
) -> tuple[Item, bool]:
    existing = repo.get(key, consistent=True)
    if existing is not None:
        return existing, False
    provider = Fapshi(Credentials.load())
    try:
        current = repo.put_new(
            key,
            {"status": "INITIATING", "version": 1, "amount": amount, **(fields or {})},
            what="sandbox payment",
        )
    except Conflict:
        return repo.require(key, what="sandbox payment", consistent=True), False

    # Fapshi does not deduplicate externalId. Only the conditional insert winner
    # sends the POST, including when callers retry a timed-out request.
    try:
        checkout = provider.initiate(key.pk, amount)
    except ProviderError as exc:
        rejected = exc.provider_status in (400, 401, 403, 429)
        status = "INITIATION_REJECTED" if rejected else "INITIATION_UNKNOWN"
        _save(repo, key, current, {"status": status})
        raise

    saved = _save(
        repo,
        key,
        current,
        {"status": "CREATED", "transId": checkout.trans_id, "checkoutUrl": checkout.url},
    )
    if "checkoutUrl" not in saved:
        # A webhook or recovery read can learn the transaction before the POST returns.
        if saved.get("transId") != checkout.trans_id:
            raise ProviderError()
        repo.set_if_absent(key, "checkoutUrl", checkout.url)
        saved = repo.require(key, what="sandbox payment", consistent=True)
    return saved, True


# A direct payment Fapshi has no trace of after this long was never sent to a
# phone. Fapshi answers in seconds, and the function stops after 20.
UNSENT_AFTER = dt.timedelta(minutes=3)
UNSENT = ("INITIATING", "INITIATION_UNKNOWN")


def _given_up(row: Item) -> bool:
    """Expired by our own reckoning, never by Fapshi's word: it names no transaction.

    Another prompt may be sent, and should this one turn up after all, the
    money is still recorded.
    """
    return bool(row["status"] == "EXPIRED" and row.get("directPay") and "transId" not in row)


def _never_sent(row: Item) -> bool:
    if not row.get("directPay") or row["status"] not in UNSENT or not row.get("startedAt"):
        return False
    started = dt.datetime.fromisoformat(str(row["startedAt"]).replace("Z", "+00:00"))
    return dt.datetime.now(dt.UTC) - started > UNSENT_AFTER


def _terminal(row: Item) -> bool:
    if _given_up(row):
        return False
    # Direct pay is final on failure. Hosted checkouts can still be retried on the same link.
    return row["status"] in TERMINAL or bool(row.get("directPay") and row["status"] == "FAILED")


def _apply(repo: Repository, key: Key, row: Item, transaction: Transaction | None) -> Item:
    if transaction is None:
        return row
    while not _terminal(row):
        if row.get("transId", transaction.trans_id) != transaction.trans_id:
            raise ProviderError()
        if row.get("transId") == transaction.trans_id and row["status"] == transaction.status:
            return row
        row = _save(repo, key, row, {"transId": transaction.trans_id, "status": transaction.status})
        if transaction.status not in PROVIDER_TERMINAL:
            # A racing read may have seen a newer state. A final observation
            # is safe to apply over an intermediate state for the same ID.
            return row
    return row


def _status(repo: Repository, key: Key) -> Item:
    row = repo.require(key, what="sandbox payment", consistent=True)
    if _terminal(row):
        return row
    if row.get("directPay"):
        # Fapshi allows six status reads per minute per transaction. Reserve a
        # window across browser tabs and Lambda instances; the webhook can still reconcile.
        now = int(time.time())
        previous = int(row.get("providerCheckedAt", 0))
        if now - previous < 12:
            return row
        try:
            if not previous:
                if not repo.set_if_absent(key, "providerCheckedAt", now):
                    return repo.require(key, what="payment", consistent=True)
            else:
                repo.update_existing(
                    key,
                    set_values={"providerCheckedAt": now},
                    expect=("providerCheckedAt", previous),
                    what="payment",
                )
        except Conflict:
            return repo.require(key, what="payment", consistent=True)
    provider = Fapshi(Credentials.load())
    trans_id = row.get("transId")
    amount = int(row.get("amount", TEST_AMOUNT))
    transaction = (
        provider.status(key.pk, trans_id, amount) if trans_id else provider.recover(key.pk, amount)
    )
    if transaction is None and _never_sent(row):
        return _save(repo, key, row, {"status": "EXPIRED"})
    return _settled(repo, key, _apply(repo, key, row, transaction))


def _settled(repo: Repository, key: Key, row: Item) -> Item:
    # Imported here: the staff's list builds on this module's helpers.
    from atria.services.payment_sandbox import unresolved

    return unresolved.settled(repo, key, row)


def _webhook(event: dict[str, Any], repo: Repository) -> dict[str, Any]:
    supplied = requests.header(event, WEBHOOK_HEADER)
    if not supplied:
        raise Forbidden("Fapshi webhook authentication failed")
    credentials = Credentials.load()
    if not hmac.compare_digest(supplied.encode(), credentials.webhook_secret.encode()):
        raise Forbidden("Fapshi webhook authentication failed")

    body = requests.json_body(event)
    reference = body.get("externalId")
    trans_id = body.get("transId")
    if not isinstance(reference, str) or not WEBHOOK_REFERENCE.fullmatch(reference):
        return responses.ok({"received": True})
    if not isinstance(trans_id, str) or not TRANSACTION_ID.fullmatch(trans_id):
        raise Invalid("the Fapshi webhook transaction ID is invalid")
    key = Key(reference, "PAYMENT")
    row = repo.get(key, consistent=True)
    if row is not None and not _terminal(row) and row.get("transId", trans_id) == trans_id:
        # Treat the webhook as a signal. Only the authenticated status API can
        # supply the state and confirm the identity, type and amount.
        verified = Fapshi(credentials).status(
            reference, trans_id, int(row.get("amount", TEST_AMOUNT))
        )
        _settled(repo, key, _apply(repo, key, row, verified))
    return responses.ok({"received": True})


def _table() -> Repository:
    table = os.environ.get(TABLE_ENV)
    if not table:
        raise SandboxUnavailableError("the payment sandbox is unavailable")
    return Repository(table_name=table)


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    function_arn = getattr(context, "invoked_function_arn", None)
    if "paymentCheck" in event:
        # From the schedule, never the API. One that fails is run again by Lambda.
        from atria.services.payment_sandbox import unresolved

        return unresolved.run(event, _table(), function_arn)
    try:
        route = (event.get("httpMethod"), event.get("resource"))
        appointment_route = route in {
            ("POST", APPOINTMENT_PAYMENT_PATH),
            ("GET", APPOINTMENT_PAYMENT_PATH),
        }
        follow_up_route = route in {
            ("GET", PAYMENTS_PATH),
            ("POST", PAYMENT_CHECK_PATH),
            ("POST", PAYMENT_CLOSE_PATH),
        }
        cash_route = route in {("POST", CASH_PATH), ("POST", CASH_UNDO_PATH), ("GET", TAKEN_PATH)}
        if not (appointment_route or follow_up_route or cash_route) and route not in {
            ("POST", WEBHOOK_PATH),
            ("POST", PAYMENT_PATH),
            ("GET", PAYMENT_PATH),
        }:
            raise NotFound("no such sandbox route")
        repo = _table()

        if route == ("POST", WEBHOOK_PATH):
            return _webhook(event, repo)
        access.hold_to_record(event, audit.audit_log().repository)
        principal = requests.principal_from(event)
        if appointment_route:
            # Imported here: the appointment flow builds on this module's helpers.
            from atria.services.payment_sandbox import appointment_payment

            # Staff who open or start a patient's payment are on the audit log.
            audit.begin()
            return audit.after(
                event, appointment_payment.route(event, repo, principal, function_arn)
            )
        if follow_up_route:
            from atria.services.payment_sandbox import unresolved

            audit.begin()
            return audit.after(event, unresolved.route(event, repo, principal))
        if cash_route:
            from atria.services.payment_sandbox import cash

            audit.begin()
            return audit.after(event, cash.route(event, repo, principal))
        permissions.require(principal, PERMISSION)
        attempt_id = _attempt_id(event)
        key = _payment_key(principal.tenant_id, attempt_id)
        if route == ("POST", PAYMENT_PATH):
            if event.get("body"):
                raise Invalid("the synthetic checkout takes no request body")
            row, created = _create(repo, key)
            return responses.response(201 if created else 200, _view(attempt_id, row))
        return responses.ok(_view(attempt_id, _status(repo, key)))
    except AtriaError as exc:
        if isinstance(exc, ProviderError):
            LOG.warning("Fapshi sandbox request failed with HTTP status %s", exc.provider_status)
        return responses.error(exc, request_id=getattr(context, "aws_request_id", None))
    except Exception as exc:
        # SDK and HTTP exceptions may include payloads. Log the type only.
        LOG.error("Sandbox request failed (%s)", type(exc).__name__)
        return responses.internal_error(getattr(context, "aws_request_id", None))
