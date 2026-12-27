/**
 * What Hospital settings reads and what it may change (GET and PATCH
 * /admin/settings). The choices each setting offers are listed here and not in
 * the screens; the server checks every value again (core/settings.py).
 */

import type { IntakeForm, UnitLocation } from "../patient/data";
import type { Hours } from "../components/WeekHours";

export type Line = "GENERAL" | "SPECIALIST" | "PROCEDURE";
export const LINES: readonly Line[] = ["GENERAL", "SPECIALIST", "PROCEDURE"];

export interface TenantSettings {
  tenantId: string;
  name: string;
  regionPackCode: string;
  gridUnitMinutes: number;
  languages: string[];
  reminderLeadHours: number;
  secondReminderHours: number;
  queueMoveThresholdMinutes: number;
  queueHoldMinutes: number;
  queueLateGraceMinutes: number;
  queueMaxBypass: number;
  queueInviteLeadMinutes: number;
  queueInviteFanout: number;
  queueInviteOpenMinutes: number;
  queueEarlyCallInvites: "desk" | "auto";
  noShowStrikeThreshold: number;
  noShowStrikeWindowDays: number;
  childrenPerGuardian: number;
  qualityProgrammeEnabled: boolean;
  feedbackWindowDays: number;
  feedbackLeastAnswers: number;
  ratingAffectsFee: boolean;
  guardianConsent: string;
  smsSenderId: string | null;
  smsDailyCapXaf: number;
  smsAfterPushMinutes: number;
  phoneCodeMinutes: number;
  phoneCodeWaitSeconds: number;
  phoneCodesPerNumber: number;
  phoneCodesPerDay: number;
  emailSenderName: string | null;
  firstAppointmentAt: string | null;
  regionPackLocked: boolean;
  lockReason: string | null;
}

export interface RegionPack {
  code: string;
  currency: string;
  dialCode: string;
  languages: string[];
  timezone: string;
  allowsRatingFeeLink: boolean;
}

export interface Unit {
  clinicId: string;
  name: string;
  address: string | null;
  phone: string | null;
  description: string | null;
  services: string[] | null;
  openingHours: Hours | null;
  /** Open on the region's public holidays; closed on them otherwise. */
  opensOnHolidays?: boolean | null;
  location?: UnitLocation | null;
}

export interface VisitType {
  appointmentTypeId: string;
  code: string | null;
  name: string;
  serviceLine: Line;
  durationUnits: number | null;
  bufferUnits: number | null;
  bookableBy: "PATIENT" | "STAFF" | "BOTH";
  minNoticeMinutes: number | null;
  maxAdvanceDays: number | null;
  cancellationWindowMinutes: number | null;
  feeBandId: string | null;
  clinicIds: string[] | null;
  active: boolean | null;
  /** The questions it asks at booking (FR-BKG-15). */
  intakeFormId?: string | null;
}

export interface FeeBand {
  feeBandId: string;
  practice: string;
  baseAmountMinor: number;
  scheduleReference: string | null;
  effectiveFrom: string;
}

export interface Overview {
  tenant: TenantSettings;
  regionPack: RegionPack;
  clinics: Unit[];
  appointmentTypes: VisitType[];
  feeBands: FeeBand[];
  intakeForms?: IntakeForm[];
  paymentSandboxEnabled?: boolean;
}

/** The hospital-wide settings a person can change; anything else is only shown. */
const EDITABLE = [
  "name",
  "gridUnitMinutes",
  "languages",
  "reminderLeadHours",
  "secondReminderHours",
  "queueMoveThresholdMinutes",
  "queueHoldMinutes",
  "queueLateGraceMinutes",
  "queueMaxBypass",
  "queueInviteLeadMinutes",
  "queueInviteFanout",
  "queueInviteOpenMinutes",
  "queueEarlyCallInvites",
  "noShowStrikeThreshold",
  "noShowStrikeWindowDays",
  "childrenPerGuardian",
  "qualityProgrammeEnabled",
  "feedbackWindowDays",
  "feedbackLeastAnswers",
  "smsSenderId",
  "smsDailyCapXaf",
  "smsAfterPushMinutes",
  "phoneCodeMinutes",
  "phoneCodeWaitSeconds",
  "phoneCodesPerNumber",
  "phoneCodesPerDay",
  "emailSenderName",
] as const satisfies readonly (keyof TenantSettings)[];

