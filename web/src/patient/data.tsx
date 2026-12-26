/**
 * What the patient screens read, loaded once and joined.
 *
 * An appointment names its clinician, clinic and type by id. The directory,
 * the clinics and the types are small and change rarely, so they are loaded
 * with the patient's visits and joined here, and every screen shows names.
 * After a booking or a cancellation, reload() fetches the visits again.
 *
 * Times are the clinic's: the region pack's timezone (Africa/Douala), not the
 * browser's, so a patient abroad still sees the time the clinic expects them.
 */

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { apiAll } from "../api/client";
import { describeFailure } from "../api/failure";
import { useOnReconnect } from "../api/network";
import { PACK } from "../auth/regionPack";
import { SessionContext } from "../auth/session";
import type { AppointmentState } from "../generated/lifecycle";

export interface Appointment {
  appointmentId: string;
  reference: string;
  clinicId: string;
  patientProfileId: string;
  appointmentTypeId: string;
  clinicianProfileId: string | null;
  startAt: string;
  endAt: string;
  state: string;
  channel: string | null;
  bookedByRole: string | null;
  createdAt: string;
  version: number;
  /** A queue ticket: its session, place and arrival window (FR-BKG-11). */
  sessionId?: string | null;
  position?: number | null;
  arrivalWindowStart?: string | null;
  arrivalWindowEnd?: string | null;
  /** Only on an old procedure request (ADR 0026): what was asked, and why it was declined. */
  requestNote?: string | null;
  declineReason?: string | null;
  /** To staff who opened the visit (FR-STF-14): how to reach the patient, and what the referral says. */
  callbackPhone?: string | null;
  patientPhone?: string | null;
  patientHasEmail?: boolean;
  referral?: { referringFacility?: string | null; referringClinicianName?: string | null; referralNote?: string | null } | null;
}

export interface Clinician {
  clinicianProfileId: string;
  clinicId: string | null;
  givenName: string | null;
  familyName: string | null;
  specialty: string | null;
  qualifications: string[];
  registrationYear: number | null;
  seniorityBand: "SENIOR" | "EXPERIENCED" | "ESTABLISHED" | "RECENT";
  languages: string[];
}

/** A language code, as a person reads it. Everything a person sees is English in Phase 1. */
export const languageName = (code: string): string =>
  (({ en: "English", fr: "French" }) as Record<string, string>)[code] ?? code.toUpperCase();

export interface Clinic {
  clinicId: string;
  name: string;
  address: string | null;
  phone: string | null;
  /** What the unit sees, as patients read it. */
  description?: string | null;
  services?: string[] | null;
  openingHours: Record<string, { start: string; end: string }> | null;
  /** Where the unit is inside its hospital; the entrance is where directions lead. */
  location?: UnitLocation | null;
}

export interface UnitLocation {
  building?: string;
  floor?: string;
  directions?: string;
  /** The entrance, as decimal degrees in text. */
  lat?: string;
  lng?: string;
}

