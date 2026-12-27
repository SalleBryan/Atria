/**
 * A stand-in for the Atria API, for the development preview only.
 *
 * It answers the routes the patient screens call with invented data, in the
 * same shapes as spec/openapi/atria.yaml, and keeps bookings and
 * cancellations in memory, so a screen can be looked at, clicked through and
 * checked without anyone signing in. Every name is invented. Nothing here is
 * imported outside src/dev, and src/dev is only loaded by the dev server.
 *
 * Hospital time is UTC+1 all year (Africa/Douala has no daylight saving), so
 * local times are built with a fixed offset.
 */

import { APPOINTMENT_TYPES, CLINICIANS, FEE_BANDS, HOSPITAL, INTAKE_FORMS, TENANT_SETTINGS, UNITS } from "../generated/hospital";
import type { AuditEntry } from "../staff/auditView";

const OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const GRID = 10;

/**
 * The demonstration hospital as the development tenant is seeded with it
 * (atria_spec.hospital, generated): its outpatient units, appointment types
 * and invented staff. Unit phone numbers are fictional.
 */
const clinics = UNITS.map((unit, i) => ({
  clinicId: unit.clinicId,
  name: unit.name,
  address: HOSPITAL.address,
  phone: `+1 202 555 01${String(47 + i).padStart(2, "0")}`,
  description: unit.description,
  services: [...unit.services],
  openingHours: unit.openingHours as Record<string, { start: string; end: string }>,
  // An invented site plan: blocks A to D around the main gate, three units a
  // block, so the hospital map has something to draw in development.
  location: {
    building: `Block ${"ABCD"[Math.floor(i / 3) % 4]}`,
    floor: i % 3 === 0 ? "Ground floor" : i % 3 === 1 ? "First floor" : "Ground floor, east wing",
    directions: `From the main gate, follow the ${["blue", "green", "yellow", "red"][Math.floor(i / 3) % 4]} line to Block ${"ABCD"[Math.floor(i / 3) % 4]}.`,
    lat: (4.1532 + (Math.floor(i / 3) % 2) * 0.0011 - (i % 3) * 0.00022).toFixed(6),
    lng: (9.2406 + Math.floor(i / 6) * 0.0014 + (i % 3) * 0.00035).toFixed(6),
  },
}));

function band(year: number): string {
  const years = new Date().getUTCFullYear() - year;
  return years >= 20 ? "SENIOR" : years >= 10 ? "EXPERIENCED" : years >= 3 ? "ESTABLISHED" : "RECENT";
}

const clinicians = CLINICIANS.map((c) => ({
  clinicianProfileId: `s-${c.familyName.toLowerCase()}`,
  clinicId: c.clinicId,
  givenName: c.givenName,
  familyName: c.familyName,
  specialty: c.specialty,
  qualifications: [],
  registrationYear: c.registrationYear,
  seniorityBand: band(c.registrationYear),
  languages: [...c.languages],
}));

/** Corrections made in the preview to a clinician's details, by staff ID. */
const clinicianDetails = new Map<string, Record<string, unknown>>();

interface MockType {
  appointmentTypeId: string;
  code: string | null;
  name: string;
  serviceLine: string;
  durationUnits: number | null;
  bufferUnits: number;
  bookableBy: string;
  clinicIds: string[] | null;
  feeBandId: string;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  cancellationWindowMinutes: number;
  active: boolean;
  intakeFormId?: string | null;
}

// Intake forms (atria.data.intake), each at version 1, and the care context
// patients have given (services/booking/care.py), kept in memory.
const intakeForms: { intakeFormId: string; name: string; version: number; fields: unknown[] }[] = INTAKE_FORMS.map((f) => ({
  intakeFormId: f.intakeFormId,
  name: f.name,
  version: 1,
  fields: JSON.parse(JSON.stringify(f.fields)) as unknown[],
}));
const careContexts: Record<string, { answers: Record<string, unknown>; submittedAt: string; formVersion: number }> = {};
const formOf = (typeId: unknown) => {
  const id = types.find((t) => t.appointmentTypeId === typeId)?.intakeFormId;
  return intakeForms.find((f) => f.intakeFormId === id) ?? null;
};

const types: MockType[] = APPOINTMENT_TYPES.map((t) => ({
  appointmentTypeId: t.appointmentTypeId,
  code: t.code,
  name: t.name,
  serviceLine: t.serviceLine,
  durationUnits: t.durationUnits,
  bufferUnits: t.bufferUnits,
  bookableBy: t.bookableBy,
  clinicIds: "clinicIds" in t ? [...t.clinicIds] : null,
  feeBandId: t.feeBandId,
  minNoticeMinutes: 30,
  maxAdvanceDays: 60,
  cancellationWindowMinutes: 1440,
  active: true,
  intakeFormId: "intakeFormId" in t ? t.intakeFormId : null,
}));

// The tenant's settings and fee bands (atria.services.admin.settings).
const tenant: Record<string, unknown> = {
  tenantId: "t-cm-001",
  name: HOSPITAL.name,
  regionPackCode: "CM",
  ...TENANT_SETTINGS,
  childrenPerGuardian: 10,
  phoneCodeMinutes: 10,
  phoneCodeWaitSeconds: 60,
  phoneCodesPerNumber: 3,
  phoneCodesPerDay: 20,
  feedbackWindowDays: 14,
  feedbackLeastAnswers: 5,
  queueHoldMinutes: 5,
  queueLateGraceMinutes: 15,
  queueMaxBypass: 1,
  queueInviteLeadMinutes: 5,
  queueInviteFanout: 3,
  queueInviteOpenMinutes: 20,
  queueEarlyCallInvites: "desk",
  languages: [...TENANT_SETTINGS.languages],
  firstAppointmentAt: "2026-09-19T08:12:40Z",
};
const feeBands = FEE_BANDS.map((b) => ({
  ...b,
  scheduleReference: "Atria fair rates, 2026-09-26",
  effectiveFrom: "2026-09-26",
}));
// The fee in force for a type, as the live queue shows the desk (services/booking/fees.py).
/** Three mobile payments nobody answered for, in the unit whose desk is previewed. */
let waitingPayments: (Record<string, unknown> & { paymentId: string; reason: string; listed: boolean })[] | null = null;
function unresolvedPayments() {
  if (waitingPayments) return waitingPayments;
  const params = new URLSearchParams(window.location.search);
  const none = params.get("payments") === "none" || params.has("fresh");
  const unit = params.get("as")?.startsWith("opd") ? "u-rhb-opd" : "u-rhb-medicine";
  const visits = [...todayQueue, ...appointments].filter((a) => a.clinicId === unit).slice(0, 3);
  waitingPayments = none
    ? []
    : visits.map((a, i) => ({
        paymentId: `atria-sandbox-preview-${i + 1}`,
        reason: i === 2 ? "PAID_AGAIN" : "UNANSWERED",
        since: iso(new Date(Date.now() - (3 - i) * 3600000)),
        startedAt: iso(new Date(Date.now() - (28 - i * 2) * 3600000)),
        amountMinor: deskFee(a.appointmentTypeId)?.amountMinor ?? 5000,
        currency: "XAF",
        payerPhone: `6.. ... ${412 + i * 91}`,
        transId: null,
        visit: {
          appointmentId: a.appointmentId,
          reference: a.reference,
          startAt: a.startAt,
          state: a.state,
          clinicId: a.clinicId,
          patientProfileId: a.patientProfileId,
        },
        patient: patients[String(a.patientProfileId)] ?? { givenName: null, familyName: null },
        listed: true,
      }));
  return waitingPayments;
}

/** Sandbox payments in the preview, kept for the tab so the desk persona sees what the patient paid. */
type SandboxPayment = Record<string, unknown> & { status: string; paid: boolean; amount: number };
function sandboxPayments(): Record<string, SandboxPayment> {
  try {
    return JSON.parse(sessionStorage.getItem("atria.preview.payments") ?? "{}") as Record<string, SandboxPayment>;
  } catch {
    return {};
  }
}
function saveSandboxPayments(payments: Record<string, SandboxPayment>) {
  try {
    sessionStorage.setItem("atria.preview.payments", JSON.stringify(payments));
  } catch {
    // A preview without storage simply forgets the payment on reload.
  }
}
type TakenRow = Record<string, unknown> & {
  method: string;
  standing: string;
  amountMinor: number;
  takenAt: string;
  visit: Record<string, unknown>;
};
/** What a few made-up days brought in (ADR 0036): `payments=none` and `fresh` show a unit that took nothing. */
let earlierTaken: TakenRow[] | null = null;
/** Cash undone in this tab: it stays on the list, whatever is paid after it. */
const undoneCash: TakenRow[] = [];
const takenRow = (a: Record<string, unknown>, more: Partial<TakenRow>): TakenRow => ({
  paymentId: `atria-sandbox-taken-${String(a.appointmentId)}`,
  method: "CASH",
  standing: "TAKEN",
  amountMinor: deskFee(a.appointmentTypeId)?.amountMinor ?? 5000,
  currency: "XAF",
  takenAt: iso(new Date()),
  takenBy: null,
  payerPhone: null,
  undoneAt: null,
  undoneBy: null,
  undoneReason: null,
  patient: patients[String(a.patientProfileId)] ?? { givenName: null, familyName: null },
  ...more,
  visit: {
    appointmentId: a.appointmentId,
    reference: a.reference ?? null,
    startAt: a.startAt,
    clinicId: a.clinicId,
    patientProfileId: a.patientProfileId,
  },
});
function takenPayments(): TakenRow[] {
  const params = new URLSearchParams(window.location.search);
  const all = [...todayQueue, ...appointments] as Record<string, unknown>[];
  if (!earlierTaken) {
    const none = params.get("payments") === "none" || params.has("fresh");
    const priced = all.filter((a) => (deskFee(a.appointmentTypeId)?.amountMinor ?? 0) > 0 && !sandboxPayments()[String(a.appointmentId)]);
    // Every unit has some, but for the first visits, left for the desk to take cash for.
    const units = [...new Set(priced.map((a) => a.clinicId))];
    const shown = units.flatMap((unit) =>
      priced
        .filter((a) => a.clinicId === unit)
        .slice(3, 21)
        .map((a, i) => [a, i] as const),
    );
    const midnight = new Date(`${clinicDate(new Date())}T00:00:00+01:00`).getTime();
    earlierTaken = none
      ? []
      : shown.map(([a, i]) => {
          // Up to a dozen today, then a few on each day before.
          const ago = i < 9 ? 0 : 1 + ((i - 9) % 4);
          const at = ago
            ? midnight - ago * 86400000 + (8 + (i % 7)) * 3600000 + i * 60000
            : Math.max(midnight, Date.now() - (i + 1) * 25 * 60000);
          const mobile = i % 3 === 1;
          return takenRow(a, {
            takenAt: iso(new Date(at)),
            ...(mobile
              ? {
                  method: "MOBILE_MONEY",
                  payerPhone: `6.. ... ${217 + i * 37}`,
                  standing: i === 4 ? "GIVEN_BACK" : i === 7 ? "PAID_AGAIN" : "TAKEN",
                }
              : { takenBy: "Brenda Ngwa" }),
            ...(i === 3
              ? { standing: "UNDONE", undoneAt: iso(new Date(at + 6 * 60000)), undoneBy: "Brenda Ngwa", undoneReason: "Wrong patient" }
              : {}),
          });
        });
  }
  const here = Object.entries(sandboxPayments()).flatMap(([id, p]) => {
    const visit = all.find((a) => a.appointmentId === id);
    if (!visit || !p.paid) return [];
    const cash = p.method === "CASH";
    return [
      takenRow(visit, {
        method: cash ? "CASH" : "MOBILE_MONEY",
        amountMinor: p.amount,
        takenAt: String(p.takenAt ?? p.startedAt),
        takenBy: cash ? p.takenBy : null,
        payerPhone: p.payerPhone ?? null,
      }),
    ];
  });
  return [...here, ...undoneCash, ...earlierTaken].sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}
const deskFee = (typeId: unknown) => {
  const band = feeBands.find((b) => b.feeBandId === types.find((t) => t.appointmentTypeId === typeId)?.feeBandId);
  return band ? { amountMinor: band.baseAmountMinor, currency: "XAF" } : null;
};
const regionPack = {
  code: "CM",
  currency: "XAF",
  dialCode: "+237",
  languages: ["fr", "en"],
  timezone: "Africa/Douala",
  allowsRatingFeeLink: false,
};

const sandboxAttempts = new Set<string>();

function settingsOverview() {
  const locked = Boolean(tenant.firstAppointmentAt);
  return {
    tenant: {
      ...tenant,
      regionPackLocked: locked,
      lockReason: locked
        ? `Locked since the first appointment on 19 September 2026. Bookings were made against this pack's currency, phone rules and clock.`
        : null,
    },
    regionPack,
    paymentSandboxEnabled: true,
    clinics,
    appointmentTypes: types,
    feeBands,
    intakeForms,
  };
}

/** A clinic-local wall time, days from today, as a UTC instant. */
function local(daysFromToday: number, hour: number, minute = 0): Date {
  const now = new Date(Date.now() + OFFSET_MS);
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysFromToday, hour, minute);
  return new Date(day - OFFSET_MS);
}

const iso = (instant: Date) => instant.toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * Dr Tabi's leave, next Monday to Friday: the one source the roster, free
 * times and the administrator's coming week all read, where each once had
 * its own (audit 2026-10-05).
 */
function leaveWeek(): { from: string; to: string } {
  const monday = new Date(Date.now() + OFFSET_MS);
  monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
  const day = (n: number) => new Date(monday.getTime() + n * 86400000).toISOString().slice(0, 10);
  return { from: day(0), to: day(4) };
}
const onLeave = (clinicianId: string, date: string) => {
  const { from, to } = leaveWeek();
  const asked = new URLSearchParams(window.location.search);
  if (asked.get("as") === "manager" && asked.get("day") === "busy" && clinicianId === "s-bello") return true;
  return clinicianId === "s-tabi" && date >= from && date <= to;
};

let sequence = 4821;
function appointment(
  clinician: string,
  type: string,
  start: Date,
  state: string,
  createdDaysAgo: number,
  who: { patient?: string; bookedByRole?: string; channel?: string } = {},
): Record<string, unknown> {
  const clinic = clinicians.find((c) => c.clinicianProfileId === clinician)?.clinicId;
  const duration = (types.find((t) => t.appointmentTypeId === type)?.durationUnits ?? 3) * GRID;
  sequence += 137;
  return {
    appointmentId: `a-${sequence}`,
    reference: `APT-${sequence}`,
    tenantId: "t-cm-001",
    clinicId: clinic,
    patientProfileId: who.patient ?? "pp-preview",
    appointmentTypeId: type,
    clinicianProfileId: clinician,
    sessionId: null,
    startAt: iso(start),
    endAt: iso(new Date(start.getTime() + duration * 60000)),
    state,
    channel: who.channel ?? "WEB",
    bookedByPersonId: "p-preview",
    bookedByRole: who.bookedByRole ?? "PATIENT",
    referralId: null,
    careContextId: null,
    version: 1,
    createdAt: iso(new Date(Date.now() - createdDaysAgo * DAY_MS)),
  };
}

/** The people on the staff side's lists. Invented, like everything here. */
const patients: Record<string, { givenName: string; familyName: string }> = {
  "pp-preview": { givenName: "Amina", familyName: "Ngo" },
  "pp-child-1": { givenName: "Junior", familyName: "Ngo" },
  "pp-tagne": { givenName: "Brice", familyName: "Tagne" },
  "pp-ekambi": { givenName: "Chantal", familyName: "Ekambi" },
  "pp-foka": { givenName: "Didier", familyName: "Foka" },
  "pp-nana": { givenName: "Estelle", familyName: "Nana" },
  "pp-mvondo": { givenName: "Fabrice", familyName: "Mvondo" },
  "pp-atangana": { givenName: "Gisele", familyName: "Atangana" },
  "pp-kamga": { givenName: "Herve", familyName: "Kamga" },
  "pp-beyala": { givenName: "Ines", familyName: "Beyala" },
  "pp-essomba": { givenName: "Joel", familyName: "Essomba" },
  "pp-makane": { givenName: "Makane", familyName: "Thanksgiving" },
  "pp-salle": { givenName: "Salle Yimnai", familyName: "Nzume" },
};

const desk = { bookedByRole: "RECEPTIONIST", channel: "WALK_IN" };

/**
 * The register (atria.services.patients.register): the patients above with
 * invented patient numbers and fictional 555-01xx numbers, so nothing here
 * reaches a real phone.
 */
const register = Object.entries(patients).map(([id, name], i) => ({
  patientProfileId: id,
  ...name,
  phoneE164: `+1202555${String(1100 + i * 7)}`,
  patientNumber: `${TENANT_SETTINGS.patientNumberPrefix}-${String(120 + i * 13).padStart(6, "0")}`,
  dateOfBirth: `${1958 + ((i * 7) % 60)}-${String(1 + (i % 12)).padStart(2, "0")}-${String(3 + i).padStart(2, "0")}`,
  email: i === 0 ? "amina.ngo@example.com" : null,
  preferredLanguage: i % 3 === 0 ? "fr" : "en",
  hasAccount: i % 2 === 0,
  phoneVerified: i % 2 === 0,
  emailVerified: i === 0,
  source: i % 2 === 0 ? "SELF" : "DESK",
  createdAt: "2026-09-19T08:12:40Z",
}));
let registerNext = 300;

function fold(text: string) {
  return text
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9 ]/g, "")
    .toLowerCase()
    .trim();
}

// Sessions and the outpatient queue (atria.services.booking.queue), for the
// general outpatient department: this morning and afternoon, and the week ahead.
interface MockSession {
  sessionId: string;
  clinicId: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  rosteredClinicianCount: number;
  expectedThroughputPerHour: string;
  actualThroughputPerHour: string | null;
  capacity: number;
  issuedTickets: number;
  /** Places given back (cancelled, or never used). */
  cancelledTickets?: number;
  status: string;
}
/**
 * The outpatient queue in the states the desk meets:
 *     &queue=none     no session today         &queue=closed  none in the fortnight
 *     &queue=empty    nobody has a place yet   &queue=done    everyone has been seen
 *     &queue=absent   nobody is here           &queue=held    the doctor waits for place 4
 *     &queue=heldsoon the next free doctor waits for place 4
 *     &queue=breach   a call runs past place 4's window
 *     &queue=broken   the queue cannot be read
 *     &queue=mixed    place 1 left before being seen, place 2 did not come
 */
const queueShown = new URLSearchParams(window.location.search).get("queue");
/** Booking for a patient, as it looks on a bad day: ?book=full | nodoctors | broken. */
const bookShown = new URLSearchParams(window.location.search).get("book");
const opdSessions: MockSession[] = [];
for (let d = queueShown === "none" ? 1 : 0; d < (queueShown === "closed" ? 0 : 7); d += 1) {
  const date = new Date(Date.now() + OFFSET_MS + d * DAY_MS).toISOString().slice(0, 10);
  const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  // Sundays are closed, except today, so the preview always has a queue to show.
  if (weekday === 6 && d > 0) continue;
  for (const [start, end, rostered] of weekday === 5
    ? [["08:00", "12:00", 2]]
    : [
        ["07:30", "12:00", 3],
        ["13:00", "16:30", 2],
      ]) {
    const hours =
      (Number(String(end).slice(0, 2)) * 60 +
        Number(String(end).slice(3)) -
        Number(String(start).slice(0, 2)) * 60 -
        Number(String(start).slice(3))) /
      60;
    opdSessions.push({
      sessionId: `se-${date}-${String(start).replace(":", "")}`,
      clinicId: "u-rhb-opd",
      sessionDate: date,
      startTime: String(start),
      endTime: String(end),
      rosteredClinicianCount: Number(rostered),
      expectedThroughputPerHour: "4.5",
      actualThroughputPerHour: null,
      capacity: Math.floor(hours * Number(rostered) * 4.5),
      issuedTickets: d === 0 ? (queueShown === "empty" ? 0 : 14) : Math.max(0, 9 - d * 2),
      status: d === 0 && start === "07:30" ? "RUNNING" : "OPEN",
    });
  }
}
const sessionView = (s: MockSession) => ({
  ...s,
  taken: s.issuedTickets - (s.cancelledTickets ?? 0),
  remaining: Math.max(0, s.capacity - s.issuedTickets + (s.cancelledTickets ?? 0)),
  partOfDay: Number(s.startTime.slice(0, 2)) < 12 ? "MORNING" : "AFTERNOON",
});

// ADR 0022, as core/queue.py works it out: who a free doctor takes, who is due and absent, who is late.
type QueueKnob =
  "holdMinutes" | "lateGraceMinutes" | "maxBypass" | "inviteLeadMinutes" | "inviteFanout" | "inviteOpenMinutes" | "earlyCallInvites";
type KnobValue = number | string;
const policyLevels: Record<"tenant" | "unit" | "session", Partial<Record<QueueKnob, KnobValue>>> = {
  tenant: {
    holdMinutes: 5,
    lateGraceMinutes: 15,
    maxBypass: 1,
    inviteLeadMinutes: 5,
    inviteFanout: 3,
    inviteOpenMinutes: 20,
    earlyCallInvites: "desk",
  },
  unit: {},
  session: {},
};
/** The rules in force and the level that set each, the most specific winning (core/queue.py::resolve_policy). */
function policyView(withSession = true) {
  const values: Record<QueueKnob, KnobValue> = {
    holdMinutes: 5,
    lateGraceMinutes: 15,
    maxBypass: 1,
    inviteLeadMinutes: 5,
    inviteFanout: 3,
    inviteOpenMinutes: 20,
    earlyCallInvites: "desk",
  };
  const source: Record<string, string> = Object.fromEntries(Object.keys(values).map((name) => [name, "default"]));
  for (const level of withSession ? (["tenant", "unit", "session"] as const) : (["tenant", "unit"] as const)) {
    for (const name of Object.keys(values) as QueueKnob[]) {
      const value = policyLevels[level][name];
      if (value !== undefined) {
        values[name] = value;
        source[name] = level;
      }
    }
  }
  return { ...values, source } as Record<QueueKnob, KnobValue> & { source: Record<string, string> };
}
const queuePolicy = new Proxy({} as Record<QueueKnob, number>, { get: (_t, name) => Number(policyView()[name as QueueKnob]) });

