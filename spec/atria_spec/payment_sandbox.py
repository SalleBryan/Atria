"""Contract for Fapshi payments and the development-only checkout tool.

ADR 0023 allows paying the visit fee through Fapshi. The development checkout
uses the same separate store and a fixed synthetic amount.
"""

PERMISSION = "payment_sandbox.use"
ENABLED_ENV = "FAPSHI_SANDBOX_ENABLED"
PAYMENT_PATH = "/admin/payment-sandbox/{id}"
# Pay one appointment's fee; the desk reads whether it was paid.
APPOINTMENT_PAYMENT_PATH = "/appointments/{id}/payment"
# The payments no check could settle, for the desk to follow up (ADR 0035).
PAYMENTS_PATH = "/payments"
PAYMENT_CHECK_PATH = "/payments/{id}/check"
PAYMENT_CLOSE_PATH = "/payments/{id}/close"
# Cash taken at the front desk, and everything taken in a day (ADR 0036).
CASH_PATH = "/appointments/{id}/payment/cash"
CASH_UNDO_PATH = "/appointments/{id}/payment/cash/undo"
TAKEN_PATH = "/payments/taken"
WEBHOOK_PATH = "/webhooks/fapshi"
TABLE_ENV = "FAPSHI_SANDBOX_TABLE"
SECRET_ENV = "FAPSHI_SANDBOX_SECRET_NAME"
# Holds only the payments on that list: a payment carries the key while it is unresolved.
UNRESOLVED_INDEX = "UnresolvedIndex"
# Every payment that came, cash or mobile, by the moment it was taken.
TAKEN_INDEX = "TakenIndex"
# One check per payment: the minutes to wait before each, the schedules' group, and the
# role that may start one.
CHECK_MINUTES_ENV = "PAYMENT_CHECK_MINUTES"
CHECK_SCHEDULES_ENV = "PAYMENT_CHECK_SCHEDULES"
CHECK_ROLE_ENV = "PAYMENT_CHECK_ROLE_ARN"
# Which Fapshi environment the function talks to, set per deployment like the SMS sender:
# sandbox.fapshi.com in development, live.fapshi.com in production.
HOST_ENV = "FAPSHI_HOST"
HOSTS = ("sandbox.fapshi.com", "live.fapshi.com")
WEBHOOK_HEADER = "x-wh-secret"

CURRENCY = "XAF"
TEST_AMOUNT = 500
REFERENCE_PREFIX = "atria-sandbox-"
PROVIDER_STATUSES = ("CREATED", "PENDING", "SUCCESSFUL", "FAILED", "EXPIRED")
