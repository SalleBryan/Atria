"""Atria Rev B role and permission model.

Single source for the API authoriser policy, the screen visibility rules, the
SRS permission matrix and the use case diagram actors. If a permission is not
listed here it does not exist.

Scope values
    own      the actor's own records only
    clinic   every record in the actor's clinic
    tenant   every record in the tenant
    none     refused

The authoriser is the enforcement point. Screens hide what a role cannot do;
the authoriser is what actually refuses it. D-10.
"""

from __future__ import annotations

ROLES = ["PATIENT", "RECEPTIONIST", "CLINICIAN", "CLINIC_MANAGER", "TENANT_ADMIN"]

ROLE_NOTES = {
 "PATIENT": "Held through a patient profile, never through a staff membership. "
            "A staff member acting on their own appointment gets this role only.",
 "RECEPTIONIST": "The front desk. Runs the day, never sees clinical context.",
 "CLINICIAN": "A bookable health professional. Sees care context for their own "
              "patients and nobody else's. Reads their hours and leave, and "
              "reports only a same-day absence of their own.",
 "CLINIC_MANAGER": "Runs one clinic. Sets the working hours and leave of every "
                   "clinician in it, and adds the rota, reporting and the "
                   "reschedule audit list on top of the receptionist's day.",
 "TENANT_ADMIN": "Runs the institution. Deliberately cannot read care context.",
}