/** An early-call invitation as the API shows it (core/queue.py::invite_view). */
function inviteStatus(t: Record<string, unknown>, nowMs: number): string | null {
  if (!t.inviteSentAt) return null;
  if (t.inviteAnswer === "YES") return "accepted";
  if (t.inviteAnswer === "NO") return "declined";
  return nowMs >= ticketTime(t, "inviteExpiresAt") ? "expired" : "open";
}
function inviteView(t: Record<string, unknown>, nowMs: number) {
  const status = inviteStatus(t, nowMs);
  if (!status) return null;
  return {
    status,
    sentAt: t.inviteSentAt,
    expiresAt: t.inviteExpiresAt,
    answer: t.inviteAnswer ?? null,
    eta: t.inviteEta ?? null,
  };
}
/** Who the desk may invite now: nobody here, a doctor free, room under the fan-out, never invited before. */
function inviteTargets(tickets: Record<string, unknown>[], nowMs: number, rostered: number): Record<string, unknown>[] {
  const policy = policyView();
  if (Number(policy.inviteFanout) <= 0 || tickets.some((t) => t.state === "ARRIVED")) return [];
  if (tickets.filter((t) => t.state === "IN_CONSULTATION").length >= rostered) return [];
  const pending = tickets.filter((t) => {
    const status = inviteStatus(t, nowMs);
    return status === "open" || (status === "accepted" && ticketTime(t, "inviteEta") > nowMs);
  }).length;
  return tickets
    .filter((t) => waitingState(t) && !t.inviteSentAt)
    .sort((a, b) => Number(a.position) - Number(b.position))
    .slice(0, Math.max(0, Number(policy.inviteFanout) - pending));
}
function writeInvites(targets: Record<string, unknown>[], nowMs: number, by: string) {
  const openMinutes = Number(policyView().inviteOpenMinutes);
  for (const t of targets) {
    t.inviteSentAt = new Date(nowMs).toISOString();
    t.inviteExpiresAt = new Date(nowMs + openMinutes * 60000).toISOString();
    t.inviteBy = by;
  }
}
const ticketTime = (t: Record<string, unknown>, field: string): number => Date.parse(String(t[field] ?? ""));
const waitingState = (t: Record<string, unknown>) => ["BOOKED", "CONFIRMED", "RESCHEDULED"].includes(String(t.state));
function ticketLate(t: Record<string, unknown>, nowMs: number): boolean {
  if (t.lateAt) return true;
  const end = ticketTime(t, "arrivalWindowEnd");
  const reference = t.arrivedAt ? ticketTime(t, "arrivedAt") : nowMs;
  if (!Number.isNaN(end) && reference > end + queuePolicy.lateGraceMinutes * 60000) return true;
  return !!t.holdStartedAt && nowMs >= ticketTime(t, "holdStartedAt") + queuePolicy.holdMinutes * 60000;
}
function mockNextCall(tickets: Record<string, unknown>[], nowMs: number, override: boolean) {
  const here = tickets.filter((t) => t.state === "ARRIVED");
  if (!here.length) return { candidate: null, bypassed: [] as Record<string, unknown>[], hold: null as Record<string, unknown> | null };
  const rank = (t: Record<string, unknown>) => (t.urgent ? 0 : ticketLate(t, nowMs) ? 2 : 1) * 1e6 + Number(t.position);
  const candidate = [...here].sort((a, b) => rank(a) - rank(b))[0]!;
  if (candidate.urgent || ticketLate(candidate, nowMs)) return { candidate, bypassed: [], hold: null };
  const bypassed: Record<string, unknown>[] = [];
  const blocking: Record<string, unknown>[] = [];
  for (const t of tickets) {
    if (!waitingState(t) || Number(t.position) >= Number(candidate.position)) continue;
    if (ticketTime(t, "arrivalWindowStart") > nowMs || ticketLate(t, nowMs)) continue;
    if (override || Number(t.bypassCount ?? 0) < queuePolicy.maxBypass) bypassed.push(t);
    else blocking.push(t);
  }
  if (blocking.length) {
    const first = blocking.sort((a, b) => Number(a.position) - Number(b.position))[0]!;
    if (!first.holdStartedAt) first.holdStartedAt = new Date(nowMs).toISOString();
    const until = new Date(ticketTime(first, "holdStartedAt") + queuePolicy.holdMinutes * 60000).toISOString();
    return {
      candidate: null,
      bypassed: [],
      hold: { appointmentId: first.appointmentId, position: first.position, until, running: queueShown !== "heldsoon" },
    };
  }
  return { candidate, bypassed, hold: null };
}
function ticketFlags(t: Record<string, unknown>, nowMs: number) {
  const waiting = waitingState(t);
  return {
    due: waiting && ticketTime(t, "arrivalWindowStart") <= nowMs,
    late: waiting || t.state === "ARRIVED" ? ticketLate(t, nowMs) : false,
    bypassCount: Number(t.bypassCount ?? 0),
    urgent: !!t.urgent,
    invite: inviteView(t, nowMs),
  };
}
const queueNames = Object.keys(patients);
// Today's first session's tickets, as appointments.
const todayQueue: Record<string, unknown>[] = [];
{
  const first = opdSessions[0];
  if (first && queueShown !== "none") {
    for (let n = 1; n <= first.issuedTickets; n += 1) {
      const window = new Date(Date.parse(`${first.sessionDate}T${first.startTime}:00Z`) - OFFSET_MS + (n - 1) * 13 * 60000 - 10 * 60000);
      todayQueue.push({
        appointmentId: `a-q${n}`,
        reference: `APT-Q${1000 + n}`,
        tenantId: "t-cm-001",
        clinicId: "u-rhb-opd",
        patientProfileId: queueNames[n % queueNames.length],
        appointmentTypeId: "at-gen-consult",
        clinicianProfileId: n <= 3 ? ["s-mbua", "s-nkwelle", "s-fomum"][n - 1] : null,
        sessionId: first.sessionId,
        position: n,
        startAt: iso(window),
        endAt: iso(new Date(window.getTime() + 30 * 60000)),
        // Places 4 to 7 have windows around now, so the preview always shows someone due.
        arrivalWindowStart: iso(n >= 4 && n <= 7 ? new Date(Date.now() + (n - 4) * 6 * 60000 - 14 * 60000) : window),
        arrivalWindowEnd: iso(
          n >= 4 && n <= 7 ? new Date(Date.now() + (n - 4) * 6 * 60000 + 16 * 60000) : new Date(window.getTime() + 30 * 60000),
        ),
        // Place 4 booked online and not here yet while 5 and 6 are on site: the case ADR 0022 is about.
        state: n <= 2 ? "COMPLETED" : n === 3 ? "IN_CONSULTATION" : n === 4 ? "BOOKED" : n <= 6 ? "ARRIVED" : "BOOKED",
        channel: n % 3 === 0 ? "WALK_IN" : "ONLINE",
        bookedByRole: n % 3 === 0 ? "RECEPTIONIST" : null,
        version: 1,
        createdAt: iso(new Date(Date.now() - n * 3600000)),
      });
    }
  }
}
for (const t of todayQueue) {
  if (queueShown === "done") t.state = "COMPLETED";
  // One who left before being seen, and one recorded as not having come (ADR 0033).
  if (queueShown === "mixed" && t.position === 1) Object.assign(t, { state: "PATIENT_CANCELLED", outcome: "LEFT_UNSEEN" });
  if (queueShown === "mixed" && t.position === 2) t.state = "NO_SHOW";
  if (queueShown === "absent" && t.state === "ARRIVED") t.state = "BOOKED";
  if ((queueShown === "held" || queueShown === "heldsoon") && t.position === 4) t.bypassCount = 1;
  if (queueShown === "breach" && t.position === 4) t.arrivalWindowEnd = iso(new Date(Date.now() + 8 * 60000));
}
// Priority allowances by staff id (atria.services.identity.staff.set_priority).
const allowances: Record<string, { quotaPerMonth: number; usedThisMonth: number }> = { "s-desk": { quotaPerMonth: 2, usedThisMonth: 1 } };

const appointments: Record<string, unknown>[] = [
  // The patient preview's own visits.
  appointment("s-mbarga", "at-spec-first", local(2, 10), "BOOKED", 1),
  appointment("s-bello", "at-spec-follow", local(8, 14, 20), "BOOKED", 3),
  // Her son's (ADR 0039), read when she looks at his visits.
  appointment("s-tabi", "at-spec-first", local(2, 9, 40), "BOOKED", 1, { patient: "pp-child-1" }),
  // Leave took this one away (wave 3), so the patient is asked to choose again.
  appointment("s-tchoupo", "at-spec-first", local(4, 9), "DISRUPTED", 6),
  appointment("s-nkoulou", "at-spec-first", local(-20, 9), "COMPLETED", 27),
  appointment("s-fonkou", "at-spec-first", local(-5, 11, 30), "PATIENT_CANCELLED", 12),
  // A day at the Medical Unit, for the staff console.
  appointment("s-tabi", "at-spec-follow", local(0, 8, 30), "BOOKED", 3, { patient: "pp-tagne" }),
  appointment("s-nkoulou", "at-spec-first", local(0, 9), "BOOKED", 10, { patient: "pp-ekambi" }),
  appointment("s-bello", "at-spec-follow", local(0, 9, 40), "PATIENT_CANCELLED", 5, { patient: "pp-foka" }),
  appointment("s-tabi", "at-spec-first", local(0, 10, 30), "BOOKED", 2, { patient: "pp-nana", ...desk }),
  appointment("s-nkoulou", "at-spec-follow", local(0, 11, 20), "BOOKED", 0.5, { patient: "pp-mvondo", ...desk, channel: "PHONE" }),
  appointment("s-bello", "at-spec-first", local(0, 13, 30), "BOOKED", 6, { patient: "pp-atangana" }),
  appointment("s-tabi", "at-spec-follow", local(0, 14, 20), "CLINIC_CANCELLED", 4, { patient: "pp-kamga" }),
  appointment("s-nkoulou", "at-spec-first", local(0, 15), "BOOKED", 1, { patient: "pp-beyala" }),
  appointment("s-bello", "at-spec-follow", local(0, 16, 10), "BOOKED", 2, { patient: "pp-essomba", ...desk }),
  appointment("s-tabi", "at-spec-follow", local(1, 9, 20), "BOOKED", 4, { patient: "pp-ekambi" }),
  appointment("s-nkoulou", "at-spec-first", local(1, 11), "BOOKED", 2, { patient: "pp-foka" }),
  appointment("s-bello", "at-spec-first", local(1, 14), "BOOKED", 3, { patient: "pp-nana", ...desk }),
  appointment("s-tabi", "at-spec-first", local(-1, 10), "BOOKED", 6, { patient: "pp-beyala" }),
  appointment("s-nkoulou", "at-spec-follow", local(-1, 15, 30), "BOOKED", 3, { patient: "pp-tagne" }),
  appointment("s-tabi", "at-spec-follow", local(3, 8, 40), "BOOKED", 2, { patient: "pp-atangana" }),
  appointment("s-bello", "at-spec-first", local(4, 10, 20), "BOOKED", 1, { patient: "pp-kamga", ...desk }),
];

/**
 * The patient's own list for the states a seed cannot hold all at once:
 *     &visits=none        an account that has never booked
 *     &visits=settled     nothing waits for a new time
 *     &visits=several     four visits wait for a new time
 *     &visits=only        the one visit there is waits for a new time
 *     &visits=many        a year of visits, enough to search and filter
 *     &visits=today       a queue place for now, whatever the hour
 *     &visits=procedure   a procedure the unit has booked, to be confirmed
 *     &visits=request     a procedure request from before ADR 0026, never answered
 * and the front desk's day, whatever the hour of the run:
 *     &day=busy           visits around now: here, late, next and never came
 *     &day=none           nobody booked
 * A unit's manager on a busy day also has a doctor on leave with patients
 * booked, a visit without a time and failed messages; &day=free has none.
 * A doctor is given the day's visits as their own, and has two more:
 *     &day=free           nobody with them, the next patient here
 *     &day=done           everyone seen
 * Any of them has &day=broken, where the visits cannot be read.
 * An administrator has &day=none, a hospital with no unit yet, and &day=free,
 * one where nothing needs them. Hospital settings also has &settings=broken,
 * and Reports has &report=none and &report=broken.
 */
const visitsShown = new URLSearchParams(window.location.search).get("visits");
if (visitsShown === "none") {
  for (const mine of appointments.filter((a) => a.patientProfileId === "pp-preview")) appointments.splice(appointments.indexOf(mine), 1);
}
const waiting = appointments.find((a) => a.patientProfileId === "pp-preview" && a.state === "DISRUPTED");
if (visitsShown === "settled" && waiting) appointments.splice(appointments.indexOf(waiting), 1);
if (visitsShown === "several" && waiting) {
  for (const [n, who] of ["s-bello", "s-nkoulou", "s-mbarga"].entries())
    appointments.push(appointment(who, "at-spec-first", local(5 + n, 9 + n), "DISRUPTED", 6));
}
if (visitsShown === "only") {
  for (const mine of appointments.filter((a) => a.patientProfileId === "pp-preview" && a.state === "BOOKED"))
    appointments.splice(appointments.indexOf(mine), 1);
}
if (visitsShown === "many") {
  const doctors = clinicians.filter((c) => c.clinicId);
  for (let n = 1; n <= 14; n += 1) {
    const doctor = doctors[(n * 5) % doctors.length];
    const old = appointments.find((a) => a.patientProfileId === "pp-preview" && a.state === "COMPLETED");
    if (!doctor || !old) break;
    const start = new Date(Date.parse(String(old.startAt)) - n * 24 * 86400000);
    appointments.push({
      ...old,
      appointmentId: `a-old${n}`,
      reference: `APT-OLD${n}`,
      clinicianProfileId: doctor.clinicianProfileId,
      clinicId: doctor.clinicId,
      startAt: iso(start),
      endAt: iso(new Date(start.getTime() + 1800000)),
    });
  }
}
if (visitsShown === "today") {
  const [mine] = todayQueue.filter((t) => t.position === 7);
  if (mine) {
    Object.assign(mine, { patientProfileId: "pp-preview", startAt: mine.arrivalWindowStart, endAt: mine.arrivalWindowEnd });
    todayQueue.splice(todayQueue.indexOf(mine), 1);
    appointments.push(mine);
  }
}
if (visitsShown === "procedure") {
  const surgeon = clinicians.find((c) => c.clinicId === "u-rhb-surgery");
  if (surgeon) {
    appointments.push(appointment(surgeon.clinicianProfileId, "at-minor-proc", local(6, 10), "BOOKED", 4));
  }
}
if (visitsShown === "request") {
  const asked = local(-60, 10);
  appointments.push({
    ...appointment(null as unknown as string, "at-minor-proc", asked, "REQUESTED", 0),
    clinicId: "u-rhb-surgery",
    endAt: asked,
    createdAt: asked,
    requestNote: "A cyst on my left wrist, getting bigger",
  });
}

const dayShown = new URLSearchParams(window.location.search).get("day");
const brokenShown = new URLSearchParams(window.location.search).get("broken");
if (dayShown) {
  const midnight = Date.parse(`${new Date(Date.now() + OFFSET_MS).toISOString().slice(0, 10)}T00:00:00Z`) - OFFSET_MS;
  const todays = appointments.filter((a) => {
    const from = Date.parse(String(a.startAt)) - midnight;
    return a.patientProfileId !== "pp-preview" && from >= 0 && from < DAY_MS;
  });
  const doctorIs = { clinician: "s-nkoulou", surgeon: "s-ekane" }[new URLSearchParams(window.location.search).get("as") ?? ""];
  // A general practitioner's busy day: the ticket in consultation is theirs.
  const called = todayQueue.find((q) => q.state === "IN_CONSULTATION");
  if (dayShown === "busy" && called) called.clinicianProfileId = "s-mbua";
  if (doctorIs) {
    const unit = clinicians.find((c) => c.clinicianProfileId === doctorIs)?.clinicId;
    for (const a of todays) Object.assign(a, { clinicianProfileId: doctorIs, clinicId: unit });
  }
  if (dayShown === "none") for (const a of todays) appointments.splice(appointments.indexOf(a), 1);
  if (dayShown !== "none") {
    // Minutes from now, and the state each is in, in the order of the seed's day.
    const forDoctor: [number, string][] = [
      [-150, "COMPLETED"],
      [-110, "COMPLETED"],
      [-95, dayShown === "done" ? "COMPLETED" : "BOOKED"],
      [-25, dayShown === "busy" ? "IN_CONSULTATION" : "COMPLETED"],
      [-5, dayShown === "done" ? "COMPLETED" : "ARRIVED"],
      [15, dayShown === "done" ? "COMPLETED" : "ARRIVED"],
      [40, "PATIENT_CANCELLED"],
      [55, dayShown === "done" ? "COMPLETED" : "BOOKED"],
      [90, dayShown === "done" ? "COMPLETED" : "CONFIRMED"],
    ];
    const forManager: [number, string][] = [
      [-150, "COMPLETED"],
      [-95, dayShown === "busy" ? "BOOKED" : "COMPLETED"],
      [-40, "COMPLETED"],
      [-25, "IN_CONSULTATION"],
      [-10, "ARRIVED"],
      [20, "BOOKED"],
      [35, dayShown === "busy" ? "DISRUPTED" : "BOOKED"],
      [55, "BOOKED"],
      [90, "CONFIRMED"],
    ];
    const manages = new URLSearchParams(window.location.search).get("as") === "manager";
    const forDesk: [number, string][] = [
      [-150, "COMPLETED"],
      [-95, "BOOKED"],
      [-40, "PATIENT_CANCELLED"],
      [-25, "IN_CONSULTATION"],
      [-10, "ARRIVED"],
      [-5, "BOOKED"],
      [15, "CLINIC_CANCELLED"],
      [35, "BOOKED"],
      [70, "CONFIRMED"],
    ];
    const around = doctorIs ? forDoctor : manages ? forManager : forDesk;
    todays.sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
    todays.forEach((a, i) => {
      const [minutes, state] = around[i % around.length] as [number, string];
      const length = Date.parse(String(a.endAt)) - Date.parse(String(a.startAt));
      const start = Math.round((Date.now() + minutes * 60000) / 300000) * 300000;
      Object.assign(a, { state, startAt: iso(new Date(start)), endAt: iso(new Date(start + length)) });
    });
  }
}

/** yyyy-mm-dd of an instant on the clinic's calendar. */
const clinicDate = (instant: unknown) => new Date(new Date(String(instant)).getTime() + OFFSET_MS).toISOString().slice(0, 10);

function named(found: Record<string, unknown>[]) {
  return Object.fromEntries(
    found.map((a) => [a.patientProfileId, patients[String(a.patientProfileId)] ?? { givenName: null, familyName: null }]),
  );
}

const byStart = (a: Record<string, unknown>, b: Record<string, unknown>) => String(a.startAt).localeCompare(String(b.startAt));

/** A few starts each day look taken, the same ones every time. */
function looksTaken(clinician: string, start: Date): boolean {
  let hash = 0;
  for (const char of `${clinician}${start.getTime()}`) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash) % 5 === 0;
}

function freeStarts(clinicianId: string, date: string, typeId: string) {
  const clinician = clinicians.find((c) => c.clinicianProfileId === clinicianId);
  const clinic = clinics.find((c) => c.clinicId === clinician?.clinicId);
  const type = types.find((t) => t.appointmentTypeId === typeId);
  if (!clinician || !clinic || !type || onLeave(clinicianId, date)) return [];
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  // The clinician's own hours once saved on Availability, else the unit's.
  const own = availability[clinicianId]?.hours;
  const hours = (own && Object.keys(own).length ? own : (clinic.openingHours as Record<string, { start: string; end: string }>))[
    String(weekday)
  ];
  if (!hours) return [];
  const at = (clock: string) => {
    const [h, m] = clock.split(":").map(Number) as [number, number];
    return Date.UTC(year, month - 1, day, h, m) - OFFSET_MS;
  };
  const units = type.durationUnits ?? 0;
  if (!units) return [];
  const held = (units + type.bufferUnits) * GRID * 60000;
  const slots = [];
  for (let start = at(hours.start); start + held <= at(hours.end); start += GRID * 60000 * 3) {
    const when = new Date(start);
    if (when.getTime() < Date.now() + (type.minNoticeMinutes ?? 0) * 60000) continue;
    if (looksTaken(clinicianId, when)) continue;
    const clash = appointments.some(
      (a) => a.clinicianProfileId === clinicianId && a.state === "BOOKED" && Math.abs(new Date(String(a.startAt)).getTime() - start) < held,
    );
    if (clash) continue;
    slots.push({ startAt: iso(when), endAt: iso(new Date(start + units * GRID * 60000)) });
  }
  return slots;
}

/**
 * Each visit's history, as services/booking/appointments.one returns it: the
 * booking, then every step the preview takes (a move, an arrival, a cancel).
 * A visit's first read derives a believable past from its state.
 */