/** Only what differs from what is saved, so a save never writes back what nobody touched. */
export function changesOf(draft: TenantSettings, saved: TenantSettings): Partial<TenantSettings> {
  return Object.fromEntries(
    EDITABLE.filter((key) => JSON.stringify(draft[key]) !== JSON.stringify(saved[key])).map((key) => [key, draft[key]]),
  );
}

export const CHOICES = {
  gridMinutes: [5, 10, 15, 20, 30],
  reminderHours: [12, 24, 48, 72],
  secondReminderHours: [1, 2, 3, 4, 6],
  queueTextMinutes: [15, 30, 45, 60],
  appFirstMinutes: [0, 2, 3, 5, 10],
  codeMinutes: [5, 10, 15, 30],
  codeWaitSeconds: [60, 120, 300, 600],
  codesPerNumber: [1, 2, 3, 5, 10],
  codesPerDay: [0, 20, 50, 100, 200, 500],
  smsBudget: [2500, 5000, 10000, 20000, 50000],
  strikes: [2, 3, 4, 5],
  strikeDays: [90, 180, 365],
  children: [3, 5, 10, 15, 20],
  feedbackDays: [7, 14, 30],
  feedbackAnswers: [3, 5, 10, 20],
  /** In grid steps, as a visit's length is kept. */
  lengthSteps: Array.from({ length: 24 }, (_, i) => i + 1),
  turnaroundSteps: [0, 1, 2, 3, 4, 6],
  cancelMinutes: [0, 120, 360, 720, 1440, 2880],
  noticeMinutes: [0, 30, 60, 120, 1440],
  advanceDays: [7, 14, 30, 60, 90, 180],
} as const;

/** What a switch starts from when it is turned on. */
export const FIRST = { secondReminderHours: 2, strikes: 3 } as const;

/** What a new visit type or unit starts from. */
export const NEW_TYPE = {
  durationUnits: 3,
  bufferUnits: 1,
  minNoticeMinutes: 30,
  maxAdvanceDays: 60,
  cancellationWindowMinutes: 1440,
} as const;
export const NEW_UNIT_HOURS = { start: "07:30", end: "15:30" } as const;
export const MAX_SERVICES = 12;

/** The server's bounds (core/settings.fee_band_fields): whole francs, at most ten million. */
export const MAX_FEE = 10_000_000;
/** An amount this many times more or less than before is allowed, but worth a second look. */
const UNUSUAL_TIMES = 3;

/** The amount typed, or null when it is not a whole number within bounds. */
export function feeTyped(text: string): number | null {
  const typed = text.replace(/\s|,/g, "");
  const value = Number(typed);
  return typed !== "" && Number.isInteger(value) && value >= 0 && value <= MAX_FEE ? value : null;
}

/** Why an amount deserves a second look before every later visit is charged it. */
export function feeSurprise(value: number, now: number): "free" | "more" | "less" | null {
  if (value === now) return null;
  if (value === 0) return "free";
  if (now <= 0) return null;
  if (value >= now * UNUSUAL_TIMES) return "more";
  return value * UNUSUAL_TIMES <= now ? "less" : null;
}

/** Offered types first, then retired ones, each by name. */
export function typesInOrder(types: readonly VisitType[]): VisitType[] {
  return [...types].sort((a, b) => Number(b.active !== false) - Number(a.active !== false) || a.name.localeCompare(b.name));
}

/** The kinds of permission, in the order the Roles section lists them; one not named here goes under "other". */
const PERMISSION_GROUPS: [string, readonly string[]][] = [
  ["visits", ["appointment", "procedure"]],
  ["care", ["care_context", "feedback"]],
  ["hours", ["availability", "absence", "session"]],
  ["queue", ["queue"]],
  ["patients", ["patient"]],
  ["staff", ["staff", "priority_allowance"]],
  ["hospital", ["clinic", "appointment_type", "fee_band", "region_pack", "feature_flag", "payment_sandbox"]],
  ["records", ["report", "fee_ledger", "payment", "message", "audit"]],
];

export function permissionGroups(permissions: readonly string[]): { id: string; permissions: string[] }[] {
  const groupOf = (permission: string) =>
    PERMISSION_GROUPS.find(([, subjects]) => subjects.includes(permission.split(".")[0] ?? ""))?.[0] ?? "other";
  return [...PERMISSION_GROUPS.map(([id]) => id), "other"]
    .map((id) => ({ id, permissions: permissions.filter((p) => groupOf(p) === id) }))
    .filter((group) => group.permissions.length);
}