/** The unit's entrance on the map, when the hospital has placed it. */
export function entranceOf(clinic: Clinic): { lat: number; lng: number } | null {
  const lat = Number(clinic.location?.lat);
  const lng = Number(clinic.location?.lng);
  return clinic.location?.lat && clinic.location?.lng && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** Where a unit is, in words: "Block B · Ground floor". */
export function whereInside(clinic: Clinic): string {
  return [clinic.location?.building, clinic.location?.floor].filter(Boolean).join(" · ");
}

/**
 * Directions to the hospital itself, by its street address. Units are found
 * inside from the hospital map and the unit's own directions, so the maps app
 * is never sent looking for a unit name it does not know.
 */
export function directionsTo(clinic: Clinic): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clinic.address ?? "")}`;
}

export interface AppointmentType {
  appointmentTypeId: string;
  code: string | null;
  name: string;
  serviceLine: "GENERAL" | "SPECIALIST" | "PROCEDURE";
  durationUnits: number | null;
  bufferUnits: number | null;
  bookableBy: "PATIENT" | "STAFF" | "BOTH";
  minNoticeMinutes: number | null;
  maxAdvanceDays: number | null;
  cancellationWindowMinutes: number | null;
  /** The units that offer it; absent, every unit on its line. */
  clinicIds?: string[] | null;
  /** The questions asked when it is booked (FR-BKG-15), as they stand now. */
  intakeFormId?: string | null;
  intakeForm?: IntakeForm | null;
  /** The practice fee in force, in whole currency units; absent when the type has no band. */
  feeAmountMinor?: number | null;
  feeCurrency?: string | null;
}

/** The fee a patient is told before booking, or null when the type has no fee band. Nothing is collected online. */
export function feeText(type: Pick<AppointmentType, "feeAmountMinor" | "feeCurrency"> | undefined): string | null {
  if (!type || type.feeAmountMinor === null || type.feeAmountMinor === undefined) return null;
  return `${new Intl.NumberFormat("en-GB").format(type.feeAmountMinor)} ${type.feeCurrency ?? "XAF"}`;
}

/** A cancellation window in words: "24 hours", "1 hour", "90 minutes". */
export function hoursText(minutes: number): string {
  if (minutes % 60) return `${minutes} minutes`;
  return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}

/** One question on an intake form. */
export interface IntakeField {
  id: string;
  kind: "text" | "longText" | "choice" | "yesNo" | "number";
  label: string;
  hint?: string;
  required: boolean;
  options?: { id: string; label: string }[];
  min?: number;
  max?: number;
}

export interface IntakeForm {
  intakeFormId: string;
  name: string;
  version: number;
  fields: IntakeField[];
}

export type IntakeAnswers = Record<string, string | number | boolean>;

/** GET /appointments/{id}/care-context: the questions and any answers. */
export interface CareContext {
  appointmentId: string;
  form: IntakeForm | null;
  answers: IntakeAnswers | null;
  submittedAt: string | null;
  editable: boolean;
}

/** Whether a type can be booked at a unit (atria.core.settings.offered_at). */
export function offeredAt(type: AppointmentType, clinicId: string | null | undefined): boolean {
  return !type.clinicIds?.length || (clinicId != null && type.clinicIds.includes(clinicId));
}

/**
 * The specialist types a patient can book at a unit, the first visit first:
 * what a booking screen offers, and what it asks for free times by.
 */
export function specialistTypes(types: AppointmentType[], clinicId: string | null | undefined): AppointmentType[] {
  return types
    .filter((t) => t.serviceLine === "SPECIALIST" && t.durationUnits && offeredAt(t, clinicId))
    .sort((a, b) => Number(b.code === "SPEC_FIRST") - Number(a.code === "SPEC_FIRST"));
}

export const ZONE = PACK.timezone ?? "Africa/Douala";

export interface Loaded {
  appointments: Appointment[];
  /** Everyone in the directory, so any visit can name its clinician. */
  clinicians: Clinician[];
  /**
   * Those a patient books by appointment. The outpatient department's doctors
   * see the day's queue instead, so search and suggestions leave them out.
   */
  bookable: Clinician[];
  clinics: Clinic[];
  types: AppointmentType[];
  gridUnitMinutes: number;
  /** How long before a visit its reminder goes: the hospital's own setting (FR-REM-01). */
  reminderLeadHours: number;
  /** When the visits were read. */
  readAt?: number;
  /** The doctors, units or visit types could not all be read; what is missing is empty here, not absent. */
  incomplete?: boolean;
}

type State = { status: "loading" } | { status: "ready"; data: Loaded } | { status: "failed"; message: string };

interface PatientData {
  state: State;
  reload: () => Promise<void>;
}

const Context = createContext<PatientData | null>(null);

/**
 * The visits come first: a doctors' list that will not load must not hide
 * them. What could not be read keeps its last copy, and is asked for again.
 */
async function load(last?: Loaded): Promise<Loaded> {
  let incomplete = false;
  const or = <T,>(read: Promise<T>, otherwise: T): Promise<T> =>
    read.catch(() => {
      incomplete = true;
      return otherwise;
    });
  const [visits, directory, clinics, types] = await Promise.all([
    apiAll<{ appointments: Appointment[]; nextCursor?: string | null }>("/patients/me/appointments?when=all", "appointments"),
    or(apiAll<{ clinicians: Clinician[]; nextCursor?: string | null }>("/clinicians", "clinicians"), {
      clinicians: last?.clinicians ?? [],
    }),
    or(apiAll<{ clinics: Clinic[]; nextCursor?: string | null }>("/clinics", "clinics"), { clinics: last?.clinics ?? [] }),
    or(
      apiAll<{ appointmentTypes: AppointmentType[]; gridUnitMinutes: number; reminderLeadHours?: number; nextCursor?: string | null }>(
        "/appointment-types",
        "appointmentTypes",
      ),
      { appointmentTypes: last?.types ?? [], gridUnitMinutes: last?.gridUnitMinutes ?? 0, reminderLeadHours: last?.reminderLeadHours },
    ),
  ]);
  return {
    readAt: Date.now(),
    incomplete,
    appointments: visits.appointments,
    clinicians: directory.clinicians,
    bookable: directory.clinicians.filter((c) => specialistTypes(types.appointmentTypes, c.clinicId).length > 0),
    clinics: clinics.clinics,
    types: types.appointmentTypes,
    gridUnitMinutes: types.gridUnitMinutes,
    reminderLeadHours: types.reminderLeadHours ?? DEFAULT_LEAD_HOURS,
  };
}

/** How old the visits may be when a tab is looked at again before they are read again. */
const STALE_MS = 5 * 60_000;
/** How soon what could not be read is asked for again. */
const INCOMPLETE_MS = 15_000;

export function PatientDataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const last = useRef<Loaded | undefined>(undefined);

  const reload = useCallback(async () => {
    try {
      const data = await load(last.current);
      last.current = data;
      setState({ status: "ready", data });
    } catch (error) {
      // What is already on screen stays: an old schedule, which the
      // connection banner says may be out of date, beats an error page.
      setState((shown) =>
        shown.status === "ready"
          ? shown
          : { status: "failed", message: describeFailure(error, { fallback: "Atria could not be reached." }).text },
      );
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Whatever was shown is read again when the connection returns.
  useOnReconnect(() => void reload());

  // A tab left open overnight showed yesterday's visits: one the hospital had
  // moved or called off still read as before.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible" && Date.now() - (last.current?.readAt ?? 0) > STALE_MS) void reload();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [reload]);

  const shown = state.status === "ready" ? state.data : undefined;
  useEffect(() => {
    if (!shown?.incomplete) return;
    const timer = window.setTimeout(() => void reload(), INCOMPLETE_MS);
    return () => window.clearTimeout(timer);
  }, [shown, reload]);

  const value = useMemo(() => ({ state, reload }), [state, reload]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function usePatientData(): PatientData {
  const value = useContext(Context);
  if (!value) throw new Error("usePatientData outside PatientDataProvider");
  return value;
}

/**
 * Whether the signed-in patient can be written to: a page says "emailed" or
 * "texted" only when it is true (finding 20 of the workflow check).
 */
export function useContact(): { email: boolean; phone: boolean } {
  const session = useContext(SessionContext);
  const me = session?.state.status === "signed-in" ? session.state.me : undefined;
  return { email: !me || Boolean(me.email), phone: !me || Boolean(me.phoneE164) };
}

/* -------------------------------------------------------------- reminders */

/** The lead the API uses where a hospital has set none (core/reminders.py). */
export const DEFAULT_LEAD_HOURS = 24;

/** When a visit's reminder goes, or nothing for one booked inside the lead: its confirmation is the reminder (FR-REM-06). */
export function reminderAt(visit: Pick<Appointment, "startAt" | "createdAt">, leadHours: number): Date | undefined {
  const fires = Date.parse(visit.startAt) - leadHours * 3600 * 1000;
  return Date.parse(visit.createdAt) <= fires ? new Date(fires) : undefined;
}

/* ----------------------------------------------------------------- joins */

export function clinicianName(clinician: Pick<Clinician, "givenName" | "familyName"> | undefined): string {
  if (!clinician) return "Your clinician";
  return `Dr ${[clinician.givenName, clinician.familyName].filter(Boolean).join(" ")}`;
}

export function initials(...names: (string | null | undefined)[]): string {
  return names
    .filter((name): name is string => Boolean(name))
    .map((name) => name.trim()[0]?.toUpperCase() ?? "")
    .join("")
    .slice(0, 2);
}

export function join(data: Loaded, appointment: Appointment) {
  return {
    clinician: data.clinicians.find((c) => c.clinicianProfileId === appointment.clinicianProfileId),
    clinic: data.clinics.find((c) => c.clinicId === appointment.clinicId),
    type: data.types.find((t) => t.appointmentTypeId === appointment.appointmentTypeId),
  };
}

/** Checked in or with the clinician, today: the visit is happening, whatever its time says. */
export function happening(a: Appointment, now = new Date()): boolean {
  return ["ARRIVED", "IN_CONSULTATION"].includes(a.state) && clock.isoDate(a.startAt) === clock.isoDate(now);
}

/** Whether a visit is still ahead: a queue place stays ahead until its arrival
 * window closes, not only until it opens. */
function ahead(a: Appointment, now: Date): boolean {
  return new Date(a.sessionId ? a.endAt : a.startAt) > now;
}

/** The visit happening now, then those booked and still ahead, soonest first. */
export function upcoming(appointments: readonly Appointment[], now = new Date()): Appointment[] {
  return appointments
    .filter((a) => happening(a, now) || (ACTIVE_STATES.includes(a.state) && ahead(a, now)))
    .sort((a, b) => Number(happening(b, now)) - Number(happening(a, now)) || a.startAt.localeCompare(b.startAt));
}

/** Everything over, most recent first: its time has gone, or it was cancelled or closed before it came. */
export function past(appointments: readonly Appointment[], now = new Date()): Appointment[] {
  const current = upcoming(appointments, now);
  return appointments.filter((a) => !current.includes(a)).sort((a, b) => b.startAt.localeCompare(a.startAt));
}

/* --------------------------------------------------------------- the clock */

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...options });

const TIME = format({ hour: "2-digit", minute: "2-digit", hour12: false });
// Three-letter months, as the Rev A frames write them ("Wed 10 Sep"). British
// English now abbreviates September to "Sept", so the month comes from US
// English and the order from British: weekday, day, month.
const MONTH_SHORT = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, month: "short" });
const WEEKDAY_DAY = format({ weekday: "short", day: "numeric" });
const DATE = format({ day: "2-digit" });
const LONG = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const HOUR = format({ hour: "numeric", hour12: false });
const WEEKDAY = format({ weekday: "short" });

export const clock = {
  time: (instant: string | Date) => TIME.format(new Date(instant)),
  day: (instant: string | Date) => `${WEEKDAY_DAY.format(new Date(instant))} ${MONTH_SHORT.format(new Date(instant))}`,
  month: (instant: string | Date) => MONTH_SHORT.format(new Date(instant)).toUpperCase(),
  date: (instant: string | Date) => DATE.format(new Date(instant)),
  long: (instant: string | Date) => LONG.format(new Date(instant)),
  weekday: (instant: string | Date) => WEEKDAY.format(new Date(instant)),
  hour: (instant: string | Date = new Date()) => Number(HOUR.format(new Date(instant))),
  /** yyyy-mm-dd of an instant, on the clinic's calendar. */
  isoDate: (instant: string | Date) => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(
      new Date(instant),
    );
    return parts;
  },
};

/** "in 2 days", "tomorrow", "in 3 hours", "today". */
export function until(instant: string, now = new Date()): string {
  const minutes = Math.round((new Date(instant).getTime() - now.getTime()) / 60000);
  const days = Math.round((Date.parse(`${clock.isoDate(instant)}T00:00:00Z`) - Date.parse(`${clock.isoDate(now)}T00:00:00Z`)) / 86400000);
  if (days >= 2) return `${days} days`;
  if (days === 1) return "Tomorrow";
  if (minutes >= 60) return `${Math.round(minutes / 60)} h`;
  return minutes > 0 ? `${minutes} min` : "Now";
}

/** Local opening hours for the weekday of an instant; keys are 0 for Monday. */
export function hoursOn(clinic: Clinic | undefined, instant: string | Date = new Date()) {
  if (!clinic?.openingHours) return undefined;
  const index = (["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const).indexOf(clock.weekday(instant) as "Mon");
  return clinic.openingHours[String(index)];
}

/** Years on the Order's roll, as the directory frame shows it: "10y+". */
export function experience(clinician: Clinician | undefined, now = new Date()): string | undefined {
  if (!clinician?.registrationYear) return undefined;
  const years = now.getFullYear() - clinician.registrationYear;
  return years >= 1 ? `${Math.floor(years / 5) * 5 || years}y+` : "New";
}

export const SENIORITY: Record<Clinician["seniorityBand"], string> = {
  SENIOR: "Senior",
  EXPERIENCED: "Experienced",
  ESTABLISHED: "Established",
  RECENT: "Recently qualified",
};

/**
 * What a patient reads for each appointment state, for every state in the
 * specification's lifecycle (typed against it, so a new state fails here).
 * Confirmed is the Rev A wording for a booked visit.
 */
export const STATE_LABEL: Record<AppointmentState, { label: string; tone: "confirmed" | "awaiting" | "cancelled" | "neutral" }> = {
  REQUESTED: { label: "Closed", tone: "neutral" },
  DECLINED: { label: "Declined", tone: "cancelled" },
  BOOKED: { label: "Confirmed", tone: "confirmed" },
  CONFIRMED: { label: "Confirmed", tone: "confirmed" },
  RESCHEDULED: { label: "Moved", tone: "confirmed" },
  DISRUPTED: { label: "New time needed", tone: "awaiting" },
  ARRIVED: { label: "Checked in", tone: "confirmed" },
  IN_CONSULTATION: { label: "In consultation", tone: "confirmed" },
  COMPLETED: { label: "Attended", tone: "neutral" },
  AWAITING_FEEDBACK: { label: "Attended", tone: "neutral" },
  CLINIC_CANCELLED: { label: "Cancelled by the hospital", tone: "cancelled" },
  PATIENT_CANCELLED: { label: "Cancelled", tone: "cancelled" },
  NO_SHOW: { label: "Missed", tone: "awaiting" },
};

export function stateLabel(state: string) {
  return STATE_LABEL[state as AppointmentState] ?? { label: state, tone: "neutral" as const };
}

/** A queue ticket that still asks the patient to come: only a booked or confirmed one does. */
export const ticketWaits = (state: string): boolean => state === "BOOKED" || state === "CONFIRMED";

/**
 * What a queue ticket says in a list, driven by its state so a ticket that has
 * been given back never tells the patient to arrive (audit F03).
 */
export function ticketSubtitle(appointment: { state: string; startAt: string }): string {
  if (ticketWaits(appointment.state)) return `arrive ${clock.time(appointment.startAt)}`;
  if (appointment.state.endsWith("CANCELLED")) return "place given back";
  return clock.time(appointment.startAt);
}

/** A visit the patient can still act on: booked or confirmed, and ahead. */
export const ACTIVE_STATES: readonly string[] = ["BOOKED", "CONFIRMED", "RESCHEDULED", "DISRUPTED"];