const histories = new Map<string, Record<string, unknown>[]>();
function historyOf(found: Record<string, unknown>): Record<string, unknown>[] {
  const id = String(found.appointmentId);
  const known = histories.get(id);
  if (known) return known;
  const created = String(found.createdAt ?? found.startAt);
  const later = (minutes: number) => new Date(Date.parse(created) + minutes * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const byPatient = !found.bookedByRole || found.bookedByRole === "PATIENT";
  const step = (kind: string, at: string, extra: Record<string, unknown> = {}) => ({
    appointmentEventId: `ae-${id}-${kind.toLowerCase()}`,
    kind,
    fromState: null,
    toState: kind,
    actorRole: null,
    byYou: false,
    occurredAt: at,
    previousStartAt: null,
    rescheduledBy: null,
    reason: null,
    ...extra,
  });
  const made = [
    found.state === "REQUESTED" || found.state === "DECLINED"
      ? step("REQUESTED", created, { byYou: true })
      : step("BOOKED", created, { byYou: byPatient, actorRole: byPatient ? null : found.bookedByRole }),
  ];
  const state = String(found.state);
  if (found.outcome === "LEFT_UNSEEN")
    made.push(step("LEFT_UNSEEN", later(90), { toState: state, actorRole: "RECEPTIONIST", reason: "Left before being seen." }));
  else if (state === "PATIENT_CANCELLED") made.push(step("CANCELLED", later(90), { toState: state, byYou: true }));
  if (state === "CLINIC_CANCELLED") made.push(step("CANCELLED", later(240), { toState: state, actorRole: "RECEPTIONIST" }));
  if (state === "DISRUPTED") made.push(step("DISRUPTED", later(300), { actorRole: "CLINIC_MANAGER" }));
  if (state === "CONFIRMED") made.push(step("CONFIRMED", later(600), { byYou: true }));
  if (state === "DECLINED") made.push(step("DECLINED", later(600), { actorRole: "CLINIC_MANAGER" }));
  if (["ARRIVED", "IN_CONSULTATION", "COMPLETED", "AWAITING_FEEDBACK"].includes(state)) {
    made.push(step("ARRIVED", String(found.startAt), { actorRole: "RECEPTIONIST" }));
  }
  if (["COMPLETED", "AWAITING_FEEDBACK"].includes(state)) made.push(step("COMPLETED", String(found.endAt), { actorRole: "CLINICIAN" }));
  if (state === "NO_SHOW") made.push(step("NO_SHOW", String(found.endAt), { actorRole: "RECEPTIONIST" }));
  histories.set(id, made);
  return made;
}
function recordStep(found: Record<string, unknown>, kind: string, extra: Record<string, unknown> = {}) {
  historyOf(found).push({
    appointmentEventId: `ae-${Math.random().toString(16).slice(2, 10)}`,
    kind,
    fromState: null,
    toState: String(found.state),
    actorRole: callerRole === "PATIENT" ? null : callerRole,
    byYou: true,
    occurredAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    previousStartAt: null,
    rescheduledBy: null,
    reason: null,
    ...extra,
  });
}

function json(status: number, body: unknown, delay = 420): Promise<Response> {
  return new Promise((resolve) =>
    window.setTimeout(
      () => resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })),
      delay,
    ),
  );
}

/**
 * What patients say of their visits (ADR 0041): &feedback=on (enough answers),
 * few, or none. Left out, the hospital does not ask.
 */
/** The copy of one's data, made of the preview's own visits; none for a child, so an empty copy can be seen. */
function copyOf(id?: string) {
  const child = previewChildren.find((c) => c.patientProfileId === id);
  const visits = child ? [] : appointments.filter((a) => a.patientProfileId === "pp-preview");
  return {
    format: "atria.my-data.v1",
    madeAt: new Date().toISOString(),
    hospital: "Demonstration Hospital",
    timeZone: "Africa/Douala",
    person: child ?? {
      givenName: "Amina",
      familyName: "Ngo",
      dateOfBirth: "1990-02-11",
      phoneE164: "+12025550142",
      email: "amina.ngo@example.com",
      preferredLanguage: "en",
      createdAt: "2026-09-02T08:00:00Z",
      termsAcceptedAt: "2026-09-02T08:00:00Z",
    },
    patient: {
      patientNumber: child?.patientNumber ?? "DEM-000120",
      source: "SELF",
      createdAt: "2026-09-02T08:00:00Z",
      guardian: child ? { givenName: "Amina", familyName: "Ngo", relation: child.relation } : null,
    },
    visits: visits.map((v, i) => ({
      ...v,
      unit: clinics.find((c) => c.clinicId === v.clinicId)?.name,
      clinician: "Dr Esther Mbarga",
      type: "First specialist consultation",
      fee: { amountMinor: 10000, currency: "XAF" },
      answersBefore: i
        ? null
        : {
            answers: [
              { question: "What brings you?", answer: "A cough since Monday" },
              { question: "Any allergy?", answer: false },
            ],
          },
      history: [{ kind: "BOOKED", occurredAt: "2026-12-21T08:00:00Z", byYou: true, reason: null }],
    })),
    messages: visits.slice(0, 2).map((v) => ({
      appointmentId: v.appointmentId,
      kind: "BOOKING_CONFIRMATION",
      channel: "EMAIL",
      sentTo: "amina.ngo@example.com",
      deliveryState: "DELIVERED",
      at: "2026-12-21T08:01:00Z",
    })),
    consents: [{ purpose: "TERMS", version: "0.2", grantedAt: "2026-09-02T08:00:00Z", byGuardian: Boolean(child) }],
    devicesNotified: 1,
    leftOut: ["WHO_READ_THE_RECORD", "REFERRAL_NOTES", "STAFF_REASONS", "MESSAGES_OVER_A_YEAR_OLD"],
  };
}

export const feedbackShown = new URLSearchParams(window.location.search).get("feedback");
const handledConcerns = new Set<string>();
const givenFeedback = new Map<string, Record<string, unknown>>();
function answerFeedback(method: string, url: URL, body: unknown): Promise<Response> | undefined {
  const path = url.pathname.replace(/^\/api/, "");
  const visit = /^\/appointments\/([^/]+)\/feedback$/.exec(path)?.[1];
  if (visit) {
    if (method === "POST") givenFeedback.set(visit, { ...(body as object), submittedAt: new Date().toISOString() });
    const given = givenFeedback.get(visit) ?? null;
    const until = feedbackShown && !given ? new Date(Date.now() + 9 * DAY_MS).toISOString() : null;
    return json(method === "POST" ? 201 : 200, { appointmentId: visit, until, given }, method === "POST" ? 700 : 200);
  }
  const looked = /^\/feedback\/([^/]+)\/handled$/.exec(path)?.[1];
  if (method === "POST" && looked) {
    handledConcerns.add(looked);
    return json(200, { appointmentId: looked, handledAt: new Date().toISOString() }, 500);
  }
  if (method !== "GET" || path !== "/feedback") return undefined;
  const as = new URLSearchParams(window.location.search).get("as") ?? "";
  const scope = as === "admin" ? "tenant" : as.includes("manager") ? "clinic" : "own";
  const figures = (answers: number, scores: [number, number, number], back: number) => {
    const enough = answers >= 5;
    return {
      answers,
      enough,
      waitingScore: enough ? scores[0] : null,
      clarityScore: enough ? scores[1] : null,
      respectScore: enough ? scores[2] : null,
      wouldReturnPercent: enough ? back : null,
    };
  };
  const none = feedbackShown === "none";
  const few = feedbackShown === "few";
  const total = none ? 0 : few ? 3 : scope === "own" ? 18 : scope === "clinic" ? 43 : 126;
  const read: Record<string, unknown> = { scope, on: true, least: 5, total: figures(total, [3.4, 4.5, 4.7], 88) };
  const words =
    none || (few && scope === "own")
      ? []
      : [
          "The doctor took the time to explain my medicine twice. Thank you.",
          "We waited for more than an hour after the time on my message.",
          "Everybody was kind to my mother.",
          "It was hard to find the unit. A sign at the entrance would help.",
        ].slice(0, few ? 1 : 4);
  if (scope === "own") return json(200, { ...read, comments: words }, 400);
  const own = clinics.filter((c) => scope === "tenant" || c.clinicId === "u-rhb-medicine");
  const staff = clinicians.filter((c) => own.some((u) => u.clinicId === c.clinicId)).slice(0, 8);
  const byName = <T extends { name: string | null }>(rows: T[]) => rows.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  const seen = [...appointments, ...todayQueue].filter((a) => own.some((u) => u.clinicId === a.clinicId));
  return json(
    200,
    {
      ...read,
      clinicians: none
        ? []
        : byName(
            staff.map((c, i) => ({
              clinicianProfileId: c.clinicianProfileId,
              name: `${c.givenName} ${c.familyName}`,
              ...figures(
                few ? 1 : 2 + ((i * 7) % 19),
                [3.1 + ((i * 3) % 16) / 10, 4.2 + (i % 7) / 10, 4.4 + (i % 5) / 10],
                80 + ((i * 5) % 19),
              ),
            })),
          ),
      ...(scope === "tenant"
        ? {
            units: none
              ? []
              : byName(
                  own.map((u, i) => ({
                    clinicId: u.clinicId,
                    name: u.name,
                    ...figures(few ? 1 : 3 + ((i * 11) % 30), [3.3, 4.4, 4.6], 85),
                  })),
                ),
            comments: words,
          }
        : {}),
      concerns:
        none || few
          ? []
          : seen
              .slice(0, 2)
              .map((a, i) => ({
                appointmentId: a.appointmentId,
                reference: a.reference,
                visitDay: clinicDate(new Date(Date.now() - (i + 2) * DAY_MS)),
                clinicId: a.clinicId,
                clinicianProfileId: staff[i]?.clinicianProfileId ?? null,
                comment: [
                  "Somebody spoke loudly about my result in the corridor, where other patients could hear.",
                  "My bag was taken from the waiting room while I was inside.",
                ][i],
                handledAt: handledConcerns.has(String(a.appointmentId)) ? new Date().toISOString() : null,
              }))
              .sort((a, b) => Number(Boolean(a.handledAt)) - Number(Boolean(b.handledAt))),
    },
    400,
  );
}

/** Codes that confirm a number (ADR 0043): 246810 is right, and anything else is not. */
let codeTries = 0;
let codeFor: string | undefined;
function answerPhone(method: string, path: string, body: unknown): Promise<Response> | undefined {
  if (method !== "POST") return undefined;
  if (path === "/me/phone/code") {
    codeFor = (body as { phoneE164?: string } | undefined)?.phoneE164;
    codeTries = 0;
    const at = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
    return json(200, { sentTo: "", digits: 6, until: at(600), nextAt: at(60) }, 700);
  }
  if (path === "/me/phone/verify") {
    if ((body as { code: string }).code !== "246810") {
      codeTries += 1;
      if (codeTries >= 5) return json(409, { code: "conflict", message: "ask for a new code", detail: { rule: "CODE_OVER" } }, 400);
      return json(400, { code: "invalid", message: "that is not the code", detail: { rule: "CODE_WRONG", left: 5 - codeTries } }, 400);
    }
    const changed = { phoneVerified: true, ...(codeFor ? { phoneE164: codeFor } : {}) };
    window.dispatchEvent(new CustomEvent("atria:me-updated", { detail: changed }));
    return json(200, changed, 500);
  }
  return undefined;
}

/** Whose visits a request is about: the patient's own, or their child's (ADR 0039). */
let askedFor = "pp-preview";

/** &children=two | grown: the children the patient looks after. Left out, none yet. */
const childrenShown = new URLSearchParams(window.location.search).get("children");
const childOf = (id: string, givenName: string, dateOfBirth: string, more: Record<string, unknown> = {}) => ({
  patientProfileId: id,
  patientNumber: `${TENANT_SETTINGS.patientNumberPrefix}-000${id.length}${givenName.length}1`,
  givenName,
  familyName: "Ngo",
  dateOfBirth,
  relation: "PARENT",
  since: "2026-10-02T09:00:00Z",
  hasAccount: false,
  comesOfAgeOn: `${Number(dateOfBirth.slice(0, 4)) + 18}${dateOfBirth.slice(4)}`,
  ofAge: false,
  ...more,
});
export const previewChildren = !childrenShown
  ? []
  : [
      ...(childrenShown === "grown" ? [childOf("pp-child-0", "Estelle", "2008-03-14", { ofAge: true, hasAccount: true })] : []),
      childOf("pp-child-1", "Junior", "2015-05-03"),
      childOf("pp-child-2", "Marie-Claire", "2021-11-20", { relation: "GUARDIAN" }),
    ];
const childrenChanged = () =>
  window.dispatchEvent(new CustomEvent("atria:me-updated", { detail: { childrenCount: previewChildren.length } }));

/** Answers to the privacy notice given in the preview, by record (ADR 0044). */
const noticed = new Map<string, Record<string, unknown>>();
const noticeAt = (answer: string, language: string) => ({
  answer,
  language,
  how: "DESK",
  answeredBy: "PATIENT",
  askedBy: "Nadine Fotso",
  at: new Date().toISOString(),
});
/** Who signs in agreed online; ?notice=agreed | refused stands for an answer at the desk. */
function noticeOf(found: { patientProfileId: string; hasAccount: boolean; createdAt: string }) {
  const shown = new URLSearchParams(window.location.search).get("notice");
  if (noticed.has(found.patientProfileId)) return noticed.get(found.patientProfileId);
  if (shown) return noticeAt(shown.toUpperCase(), "fr");
  if (linked.get(found.patientProfileId)) return { answer: "AGREED", how: "GUARDIAN", at: new Date().toISOString() };
  return found.hasAccount ? { answer: "AGREED", how: "ONLINE", at: found.createdAt } : null;
}
/** Links made on the desk's side of the preview, by the child's record. */
const linked = new Map<string, Record<string, unknown> | null>();
/** The register's youngest as a child, and the adult they are linked to once the desk links them. */
function familyOf(found: { patientProfileId: string; dateOfBirth: string | null }) {
  const underAge = !!found.dateOfBirth && Date.now() - Date.parse(found.dateOfBirth) < 18 * 365.25 * DAY_MS;
  const children = [...linked]
    .filter(([, guardian]) => guardian?.patientProfileId === found.patientProfileId)
    .map(([id, guardian]) => ({ ...register.find((p) => p.patientProfileId === id), relation: guardian!.relation, ofAge: false }));
  return { underAge, guardian: linked.get(found.patientProfileId) ?? null, children };
}
function answerFamily(method: string, path: string, body: unknown): Promise<Response> | undefined {
  const read = /^\/patients\/([^/]+)\/privacy-notice$/.exec(path);
  if (read && method === "PUT") {
    const { answer: said, language } = body as { answer: string; language: string };
    noticed.set(read[1]!, noticeAt(said, language));
    return json(200, { patientProfileId: read[1], privacyNotice: noticed.get(read[1]!) }, 500);
  }
  const [, id, what] = /^\/patients\/([^/]+)\/(guardian|account)$/.exec(path) ?? [];
  if (!id || id === "me") return undefined;
  if (what === "account") {
    const record = register.find((p) => p.patientProfileId === id);
    if (record) Object.assign(record, { hasAccount: true });
    return json(200, { patientProfileId: id, hasAccount: true }, 500);
  }
  if (method === "DELETE") linked.delete(id);
  else {
    const asked = body as { guardianPatientProfileId: string; relation: string };
    const adult = register.find((p) => p.patientProfileId === asked.guardianPatientProfileId)!;
    if (!adult.hasAccount) return json(409, { code: "conflict", message: "no account", detail: { rule: "GUARDIAN_NO_ACCOUNT" } }, 400);
    linked.set(id, { ...adult, relation: asked.relation });
  }
  return json(200, { guardian: linked.get(id) ?? null }, 500);
}

function answerChildren(method: string, path: string, body: unknown): Promise<Response> | undefined {
  if (method === "GET" && path === "/me/children") {
    return json(200, { children: previewChildren, most: 10, ageOfMajority: 18 }, 300);
  }
  if (method === "POST" && path === "/me/guardian-code") {
    return json(201, { code: "K7QM-4XTP", until: new Date(Date.now() + 86400000).toISOString() }, 500);
  }
  if (method === "POST" && path === "/me/children") {
    const asked = body as { givenName?: string; dateOfBirth?: string; code?: string; relation: string };
    if (asked.code && asked.code !== "K7QM-4XTP") {
      return json(404, { code: "not_found", message: "that code does not work", detail: { rule: "CODE_WRONG" } }, 500);
    }
    if (asked.dateOfBirth && Date.now() - Date.parse(asked.dateOfBirth) > 18 * 365.25 * 86400000) {
      return json(400, { code: "invalid", message: "somebody of age has an account", detail: { rule: "OF_AGE", ageOfMajority: 18 } }, 500);
    }
    const made = childOf(`pp-child-${Date.now()}`, asked.givenName ?? "Samuel", asked.dateOfBirth ?? "2010-08-09", {
      relation: asked.relation,
      hasAccount: Boolean(asked.code),
    });
    previewChildren.push(made);
    childrenChanged();
    return json(201, made, 600);
  }
  const one = /^\/me\/children\/([^/]+)$/.exec(path);
  if (method === "DELETE" && one) {
    const at = previewChildren.findIndex((c) => c.patientProfileId === one[1]);
    const ahead = appointments.filter((a) => a.patientProfileId === one[1] && a.state === "BOOKED").length;
    if (ahead && !previewChildren[at]?.ofAge) {
      return json(409, { code: "conflict", message: "they have visits to come", detail: { rule: "VISITS_AHEAD", visits: ahead } }, 400);
    }
    if (at >= 0) previewChildren.splice(at, 1);
    childrenChanged();
    return json(200, { stopped: true }, 400);
  }
  return undefined;
}

/**
 * The counts of each day asked for: the preview's own visits where it has any
 * on that day, and for the other working days of the six months before and
 * three months after, a figure made up from the date, so a month and a year
 * have a shape.
 */
function dayCounts(kind: string, id: string, url: URL) {
  const from = url.searchParams.get("from") as string;
  const to = url.searchParams.get("to") as string;
  const person = clinicians.find((c) => c.clinicianProfileId === id);
  const unit = clinics.find((c) => c.clinicId === (kind === "clinics" ? id : person?.clinicId));
  const staff = kind === "clinics" ? clinicians.filter((c) => c.clinicId === id).length : 1;
  const minutesAt = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const near = (days: number) => clinicDate(new Date(Date.now() + days * DAY_MS));
  const days = [];
  for (let date = from; date <= to; date = clinicDate(new Date(Date.parse(`${date}T12:00:00Z`) + DAY_MS))) {
    const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
    const hours = unit?.openingHours[String(weekday)];
    const openMinutes = hours ? (minutesAt(hours.end) - minutesAt(hours.start)) * staff : 0;
    const real = [...appointments, ...todayQueue].filter(
      (a) => clinicDate(a.startAt) === date && (kind === "clinics" ? a.clinicId === id : a.clinicianProfileId === id),
    );
    const off = real.filter((a) => String(a.state).endsWith("CANCELLED")).length;
    let booked = real.length - off;
    let minutes = real
      .filter((a) => !String(a.state).endsWith("CANCELLED"))
      .reduce((sum, a) => sum + (Date.parse(String(a.endAt)) - Date.parse(String(a.startAt))) / 60_000, 0);
    let cancelled = off;
    if (!real.length && openMinutes && dayShown !== "free" && dayShown !== "none" && date >= near(-180) && date <= near(90)) {
      const wave = [...`${id}${date}`].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 997, 7) / 997;
      const thinning = date > near(0) ? Math.max(0.1, 1 - (Date.parse(date) - Date.now()) / (80 * DAY_MS)) : 1;
      booked = Math.round(((openMinutes * thinning * (weekday === 0 ? 0.95 : 0.35 + weekday * 0.08) * (0.4 + wave)) / 30) * 0.8);
      minutes = booked * 30;
      cancelled = Math.round(booked * 0.06);
    }
    days.push({ date, booked, cancelled, minutes, openMinutes });
  }
  return { from, to, timezone: "Africa/Douala", firstDay: near(-180), days };
}

