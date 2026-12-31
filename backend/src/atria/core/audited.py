"""Which routes leave an entry in the audit log, and why the others do not (FR-PRV-06).

A table rather than something each service remembers, because a route that
forgot would be a gap in a legal record nobody would notice. Nothing here
depends on the rest of the application, so the infrastructure's tests can hold
it against the routes the API really serves.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Route:
    action: str
    kind: str
    subject_type: str
    subject_param: str | None = None
    """The path parameter naming the subject; None when the response names it."""
    subject_field: str | None = None
    """The response field naming the subject, for a create."""
    patient_data: bool = True
    """Recorded only when patients other than the actor are on it."""
    noted_only: bool = False
    """Recorded only when the service noted a change the hospital must be able to trace."""
    refreshes: bool = False
    """Read by a screen that refreshes itself: recorded once per viewing."""


READ = "READ"
WRITE = "WRITE"

VISIT_ACTIONS = (
    "reschedule",
    "confirm",
    "arrive",
    "start",
    "complete",
    "no-show",
    "undo",
    "left",
    "urgent",
    "invite-reply",
)

ROUTES: dict[tuple[str, str], Route] = {
    ("GET", "/appointments/{id}"): Route("appointment.read", READ, "APPOINTMENT", "id"),
    ("DELETE", "/appointments/{id}"): Route("appointment.cancel", WRITE, "APPOINTMENT", "id"),
    ("POST", "/appointments"): Route(
        "appointment.create", WRITE, "APPOINTMENT", subject_field="appointmentId"
    ),
    **{
        ("POST", f"/appointments/{{id}}/{name}"): Route(
            f"appointment.{name.replace('-', '_')}", WRITE, "APPOINTMENT", "id"
        )
        for name in VISIT_ACTIONS
    },
    # Care context (FR-PRV-10): a clinician reading a patient's answers is a
    # read of patient data like any other, and recorded as one.
    ("GET", "/appointments/{id}/care-context"): Route(
        "care_context.read", READ, "APPOINTMENT", "id"
    ),
    ("PUT", "/appointments/{id}/care-context"): Route(
        "care_context.write", WRITE, "APPOINTMENT", "id"
    ),
    # A concern a patient raised names their visit (ADR 0041).
    ("GET", "/feedback"): Route("feedback.read", READ, "FEEDBACK"),
    ("POST", "/feedback/{id}/handled"): Route("feedback.handled", WRITE, "APPOINTMENT", "id"),
    ("GET", "/appointments/{id}/payment"): Route(
        "payment.read", READ, "APPOINTMENT", "id", refreshes=True
    ),
    ("POST", "/appointments/{id}/payment"): Route("payment.start", WRITE, "APPOINTMENT", "id"),
    # Cash at the desk, and what was taken in a day (ADR 0036).
    ("POST", "/appointments/{id}/payment/cash"): Route("payment.cash", WRITE, "APPOINTMENT", "id"),
    ("POST", "/appointments/{id}/payment/cash/undo"): Route(
        "payment.cash_undo", WRITE, "APPOINTMENT", "id"
    ),
    ("GET", "/payments/taken"): Route("payment.taken", READ, "PAYMENTS", refreshes=True),
    # Payments nobody answered for name their patients and visits (ADR 0035).
    ("GET", "/payments"): Route("payment.list", READ, "PAYMENTS", refreshes=True),
    ("POST", "/payments/{id}/check"): Route("payment.check", WRITE, "PAYMENT", "id"),
    ("POST", "/payments/{id}/close"): Route("payment.close", WRITE, "PAYMENT", "id"),
    ("GET", "/appointments/{id}/ticket"): Route(
        "queue.ticket_read", READ, "APPOINTMENT", "id", refreshes=True
    ),
    ("GET", "/sessions/{id}/queue"): Route("queue.read", READ, "SESSION", "id", refreshes=True),
    ("POST", "/sessions/{id}/tickets"): Route("queue.ticket", WRITE, "SESSION", "id"),
    ("POST", "/sessions/{id}/next"): Route("queue.call_next", WRITE, "SESSION", "id"),
    ("POST", "/sessions/{id}/invites"): Route("queue.invite", WRITE, "SESSION", "id"),
    ("POST", "/clinics/{id}/sessions"): Route(
        "session.publish", WRITE, "CLINIC", "id", patient_data=False
    ),
    ("PATCH", "/clinics/{id}/queue-policy"): Route(
        "queue.policy_unit", WRITE, "CLINIC", "id", patient_data=False
    ),
    ("PATCH", "/sessions/{id}/policy"): Route(
        "queue.policy_session", WRITE, "SESSION", "id", patient_data=False
    ),
    ("PATCH", "/sessions/{id}"): Route(
        "session.doctors", WRITE, "SESSION", "id", patient_data=False
    ),
    ("POST", "/sessions/{id}/close"): Route(
        "session.close", WRITE, "SESSION", "id", patient_data=False
    ),
    ("GET", "/patients"): Route("patient.search", READ, "REGISTER"),
    ("GET", "/patients/{id}"): Route("patient.read", READ, "PATIENT", "id"),
    ("POST", "/patients"): Route(
        "patient.create", WRITE, "PATIENT", subject_field="patientProfileId"
    ),
    ("PUT", "/patients/{id}/guardian"): Route("patient.guardian_link", WRITE, "PATIENT", "id"),
    ("DELETE", "/patients/{id}/guardian"): Route("patient.guardian_end", WRITE, "PATIENT", "id"),
    ("PUT", "/patients/{id}/privacy-notice"): Route(
        "patient.privacy_notice", WRITE, "PATIENT", "id"
    ),
    ("POST", "/patients/{id}/account"): Route("patient.join_account", WRITE, "PATIENT", "id"),
    ("GET", "/clinicians/{id}/calendar"): Route("schedule.calendar", READ, "CLINICIAN", "id"),
    ("GET", "/clinics/{id}/day"): Route("schedule.day", READ, "CLINIC", "id"),
    ("PUT", "/clinicians/{id}/hours"): Route(
        "availability.hours", WRITE, "CLINICIAN", "id", patient_data=False
    ),
    ("POST", "/clinicians/{id}/time-off"): Route(
        "availability.time_off", WRITE, "CLINICIAN", "id", patient_data=False
    ),
    ("DELETE", "/clinicians/{id}/time-off/{groupId}"): Route(
        "availability.give_back", WRITE, "CLINICIAN", "id", patient_data=False
    ),
    ("POST", "/admin/staff"): Route(
        "staff.create", WRITE, "STAFF", subject_field="staffId", patient_data=False
    ),
    ("PATCH", "/admin/staff/{id}/roles"): Route(
        "staff.update_roles", WRITE, "STAFF", "id", patient_data=False
    ),
    ("PUT", "/admin/staff/{id}/priority-allowance"): Route(
        "staff.priority_allowance", WRITE, "STAFF", "id", patient_data=False
    ),
    ("POST", "/admin/staff/{id}/suspend"): Route(
        "staff.suspend", WRITE, "STAFF", "id", patient_data=False
    ),
    ("POST", "/admin/staff/{id}/reinstate"): Route(
        "staff.reinstate", WRITE, "STAFF", "id", patient_data=False
    ),
    ("DELETE", "/admin/staff/{id}"): Route(
        "staff.delete", WRITE, "STAFF", "id", patient_data=False
    ),
    ("POST", "/admin/staff/{id}/restore"): Route(
        "staff.restore", WRITE, "STAFF", "id", patient_data=False
    ),
    ("POST", "/admin/staff/{id}/authenticator"): Route(
        "staff.reset_authenticator", WRITE, "STAFF", "id", patient_data=False
    ),
    ("DELETE", "/admin/patients/{id}"): Route(
        "patient.delete", WRITE, "PATIENT", "id", patient_data=False
    ),
    ("POST", "/admin/patients/{id}/restore"): Route(
        "patient.restore", WRITE, "PATIENT", "id", patient_data=False
    ),
    # The message log names patients, their numbers and their visits (FR-MSG-05).
    ("GET", "/messages"): Route("message.log", READ, "MESSAGES", refreshes=True),
    ("GET", "/clinics/{id}/messages"): Route("message.log", READ, "MESSAGES", "id", refreshes=True),
    ("GET", "/admin/staff/{id}/clinician"): Route(
        "staff.read_profile", READ, "STAFF", "id", patient_data=False
    ),
    ("PATCH", "/admin/staff/{id}/clinician"): Route(
        "staff.update_profile", WRITE, "STAFF", "id", patient_data=False
    ),
    ("POST", "/admin/staff/{id}/temporary-password"): Route(
        "staff.reset_password", WRITE, "STAFF", "id", patient_data=False
    ),
    ("PATCH", "/admin/settings"): Route("settings.tenant", WRITE, "TENANT", patient_data=False),
    ("POST", "/admin/clinics"): Route(
        "settings.unit_create", WRITE, "CLINIC", subject_field="clinicId", patient_data=False
    ),
    ("PATCH", "/admin/clinics/{id}"): Route(
        "settings.unit", WRITE, "CLINIC", "id", patient_data=False
    ),
    ("DELETE", "/admin/clinics/{id}"): Route(
        "settings.unit_delete", WRITE, "CLINIC", "id", patient_data=False
    ),
    ("POST", "/admin/appointment-types"): Route(
        "settings.type_create",
        WRITE,
        "APPOINTMENT_TYPE",
        subject_field="appointmentTypeId",
        patient_data=False,
    ),
    ("POST", "/admin/intake-forms"): Route(
        "settings.form_create",
        WRITE,
        "INTAKE_FORM",
        subject_field="intakeFormId",
        patient_data=False,
    ),
    ("PUT", "/admin/intake-forms/{id}"): Route(
        "settings.form_change", WRITE, "INTAKE_FORM", "id", patient_data=False
    ),
    ("PATCH", "/admin/appointment-types/{id}"): Route(
        "settings.type_change", WRITE, "APPOINTMENT_TYPE", "id", patient_data=False
    ),
    ("PUT", "/admin/fee-bands/{id}"): Route(
        "settings.fee_band", WRITE, "FEE_BAND", "id", patient_data=False
    ),
    # A colleague's mobile can be the name they sign in with; the rest of
    # what they change about themselves is their own affair.
    ("PATCH", "/me"): Route(
        "staff.own_mobile", WRITE, "STAFF", patient_data=False, noted_only=True
    ),
    ("GET", "/audit/export"): Route("audit.export", READ, "AUDIT_LOG", patient_data=False),
}

# Every other route, and why nothing is written for it.
ITSELF = "written by the service itself, which records patients here and not only staff"
OWN = "the caller's own account, visits or device"
PUBLISHED = "what anybody who can book is shown: no patient, and nothing changes"
FIGURES = "counts only, no patient named"
CONSOLE = "the hospital's own set-up and accounts, read by those who run it"
UNRECORDED: dict[tuple[str, str], str] = {
    **dict.fromkeys(
        (
            ("GET", "/me"),
            ("DELETE", "/me"),
            ("POST", "/me/restore"),
            ("POST", "/me/email"),
            ("GET", "/me/push"),
            ("POST", "/me/push"),
            ("DELETE", "/me/push"),
            ("GET", "/me/children"),
            ("POST", "/me/children"),
            ("DELETE", "/me/children/{id}"),
            ("POST", "/me/guardian-code"),
            ("POST", "/me/phone/code"),
            ("POST", "/me/phone/verify"),
            ("GET", "/appointments/{id}/feedback"),
            ("POST", "/appointments/{id}/feedback"),
            ("GET", "/patients/me/appointments"),
            ("GET", "/clinicians/{id}/changes"),
            ("POST", "/clinicians/{id}/changes/seen"),
        ),
        OWN,
    ),
    # Asked before there is an account: the hospital's name alone (ADR 0049).
    ("GET", "/hospitals/{code}"): PUBLISHED,
    # services/booking/my_data.py
    ("POST", "/me/export"): ITSELF,
    **{
        ("GET", path): PUBLISHED
        for path in (
            "/clinics",
            "/clinicians",
            "/clinicians/{id}/slots",
            "/clinicians/{id}/availability",
            "/clinics/{id}/sessions",
            "/clinics/{id}/queue-policy",
            "/sessions/{id}",
            "/appointment-types",
        )
    },
    **{
        ("GET", path): FIGURES
        for path in (
            "/reports",
            "/clinics/{id}/report",
            "/clinics/{id}/roster",
            "/clinics/{id}/days",
            "/clinicians/{id}/days",
            "/capacity",
            "/messages/delivery",
            "/messages/usage",
            "/admin/staff/{id}/visits",
        )
    },
    **{
        ("GET", path): CONSOLE
        for path in ("/admin/staff", "/admin/settings", "/admin/intake-forms", "/audit")
    },
    ("GET", "/audit/changes"): "a summary of this log",
    ("POST", "/webhooks/fapshi"): "the payment gateway, which is nobody's account",
    ("GET", "/admin/payment-sandbox/{id}"): "a sandbox of made-up payments, absent in production",
    ("POST", "/admin/payment-sandbox/{id}"): "a sandbox of made-up payments, absent in production",
}