# permission -> {role: scope}
MATRIX = {

 # ---- booking -------------------------------------------------------------
 "appointment.read":        {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 # A clinician books only themselves (user, 2026-10-05); colleagues are the
 # desk's to book. Walk-ins into a queue have their own permission below.
 "appointment.create":      {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "appointment.reschedule":  {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "appointment.cancel":      {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "appointment.check_in":    {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "appointment.mark_no_show":{"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},

 # ---- clinical context ----------------------------------------------------
 "care_context.read":       {"PATIENT":"own","RECEPTIONIST":"none","CLINICIAN":"own",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"none"},
 "care_context.write":      {"PATIENT":"own","RECEPTIONIST":"none","CLINICIAN":"own",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"none"},

 # ---- schedule ------------------------------------------------------------
 "availability.read":       {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 # Owner decision 2026-12-26 (ADR 0032): the unit manager alone sets working
 # hours, blocked time and leave. A clinician reads theirs.
 "availability.write":      {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 # Somebody who falls ill cannot wait for the manager: a clinician reports
 # themselves away, the desk anyone in the unit. Today only (SAME_DAY_ABSENCE).
 "absence.report":          {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "session.publish":         {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "session.disrupt":         {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "queue.read":              {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "queue.assign_next":       {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "queue.add_walk_in":       {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 # ADR 0022: who sets the queue rules, by level. The administrator sets the
 # tenant's defaults (through settings) and any unit's own; a unit manager sets
 # their unit's; the desk adjusts one running session for the day.
 "queue.configure":        {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "queue.tune_session":     {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 # ADR 0022 R4: the desk invites booked patients to come early, and records a
 # reply the patient gave by phone; a patient answers their own invitation.
 "queue.invite":           {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "queue.reply_invite":     {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"none"},
 # Owner decision 2026-11-13: only the receptionist marks a ticket urgent.
 "queue.mark_urgent":      {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"none"},

 # ---- people --------------------------------------------------------------
 "patient.read":            {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "patient.create":          {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"clinic",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "patient.update":          {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"none"},
 "patient.delete":          {"PATIENT":"own","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "staff.create":            {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "staff.update_roles":      {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "staff.suspend":           {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 # A fresh temporary password for an account whose first one expired, or a
 # colleague who forgot theirs. Shown once to the administrator (2026-10-06).
 "staff.reset_password":    {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 # A clinician's professional details (specialty, Order registration,
 # languages), corrected after creation: a typo stayed on the directory for
 # good (2026-10-07).
 "staff.update_profile":    {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "priority_allowance.grant":{"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},

 # ---- institution ---------------------------------------------------------
 "clinic.manage":           {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "appointment_type.manage": {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "fee_band.manage":         {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "region_pack.choose":      {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
 "feature_flag.set":        {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},

 # ---- quality and money ---------------------------------------------------
 "feedback.submit":         {"PATIENT":"own","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"none"},
 "feedback.read":           {"PATIENT":"own","RECEPTIONIST":"none","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "fee_ledger.read":         {"PATIENT":"own","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},

 # ---- oversight -----------------------------------------------------------
 "audit.read":              {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "report.read":             {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "message.send":            {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"own",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 # The message log, failed reminders first, so the desk can phone those
 # patients (FR-MSG-05), and the delivery figures (FR-MSG-06).
 "message.read":            {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 # A mobile payment Fapshi never answered for: the desk finds out what became
 # of it (ADR 0035). Nobody can mark one paid.
 "payment.resolve":         {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 # Owner decision 2026-12-26 (ADR 0036): the receptionist records a fee paid in
 # cash, and takes back one recorded by mistake.
 "payment.take_cash":       {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"none"},
 # What was taken, in cash and by mobile money, with its totals.
 "payment.read":            {"PATIENT":"none","RECEPTIONIST":"clinic","CLINICIAN":"none",
                             "CLINIC_MANAGER":"clinic","TENANT_ADMIN":"tenant"},
 "payment_sandbox.use":     {"PATIENT":"none","RECEPTIONIST":"none","CLINICIAN":"none",
                             "CLINIC_MANAGER":"none","TENANT_ADMIN":"tenant"},
}

# Rules the matrix alone cannot express. Evaluated by the authoriser after the
# matrix grants, and able only to refuse. D-10.
# Powers the matrix grants for features still to come: no route asks for them,
# so the Roles page does not list them (backend/tests/core/test_permissions.py).
NOT_BUILT = ("patient.update", "message.send", "feedback.submit", "feedback.read")

GUARD_RULES = [
 ("SELF_SUBJECT_DROPS_STAFF_SCOPE",
  "Where the actor's personId equals the subject's personId, every staff scope "
  "is dropped and only the PATIENT row applies. A staff member can never act on "
  "their own appointment through staff tooling."),
 ("SERVER_ASSIGNED_ORDER",
  "Queue position and slot allocation are derived from the request timestamp on "
  "the server. A client supplied position or ordering field is rejected, not "
  "ignored."),
 ("NO_SELF_BENEFITING_RESCHEDULE",
  "A staff action that moves another patient later is refused where the actor "
  "holds an appointment in the same session or the adjoining slot window. A "
  "CLINIC_MANAGER may still perform it, which keeps genuine cases possible."),
 ("REASONED_AND_AUDITED",
  "Every staff initiated reschedule or cancellation requires a reason and writes "
  "an AUDIT_ENTRY. Where the actor holds an appointment in the affected window "
  "the entry carries POTENTIAL_SELF_BENEFIT for the clinic manager's weekly list."),
 ("SAME_DAY_ABSENCE",
  "absence.report covers the current day only. A longer or later absence is "
  "leave, which needs availability.write, so the unit manager decides it. The "
  "same line is drawn when an absence is taken back. ADR 0032."),
 ("BOUNDED_PRIORITY",
  "Staff priority exists only as a PRIORITY_ALLOWANCE granted by a tenant "
  "administrator, with a monthly quota, visible on the admin dashboard. There is "
  "no implicit staff priority anywhere."),
 ("REGION_REFUSES_FEE_LINK",
  "Setting tenant.ratingAffectsFee is refused where the region pack's "
  "allowsRatingFeeLink is false. Enforced in the region pack, not the screen, so "
  "it cannot be bypassed through the API. D-11."),
 ("TENANT_ADMIN_NEVER_READS_CARE_CONTEXT",
  "care_context.read is none for TENANT_ADMIN and there is no override. The "
  "administrative role and the clinical role are separated on purpose."),
]

# Where each role lands after sign in, and what the role switcher offers.
LANDING = {
 "PATIENT": "Upcoming visits",
 "RECEPTIONIST": "Today at this clinic",
 "CLINICIAN": "My calendar",
 "CLINIC_MANAGER": "Clinic overview and rota",
 "TENANT_ADMIN": "Tenant overview",
}

# Fields the create user flow requires, by role. Enforced in the service, not
# only the form.
REQUIRED_ON_CREATE = {
 "RECEPTIONIST":   ["givenName", "familyName", "phoneE164", "clinicId"],
 "CLINICIAN":      ["givenName", "familyName", "phoneE164", "clinicId",
                    "specialty", "registrationYear", "ordreNumber", "languages"],
 "CLINIC_MANAGER": ["givenName", "familyName", "phoneE164", "clinicId"],
 "TENANT_ADMIN":   ["givenName", "familyName", "phoneE164", "email"],
}


def scope_for(role: str, permission: str) -> str:
    return MATRIX.get(permission, {}).get(role, "none")


def permissions_for(role: str) -> dict[str, str]:
    return {p: r[role] for p, r in MATRIX.items() if r[role] != "none"}


if __name__ == "__main__":
    print(f"{len(MATRIX)} permissions, {len(ROLES)} roles, {len(GUARD_RULES)} guard rules")
    for r in ROLES:
        print(f"  {r:<16} {len(permissions_for(r)):>2} permissions, lands on {LANDING[r]}")