function answer(method: string, url: URL, body: unknown): Promise<Response> {
  const path = url.pathname.replace(/^\/api/, "");
  const family = answerChildren(method, path, body);
  if (family) return family;
  const desk = answerFamily(method, path, body);
  if (desk) return desk;
  const phoneCode = answerPhone(method, path, body);
  if (phoneCode) return phoneCode;
  if (method === "POST" && path === "/me/export") return json(200, copyOf((body as { patientProfileId?: string }).patientProfileId), 900);
  const feedback = answerFeedback(method, url, body);
  if (feedback) return feedback;
  // &broken=audit (or messages): readings with that in their address fail, to show what a page then says.
  if (brokenShown && method === "GET" && path.includes(brokenShown)) return json(500, { message: "Preview: this reading fails." }, 300);
  // &day=broken: the visits cannot be read, so a page shows how it says so.
  if (method === "GET" && dayShown === "broken" && /^\/(clinics|clinicians|appointments)\/[^/]+(\/days?|\/calendar)?$/.test(path))
    return json(500, { code: "internal", message: "something went wrong" }, 200);
  // The administrator's own days: a hospital with no unit yet, and one where nothing is wrong.
  if (method === "GET" && callerRole === "TENANT_ADMIN" && (dayShown === "none" || dayShown === "free")) {
    const fresh = dayShown === "none";
    const quiet = { attempted: 0, delivered: 0, failed: 0, bounced: 0 };
    const sent = fresh ? quiet : { attempted: 24, delivered: 24, failed: 0, bounced: 0 };
    if (path === "/capacity") return json(200, { cliniciansOnShift: 0, leave: [], uncovered: [], covered: [] }, 300);
    if (path === "/messages/delivery") {
      const share = sent.attempted ? 1 : null;
      const email = { ...sent, complained: 0, deliveryRate: share, bounceRate: share && 0, complaintRate: share && 0 };
      const sms = { ...sent, deliveryRate: share, spendUsd: fresh ? "0.0000" : "0.7728" };
      const days = [{ day: clinicDate(new Date()), email, sms }];
      return json(200, { senders: [], sms: { sandbox: true }, totals: { email, sms }, days }, 300);
    }
    if (fresh && path === "/messages/usage") return json(200, { messages: 0, lines: [] }, 300);
    if (path === "/audit/changes") return json(200, { actors: [], total: 0, flagged: 0 }, 300);
    if (fresh && path === "/reports") return json(200, { booked: 0, attended: 0, noShow: 0, units: [] }, 300);
    if (fresh && path === "/audit") return json(200, { entries: [], actors: [], actions: [] }, 300);
    if (fresh && path === "/clinics") return json(200, { clinics: [], count: 0 });
    if (fresh && path === "/clinicians") return json(200, { clinicians: [], count: 0 });
    if (fresh && path === "/appointment-types") return json(200, { appointmentTypes: [], count: 0 });
    if (fresh && path === "/patients") return json(200, { results: [], nextCursor: null });
    if (fresh && path === "/admin/settings")
      return json(200, { ...settingsOverview(), clinics: [], appointmentTypes: [], feeBands: [], intakeForms: [] });
  }
  if (method === "GET" && path === "/clinicians") {
    // Staff of one unit are given its doctors only, as the service does.
    const shown = bookShown === "nodoctors" ? [] : clinicians.filter((c) => !caller.clinicId || c.clinicId === caller.clinicId);
    return json(200, { clinicians: shown, count: shown.length });
  }
  if (method === "GET" && path === "/clinics") return json(200, { clinics, count: clinics.length });
  if (method === "GET" && path === "/appointment-types") {
    const withForms = types.map((t) => ({
      ...t,
      intakeForm: intakeForms.find((f) => f.intakeFormId === t.intakeFormId) ?? null,
      // The fee in force, as the service tells a patient before booking (audit F10).
      feeAmountMinor: feeBands.find((b) => b.feeBandId === t.feeBandId)?.baseAmountMinor ?? null,
      feeCurrency: "XAF",
    }));
    return json(200, { gridUnitMinutes: GRID, reminderLeadHours: 24, appointmentTypes: withForms, count: types.length });
  }
  if (method === "GET" && path === "/patients/me/appointments") {
    const mine = appointments.filter((a) => a.patientProfileId === askedFor);
    return json(200, { when: "all", count: mine.length, appointments: mine });
  }
  const day = path.match(/^\/clinics\/([^/]+)\/day$/);
  if (method === "GET" && day && url.searchParams.get("from")) {
    const from = url.searchParams.get("from") as string;
    const to = url.searchParams.get("to") ?? from;
    const isAll = day[1] === "all";
    const found = [...appointments, ...todayQueue]
      .filter((a) => (isAll || a.clinicId === day[1]) && clinicDate(a.startAt) >= from && clinicDate(a.startAt) <= to)
      .sort(byStart);
    return json(
      200,
      { clinicId: day[1], from, to, timezone: "Africa/Douala", count: found.length, appointments: found, patients: named(found) },
      380,
    );
  }
  if (method === "GET" && day) {
    const date = url.searchParams.get("date") ?? clinicDate(new Date());
    const isAll = day[1] === "all";
    // Queue tickets are visits of the day too (data/booking.clinic_day).
    const found = [...appointments, ...todayQueue]
      .filter((a) => (isAll || a.clinicId === day[1]) && clinicDate(a.startAt) === date)
      .sort(byStart);
    return json(
      200,
      { clinicId: day[1], date, timezone: "Africa/Douala", count: found.length, appointments: found, patients: named(found) },
      380,
    );
  }
  // How busy each day is, for the month and the year (services/directory/days.py).
  const counted = path.match(/^\/(clinics|clinicians)\/([^/]+)\/days$/);
  if (method === "GET" && counted) return json(200, dayCounts(counted[1] as string, counted[2] as string, url), 380);
  const calendar = path.match(/^\/clinicians\/([^/]+)\/calendar$/);
  if (method === "GET" && calendar) {
    const from = url.searchParams.get("from") ?? clinicDate(new Date());
    const to = url.searchParams.get("to") ?? from;
    // A queue ticket is on a doctor's calendar once they have called it.
    const found = [...appointments, ...todayQueue]
      .filter((a) => a.clinicianProfileId === calendar[1] && clinicDate(a.startAt) >= from && clinicDate(a.startAt) <= to)
      .sort(byStart);
    const clinicId = clinicians.find((c) => c.clinicianProfileId === calendar[1])?.clinicId;
    return json(
      200,
      {
        clinicianProfileId: calendar[1],
        clinicId,
        from,
        to,
        timezone: "Africa/Douala",
        count: found.length,
        appointments: found,
        patients: named(found),
      },
      380,
    );
  }
  const slots = path.match(/^\/clinicians\/([^/]+)\/slots$/);
  if (method === "GET" && slots && url.searchParams.get("from")) {
    const from = url.searchParams.get("from") as string;
    const to = url.searchParams.get("to") ?? from;
    const typeId = url.searchParams.get("typeId") ?? "";
    const days: Record<string, unknown> = {};
    if (bookShown === "broken") return json(500, { code: "internal", message: "something went wrong" }, 300);
    for (let date = from; date <= to; date = clinicDate(new Date(Date.parse(`${date}T12:00:00Z`) + DAY_MS))) {
      const full = bookShown === "full" && date < clinicDate(new Date(Date.now() + 7 * DAY_MS));
      days[date] = full ? [] : freeStarts(slots[1] as string, date, typeId);
    }
    return json(200, { clinicianProfileId: slots[1], from, to, appointmentTypeId: typeId, gridUnitMinutes: GRID, days }, 260);
  }
  if (method === "GET" && slots) {
    const date = url.searchParams.get("date") ?? "";
    const typeId = url.searchParams.get("typeId") ?? "";
    return json(
      200,
      {
        clinicianProfileId: slots[1],
        date,
        appointmentTypeId: typeId,
        gridUnitMinutes: GRID,
        slots: freeStarts(slots[1] as string, date, typeId),
      },
      260,
    );
  }
  // Care context (services/booking/care.py): the patient and the assigned
  // clinician read it; the desk, managers and administrators are refused.
  const careOf = path.match(/^\/appointments\/([^/]+)\/care-context$/);
  if (careOf) {
    const found = appointments.find((a) => a.appointmentId === careOf[1]);
    if (!found) return json(404, { code: "not_found", message: "no such appointment" });
    const as = new URLSearchParams(window.location.search).get("as") ?? "patient";
    const staffSide = !as.startsWith("patient");
    if (["receptionist", "manager", "admin", "admin-new", "opd"].includes(as)) {
      return json(403, { code: "forbidden", message: "that action is not permitted for this account" });
    }
    const form = formOf(found.appointmentTypeId);
    const open =
      ["BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED"].includes(String(found.state)) && Date.parse(String(found.startAt)) > Date.now();
    if (method === "PUT") {
      const given = body as { answers?: Record<string, unknown>; consent?: boolean };
      if (!form) return json(400, { code: "invalid_request", message: "this visit asks no questions" });
      if (given.consent !== true) return json(400, { code: "invalid_request", message: "sharing answers needs your consent" });
      const missing = (form.fields as { id: string; label: string; required?: boolean }[]).find(
        (f) => f.required && (given.answers?.[f.id] === undefined || given.answers?.[f.id] === ""),
      );
      if (missing) return json(400, { code: "invalid_request", message: `please answer: ${missing.label}` });
      careContexts[careOf[1] as string] = {
        answers: given.answers ?? {},
        submittedAt: new Date().toISOString(),
        formVersion: form.version,
      };
    }
    const held = careContexts[careOf[1] as string];
    return json(
      200,
      {
        appointmentId: careOf[1],
        patientProfileId: found.patientProfileId,
        form,
        answers: held?.answers ?? null,
        submittedAt: held?.submittedAt ?? null,
        editable: !staffSide && open && Boolean(form),
      },
      350,
    );
  }
  // A visit's reminders as the message log would have them: one SMS a day
  // ahead, once that time has passed and the visit was booked before it.
  // Every fifth one failed, so the timeline's failure shows in the preview.
  const remindersOf = (a: Record<string, unknown>, staff: boolean) => {
    const due = Date.parse(String(a.startAt)) - 24 * 3600000;
    const cancelled = String(a.state).endsWith("CANCELLED");
    if (due > Date.now() || due < Date.parse(String(a.createdAt))) return [];
    const at = new Date(due).toISOString().slice(0, 19) + "Z";
    const failed = Number(String(a.appointmentId).replace(/\D/g, "").slice(-2) || 0) % 5 === 0;
    const state = cancelled ? "CANCELLED" : failed ? "FAILED" : "DELIVERED";
    const reason = cancelled ? "the appointment was cancelled before the reminder was due" : failed ? "Phone is unreachable" : null;
    return [
      { channel: "SMS", deliveryState: state, sentAt: at, settledAt: at, feedback: null, ...(staff ? { failureReason: reason } : {}) },
    ];
  };
  const one = path.match(/^\/appointments\/([^/]+)$/);
  if (one) {
    const found = appointments.find((a) => a.appointmentId === one[1]) ?? todayQueue.find((a) => a.appointmentId === one[1]);
    if (!found) return json(404, { code: "not_found", message: "no such appointment" });
    if (method === "GET") {
      // The ledger entry once closed, and what cancelling now would record (FR-MSR-05, FR-MSR-06).
      const type = types.find((t) => t.appointmentTypeId === found.appointmentTypeId);
      const band = feeBands.find((b) => b.feeBandId === type?.feeBandId);
      const closedStates = ["COMPLETED", "NO_SHOW", "PATIENT_CANCELLED", "CLINIC_CANCELLED"];
      const hoursAway = (Date.parse(String(found.startAt)) - Date.now()) / 3600000;
      const late = hoursAway < 24 && found.state !== "DISRUPTED";
      return json(200, {
        ...found,
        // How the desk reaches them (FR-STF-14). Every third person has no email address, so both notices show.
        ...(callerRole === "PATIENT"
          ? {}
          : {
              patientPhone: "+237600000000",
              patientHasEmail: Object.keys(patients).indexOf(String(found.patientProfileId)) % 3 !== 2,
              callbackPhone: found.channel === "PHONE" ? "+237600000019" : null,
              referral:
                found.channel === "REFERRAL"
                  ? {
                      referringFacility: "Example District Hospital",
                      referringClinicianName: "Dr Example",
                      ...(callerRole === "CLINICIAN" ? { referralNote: "Short of breath for two weeks." } : {}),
                    }
                  : null,
            }),
        // "By you" is the caller's own step, as the API compares it: a
        // patient's booking reads "by the patient" to the receptionist.
        history: historyOf(found).map((e) => ({
          ...e,
          byYou: Boolean(e.byYou) && (callerRole === "PATIENT" ? !e.actorRole : e.actorRole === callerRole),
        })),
        reminders: remindersOf(found, callerRole !== "PATIENT"),
        ledger: closedStates.includes(String(found.state))
          ? {
              feeBandId: band?.feeBandId ?? null,
              practice: band?.practice ?? null,
              amountMinor: band?.baseAmountMinor ?? null,
              currency: "XAF",
              outcome:
                found.state === "COMPLETED"
                  ? "ATTENDED"
                  : found.state === "NO_SHOW"
                    ? "NO_SHOW"
                    : found.state === "CLINIC_CANCELLED"
                      ? "CLINIC_CANCELLED"
                      : (found.outcome ?? "CANCELLED_IN_WINDOW"),
              entitlement: found.state === "COMPLETED" || found.state === "NO_SHOW" ? "NONE" : "FULL",
              settledAt: null,
            }
          : null,
        cancellationPreview: ["BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED"].includes(String(found.state))
          ? {
              outcome: late ? "CANCELLED_LATE" : "CANCELLED_IN_WINDOW",
              entitlement: late ? "PARTIAL" : "FULL",
              amountMinor: band?.baseAmountMinor ?? null,
              currency: "XAF",
              freeUntil: new Date(Date.parse(String(found.startAt)) - 24 * 3600000).toISOString(),
            }
          : null,
      });
    }
    if (method === "DELETE") {
      const late = found.state !== "DISRUPTED" && new Date(String(found.startAt)).getTime() - Date.now() < DAY_MS;
      const byClinic = String((body as { cancelledBy?: string } | undefined)?.cancelledBy ?? "").toUpperCase() === "CLINIC";
      historyOf(found);
      found.state = byClinic ? "CLINIC_CANCELLED" : "PATIENT_CANCELLED";
      found.version = Number(found.version) + 1;
      recordStep(found, "CANCELLED");
      return json(200, {
        ...found,
        outcome: byClinic ? "CLINIC_CANCELLED" : late ? "CANCELLED_LATE" : "CANCELLED_IN_WINDOW",
        entitlement: byClinic || !late ? "FULL" : "PARTIAL",
        note: "The time is free again. The refund is a record; the hospital makes it itself.",
      });
    }
  }
  // A clinician's hours and time off (services/directory/availability.py), kept in memory.
  const avail = path.match(/^\/clinicians\/([^/]+)\/(availability|hours|time-off)(?:\/([^/]+))?$/);
  if (avail) {
    const id = avail[1] as string;
    // Its other states: ?hours=none | full | visits | outside | unmanaged | broken.
    const hoursShown = new URLSearchParams(window.location.search).get("hours");
    if (hoursShown === "broken") return json(500, { code: "internal", message: "something went wrong" }, 300);
    const outside = (who: string) =>
      hoursShown === "outside"
        ? appointments
            .filter((a) => a.clinicianProfileId === who && a.startAt && String(a.startAt) > new Date().toISOString())
            .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)))
            .slice(0, 3)
            .map(({ appointmentId, reference, startAt, endAt }) => ({ appointmentId, reference, startAt, endAt }))
        : [];
    const held = (availability[id] ??= hoursShown === "full" || hoursShown === "outside" ? fullAvailability() : { hours: {}, timeOff: [] });
    if (method === "GET" && avail[2] === "availability") {
      // The unit's own opening hours, the ones free times are cut from: a
      // fixed 08:00 to 16:00 here disagreed with the 07:30 booking offered.
      const unit = clinics.find((c) => c.clinicId === clinicians.find((c) => c.clinicianProfileId === id)?.clinicId);
      const unitHours = {
        ...((hoursShown === "none" ? {} : (unit?.openingHours ?? {})) as Record<string, { start: string; end: string }>),
      };
      return json(200, {
        clinicianProfileId: id,
        usesUnitHours: !Object.keys(held.hours).length,
        hours: held.hours,
        unitHours,
        timeOff: held.timeOff,
        managers: hoursShown === "unmanaged" ? [] : ["Nadine Fotso"],
        hoursChangedAt: Object.keys(held.hours).length ? new Date(Date.now() - 3 * DAY_MS).toISOString() : null,
        visitsOutside: outside(id),
        ...(url.searchParams.get("from")
          ? { visitsInside: hoursShown === "visits" ? 2 : 0, patientsHere: hoursShown === "visits" ? 1 : 0 }
          : {}),
      });
    }
    if (method === "PUT" && avail[2] === "hours") {
      const days = ((body as { days?: Record<string, { start: string; end: string } | null> }).days ?? {}) as Record<
        string,
        { start: string; end: string } | null
      >;
      held.hours = Object.fromEntries(Object.entries(days).filter(([, v]) => v)) as Record<string, { start: string; end: string }>;
      return json(200, { clinicianProfileId: id, usesUnitHours: false, hours: held.hours, visitsOutside: outside(id) }, 500);
    }
    if (method === "POST" && avail[2] === "time-off") {
      const request = body as {
        kind: string;
        date?: string;
        from?: string;
        to?: string;
        startTime?: string;
        endTime?: string;
        reason: string;
      };
      if (hoursShown === "visits" && request.kind === "BLOCK")
        return json(409, { code: "conflict", message: "that time holds visits; move or cancel them first so each patient is told" }, 500);
      const item = {
        groupId: `x-${Date.now()}`,
        kind: request.kind,
        from: request.from ?? request.date,
        to: request.to ?? request.date,
        startTime: request.startTime ?? null,
        endTime: request.endTime ?? null,
        reason: request.reason,
      };
      held.timeOff.push(item);
      return json(
        201,
        { ...item, disrupted: hoursShown === "visits" ? [{}, {}] : [], unchanged: hoursShown === "visits" ? [{}] : [] },
        500,
      );
    }
    if (method === "DELETE" && avail[2] === "time-off") {
      held.timeOff = held.timeOff.filter((t) => t.groupId !== avail[3]);
      return json(200, { groupId: avail[3] });
    }
  }
  // What others changed in a doctor's hours, until read (ADR 0040): ?hours=changed.
  const news = path.match(/^\/clinicians\/[^/]+\/changes(\/seen)?$/);
  if (news) {
    if (news[1]) hoursNewsRead = true;
    const shown = new URLSearchParams(window.location.search).get("hours") === "changed" && !hoursNewsRead;
    return json(200, { changes: shown ? hoursNews() : [], upTo: shown ? new Date(Date.now() - 90 * 60_000).toISOString() : null });
  }
  // What happens after booking (services/booking/visits.py), without the rules' fine print.
  const acted = path.match(/^\/appointments\/([^/]+)\/(reschedule|confirm|arrive|start|complete|no-show|undo|left)$/);
  if (method === "POST" && acted) {
    const found = appointments.find((a) => a.appointmentId === acted[1]) ?? todayQueue.find((a) => a.appointmentId === acted[1]);
    if (!found) return json(404, { code: "not_found", message: "no such appointment" });
    const next: Record<string, string> = {
      reschedule: "RESCHEDULED",
      confirm: "CONFIRMED",
      arrive: "ARRIVED",
      start: "IN_CONSULTATION",
      complete: "COMPLETED",
      "no-show": "NO_SHOW",
    };
    // The visit's past is read before the step, and the move keeps where it was.
    historyOf(found);
    const was = String(found.startAt);
    const asked = body as { reason?: string } | undefined;
    // What the desk puts right (ADR 0033): the visit goes back to the state it had, or closes as left unseen.
    if (acted[2] === "undo") {
      if (!asked?.reason?.trim()) return json(400, { code: "invalid", message: "a reason is required to change a visit" });
      const kind = found.state === "NO_SHOW" ? "NO_SHOW_UNDONE" : "ARRIVAL_UNDONE";
      Object.assign(found, { state: found.before ?? "BOOKED", arrivedAt: null, version: Number(found.version) + 1 });
      recordStep(found, kind, { reason: asked.reason.trim() });
      return json(200, found, 500);
    }
    if (acted[2] === "left") {
      Object.assign(found, { state: "PATIENT_CANCELLED", outcome: "LEFT_UNSEEN", version: Number(found.version) + 1 });
      recordStep(found, "LEFT_UNSEEN", { reason: "Left before being seen." });
      return json(200, { ...found, entitlement: "FULL" }, 500);
    }
    if (acted[2] === "arrive" || acted[2] === "no-show") found.before = found.state;
    if (acted[2] === "reschedule") {
      const startAt = String((body as { startAt?: string } | undefined)?.startAt ?? "");
      const length = new Date(String(found.endAt)).getTime() - new Date(String(found.startAt)).getTime();
      found.startAt = startAt;
      found.endAt = new Date(new Date(startAt).getTime() + length).toISOString().replace(".000Z", "Z");
    }
    // A disrupted visit goes back to booked once a new time is taken (data/booking.reschedule).
    found.state = acted[2] === "reschedule" && found.state === "DISRUPTED" ? "BOOKED" : (next[acted[2] as string] as string);
    found.version = Number(found.version) + 1;
    const kinds: Record<string, string> = {
      reschedule: "RESCHEDULED",
      confirm: "CONFIRMED",
      arrive: "ARRIVED",
      start: "CONSULTATION_STARTED",
      complete: "COMPLETED",
      "no-show": "NO_SHOW",
    };
    recordStep(found, kinds[acted[2] as string] as string, acted[2] === "reschedule" ? { previousStartAt: was } : {});
    return json(200, found, 500);
  }
  const unitSessions = path.match(/^\/clinics\/([^/]+)\/sessions$/);
  if (unitSessions && method === "GET") {
    // As the API does, a patient is not offered a session whose hours are over.
    const hospitalNow = new Date(Date.now() + OFFSET_MS).toISOString();
    const patient = callerRole === "PATIENT";
    const open = (s: MockSession) => !patient || `${s.sessionDate}T${s.endTime}` > hospitalNow.slice(0, 16);
    return json(
      200,
      { clinicId: unitSessions[1], sessions: opdSessions.filter((s) => s.clinicId === unitSessions[1] && open(s)).map(sessionView) },
      300,
    );
  }
  if (unitSessions && method === "POST") {
    const made = body as { date: string; startTime: string; endTime: string; rosteredClinicianCount: number };
    const hours =
      (Number(made.endTime.slice(0, 2)) * 60 +
        Number(made.endTime.slice(3)) -
        Number(made.startTime.slice(0, 2)) * 60 -
        Number(made.startTime.slice(3))) /
      60;
    const created: MockSession = {
      sessionId: `se-${made.date}-${made.startTime.replace(":", "")}-${Math.random().toString(16).slice(2, 6)}`,
      clinicId: unitSessions[1] as string,
      sessionDate: made.date,
      startTime: made.startTime,
      endTime: made.endTime,
      rosteredClinicianCount: made.rosteredClinicianCount,
      expectedThroughputPerHour: "4.5",
      actualThroughputPerHour: null,
      capacity: Math.floor(hours * made.rosteredClinicianCount * 4.5),
      issuedTickets: 0,
      status: "OPEN",
    };
    opdSessions.push(created);
    opdSessions.sort((a, b) => `${a.sessionDate}${a.startTime}`.localeCompare(`${b.sessionDate}${b.startTime}`));
    return json(201, sessionView(created), 500);
  }
  const unitPolicy = path.match(/^\/clinics\/([^/]+)\/queue-policy$/);
  if (unitPolicy) {
    if (method === "GET") return json(200, policyView(false), 200);
    if (method === "PATCH") {
      if (!["CLINIC_MANAGER", "TENANT_ADMIN"].includes(callerRole)) {
        return json(403, { code: "forbidden", message: "you may not set a unit's queue rules" });
      }
      for (const [name, value] of Object.entries((body ?? {}) as Record<string, KnobValue | null>)) {
        if (value === null) delete policyLevels.unit[name as QueueKnob];
        else policyLevels.unit[name as QueueKnob] = value;
      }
      return json(200, policyView(false), 300);
    }
  }
  const sessionPolicy = path.match(/^\/sessions\/([^/]+)\/policy$/);
  if (sessionPolicy && method === "PATCH") {
    if (!["RECEPTIONIST", "CLINIC_MANAGER"].includes(callerRole)) {
      return json(403, { code: "forbidden", message: "you may not adjust a session's queue rules" });
    }
    for (const [name, value] of Object.entries((body ?? {}) as Record<string, KnobValue | null>)) {
      if (value === null) delete policyLevels.session[name as QueueKnob];
      else policyLevels.session[name as QueueKnob] = value;
    }
    return json(200, policyView(), 300);
  }
  const ticketRoute = path.match(/^\/appointments\/([^/]+)\/ticket$/);
  if (ticketRoute && method === "GET") {
    const all = [...todayQueue, ...appointments];
    const mine = all.find((a) => a.appointmentId === ticketRoute[1]);
    if (!mine?.sessionId) return json(404, { code: "not_found", message: "this booking is not a place in a queue" });
    const same = all.filter((a) => a.sessionId === mine.sessionId);
    const session = opdSessions.find((s) => s.sessionId === mine.sessionId);
    // As core/queue.outlook works it out. Only today's first session has its
    // tickets written out; in any other, an earlier place with no ticket behind
    // it was still issued to somebody, so it counts as waiting.
    let ahead = 0;
    for (let place = 1; place < Number(mine.position); place += 1) {
      const ticket = same.find((t) => Number(t.position) === place);
      if (!ticket || ["BOOKED", "CONFIRMED", "RESCHEDULED", "ARRIVED"].includes(String(ticket.state))) ahead += 1;
    }
    const lanes = Math.max(1, session?.rosteredClinicianCount ?? 1);
    const busy = same.filter((t) => t.state === "IN_CONSULTATION").length;
    const minutes = Math.round(600 / Number(session?.expectedThroughputPerHour ?? 4.5)) / 10;
    const wait = (ahead / lanes) * minutes + (busy >= lanes ? minutes / 2 : 0);
    // Nobody is seen before their arrival window opens.
    const start = Math.ceil(Math.max(Date.now() + wait * 60000, ticketTime(mine, "arrivalWindowStart")) / 300000) * 300000;
    return json(
      200,
      {
        appointmentId: mine.appointmentId,
        state: mine.state,
        position: mine.position,
        sessionStatus: session?.status ?? "OPEN",
        issuedTickets: session?.issuedTickets ?? same.length,
        arrivalWindowStart: mine.arrivalWindowStart,
        arrivalWindowEnd: mine.arrivalWindowEnd,
        ahead,
        inConsultation: busy,
        consultationMinutes: minutes,
        expectedStartAt: new Date(start).toISOString().replace(/\.\d{3}Z$/, "Z"),
        next: ahead === 0 && mine.state === "ARRIVED",
        lateGraceMinutes: Number(policyView().lateGraceMinutes),
        invite: inviteView(mine, Date.now()),
      },
      300,
    );
  }
  // Payments nobody answered for (ADR 0035). `payments=none` shows the page once they are all settled.
  if (method === "GET" && path === "/payments") {
    return json(
      200,
      {
        payments: unresolvedPayments()
          .filter((p) => p.listed)
          .map(({ listed: _, ...p }) => p),
      },
      350,
    );
  }
  if (method === "GET" && path === "/payments/taken") {
    const from = url.searchParams.get("from") ?? clinicDate(new Date());
    const to = url.searchParams.get("to") ?? from;
    const unit = url.searchParams.get("clinic") ?? (callerRole === "TENANT_ADMIN" ? null : caller.clinicId);
    const listed = takenPayments().filter((p) => {
      const day = clinicDate(p.takenAt);
      return day >= from && day <= to && (!unit || p.visit.clinicId === unit);
    });
    const held = listed.filter((p) => p.standing === "TAKEN" || p.standing === "PAID_AGAIN");
    const totals = ["CASH", "MOBILE_MONEY"].flatMap((way) => {
      const of = held.filter((p) => p.method === way);
      return of.length ? [{ method: way, currency: "XAF", count: of.length, amountMinor: of.reduce((n, p) => n + p.amountMinor, 0) }] : [];
    });
    return json(200, { from, to, clinicId: unit, payments: listed, totals }, 350);
  }
  const cashRoute = path.match(/^\/appointments\/([^/]+)\/payment\/cash(\/undo)?$/);
  if (cashRoute && method === "POST") {
    const visitId = cashRoute[1] ?? "";
    const visit = [...todayQueue, ...appointments].find((a) => a.appointmentId === visitId);
    if (!visit) return json(404, { code: "not_found", message: "no such appointment" });
    const payments = sandboxPayments();
    const current = payments[visitId];
    if (cashRoute[2]) {
      const reason = String((body as { reason?: string } | null)?.reason ?? "").trim();
      if (!reason) return json(400, { code: "invalid", message: "a reason is needed" });
      if (!current?.paid || current.method !== "CASH")
        return json(409, { code: "conflict", message: "no cash is recorded for this visit", detail: { rule: "NOTHING_TO_UNDO" } });
      undoneCash.push(
        takenRow(visit, {
          paymentId: `atria-sandbox-undone-${undoneCash.length}`,
          standing: "UNDONE",
          amountMinor: current.amount,
          takenAt: String(current.takenAt),
          takenBy: current.takenBy,
          undoneAt: iso(new Date()),
          undoneBy: current.takenBy,
          undoneReason: reason,
        }),
      );
      payments[visitId] = { ...current, status: "UNDONE", paid: false };
      saveSandboxPayments(payments);
      return json(200, payments[visitId], 500);
    }
    const fee = deskFee(visit.appointmentTypeId);
    if (!fee || fee.amountMinor <= 0) return json(409, { code: "conflict", message: "this visit has no fee to pay" });
    if (current?.paid) return json(409, { code: "conflict", message: "this visit is already paid", detail: { rule: "ALREADY_PAID" } });
    if (current?.status === "PENDING")
      return json(409, {
        code: "conflict",
        message: "a payment prompt is already waiting on the phone",
        detail: { rule: "PROMPT_WAITING" },
      });
    payments[visitId] = {
      appointmentId: visitId,
      attemptId: String((body as { attemptId?: string } | null)?.attemptId ?? ""),
      status: "SUCCESSFUL",
      paid: true,
      method: "CASH",
      amount: fee.amountMinor,
      currency: "XAF",
      startedAt: iso(new Date()),
      takenAt: iso(new Date()),
      takenBy: "Brenda Ngwa",
    };
    saveSandboxPayments(payments);
    return json(201, payments[visitId], 500);
  }
  const followUp = path.match(/^\/payments\/([^/]+)\/(check|close)$/);
  if (followUp && method === "POST") {
    const one = unresolvedPayments().find((p) => p.paymentId === decodeURIComponent(followUp[1] ?? ""));
    if (!one) return json(404, { code: "not_found", message: "no such payment" });
    if (followUp[2] === "close") {
      if (!one.listed) return json(409, { code: "conflict", message: "that payment is no longer on the list" });
      one.listed = false;
      return json(200, { paymentId: one.paymentId, status: "PENDING", paid: one.reason === "PAID_AGAIN", listed: false }, 500);
    }
    // The first answers when asked again; the others stay silent.
    const answered = one.paymentId.endsWith("1");
    if (answered) one.listed = false;
    return json(200, { paymentId: one.paymentId, status: answered ? "SUCCESSFUL" : "PENDING", paid: answered, listed: !answered }, 900);
  }
  const payRoute = path.match(/^\/appointments\/([^/]+)\/payment$/);
  if (payRoute) {
    const visitId = payRoute[1] ?? "";
    const visit = [...todayQueue, ...appointments].find((a) => a.appointmentId === visitId);
    if (!visit) return json(404, { code: "not_found", message: "no such appointment" });
    const fee = deskFee(visit.appointmentTypeId);
    const payments = sandboxPayments();
    const current = payments[visitId];
    if (method === "GET") {
      if (!current) {
        return json(
          200,
          {
            appointmentId: visitId,
            status: "NONE",
            paid: false,
            amount: fee?.amountMinor ?? null,
            currency: fee ? "XAF" : null,
          },
          300,
        );
      }
      // The first check after the prompt simulates the operator's reply.
      if (current.status === "PENDING") {
        current.paid = !current.simulateFailure;
        current.status = current.paid ? "SUCCESSFUL" : "FAILED";
        delete current.simulateFailure;
        saveSandboxPayments(payments);
      }
      return json(200, current, 600);
    }
    if (method === "POST") {
      if (String(visit.state).endsWith("CANCELLED")) return json(409, { code: "conflict", message: "a cancelled visit cannot be paid" });
      if (!fee || fee.amountMinor <= 0) return json(409, { code: "conflict", message: "this visit has no fee to pay" });
      if (current?.paid) return json(409, { code: "conflict", message: "this visit is already paid" });
      if (current?.status === "PENDING")
        return json(409, { code: "conflict", message: "a payment prompt is already waiting on the phone" });
      const request = body as { attemptId?: string; phone?: string } | null;
      const phone = String(request?.phone ?? "")
        .replace(/[\s.()\-]/g, "")
        .replace(/^(?:\+237|237(?=\d{9}$))/, "");
      if (!/^6\d{8}$/.test(phone)) return json(400, { code: "invalid", message: "Enter a Cameroon mobile number." });
      const started = {
        appointmentId: visitId,
        attemptId: String(request?.attemptId ?? ""),
        status: "PENDING",
        paid: false,
        amount: fee.amountMinor,
        currency: "XAF",
        payerPhone: `6.. ... ${phone.slice(-3)}`,
        simulateFailure: phone === "670000001",
        startedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      };
      payments[visitId] = started;
      saveSandboxPayments(payments);
      const { simulateFailure: _, ...view } = started;
      return json(201, view, 700);
    }
  }
  const replyRoute = path.match(/^\/appointments\/([^/]+)\/invite-reply$/);
  if (replyRoute && method === "POST") {
    const ticket = [...todayQueue, ...appointments].find((a) => a.appointmentId === replyRoute[1]);
    if (!ticket) return json(404, { code: "not_found", message: "no such appointment" });
    const answer = String(((body ?? {}) as { answer?: string }).answer ?? "").toUpperCase();
    if (answer !== "YES" && answer !== "NO") return json(400, { code: "invalid", message: "answer is YES or NO" });
    const status = inviteStatus(ticket, Date.now());
    if (!status) return json(409, { code: "conflict", message: "there is no invitation to answer" });
    if (status === "expired") return json(409, { code: "conflict", message: "that invitation has closed" });
    if (status === "accepted" || status === "declined") {
      if (ticket.inviteAnswer !== answer) return json(409, { code: "conflict", message: "that invitation was already answered" });
    } else {
      ticket.inviteAnswer = answer;
      ticket.inviteReplyAt = new Date().toISOString();
      if (answer === "YES") ticket.inviteEta = ticket.inviteExpiresAt;
    }
    return json(200, { ...ticket, invite: inviteView(ticket, Date.now()) }, 300);
  }
  const invitesRoute = path.match(/^\/sessions\/([^/]+)\/invites$/);
  if (invitesRoute && method === "POST") {
    if (!["RECEPTIONIST", "CLINIC_MANAGER"].includes(callerRole)) {
      return json(403, { code: "forbidden", message: "you may not invite patients" });
    }
    const session = opdSessions.find((s) => s.sessionId === invitesRoute[1]);
    if (!session) return json(404, { code: "not_found", message: "no such session" });
    const all = [...todayQueue, ...appointments].filter((a) => a.sessionId === session.sessionId);
    const targets = inviteTargets(all, Date.now(), session.rosteredClinicianCount);
    if (!targets.length) return json(409, { code: "conflict", message: "nobody can be invited right now" });
    writeInvites(targets, Date.now(), "preview");
    return json(200, { invited: targets.map((t) => t.appointmentId), openMinutes: Number(policyView().inviteOpenMinutes) }, 400);
  }
  const urgentRoute = path.match(/^\/appointments\/([^/]+)\/urgent$/);
  if (urgentRoute && method === "POST") {
    // Only the receptionist marks a place urgent (ADR 0022, owner decision 2026-11-13).
    if (callerRole !== "RECEPTIONIST") return json(403, { code: "forbidden", message: "only the front desk marks a place urgent" });
    const ticket = [...todayQueue, ...appointments].find((a) => a.appointmentId === urgentRoute[1]);
    if (!ticket) return json(404, { code: "not_found", message: "no such appointment" });
    const asked = (body ?? {}) as { urgent?: boolean; reason?: string };
    if (asked.urgent === false) {
      ticket.urgent = false;
    } else {
      if (!asked.reason?.trim()) return json(400, { code: "invalid", message: "say why this patient is urgent" });
      ticket.urgent = true;
      ticket.urgentReason = asked.reason.trim();
    }
    return json(200, { ...ticket, urgent: !!ticket.urgent }, 300);
  }
  const oneSession = path.match(/^\/sessions\/([^/]+)(?:\/(tickets|queue|next|close))?$/);
  if (oneSession) {
    const session = opdSessions.find((s) => s.sessionId === oneSession[1]);
    if (!session) return json(404, { code: "not_found", message: "no such session" });
    const tickets = [...todayQueue, ...appointments].filter((a) => a.sessionId === session.sessionId);
    if (method === "GET" && !oneSession[2]) return json(200, sessionView(session), 200);
    if (method === "PATCH" && !oneSession[2]) {
      const was = session.rosteredClinicianCount;
      session.rosteredClinicianCount = Number((body as { rosteredClinicianCount?: number } | null)?.rosteredClinicianCount ?? was);
      session.capacity = Math.floor((session.capacity / was) * session.rosteredClinicianCount);
      const now = Date.now();
      const moved = tickets.filter((t) => waitingState(t) && ticketTime(t, "arrivalWindowStart") > now).length;
      return json(200, { ...sessionView(session), moved }, 400);
    }
    if (method === "GET" && oneSession[2] === "queue") {
      if (queueShown === "broken") return json(500, { code: "internal", message: "something went wrong" }, 300);
      const count = (states: string[]) => tickets.filter((t) => states.includes(String(t.state))).length;
      // Seen per hour since the session opened, as the API works it out
      // (services/booking/queue.py); a fixed 11.2 never moved.
      const opens = Date.parse(`${session.sessionDate}T${session.startTime}:00Z`) - OFFSET_MS;
      const closes = Date.parse(`${session.sessionDate}T${session.endTime}:00Z`) - OFFSET_MS;
      const elapsed = Math.max(0, (Math.min(Date.now(), closes) - opens) / 3600000);
      const seen = count(["COMPLETED", "AWAITING_FEEDBACK"]);
      return json(
        200,
        {
          ...sessionView(session),
          appointments: tickets.map((t) => ({ ...t, ...ticketFlags(t, Date.now()), fee: deskFee(t.appointmentTypeId) })),
          walkInFee: deskFee(types.find((x) => x.serviceLine === "GENERAL")?.appointmentTypeId),
          callPreview: (() => {
            const decision = mockNextCall(tickets, Date.now(), false);
            const minutes = 15;
            return {
              candidate: decision.candidate ? String(decision.candidate.appointmentId) : null,
              bypassed: decision.bypassed.map((b) => ({
                appointmentId: b.appointmentId,
                position: b.position,
                windowEnd: b.arrivalWindowEnd,
              })),
              hold: decision.hold,
              expectedConsultMinutes: minutes,
              wouldBreachWindow: decision.bypassed.some((b) => Date.now() + minutes * 60000 > ticketTime(b, "arrivalWindowEnd")),
            };
          })(),
          heldPhone: mockNextCall(tickets, Date.now(), false).hold ? "+237691000004" : null,
          policy: policyView(),
          invites: (() => {
            const policy = policyView();
            const now = Date.now();
            return {
              mode: policy.earlyCallInvites,
              fanout: policy.inviteFanout,
              openMinutes: policy.inviteOpenMinutes,
              open: tickets.filter((t) => inviteStatus(t, now) === "open").length,
              eligible: inviteTargets(tickets, now, session.rosteredClinicianCount).map((t) => t.appointmentId),
            };
          })(),
          patients,
          waiting: count(["BOOKED", "CONFIRMED", "RESCHEDULED"]),
          arrived: count(["ARRIVED"]),
          inConsultation: count(["IN_CONSULTATION"]),
          seen,
          plannedPerHour: 4.5 * session.rosteredClinicianCount,
          actualPerHour: elapsed >= 0.25 ? Math.round((seen / elapsed) * 100) / 100 : null,
        },
        300,
      );
    }
    if (method === "POST" && oneSession[2] === "tickets") {
      const request = (body ?? {}) as { patientProfileId?: string; channel?: string; callbackPhone?: string };
      if (request.channel === "PHONE" && !request.callbackPhone) {
        return json(400, { code: "invalid", message: "a booking by phone needs the number to call back" });
      }
      session.issuedTickets += 1;
      const n = session.issuedTickets;
      const window = new Date(
        Date.parse(`${session.sessionDate}T${session.startTime}:00Z`) - OFFSET_MS + (n - 1) * 13 * 60000 - 10 * 60000,
      );
      const made = {
        appointmentId: `a-t${Math.random().toString(16).slice(2, 8)}`,
        reference: `APT-T${3000 + n}`,
        tenantId: "t-cm-001",
        clinicId: session.clinicId,
        patientProfileId: request.patientProfileId ?? askedFor,
        appointmentTypeId: "at-gen-consult",
        clinicianProfileId: null,
        sessionId: session.sessionId,
        position: n,
        startAt: iso(window),
        endAt: iso(new Date(window.getTime() + 30 * 60000)),
        arrivalWindowStart: iso(window),
        arrivalWindowEnd: iso(new Date(window.getTime() + 30 * 60000)),
        // A walk-in is somebody at the desk now.
        state: request.channel === "WALK_IN" && session.sessionDate === clinicDate(new Date()) ? "ARRIVED" : "BOOKED",
        channel: request.patientProfileId ? (request.channel ?? "WALK_IN") : "ONLINE",
        bookedByRole: request.patientProfileId ? "RECEPTIONIST" : null,
        version: 1,
        createdAt: new Date().toISOString(),
      };
      appointments.push(made);
      return json(201, { ...made, of: session.issuedTickets }, 500);
    }
    if (method === "POST" && oneSession[2] === "next") {
      const asked = (body ?? {}) as { clinicianProfileId?: string; overrideHold?: boolean; reason?: string };
      if (asked.overrideHold && !asked.reason?.trim()) {
        return json(400, { code: "invalid", message: "say why the doctor is not waiting for the booked patient" });
      }
      const decision = mockNextCall(tickets, Date.now(), !!asked.overrideHold);
      if (decision.hold) {
        return json(409, {
          code: "conflict",
          message: "the doctor is held for a booked patient who has not arrived yet",
          detail: {
            rule: "HELD_FOR_BOOKED_PATIENT",
            heldFor: decision.hold.appointmentId,
            position: decision.hold.position,
            until: decision.hold.until,
          },
        });
      }
      const doctorId = asked.clinicianProfileId ?? "s-mbua";
      const theirs = tickets.find((t) => t.state === "IN_CONSULTATION" && t.clinicianProfileId === doctorId);
      if (theirs) {
        return json(409, {
          code: "conflict",
          message: "that doctor still has a patient with them",
          detail: { rule: "DOCTOR_HAS_PATIENT", appointmentId: theirs.appointmentId, reference: theirs.reference },
        });
      }
      const next = decision.candidate;
      if (!next) return json(409, { code: "conflict", message: "nobody who has arrived is waiting" });
      next.state = "IN_CONSULTATION";
      next.clinicianProfileId = doctorId;
      for (const passed of decision.bypassed) passed.bypassCount = Number(passed.bypassCount ?? 0) + 1;
      return json(200, next, 400);
    }
    if (method === "POST" && oneSession[2] === "close") {
      const here = tickets.filter((t) => ["ARRIVED", "IN_CONSULTATION"].includes(String(t.state))).length;
      if (here) {
        return json(409, {
          code: "conflict",
          message: "there are patients here; see them before closing the session",
          detail: { rule: "PATIENTS_HERE", here },
        });
      }
      const waiting = tickets.filter((t) => waitingState(t) && !ticketLate(t, Date.now()));
      for (const t of waiting) t.state = "CLINIC_CANCELLED";
      session.cancelledTickets = (session.cancelledTickets ?? 0) + waiting.length;
      session.status = "CLOSED";
      session.actualThroughputPerHour = "3.8";
      return json(200, { ...sessionView(session), cancelled: waiting.length }, 400);
    }
  }
  // The unit's message log, failures first (FR-MSG-05). Fictional numbers only.
  const unitMessages = path.match(/^\/clinics\/([^/]+)\/messages$/);
  const everyUnit = method === "GET" && path === "/messages";
  if ((method === "GET" && unitMessages) || everyUnit) {
    const only = unitMessages?.[1];
    const day = url.searchParams.get("day") ?? clinicDate(new Date());
    const kinds = ["APPOINTMENT_REMINDER", "BOOKING_CONFIRMATION", "APPOINTMENT_REMINDER", "BOOKING_RESCHEDULED", "BOOKING_CANCELLATION"];
    const seed = Number(day.slice(-2));
    const rows = appointments
      .filter((a) => dayShown !== "none" && (!only || a.clinicId === only))
      .slice(0, only ? 14 : 30)
      .map((a, i) => {
        const channel = i % 3 === 1 ? "EMAIL" : "SMS";
        const failed = dayShown !== "free" && (i + seed) % 5 === 0;
        const bounced = dayShown !== "free" && channel === "EMAIL" && (i + seed) % 7 === 3;
        const state = failed || bounced ? "FAILED" : i % 4 === 2 ? "SENT" : "DELIVERED";
        const name = patients[String(a.patientProfileId)] ?? { givenName: null, familyName: null };
        return {
          messageLogId: `ml-${day}-${i}`,
          appointmentId: a.appointmentId,
          clinicId: a.clinicId,
          clinicName: clinics.find((c) => c.clinicId === a.clinicId)?.name ?? null,
          kind: kinds[i % kinds.length],
          channel,
          recipient: channel === "SMS" ? `+2376000001${String(i).padStart(2, "0")}` : "patient@atria.invalid",
          deliveryState: state,
          feedback: bounced ? "BOUNCE" : null,
          failureReason: failed ? (channel === "SMS" ? "Phone is unreachable" : "Mailbox full") : null,
          settledAt: `${day}T${String(7 + (i % 10)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}:00Z`,
          reportedAt: null,
          person: {
            name: [name.givenName, name.familyName].filter(Boolean).join(" ") || null,
            phoneE164: `+2376000001${String(i).padStart(2, "0")}`,
          },
          visit: { startAt: a.startAt, state: a.state, patientProfileId: a.patientProfileId },
        };
      })
      .sort(
        (x, y) => Number(y.deliveryState === "FAILED") - Number(x.deliveryState === "FAILED") || y.settledAt.localeCompare(x.settledAt),
      );
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.deliveryState] = (counts[r.deliveryState] ?? 0) + 1;
    const unit = clinics.find((c) => c.clinicId === only);
    return json(200, { clinicId: only ?? null, clinicName: unit?.name ?? null, day, counts, messages: rows }, 380);
  }
  // The administrator's delivery figures (FR-MSG-06).
  if (method === "GET" && path === "/capacity") {
    // The administrator's coming week (services/directory/capacity.py), invented.
    const monday = new Date(Date.now() + OFFSET_MS);
    monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
    const iso = (days: number) => new Date(monday.getTime() + days * DAY_MS).toISOString().slice(0, 10);
    return json(
      200,
      {
        from: iso(0),
        to: iso(6),
        cliniciansOnShift: 12,
        leave: [
          {
            clinicianProfileId: "s-tabi",
            clinicianName: "Ernest Tabi",
            clinicId: "u-rhb-medicine",
            clinicName: "Medical Unit",
            ...leaveWeek(),
            booked: 14,
          },
        ],
        left: [
          {
            clinicianProfileId: "s-tabi",
            clinicianName: "Hortense Bella",
            clinicId: "u-rhb-medicine",
            clinicName: "Medical Unit",
            booked: 3,
            firstStartAt: `${iso(1)}T08:00:00Z`,
          },
        ],
        unmanaged: [{ clinicId: "u-rhb-maternity", clinicName: "Maternity Unit" }],
        uncovered: [{ clinicId: "u-rhb-eye", clinicName: "Eye Unit", days: ["Fri"], dates: [iso(4)] }],
        covered: [
          { clinicId: "u-rhb-paeds", clinicName: "Paediatrics Unit", clinicians: 2, freeHours: 62 },
          { clinicId: "u-rhb-opd", clinicName: "General Outpatient Department", clinicians: 3, freeHours: 48 },
        ],
      },
      400,
    );
  }
  if (method === "GET" && path === "/messages/usage") {
    const month = url.searchParams.get("month") ?? clinicDate(new Date()).slice(0, 7);
    return json(200, {
      month,
      from: `${month}-01`,
      to: month === clinicDate(new Date()).slice(0, 7) ? clinicDate(new Date()) : `${month}-28`,
      messages: 1284,
      lines: [
        { clinicId: "u-rhb-opd", kind: "TICKET_CONFIRMATION", channel: "SMS", state: "DELIVERED", count: 412 },
        { clinicId: "u-rhb-opd", kind: "QUEUE_MOVED", channel: "SMS", state: "SENT", count: 96 },
        { clinicId: "u-rhb-medicine", kind: "APPOINTMENT_REMINDER", channel: "SMS", state: "DELIVERED", count: 268 },
        { clinicId: "u-rhb-medicine", kind: "APPOINTMENT_REMINDER", channel: "SMS", state: "FAILED", count: 21 },
        { clinicId: "u-rhb-paediatrics", kind: "BOOKING_CONFIRMATION", channel: "EMAIL", state: "DELIVERED", count: 187 },
        { clinicId: "u-rhb-paediatrics", kind: "BOOKING_CONFIRMATION", channel: "EMAIL", state: "FAILED", count: 9 },
        { clinicId: "u-rhb-eye", kind: "APPOINTMENT_REMINDER", channel: "SMS", state: "DELIVERED", count: 164 },
        { clinicId: "u-rhb-surgery", kind: "BOOKING_RESCHEDULED", channel: "SMS", state: "DELIVERED", count: 88 },
        { clinicId: "u-rhb-surgery", kind: "APPOINTMENT_REMINDER", channel: "SMS", state: "CANCELLED", count: 39 },
      ],
    });
  }
  if (method === "GET" && path === "/messages/delivery") {
    const count = Number(url.searchParams.get("days") ?? "14");
    const today = clinicDate(new Date());
    const figures = (n: number) => {
      const attempted = n % 7 === 3 ? 0 : 18 + ((n * 11) % 25);
      const delivered = Math.max(0, attempted - (n % 3));
      const bounced = attempted ? n % 3 : 0;
      const texts = n % 7 === 3 ? 0 : 30 + ((n * 13) % 40);
      const textsDelivered = Math.max(0, texts - (n % 4));
      return {
        email: {
          attempted,
          delivered,
          failed: attempted - delivered,
          bounced,
          complained: n % 11 === 4 ? 1 : 0,
          deliveryRate: attempted ? Math.round((delivered / attempted) * 10000) / 10000 : null,
          bounceRate: attempted ? Math.round((bounced / attempted) * 10000) / 10000 : null,
          complaintRate: attempted ? (n % 11 === 4 ? Math.round((1 / attempted) * 10000) / 10000 : 0) : null,
        },
        sms: {
          attempted: texts,
          delivered: textsDelivered,
          failed: texts - textsDelivered,
          deliveryRate: texts ? Math.round((textsDelivered / texts) * 10000) / 10000 : null,
          spendUsd: (texts * 0.0322).toFixed(4),
        },
      };
    };
    const days = Array.from({ length: count }, (_, i) => {
      const day = new Date(Date.parse(`${today}T12:00:00Z`) - (count - 1 - i) * 86400000).toISOString().slice(0, 10);
      return { day, ...figures(i) };
    });
    const sum = (pick: (d: (typeof days)[number]) => number) => days.reduce((n, d) => n + pick(d), 0);
    const attempted = sum((d) => d.email.attempted);
    const texts = sum((d) => d.sms.attempted);
    return json(
      200,
      {
        from: days[0]?.day,
        to: today,
        senders: [{ identity: "notices@atria.invalid", type: "EMAIL_ADDRESS", verified: true, sendingEnabled: true, sandbox: true }],
        sms: { sandbox: true },
        totals: {
          email: {
            attempted,
            delivered: sum((d) => d.email.delivered),
            failed: sum((d) => d.email.failed),
            bounced: sum((d) => d.email.bounced),
            complained: sum((d) => d.email.complained),
            deliveryRate: attempted ? Math.round((sum((d) => d.email.delivered) / attempted) * 10000) / 10000 : null,
            bounceRate: attempted ? Math.round((sum((d) => d.email.bounced) / attempted) * 10000) / 10000 : null,
            complaintRate: attempted ? Math.round((sum((d) => d.email.complained) / attempted) * 10000) / 10000 : null,
          },
          sms: {
            attempted: texts,
            delivered: sum((d) => d.sms.delivered),
            failed: sum((d) => d.sms.failed),
            deliveryRate: texts ? Math.round((sum((d) => d.sms.delivered) / texts) * 10000) / 10000 : null,
            spendUsd: (texts * 0.0322).toFixed(4),
          },
        },
        days,
        unreached: { visits: 2, day: days.at(-2)?.day ?? today },
      },
      420,
    );
  }
  const unitReport = path.match(/^\/clinics\/([^/]+)\/report$/);
  if (method === "GET" && (unitReport || path === "/reports")) {
    const reportShown = new URLSearchParams(window.location.search).get("report");
    if (reportShown === "broken") return json(503, { code: "unavailable", message: "try again" });
    if (reportShown === "none")
      return json(200, {
        booked: 0,
        attended: 0,
        noShow: 0,
        cancelled: 0,
        lateCancelled: 0,
        firstDay: "2026-09-19",
        ...(unitReport ? {} : { units: [] }),
      });
    const rawDate = url.searchParams.get("date") ?? url.searchParams.get("week") ?? new Date().toISOString().slice(0, 10);
    const granularity = (url.searchParams.get("granularity") ?? "week").toLowerCase();
    const mult = granularity === "day" ? 0.2 : granularity === "month" ? 4.2 : granularity === "year" ? 52 : 1;
    // core/report.change, with an earlier period a tenth smaller and slightly less attended.
    const earlier = (now: {
      booked: number;
      attended: number;
      noShow: number;
      cancelled: number;
      lateCancelled: number;
      attendance: number;
    }) => {
      if (!url.searchParams.get("before")) return {};
      const was = {
        booked: Math.round(now.booked * 0.9),
        attended: Math.round(now.attended * 0.85),
        noShow: Math.round(now.noShow * 1.2),
        cancelled: now.cancelled,
        lateCancelled: now.lateCancelled,
        open: 0,
      };
      const wasRate = Math.round((was.attended / (was.attended + was.noShow)) * 1000) / 1000;
      const counts = Object.fromEntries(
        (["booked", "attended", "noShow", "cancelled", "lateCancelled", "open"] as const).map((k) => [
          k,
          { before: was[k], after: k === "open" ? 0 : now[k], change: (k === "open" ? 0 : now[k]) - was[k] },
        ]),
      );
      return {
        comparison: {
          from: url.searchParams.get("before"),
          to: url.searchParams.get("before"),
          counts,
          attendance: { before: wasRate, after: now.attendance, points: Math.round((now.attendance - wasRate) * 1000) / 10 },
        },
      };
    };
    const figures = (seed: number) => {
      const base = 40 + ((seed * 17) % 60);
      const booked = Math.max(5, Math.round(base * mult));
      const attended = Math.round(booked * 0.71);
      const noShow = Math.round(booked * 0.09);
      const cancelled = Math.round(booked * 0.08);
      const late = Math.round(booked * 0.04);
      return {
        booked,
        attended,
        noShow,
        cancelled,
        lateCancelled: late,
        open: booked - attended - noShow - cancelled - late,
        attendance: Math.round((attended / (attended + noShow)) * 1000) / 1000,
        // Only the outpatient desk runs a general queue (core/queue_metrics).
        queue:
          seed === 0
            ? {
                tickets: booked,
                seen: attended,
                byChannel: { ONLINE: Math.round(booked * 0.6), WALK_IN: booked - Math.round(booked * 0.6) },
                medianWaitMinutes: 38,
                medianConsultationMinutes: 24,
                arrivedInWindow: Math.round(attended * 0.8),
                promiseBreached: Math.round(attended * 0.2),
                medianBreachMinutes: 14,
                longestBreachMinutes: 72,
                bypassed: Math.round(booked * 0.06),
                urgent: Math.round(booked * 0.03),
                late: Math.round(booked * 0.05),
                doctorIdleWhileWaitingMinutes: 55,
              }
            : null,
        byChannel: [
          {
            channel: "ONLINE",
            booked: Math.round(booked * 0.55),
            attended: Math.round(attended * 0.56),
            noShow: Math.round(noShow * 0.6),
            attendance: 0.87,
          },
          { channel: "WALK_IN", booked: Math.round(booked * 0.25), attended: Math.round(attended * 0.27), noShow: 0, attendance: 1 },
          {
            channel: "PHONE",
            booked: Math.round(booked * 0.15),
            attended: Math.round(attended * 0.13),
            noShow: Math.round(noShow * 0.3),
            attendance: 0.8,
          },
          {
            channel: "REFERRAL",
            booked: Math.round(booked * 0.05),
            attended: Math.round(attended * 0.04),
            noShow: Math.round(noShow * 0.1),
            attendance: 0.75,
          },
        ],
        // Who made the booking (core/report.booked_by_of): mostly the patient, then the desk.
        byBookedBy: [
          {
            bookedBy: "PATIENT",
            booked: Math.round(booked * 0.55),
            attended: Math.round(attended * 0.54),
            noShow: Math.round(noShow * 0.6),
            attendance: 0.86,
          },
          {
            bookedBy: "RECEPTIONIST",
            booked: Math.round(booked * 0.35),
            attended: Math.round(attended * 0.36),
            noShow: Math.round(noShow * 0.3),
            attendance: 0.91,
          },
          {
            bookedBy: "CLINICIAN",
            booked: Math.round(booked * 0.08),
            attended: Math.round(attended * 0.08),
            noShow: Math.round(noShow * 0.1),
            attendance: 0.89,
          },
          {
            bookedBy: "CLINIC_MANAGER",
            booked: Math.round(booked * 0.02),
            attended: Math.round(attended * 0.02),
            noShow: 0,
            attendance: 1,
          },
        ],
        byReminder: [
          {
            reminder: "SENT",
            booked: Math.round(booked * 0.7),
            attended: Math.round(attended * 0.76),
            noShow: Math.round(noShow * 0.4),
            attendance: 0.94,
          },
          {
            reminder: "FAILED",
            booked: Math.round(booked * 0.05),
            attended: Math.round(attended * 0.04),
            noShow: Math.round(noShow * 0.2),
            attendance: 0.6,
          },
          {
            reminder: "NOT_SENT",
            booked: Math.round(booked * 0.25),
            attended: Math.round(attended * 0.2),
            noShow: Math.round(noShow * 0.4),
            attendance: 0.78,
          },
        ],
        ledger: {
          entries: attended + noShow + cancelled + late,
          currency: "XAF",
          byEntitlement: [
            { entitlement: "FULL", entries: cancelled, amountMinor: cancelled * 5000 },
            { entitlement: "NONE", entries: attended + noShow, amountMinor: (attended + noShow) * 3500 },
            { entitlement: "PARTIAL", entries: late, amountMinor: late * 5000 },
          ],
          byBand: [
            { practice: "Specialist, first visit", entries: Math.round(attended * 0.5), amountMinor: Math.round(attended * 0.5) * 5000 },
            { practice: "Specialist, follow-up", entries: Math.round(attended * 0.35), amountMinor: Math.round(attended * 0.35) * 3000 },
            { practice: "General consultation", entries: Math.round(attended * 0.15), amountMinor: Math.round(attended * 0.15) * 1500 },
          ],
        },
      };
    };
    if (unitReport) {
      const unit = clinics.find((c) => c.clinicId === unitReport[1]);
      return json(
        200,
        {
          clinicId: unitReport[1],
          clinicName: unit?.name ?? null,
          week: rawDate,
          from: rawDate,
          to: rawDate,
          granularity,
          firstDay: "2026-09-19",
          ...figures(clinics.indexOf(unit!)),
          ...earlier(figures(clinics.indexOf(unit!))),
        },
        300,
      );
    }
    const units = clinics.map((c, i) => ({
      clinicId: c.clinicId,
      clinicName: c.name,
      week: rawDate,
      from: rawDate,
      to: rawDate,
      granularity,
      firstDay: "2026-09-19",
      ...figures(i),
    }));
    const sum = (key: "booked" | "attended" | "noShow" | "cancelled" | "lateCancelled") => units.reduce((n, u) => n + u[key], 0);
    // Each breakdown summed across the units, as core/report.hospital_figures does.
    const merged = <K extends string>(rows: Record<K | "booked" | "attended" | "noShow", string | number>[][], name: K) => {
      const totals = new Map<string, { booked: number; attended: number; noShow: number }>();
      for (const row of rows.flat()) {
        const t = totals.get(String(row[name])) ?? { booked: 0, attended: 0, noShow: 0 };
        t.booked += Number(row.booked);
        t.attended += Number(row.attended);
        t.noShow += Number(row.noShow);
        totals.set(String(row[name]), t);
      }
      return [...totals].map(([value, t]) => ({
        [name]: value,
        ...t,
        attendance: t.attended + t.noShow ? Math.round((t.attended / (t.attended + t.noShow)) * 1000) / 1000 : null,
      }));
    };
    const ledgerRows = <K extends "entitlement" | "practice">(
      name: K,
      pick: (u: (typeof units)[number]) => Record<K | "entries" | "amountMinor", string | number>[],
    ) => {
      const totals = new Map<string, { entries: number; amountMinor: number }>();
      for (const row of units.flatMap(pick)) {
        const t = totals.get(String(row[name])) ?? { entries: 0, amountMinor: 0 };
        t.entries += Number(row.entries);
        t.amountMinor += Number(row.amountMinor);
        totals.set(String(row[name]), t);
      }
      return [...totals].map(([value, t]) => ({ [name]: value, ...t }));
    };
    return json(
      200,
      {
        week: rawDate,
        from: rawDate,
        to: rawDate,
        granularity,
        firstDay: "2026-09-19",
        units,
        booked: sum("booked"),
        attended: sum("attended"),
        noShow: sum("noShow"),
        cancelled: sum("cancelled"),
        lateCancelled: sum("lateCancelled"),
        attendance: Math.round((sum("attended") / (sum("attended") + sum("noShow"))) * 1000) / 1000,
        ...earlier({
          booked: sum("booked"),
          attended: sum("attended"),
          noShow: sum("noShow"),
          cancelled: sum("cancelled"),
          lateCancelled: sum("lateCancelled"),
          attendance: Math.round((sum("attended") / (sum("attended") + sum("noShow"))) * 1000) / 1000,
        }),
        byChannel: merged(
          units.map((u) => u.byChannel),
          "channel",
        ),
        byBookedBy: merged(
          units.map((u) => u.byBookedBy),
          "bookedBy",
        ),
        byReminder: merged(
          units.map((u) => u.byReminder),
          "reminder",
        ),
        // Added across units; a median does not add, so the hospital leaves those out.
        queue: units[0]?.queue
          ? { ...units[0].queue, medianWaitMinutes: null, medianConsultationMinutes: null, medianBreachMinutes: null }
          : null,
        ledger: {
          entries: units.reduce((n, u) => n + u.ledger.entries, 0),
          currency: "XAF",
          byEntitlement: ledgerRows("entitlement", (u) => u.ledger.byEntitlement),
          byBand: ledgerRows("practice", (u) => u.ledger.byBand),
        },
      },
      300,
    );
  }
  if (method === "GET" && path === "/patients") {
    const q = (url.searchParams.get("q") ?? "").trim();
    const sort = url.searchParams.get("sort") ?? "date_desc";
    let list: typeof register;
    if (!q) {
      // A new hospital has registered nobody but those added since.
      const fresh = callerRole === "TENANT_ADMIN" && dayShown === "none";
      list = register.filter((p) => !fresh || p.patientProfileId.startsWith("pp-desk-"));
    } else {
      const digits = q.replace(/[\s().-]/g, "");
      list = register.filter((p) =>
        /^\+?\d{4,}$/.test(digits)
          ? String(p.phoneE164).includes(digits.replace(/^\+/, ""))
          : /^[a-z]{1,4}-?\d{2,}$/i.test(q)
            ? String(p.patientNumber).replace("-", "").toLowerCase().startsWith(q.replace("-", "").toLowerCase())
            : fold(q)
                .split(" ")
                .every((word) =>
                  fold(`${p.familyName} ${p.givenName}`)
                    .split(" ")
                    .some((part) => part.startsWith(word)),
                ),
      );
    }
    if (sort === "name_asc") {
      list.sort((a, b) => `${a.givenName} ${a.familyName}`.localeCompare(`${b.givenName} ${b.familyName}`));
    } else if (sort === "name_desc") {
      list.sort((a, b) => `${b.givenName} ${b.familyName}`.localeCompare(`${a.givenName} ${a.familyName}`));
    } else if (sort === "date_asc") {
      list.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
    } else {
      list.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    }
    return json(
      200,
      { q, sort, count: list.length, more: !!q && list.length > 20, nextCursor: null, results: q ? list.slice(0, 20) : list },
      260,
    );
  }
  if (method === "PATCH" && path === "/me") {
    const patch = body as {
      givenName?: string;
      familyName?: string;
      preferredLanguage?: string;
      dateOfBirth?: string;
      phoneE164?: string;
    };
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("atria:me-updated", { detail: patch }));
    }
    for (const s of staffAccounts) {
      if (patch.givenName && (s.staffId === "s-admin" || s.staffId === "s-doc-gp")) {
        s.givenName = patch.givenName;
        if (patch.familyName) s.familyName = patch.familyName;
      }
    }
    for (const c of clinicians) {
      if (patch.givenName && (c.clinicianProfileId === "s-doc-gp" || c.givenName?.includes("Tracy"))) {
        c.givenName = patch.givenName as any;
        if (patch.familyName) c.familyName = patch.familyName as any;
      }
    }
    return json(200, patch, 300);
  }
  // Notifications on this browser: the preview has no push service behind it.
  if (path === "/me/push") return json(200, method === "GET" ? { publicKey: null } : { subscribed: method === "POST" }, 200);
  if (method === "POST" && path === "/me/email") return json(200, {}, 300);
  if (method === "POST" && path === "/patients") {
    const made = body as {
      givenName: string;
      familyName: string;
      phoneE164: string;
      dateOfBirth?: string;
      sameNumberConfirmed?: boolean;
      samePersonConfirmed?: boolean;
      checkOnly?: boolean;
      privacyNotice?: { answer: string; language: string };
    };
    const shared = register.filter((p) => p.phoneE164 === made.phoneE164);
    if (shared.length && !made.sameNumberConfirmed) {
      return json(409, {
        code: "conflict",
        message: "a patient already has that number",
        detail: { rule: "SAME_NUMBER", patients: shared },
      });
    }
    const words = (p: { givenName: string; familyName: string }) => fold(`${p.givenName} ${p.familyName}`).split(" ").sort().join(" ");
    const alike = register.filter((p) => !!made.dateOfBirth && p.dateOfBirth === made.dateOfBirth && words(p) === words(made));
    if (alike.length && !made.samePersonConfirmed) {
      return json(409, {
        code: "conflict",
        message: "a patient with that name was born the same day",
        detail: { rule: "SAME_PERSON", patients: alike },
      });
    }
    if (made.checkOnly) {
      const underAge = !!made.dateOfBirth && Date.now() - Date.parse(made.dateOfBirth) < 18 * 365.25 * DAY_MS;
      return json(200, { clear: true, underAge }, 400);
    }
    registerNext += 1;
    const entry = {
      patientProfileId: `pp-desk-${registerNext}`,
      givenName: made.givenName,
      familyName: made.familyName,
      phoneE164: made.phoneE164,
      patientNumber: `${TENANT_SETTINGS.patientNumberPrefix}-${String(registerNext).padStart(6, "0")}`,
      dateOfBirth: made.dateOfBirth ?? null,
      email: null,
      preferredLanguage: "en",
      hasAccount: false,
      phoneVerified: false,
      emailVerified: false,
      source: "DESK",
      createdAt: new Date().toISOString(),
    };
    register.push(entry as (typeof register)[number]);
    if (made.privacyNotice) noticed.set(entry.patientProfileId, noticeAt(made.privacyNotice.answer, made.privacyNotice.language));
    patients[entry.patientProfileId] = { givenName: made.givenName, familyName: made.familyName };
    return json(201, entry, 500);
  }
  const record = path.match(/^\/patients\/([^/]+)$/);
  if (method === "GET" && record && record[1] !== "me") {
    const found = register.find((p) => p.patientProfileId === record[1]);
    if (!found) return json(404, { code: "not_found", message: "no such patient" });
    // The visits in the caller's scope, as the API cuts them
    // (atria.services.patients.register.record).
    const visitScope = callerRole === "TENANT_ADMIN" ? "tenant" : callerRole === "CLINICIAN" ? "own" : "clinic";
    const visits = appointments
      .filter((a) => a.patientProfileId === found.patientProfileId)
      .filter((a) =>
        visitScope === "tenant" ? true : visitScope === "own" ? a.clinicianProfileId === caller.staffId : a.clinicId === caller.clinicId,
      )
      .sort((a, b) => String(b.startAt).localeCompare(String(a.startAt)));
    return json(200, { ...found, visitScope, appointments: visits, privacyNotice: noticeOf(found) ?? null, ...familyOf(found) }, 300);
  }
  const roster = path.match(/^\/clinics\/([^/]+)\/roster$/);
  if (method === "GET" && roster) {
    const date = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
    const unit = clinics.find((c) => c.clinicId === roster[1]);
    const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
    const now = new Date(Date.now() + OFFSET_MS).toISOString().slice(11, 16);
    const today = date === new Date().toISOString().slice(0, 10);
    // A day with visits around now has its doctors at work, whatever the hour or the weekday.
    const around = today && (dayShown === "busy" || dayShown === "free") ? unit?.openingHours["0"] : undefined;
    const hours = around
      ? { start: now < around.start ? "00:00" : around.start, end: now < around.end ? around.end : "24:00" }
      : unit?.openingHours[String(weekday)];
    // The roster on its other days: ?roster=none | off | many | mixed | broken.
    const rosterShown = new URLSearchParams(window.location.search).get("roster");
    if (rosterShown === "broken") return json(500, { code: "internal", message: "something went wrong" }, 300);
    const theirs = clinicians.filter((c) => c.clinicId === roster[1]);
    const staff =
      rosterShown === "none"
        ? []
        : rosterShown === "many" || rosterShown === "mixed"
          ? Array.from({ length: rosterShown === "many" ? 14 : 5 }, (_, i) => ({
              ...(theirs[i % theirs.length] as (typeof theirs)[number]),
              ...(i < theirs.length ? {} : { clinicianProfileId: `s-extra-${i}` }),
            }))
          : theirs;
    const rows = staff.map((c, i) => {
      const visits =
        [...appointments, ...todayQueue].filter(
          (a) =>
            a.clinicianProfileId === c.clinicianProfileId && String(a.startAt).slice(0, 10) === date && a.state !== "PATIENT_CANCELLED",
        ).length +
        // Made fuller, except where the page shows the visits themselves.
        (dayShown ? 0 : (i * 3) % 7);
      const leave = Boolean(hours) && onLeave(c.clinicianProfileId, date);
      const status =
        !hours || rosterShown === "off"
          ? "OFF"
          : leave
            ? "LEAVE"
            : !today
              ? "SCHEDULED"
              : now < hours.start
                ? "LATER"
                : now < hours.end
                  ? "ON_SHIFT"
                  : "FINISHED";
      const working = hours ? (Number(hours.end.slice(0, 2)) - Number(hours.start.slice(0, 2))) * 60 : 0;
      return {
        clinicianProfileId: c.clinicianProfileId,
        givenName: c.givenName,
        familyName: c.familyName,
        specialty: c.specialty,
        status,
        startsAt: hours?.start ?? null,
        endsAt: hours?.end ?? null,
        timeOff: !hours
          ? []
          : leave
            ? [{ kind: "LEAVE", startTime: null, endTime: null }]
            : i === 1 && dayShown !== "free"
              ? [{ kind: "BLOCK", startTime: "12:00", endTime: "13:00" }]
              : [],
        visits,
        bookedMinutes: visits * 30,
        workingMinutes: leave ? 0 : working,
        load: leave || !working ? null : Math.min(1, (visits * 30) / working),
      };
    });
    // One of each: nearly full, starting later, blocked just now, on leave, day off.
    if (rosterShown === "mixed") {
      const at = Math.min(17, Math.max(8, Number(now.slice(0, 2))));
      const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;
      const day = { startsAt: "07:30", endsAt: hour(at + 2), timeOff: [], workingMinutes: 480 };
      const away = { visits: 0, bookedMinutes: 0, workingMinutes: 0, load: null };
      const each = [
        { ...day, status: "ON_SHIFT", visits: 15, bookedMinutes: 450, load: 0.94 },
        {
          ...day,
          status: "LATER",
          startsAt: hour(at + 1),
          endsAt: hour(at + 5),
          visits: 4,
          bookedMinutes: 120,
          workingMinutes: 420,
          load: 0.29,
        },
        {
          ...day,
          status: "UNAVAILABLE",
          timeOff: [{ kind: "UNAVAILABLE", startTime: hour(at), endTime: hour(at + 1) }],
          visits: 2,
          workingMinutes: 270,
          load: 0.22,
        },
        { ...day, ...away, status: "LEAVE", timeOff: [{ kind: "LEAVE", startTime: null, endTime: null }] },
        { ...day, ...away, status: "OFF", startsAt: null, endsAt: null },
      ];
      each.forEach((state, i) => Object.assign(rows[i] ?? {}, state));
    }
    return json(200, { clinicId: roster[1], date, clinicians: rows, onShift: rows.filter((r) => r.status === "ON_SHIFT").length }, 300);
  }
  if (method === "GET" && path === "/audit/changes") {
    const week = url.searchParams.get("week") ?? new Date().toISOString().slice(0, 10);
    const inWeek = auditEntries.filter(
      (e) =>
        (["appointment.cancel", "appointment.reschedule"].includes(e.action) || (e.action === "availability.time_off" && e.patientCount)) &&
        e.occurredAt.slice(0, 10) >= week,
    );
    const groups = new Map<string, Record<string, unknown> & { changes: unknown[] }>();
    for (const e of inWeek) {
      const g = groups.get(e.actorPersonId) ?? {
        actorPersonId: e.actorPersonId,
        actorName: e.actorName,
        actorRole: e.actorRole,
        cancellations: 0,
        reschedules: 0,
        disrupted: 0,
        flagged: 0,
        changes: [],
      };
      if (e.action === "availability.time_off") g.disrupted = Number(g.disrupted) + e.patientCount;
      else if (e.action === "appointment.cancel") g.cancellations = Number(g.cancellations) + 1;
      else g.reschedules = Number(g.reschedules) + 1;
      if (e.flags.length) g.flagged = Number(g.flagged) + 1;
      g.changes.push({
        auditEntryId: e.auditEntryId,
        occurredAt: e.occurredAt,
        action: e.action,
        appointmentId: e.action === "availability.time_off" ? null : "a-4958",
        patients: e.patientCount,
        reason: e.reason,
        flags: e.flags,
      });
      groups.set(e.actorPersonId, g);
    }
    const actors = [...groups.values()].sort((a, b) => Number(b.flagged) - Number(a.flagged));
    return json(200, { week, to: week, actors, total: inWeek.length, flagged: inWeek.filter((e) => e.flags.length).length }, 300);
  }
  const sandbox = path.match(/^\/admin\/payment-sandbox\/([^/]+)$/);
  if (sandbox && (method === "POST" || method === "GET")) {
    const id = sandbox[1]!;
    const exists = sandboxAttempts.has(id);
    if (method === "GET" && !exists) return json(404, { message: "No such sandbox payment." });
    sandboxAttempts.add(id);
    return json(exists ? 200 : 201, {
      id,
      currency: "XAF",
      amount: 500,
      status: method === "POST" ? "CREATED" : "SUCCESSFUL",
    });
  }
  if (path === "/admin/settings") {
    if (method === "GET" && new URLSearchParams(window.location.search).get("settings") === "broken")
      return json(503, { code: "unavailable", message: "try again" });
    if (method === "GET") return json(200, settingsOverview());
    if (method === "PATCH") {
      Object.assign(tenant, body as Record<string, unknown>);
      // The tenant's defaults are the bottom level of the queue rules.
      policyLevels.tenant = {
        holdMinutes: Number(tenant.queueHoldMinutes),
        lateGraceMinutes: Number(tenant.queueLateGraceMinutes),
        maxBypass: Number(tenant.queueMaxBypass),
        inviteLeadMinutes: Number(tenant.queueInviteLeadMinutes),
        inviteFanout: Number(tenant.queueInviteFanout),
        inviteOpenMinutes: Number(tenant.queueInviteOpenMinutes),
        earlyCallInvites: String(tenant.queueEarlyCallInvites),
      };
      return json(200, settingsOverview().tenant, 500);
    }
  }
  if (method === "POST" && path === "/admin/clinics") {
    const raw = body as Record<string, unknown>;
    const clinicId = (raw.clinicId as string) || `c-${Math.random().toString(16).slice(2, 8)}`;
    const created = {
      clinicId,
      name: String(raw.name || "").trim(),
      address: raw.address ? String(raw.address) : null,
      phone: String(raw.phone || "").trim(),
      description: String(raw.description || "").trim(),
      services: Array.isArray(raw.services) ? raw.services : [],
      openingHours: (raw.openingHours as Record<string, unknown>) || {
        "0": { start: "07:30", end: "15:30" },
        "1": { start: "07:30", end: "15:30" },
        "2": { start: "07:30", end: "15:30" },
        "3": { start: "07:30", end: "15:30" },
        "4": { start: "07:30", end: "15:30" },
      },
      location: (raw.location as Record<string, unknown>) || null,
    };
    clinics.push(created as unknown as (typeof clinics)[number]);
    return json(201, created, 500);
  }
  const unit = path.match(/^\/admin\/clinics\/([^/]+)$/);
  if (method === "PATCH" && unit) {
    const found = clinics.find((c) => c.clinicId === unit[1]);
    if (!found) return json(404, { code: "not_found", message: "no such unit" });
    Object.assign(found, body as Record<string, unknown>);
    for (const [day, span] of Object.entries(found.openingHours)) if (!span) delete found.openingHours[day];
    return json(200, found, 500);
  }
  if (method === "DELETE" && unit) {
    const index = clinics.findIndex((c) => c.clinicId === unit[1]);
    if (index === -1) return json(404, { code: "not_found", message: "no such unit" });
    clinics.splice(index, 1);
    return json(200, { deleted: true, clinicId: unit[1] }, 500);
  }
  if (method === "POST" && path === "/admin/appointment-types") {
    const created: MockType = {
      ...(body as MockType),
      appointmentTypeId: `at-${Math.random().toString(16).slice(2, 8)}`,
      code: null,
      active: true,
    };
    types.push(created);
    return json(201, created, 500);
  }
  // Intake forms (services/admin/settings.py): each save publishes a new version.
  if (method === "POST" && path === "/admin/intake-forms") {
    const made = {
      ...(body as { name: string; fields: unknown[] }),
      intakeFormId: `if-${Math.random().toString(16).slice(2, 8)}`,
      version: 1,
    };
    intakeForms.push(made);
    return json(201, made, 500);
  }
  const intakeForm = path.match(/^\/admin\/intake-forms\/([^/]+)$/);
  if (method === "PUT" && intakeForm) {
    const found = intakeForms.find((f) => f.intakeFormId === intakeForm[1]);
    if (!found) return json(404, { code: "not_found", message: "no such intake form" });
    Object.assign(found, body as Record<string, unknown>, { version: found.version + 1 });
    return json(200, found, 500);
  }
  const visitType = path.match(/^\/admin\/appointment-types\/([^/]+)$/);
  if (method === "PATCH" && visitType) {
    const found = types.find((t) => t.appointmentTypeId === visitType[1]);
    if (!found) return json(404, { code: "not_found", message: "no such appointment type" });
    Object.assign(found, body as Record<string, unknown>);
    return json(200, found, 500);
  }
  const band = path.match(/^\/admin\/fee-bands\/([^/]+)$/);
  if (method === "PUT" && band) {
    const found = feeBands.find((b) => b.feeBandId === band[1]);
    if (!found) return json(404, { code: "not_found", message: "no such fee band" });
    Object.assign(found, body as Record<string, unknown>, { effectiveFrom: new Date().toISOString().slice(0, 10) });
    return json(200, found, 500);
  }
  if (method === "GET" && path === "/audit") {
    const { reachable, chosen } = auditSelection(url);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("cursor") ?? 0);
    const actors = new Map(reachable.map((e) => [e.actorPersonId, { personId: e.actorPersonId, name: e.actorName, role: e.actorRole }]));
    return json(200, {
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      count: chosen.length,
      nextCursor: offset + limit < chosen.length ? String(offset + limit) : null,
      entries: chosen.slice(offset, offset + limit),
      actors: [...actors.values()].sort((a, b) => a.name.localeCompare(b.name)),
      actions: [...new Set(reachable.map((e) => e.action))].sort(),
    });
  }
  if (method === "GET" && path === "/audit/export") {
    const { chosen } = auditSelection(url);
    const rows = [
      "occurredAt,actor,actorRole,action,kind,subjectType,subjectId,clinicId,patientProfileIds,reason,flags,ip",
      ...chosen.map((e) =>
        [
          e.occurredAt,
          e.actorName,
          e.actorRole,
          e.action,
          e.kind,
          e.subjectType,
          e.subjectId,
          e.clinicId,
          "",
          e.reason ?? "",
          e.flags.join(" "),
          e.source.reportedIp,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      ),
    ];
    return new Promise((resolve) =>
      window.setTimeout(
        () =>
          resolve(
            new Response(rows.join("\r\n"), {
              status: 200,
              headers: { "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="atria-audit-preview.csv"' },
            }),
          ),
        500,
      ),
    );
  }
  if (method === "GET" && path === "/admin/staff") {
    // Searched, filtered and paged as the API does it (atria.services.identity.staff.list_accounts).
    // On the administrator's own days only their account is there, and any made since.
    const own = callerRole === "TENANT_ADMIN" && (dayShown === "none" || dayShown === "free");
    const sorted = staffAccounts
      .filter((a) => !own || a.staffId === "s-admin" || !SEEDED_STAFF.has(a.staffId))
      .sort((a, b) => `${a.givenName} ${a.familyName}`.localeCompare(`${b.givenName} ${b.familyName}`));
    const statusOf = (a: Record<string, unknown>) =>
      a.status === "DELETION_PENDING" ? "deleted" : a.status === "SUSPENDED" ? "suspended" : a.mustSetPassword ? "awaiting" : "active";
    const count = (keyOf: (a: Record<string, unknown>) => string[]) =>
      sorted.reduce<Record<string, number>>((all, a) => {
        for (const key of keyOf(a)) all[key] = (all[key] ?? 0) + 1;
        return all;
      }, {});
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const role = url.searchParams.get("role");
    const clinic = url.searchParams.get("clinic");
    const status = url.searchParams.get("status");
    const found = sorted.filter(
      (a) =>
        (!q ||
          [
            `${a.givenName} ${a.familyName}`,
            `${a.familyName} ${a.givenName}`,
            String(a.signInName),
            ...(a.roles as string[]).map((r) => ROLE_WORDS[r] ?? r.toLowerCase()),
          ].some((f) => f.toLowerCase().includes(q))) &&
        (!role || (a.roles as string[]).includes(role)) &&
        (!clinic || a.clinicId === clinic) &&
        (!status || statusOf(a) === status),
    );
    const sort = url.searchParams.get("sort") ?? "name_asc";
    if (sort === "name_desc") {
      found.sort((a, b) => `${b.givenName} ${b.familyName}`.localeCompare(`${a.givenName} ${a.familyName}`));
    } else if (sort === "date_desc") {
      found.sort((a, b) => String(b.createdAt ?? b.staffId).localeCompare(String(a.createdAt ?? a.staffId)));
    } else if (sort === "date_asc") {
      found.sort((a, b) => String(a.createdAt ?? a.staffId).localeCompare(String(b.createdAt ?? b.staffId)));
    } else {
      found.sort((a, b) => `${a.givenName} ${a.familyName}`.localeCompare(`${b.givenName} ${b.familyName}`));
    }
    const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 25));
    const start = Number(atob(url.searchParams.get("cursor") ?? "") || 0);
    const after = start + limit;
    return json(200, {
      count: found.length,
      total: sorted.length,
      accounts: found.slice(start, after).map((a) => ({ ...a, priorityAllowance: allowances[String(a.staffId)] ?? null })),
      nextCursor: after < found.length ? btoa(String(after)) : null,
      facets: {
        roles: count((a) => a.roles as string[]),
        clinics: count((a) => (a.clinicId ? [String(a.clinicId)] : [])),
        status: count((a) => [statusOf(a)]),
      },
    });
  }
  const allowance = path.match(/^\/admin\/staff\/([^/]+)\/priority-allowance$/);
  if (method === "PUT" && allowance) {
    const quota = Number((body as { quotaPerMonth: number }).quotaPerMonth);
    const id = allowance[1] as string;
    if (quota) allowances[id] = { quotaPerMonth: quota, usedThisMonth: allowances[id]?.usedThisMonth ?? 0 };
    else delete allowances[id];
    return json(200, { staffId: id, priorityAllowance: allowances[id] ?? null }, 400);
  }
  const roles = path.match(/^\/admin\/staff\/([^/]+)\/roles$/);
  if (method === "PATCH" && roles) {
    const found = staffAccounts.find((a) => a.staffId === roles[1]);
    if (!found) return json(404, { code: "not_found", message: "no such staff account" });
    found.roles = (body as { roles: string[] }).roles;
    return json(200, { ...found, note: "The new roles apply at the account's next sign-in." });
  }
  // Deleting and restoring accounts, with 30 days' grace (services/identity/deletion.py).
  const purgeIn30 = () => new Date(Date.now() + 30 * DAY_MS).toISOString().replace(/\.\d{3}Z$/, "Z");
  const staffGone = path.match(/^\/admin\/staff\/([^/]+)(\/restore)?$/);
  if (staffGone && (method === "DELETE" || (method === "POST" && staffGone[2]))) {
    const found = staffAccounts.find((a) => a.staffId === staffGone[1]) as Record<string, unknown> | undefined;
    if (!found) return json(404, { code: "not_found", message: "no such staff account" });
    if (method === "DELETE") {
      found.statusBefore = found.status;
      found.status = "DELETION_PENDING";
      found.purgeAt = purgeIn30();
      return json(200, { purgeAt: found.purgeAt, by: "ADMIN", graceDays: 30 }, 500);
    }
    found.status = found.statusBefore ?? "ACTIVE";
    found.purgeAt = null;
    return json(200, { restored: true }, 500);
  }
  const patientGone = path.match(/^\/admin\/patients\/([^/]+)(\/restore)?$/);
  if (patientGone && (method === "DELETE" || (method === "POST" && patientGone[2]))) {
    const entry = register.find((p) => p.patientProfileId === patientGone[1]) as Record<string, unknown> | undefined;
    if (!entry) return json(404, { code: "not_found", message: "no such patient" });
    entry.deletionPurgeAt = method === "DELETE" ? purgeIn30() : null;
    return json(
      200,
      method === "DELETE" ? { purgeAt: entry.deletionPurgeAt, by: "ADMIN", graceDays: 30, cancelledVisits: 1 } : { restored: true },
      500,
    );
  }
  if (method === "DELETE" && path === "/me") return json(200, { purgeAt: purgeIn30(), by: "SELF", graceDays: 30, cancelledVisits: 2 }, 500);
  if (method === "POST" && path === "/me/restore") return json(200, { restored: true }, 500);
  const suspend = path.match(/^\/admin\/staff\/([^/]+)\/suspend$/);
  if (method === "POST" && suspend) {
    const found = staffAccounts.find((a) => a.staffId === suspend[1]);
    if (!found) return json(404, { code: "not_found", message: "no such staff account" });
    if (found.staffId === caller.staffId)
      return json(409, { code: "conflict", message: "this is your own account", detail: { rule: "OWN_ACCOUNT" } });
    found.statusBefore = found.status;
    found.status = "SUSPENDED";
    return json(200, { ...found, sessionsEnded: true, visitsAhead: 0 }, 400);
  }
  const back = path.match(/^\/admin\/staff\/([^/]+)\/(reinstate|authenticator|visits)$/);
  if (back) {
    const found = staffAccounts.find((a) => a.staffId === back[1]);
    if (!found) return json(404, { code: "not_found", message: "no such staff account" });
    if (back[2] === "visits") {
      const ahead = appointments
        .filter((a) => a.clinicianProfileId === back[1] && ["BOOKED", "CONFIRMED"].includes(String(a.state)))
        .filter((a) => Date.parse(String(a.startAt)) > Date.now())
        .map((a) => String(a.startAt))
        .sort();
      return json(200, { staffId: back[1], count: ahead.length, firstStartAt: ahead[0] ?? null, lastStartAt: ahead.at(-1) ?? null }, 400);
    }
    if (back[2] === "reinstate") found.status = found.statusBefore ?? "ACTIVE";
    return json(200, { ...found, sessionsEnded: true }, 400);
  }
  // A clinician's professional details (services/identity/staff.correct_clinician).
  const details = path.match(/^\/admin\/staff\/([^/]+)\/clinician$/);
  if (details && (method === "GET" || method === "PATCH")) {
    const id = details[1] as string;
    const account = staffAccounts.find((a) => a.staffId === id);
    if (!account || !(account.roles as string[]).includes("CLINICIAN"))
      return json(404, { code: "not_found", message: "no such clinician" });
    const known = clinicianDetails.get(id) ?? {
      staffId: id,
      specialty: clinicians.find((c) => c.familyName === account.familyName)?.specialty ?? "General Practioner",
      registrationYear: clinicians.find((c) => c.familyName === account.familyName)?.registrationYear ?? 2015,
      ordreNumber: "CM-ONMC-1042",
      languages: ["en", "fr"],
      qualifications: [],
    };
    if (method === "PATCH") {
      const change = body as Record<string, unknown>;
      if ("specialty" in change && !String(change.specialty ?? "").trim())
        return json(400, { code: "invalid", message: "specialty cannot be empty" });
      Object.assign(known, change);
    }
    clinicianDetails.set(id, known);
    return json(200, known, method === "PATCH" ? 500 : 300);
  }
  // A fresh temporary password (services/identity/staff.issue_password).
  const reissue = path.match(/^\/admin\/staff\/([^/]+)\/temporary-password$/);
  if (method === "POST" && reissue) {
    const found = staffAccounts.find((a) => a.staffId === reissue[1]);
    if (!found) return json(404, { code: "not_found", message: "no such staff account" });
    if (found.status !== "INVITED" && found.status !== "ACTIVE") {
      return json(409, { code: "conflict", message: "restore the account before giving it a new password" });
    }
    found.status = "INVITED";
    found.mustSetPassword = true;
    const password = `Tp${Math.random().toString(36).slice(2, 12)}7!`;
    return json(
      200,
      { ...found, temporaryPassword: password, note: "The account signs in with the temporary password and must change it." },
      600,
    );
  }
  if (method === "POST" && path === "/admin/staff") {
    const request = body as {
      givenName: string;
      familyName: string;
      phoneE164: string;
      email?: string;
      clinicId?: string;
      roles: string[];
    };
    if (usedPhones.has(request.phoneE164))
      return json(409, { code: "conflict", message: "that phone number or email is already in use" }, 600);
    usedPhones.add(request.phoneE164);
    staffAccounts.push({
      staffId: `s-${Math.random().toString(16).slice(2, 10)}`,
      givenName: request.givenName,
      familyName: request.familyName,
      signInName: request.email ?? request.phoneE164,
      clinicId: request.clinicId ?? null,
      roles: request.roles,
      status: "INVITED",
      mustSetPassword: true,
    });
    return json(
      201,
      {
        staffId: `s-${Math.random().toString(16).slice(2, 10)}`,
        personId: `p-${Math.random().toString(16).slice(2, 10)}`,
        tenantId: "t-cm-001",
        clinicId: request.clinicId ?? null,
        roles: request.roles,
        status: "INVITED",
        givenName: request.givenName,
        familyName: request.familyName,
        phoneE164: request.phoneE164,
        email: request.email ?? null,
        signInName: request.email ?? request.phoneE164,
        temporaryPassword: `Tmp-${Math.random().toString(36).slice(2, 6)}-${Math.random().toString(36).slice(2, 6)}`,
        note: "The account signs in with the temporary password and must change it.",
      },
      60,
    );
  }
  if (method === "POST" && path === "/appointments") {
    const request = body as {
      clinicianProfileId: string;
      appointmentTypeId: string;
      startAt: string;
      patientProfileId?: string;
      channel?: string;
    };
    const date = request.startAt ? new Date(new Date(request.startAt).getTime() + OFFSET_MS).toISOString().slice(0, 10) : "";
    const free = freeStarts(request.clinicianProfileId, date, request.appointmentTypeId).some((s) => s.startAt === request.startAt);
    // One visit at a time (FR-BKG-06), as services/booking/free_time.py refuses it.
    const already = appointments.find(
      (a) =>
        a.patientProfileId === (request.patientProfileId ?? askedFor) &&
        ["BOOKED", "CONFIRMED", "RESCHEDULED"].includes(String(a.state)) &&
        String(a.startAt) <= request.startAt &&
        request.startAt < String(a.endAt),
    );
    if (already) {
      const detail = { rule: "PATIENT_HAS_VISIT", startAt: already.startAt, endAt: already.endAt, reference: already.reference };
      return json(409, { code: "conflict", message: "the patient already has a visit at that time", detail }, 400);
    }
    // Ten o'clock slots are "just taken" once, so the conflict screen can be seen.
    if (!free || (request.startAt.endsWith("09:00:00Z") && !conflictShown)) {
      conflictShown = true;
      return json(409, { code: "conflict", message: "that time has just been taken" }, 600);
    }
    // A staff booking names its patient and channel (FR-BKG-07, FR-STF-14).
    const made = appointment(
      request.clinicianProfileId,
      request.appointmentTypeId,
      new Date(request.startAt),
      "BOOKED",
      0,
      request.patientProfileId ? { patient: request.patientProfileId, bookedByRole: callerRole, channel: request.channel } : {},
    );
    appointments.push(made);
    const intake = (body as { intake?: { answers?: Record<string, unknown>; consent?: boolean } }).intake;
    if (intake?.consent) {
      careContexts[String(made.appointmentId)] = { answers: intake.answers ?? {}, submittedAt: new Date().toISOString(), formVersion: 1 };
      return json(201, { ...made, careContext: "SAVED" }, 700);
    }
    return json(201, made, 700);
  }
  return json(404, { code: "not_found", message: `the preview has no ${method} ${path}` });
}

let conflictShown = false;
// Who is signed in to the preview, so a staff booking is recorded against
// their role as the API records it (role_used), not always the desk's.
let callerRole = "RECEPTIONIST";
let caller: { clinicId: string | null; staffId: string | null } = { clinicId: null, staffId: null };
export function setPreviewCaller(me: { roles: readonly string[]; clinicId?: string | null; staffId?: string | null }): void {
  callerRole = me.roles.find((r) => r !== "PATIENT") ?? "PATIENT";
  caller = { clinicId: me.clinicId ?? null, staffId: me.staffId ?? null };
}
/** A clinician with a week of their own, away just now, and with time off ahead. */
function fullAvailability() {
  const day = (ahead: number) => new Date(Date.now() + OFFSET_MS + ahead * 86_400_000).toISOString().slice(0, 10);
  const hour = Math.min(20, Number(new Date(Date.now() + OFFSET_MS).toISOString().slice(11, 13)));
  const at = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const long = { start: "08:00", end: "16:30" };
  return {
    hours: { "0": long, "1": long, "2": { start: "08:00", end: "12:00" }, "3": long, "4": long, "5": { start: "09:00", end: "13:00" } },
    timeOff: [
      {
        groupId: "x-now",
        kind: "UNAVAILABLE",
        from: day(0),
        to: day(0),
        startTime: at(hour),
        endTime: at(hour + 2),
        reason: "Called to an emergency",
      },
      { groupId: "x-block", kind: "BLOCK", from: day(4), to: day(4), startTime: "10:00", endTime: "11:30", reason: "Staff meeting" },
      { groupId: "x-leave", kind: "LEAVE", from: day(12), to: day(21), startTime: null, endTime: null, reason: "Annual leave" },
    ],
  };
}
let hoursNewsRead = false;
/** New hours, leave next week and an hour given back, all by the unit manager. */
function hoursNews() {
  const on = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
  const base = { at: new Date(Date.now() - 90 * 60_000).toISOString(), by: "Nadine Fotso", days: null, startTime: null, endTime: null };
  return [
    {
      ...base,
      changeId: "hc-1",
      what: "HOURS",
      givenBack: false,
      kind: null,
      from: null,
      to: null,
      days: [
        { weekday: 2, before: { start: "08:00", end: "15:30" }, after: { start: "08:00", end: "12:00" } },
        { weekday: 4, before: { start: "08:00", end: "15:30" }, after: null },
      ],
    },
    { ...base, changeId: "hc-2", what: "TIME_OFF", givenBack: false, kind: "LEAVE", from: on(7), to: on(11) },
    {
      ...base,
      changeId: "hc-3",
      what: "TIME_OFF",
      givenBack: true,
      kind: "BLOCK",
      from: on(2),
      to: on(2),
      startTime: "10:00",
      endTime: "11:00",
    },
  ];
}
const availability: Record<string, { hours: Record<string, { start: string; end: string }>; timeOff: { groupId: string }[] }> = {};
// A second account with the same number is refused, as the pool refuses it.
const usedPhones = new Set<string>(["+12025550142"]);

/** What a role answers to in a search, as the API has it (atria.services.identity.staff.ROLE_WORDS). */
const ROLE_WORDS: Record<string, string> = {
  RECEPTIONIST: "receptionist front desk",
  CLINICIAN: "clinician doctor",
  CLINIC_MANAGER: "clinic manager",
  TENANT_ADMIN: "tenant administrator admin",
};

/** The console's accounts, for Staff accounts. Invented, like everything here. */
const staffAccounts: Record<string, unknown>[] = [
  ["s-admin", "Sandrine", "Eyenga", "s.eyenga@example.com", null, ["TENANT_ADMIN"], "ACTIVE", false],
  ["s-desk", "Nadine", "Fotso", "n.fotso@example.com", "u-rhb-medicine", ["RECEPTIONIST"], "ACTIVE", false],
  ["s-mbarga", "Esther", "Mbarga", "e.mbarga@example.com", "u-rhb-paediatrics", ["CLINICIAN"], "ACTIVE", false],
  ["s-nkoulou", "Jean-Paul", "Nkoulou", "+12025550161", "u-rhb-medicine", ["CLINICIAN"], "ACTIVE", false],
  ["s-manager", "Rodrigue", "Owona", "r.owona@example.com", "u-rhb-medicine", ["CLINIC_MANAGER"], "ACTIVE", false],
  ["s-new", "Kofi", "Ngassa", "+12025550163", "u-rhb-opd", ["RECEPTIONIST"], "INVITED", true],
  ["s-gone", "Joyce", "Ebolo", "j.ebolo@example.com", "u-rhb-medicine", ["RECEPTIONIST"], "SUSPENDED", false],
  // Enough more to fill a few pages. Invented names, and 555-01xx numbers that reach nobody.
  ...[
    ["Brice", "Tagne"],
    ["Chantal", "Ekambi"],
    ["Didier", "Foka"],
    ["Estelle", "Nana"],
    ["Fabrice", "Mvondo"],
    ["Gisele", "Atangana"],
    ["Herve", "Kamga"],
    ["Ines", "Beyala"],
    ["Joel", "Essomba"],
    ["Laure", "Mbida"],
    ["Marc", "Onana"],
    ["Nadege", "Ze"],
    ["Olivier", "Abena"],
    ["Patricia", "Ndzie"],
    ["Quentin", "Etoundi"],
    ["Rose", "Messi"],
    ["Serge", "Bikoe"],
    ["Therese", "Mballa"],
  ].map(([given, family], i) => [
    `s-extra-${i}`,
    given,
    family,
    `+120255501${String(70 + i).padStart(2, "0")}`,
    ["u-rhb-opd", "u-rhb-medicine", "u-rhb-paediatrics", "u-rhb-maternity", "u-rhb-eye"][i % 5],
    [i % 4 === 0 ? "CLINIC_MANAGER" : "RECEPTIONIST"],
    i % 7 === 3 ? "INVITED" : "ACTIVE",
    i % 7 === 3,
  ]),
].map(([staffId, givenName, familyName, signInName, clinicId, roles, status, mustSetPassword]) => ({
  staffId,
  givenName,
  familyName,
  signInName,
  clinicId,
  roles,
  status,
  mustSetPassword,
}));

// The audit log (atria.services.audit.log): a spread of the last ten days, by
// the preview's own staff. Invented, like everything here.
const AUDIT_ACTORS = [
  { personId: "p-desk", name: "Nadine Fotso", role: "RECEPTIONIST", clinicId: "u-rhb-medicine" },
  { personId: "p-nkoulou", name: "Jean-Paul Nkoulou", role: "CLINICIAN", clinicId: "u-rhb-medicine" },
  { personId: "p-manager", name: "Rodrigue Owona", role: "CLINIC_MANAGER", clinicId: "u-rhb-medicine" },
  { personId: "p-admin", name: "Sandrine Eyenga", role: "TENANT_ADMIN", clinicId: null },
];
const SEEDED_STAFF = new Set(staffAccounts.map((a) => a.staffId));
const AUDIT_KINDS: [string, "READ" | "WRITE" | "SIGN_IN", string, number, string | null][] = [
  ["schedule.day", "READ", "CLINIC", 9, null],
  ["appointment.read", "READ", "APPOINTMENT", 1, null],
  ["appointment.arrive", "WRITE", "APPOINTMENT", 1, null],
  ["appointment.reschedule", "WRITE", "APPOINTMENT", 1, "Patient asked for the afternoon"],
  ["appointment.cancel", "WRITE", "APPOINTMENT", 1, "Clinician called away"],
  ["schedule.calendar", "READ", "CLINICIAN", 6, null],
  ["availability.time_off", "WRITE", "CLINICIAN", 4, "Conference in Douala"],
  ["staff.update_roles", "WRITE", "STAFF", 0, null],
];
const auditEntries: AuditEntry[] = Array.from({ length: 64 }, (_, i) => {
  const actor = AUDIT_ACTORS[i % 3 === 2 && i % 9 === 8 ? 3 : i % 3]!;
  const [action, kind, subjectType, patientCount, reason] = AUDIT_KINDS[(i * 5) % AUDIT_KINDS.length]!;
  const occurredAt = new Date(Date.now() - i * 3.6 * 3600000 - 7 * 60000).toISOString();
  return {
    auditEntryId: `au-${i}`,
    occurredAt,
    actorPersonId: actor.personId,
    actorName: actor.name,
    actorRole: actor.role,
    action,
    kind,
    subjectType,
    subjectId: subjectType === "CLINIC" ? "u-rhb-medicine" : subjectType === "CLINICIAN" ? "s-tabi" : `${subjectType.toLowerCase()}-${i}`,
    clinicId: actor.clinicId ?? "u-rhb-opd",
    patientCount,
    reason,
    changes: action === "staff.update_roles" ? [{ field: "roles", before: ["RECEPTIONIST"], after: ["CLINIC_MANAGER"] }] : [],
    flags: i === 4 ? ["POTENTIAL_SELF_BENEFIT"] : [],
    subjectName: subjectType === "STAFF" ? "Marie Atangana" : null,
    source: { ip: "192.0.2.10", reportedIp: `196.202.${10 + (i % 4)}.${20 + (i % 7)}` },
  };
});

// The day's sign-ins, one of each kind the log can tell apart (ADR 0037).
for (const [i, [action, actor]] of (
  [
    ["sign_in.ok", AUDIT_ACTORS[0]],
    ["sign_in.unknown", undefined],
    ["sign_in.locked", AUDIT_ACTORS[1]],
    ["sign_in.wrong_password", AUDIT_ACTORS[1]],
    ["sign_in.wrong_code", AUDIT_ACTORS[3]],
    ["sign_in.ok", AUDIT_ACTORS[3]],
  ] as const
).entries())
  auditEntries.push({
    auditEntryId: `au-in-${i}`,
    occurredAt: new Date(Date.now() - i * 31 * 60000 - 2 * 60000).toISOString(),
    actorPersonId: actor?.personId ?? "",
    actorName: actor?.name ?? "Unknown account",
    actorRole: actor?.role ?? null,
    action,
    kind: "SIGN_IN",
    subjectType: "STAFF",
    subjectId: actor?.personId ?? "",
    clinicId: actor?.clinicId ?? null,
    patientCount: 0,
    reason: null,
    changes: [],
    flags: action === "sign_in.locked" ? ["TOO_MANY_TRIES"] : [],
    subjectName: actor?.name ?? null,
    source: { ip: `196.202.10.${40 + i}` },
  });
auditEntries.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

function auditSelection(url: URL) {
  const from = url.searchParams.get("from") ?? "0000";
  const to = `${url.searchParams.get("to") ?? "9999"}T23:59:59Z`;
  const actor = url.searchParams.get("actor");
  const action = url.searchParams.get("action");
  const kind = url.searchParams.get("kind");
  const role = url.searchParams.get("role");
  const reachable = auditEntries.filter((e) => e.occurredAt >= from && e.occurredAt <= to);
  const chosen = reachable.filter(
    (e) =>
      (!actor || e.actorPersonId === actor) &&
      (!action || e.action === action) &&
      (!kind || e.kind === kind) &&
      (!role || e.actorRole === role),
  );
  return { from, reachable, chosen };
}

const DEV_USER = "preview";
const COGNITO_KEY = "CognitoIdentityServiceProvider.";

/** A token with nothing in it but a date: enough for the library, worthless anywhere else. */
function inventedToken(use: "access" | "id"): string {
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const now = Math.floor(Date.now() / 1000);
  return [part({ alg: "none" }), part({ sub: DEV_USER, username: DEV_USER, token_use: use, iat: now, exp: now + 86400 }), "x"].join(".");
}

const inventedTokens = () => ({ AccessToken: inventedToken("access"), IdToken: inventedToken("id"), RefreshToken: "x", ExpiresIn: 86400 });

/** Signed in to the invented Cognito, for a page that asks it something, such as a new authenticator. */
export function holdInventedTokens(clientId: string): void {
  const { AccessToken, IdToken, RefreshToken } = inventedTokens();
  const at = `${COGNITO_KEY}${clientId}.`;
  const kept = { accessToken: AccessToken, idToken: IdToken, refreshToken: RefreshToken, clockDrift: "0" };
  window.sessionStorage.setItem(`${at}LastAuthUser`, DEV_USER);
  for (const [name, value] of Object.entries(kept)) window.sessionStorage.setItem(`${at}${DEV_USER}.${name}`, value);
}

/** The invented sign-in goes with the preview, so the real app beside it never finds it. */
export function dropInventedTokens(): void {
  for (const store of [window.localStorage, window.sessionStorage])
    for (const key of Object.keys(store)) if (key.startsWith(COGNITO_KEY)) store.removeItem(key);
}

/** Who last signed in on the preview's pages, by what they typed. */
export let previewName = "";

interface CognitoAsk {
  Username?: string;
  ConfirmationCode?: string;
  UserCode?: string;
  ChallengeName?: string;
  AuthParameters?: { USERNAME?: string };
  ChallengeResponses?: { USERNAME?: string; SOFTWARE_TOKEN_MFA_CODE?: string };
}

/**
 * Cognito's part in signing in and in resetting a password, invented: nothing
 * leaves the browser and no email is sent. The name typed decides what happens:
 * new@ has a temporary password, admin@ has an authenticator, wrong@ is refused.
 */
async function answerCognito(target: string, body: CognitoAsk): Promise<Response> {
  const refuse = (name: string, message = name) => json(400, { __type: name, message }, 700);
  const challenge = (ChallengeName: string, ChallengeParameters: object) =>
    json(200, { ChallengeName, ChallengeParameters, Session: "preview-session-0000000000" }, 500);
  const signedIn = () => json(200, { ChallengeParameters: {}, AuthenticationResult: inventedTokens() }, 700);
  switch (target.split(".").pop()) {
    case "InitiateAuth": {
      const name = body.AuthParameters?.USERNAME ?? "";
      if (!name) return signedIn();
      previewName = name.toLowerCase();
      return challenge("PASSWORD_VERIFIER", {
        SALT: "5a1f0c",
        SECRET_BLOCK: btoa("preview"),
        SRP_B: "7b3e".repeat(64),
        USERNAME: name,
        USER_ID_FOR_SRP: name,
      });
    }
    case "RespondToAuthChallenge": {
      const code = body.ChallengeResponses?.SOFTWARE_TOKEN_MFA_CODE;
      if (body.ChallengeName === "SOFTWARE_TOKEN_MFA") {
        if (code === "000000") return refuse("CodeMismatchException");
        return code === "111111" ? refuse("NotAuthorizedException", "Invalid session for the user, session is expired.") : signedIn();
      }
      if (body.ChallengeName === "NEW_PASSWORD_REQUIRED") return signedIn();
      if (previewName.startsWith("wrong")) return refuse("NotAuthorizedException", "Incorrect username or password.");
      if (previewName.startsWith("new"))
        return challenge("NEW_PASSWORD_REQUIRED", { USER_ID_FOR_SRP: previewName, requiredAttributes: "[]", userAttributes: "{}" });
      return previewName.startsWith("admin") ? challenge("SOFTWARE_TOKEN_MFA", {}) : signedIn();
    }
    case "GetTokensFromRefreshToken":
      return signedIn();
    case "AssociateSoftwareToken":
      return json(200, { SecretCode: "ATRIAPREVIEWKEYNOTREALATRIAPREVIEWKEY" }, 600);
    case "VerifySoftwareToken":
      return body.UserCode === "000000" ? refuse("EnableSoftwareTokenMFAException") : json(200, { Status: "SUCCESS" }, 600);
    case "SetUserMFAPreference":
    case "RevokeToken":
    case "GlobalSignOut":
      return json(200, {}, 100);
    case "ForgotPassword":
      // A colleague whose account has no email.
      if (body.Username === "+237670000000") return refuse("InvalidParameterException");
      return json(200, { CodeDeliveryDetails: { AttributeName: "email", DeliveryMedium: "EMAIL", Destination: "a***@e***" } }, 700);
    case "ConfirmForgotPassword":
      if (body.ConfirmationCode === "000000") return refuse("CodeMismatchException");
      return body.ConfirmationCode === "111111" ? refuse("ExpiredCodeException") : json(200, {}, 900);
    default:
      return refuse("NotAuthorizedException");
  }
}

export function installMockApi(): void {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.origin);
    if (url.hostname.startsWith("cognito-idp.")) {
      const sent = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as CognitoAsk;
      return answerCognito(new Headers(init?.headers).get("x-amz-target") ?? "", sent);
    }
    if (!url.pathname.startsWith("/api/")) return real(input, init);
    // Offline simulation for the preview: window.__atriaNetwork = "down" fails every
    // request the way a dead connection does; "slow" answers after four seconds.
    const mode = (window as unknown as { __atriaNetwork?: string }).__atriaNetwork;
    if (mode === "down") throw new TypeError("Failed to fetch");
    if (mode === "slow") await new Promise((resolve) => window.setTimeout(resolve, 4000));
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    askedFor = new Headers(init?.headers).get("X-Atria-For") ?? "pp-preview";
    return answer((init?.method ?? "GET").toUpperCase(), url, body);
  };
}
