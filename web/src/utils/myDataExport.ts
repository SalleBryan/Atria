/**
 * A person's copy of what the hospital holds about them (FR-PRV-03, ADR 0042):
 * a document to read, in the documents' style (utils/export), or the same
 * thing as a file another system can read. Both hold what the service gave and
 * nothing else, and say what was left out.
 */

import type { TFunction } from "i18next";

import { shownDateIn } from "../patient/EditDetails";
import { dayShort } from "../patient/homeText";
import { moneyIn } from "../staff/paymentsView";
import { fileName, saveFile } from "./export/tokens";

type Json = string | number | boolean | null | undefined;

export interface MyData {
  format: string;
  madeAt: string;
  hospital: string | null;
  timeZone: string;
  person: Record<string, string | null | undefined>;
  patient: {
    patientNumber?: string | null;
    source?: string;
    createdAt?: string | null;
    guardian?: { givenName?: string | null; familyName?: string | null; relation?: string | null; since?: string | null } | null;
    /** What was said to the notice read aloud at the desk. */
    privacyNotice?: { answer: string; at: string } | null;
  };
  visits: CopiedVisit[];
  messages: {
    appointmentId: string;
    kind: string;
    channel: string;
    sentTo?: string | null;
    deliveryState?: string | null;
    at?: string | null;
  }[];
  consents: {
    purpose?: string | null;
    method?: string | null;
    version?: string | null;
    grantedAt?: string | null;
    withdrawnAt?: string | null;
    byGuardian?: boolean;
  }[];
  devicesNotified?: number;
  leftOut: string[];
}

export interface CopiedVisit {
  appointmentId: string;
  reference?: string | null;
  startAt: string;
  state: string;
  type?: string | null;
  unit?: string | null;
  clinician?: string | null;
  callbackPhone?: string | null;
  requestNote?: string | null;
  fee?: { amountMinor?: number; currency?: string } | null;
  feeRecord?: { amountMinor?: number | null; currency?: string | null; outcome?: string | null } | null;
  referral?: { referringFacility?: string | null; referringClinicianName?: string | null } | null;
  answersBefore?: { answers?: { question: string; answer: Json }[] } | null;
  feedback?: Record<string, Json> | null;
  history?: { kind: string; occurredAt: string; byYou?: boolean; reason?: string | null }[];
}

export type DataWords = TFunction<["myData", "home", "visitPage", "feedback"]>;
interface Context {
  t: DataWords;
  lng: string;
}

/** The words for a value the service names, or the name itself where there are none yet. */
const word = (t: DataWords, key: string, value: string | null | undefined): string =>
  value ? t(key as "title", { defaultValue: value }) : "";

/** What the document says, table by table: what it is, then what is held. */
export function dataTables(copy: MyData, { t, lng }: Context) {
  const zone = { timeZone: copy.timeZone || "Africa/Douala" };
  const time = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { ...zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
  const day = (iso: string) =>
    `${dayShort(iso, lng)} ${new Intl.DateTimeFormat("en-GB", { ...zone, year: "numeric" }).format(new Date(iso))}`;
  const at = (iso: string | null | undefined) => (iso ? `${day(iso)}, ${time(iso)}` : "");
  const yesNo = (value: boolean) => t(value ? "feedback:yes" : "feedback:no");
  const said = (value: Json) => (typeof value === "boolean" ? yesNo(value) : value === null || value === undefined ? "" : String(value));
  const held = (rows: [string, string][]) => rows.filter(([, value]) => value !== "");
  const name = (id: string) => copy.visits.find((v) => v.appointmentId === id)?.reference ?? "";
  const { person, patient } = copy;
  const guardian = patient.guardian;

  const details = held([
    [t("details.name"), [person.givenName, person.familyName].filter(Boolean).join(" ")],
    [t("details.number"), patient.patientNumber ?? ""],
    [t("details.born"), shownDateIn(person.dateOfBirth, lng)],
    [t("details.mobile"), person.phoneE164 ?? ""],
    [t("details.confirmed"), at(person.phoneVerifiedAt)],
    [t("details.email"), person.email ?? ""],
    [t("details.language"), word(t, `languages.${person.preferredLanguage}`, person.preferredLanguage)],
    [t("details.since"), at(patient.createdAt ?? person.createdAt)],
    [t("details.registered"), word(t, `source.${patient.source}`, patient.source)],
    [
      t("details.guardian"),
      guardian
        ? `${[guardian.givenName, guardian.familyName].filter(Boolean).join(" ")} (${word(t, `relation.${guardian.relation}`, guardian.relation)})`
        : "",
    ],
    [t("details.terms"), at(person.termsAcceptedAt)],
    [
      t("details.notice"),
      patient.privacyNotice
        ? `${word(t, `notice.${patient.privacyNotice.answer}`, patient.privacyNotice.answer)}, ${at(patient.privacyNotice.at)}`
        : "",
    ],
    [t("details.devices"), copy.devicesNotified ? String(copy.devicesNotified) : ""],
  ]);

  const visits = copy.visits.map((v) => [
    v.reference ?? "",
    at(v.startAt),
    v.type ?? "",
    [v.clinician, v.unit].filter(Boolean).join(", "),
    word(t, `home:state.${v.state}`, v.state),
  ]);

  const beside = copy.visits.flatMap((v) => {
    const fee = v.feeRecord?.amountMinor ?? v.fee?.amountMinor;
    const currency = v.feeRecord?.currency ?? v.fee?.currency;
    const given = v.feedback;
    return held([
      [t("visit.fee"), fee !== undefined && fee !== null && currency ? moneyIn(fee, currency, lng) : ""],
      [t("visit.outcome"), word(t, `visitPage:fee.${v.feeRecord?.outcome}`, v.feeRecord?.outcome)],
      [t("visit.callback"), v.callbackPhone ?? ""],
      [t("visit.note"), v.requestNote ?? ""],
      [t("visit.referral"), [v.referral?.referringClinicianName, v.referral?.referringFacility].filter(Boolean).join(", ")],
      ...(v.answersBefore?.answers ?? []).map((a): [string, string] => [a.question, said(a.answer)]),
      ...(given
        ? ([
            ...(["waitingScore", "clarityScore", "respectScore"] as const).map((k): [string, string] => [
              t(`feedback:score.${k}`),
              given[k] ? t("visit.outOf", { score: given[k] }) : "",
            ]),
            [t("feedback:again"), said(given.wouldReturn)],
            [t("feedback:comment"), said(given.comment)],
          ] satisfies [string, string][])
        : []),
    ]).map((row) => [v.reference ?? "", ...row]);
  });

  const history = copy.visits.flatMap((v) =>
    (v.history ?? []).map((e) => [
      v.reference ?? "",
      at(e.occurredAt),
      [word(t, `visitPage:history.${e.kind}`, e.kind), e.byYou ? t("visitPage:history.who.you") : ""].filter(Boolean).join(" "),
      e.reason ?? "",
    ]),
  );

  const messages = copy.messages.map((m) => [
    name(m.appointmentId),
    at(m.at),
    word(t, `message.${m.kind}`, m.kind),
    [word(t, `channel.${m.channel}`, m.channel), m.sentTo].filter(Boolean).join(", "),
    word(t, `delivery.${m.deliveryState}`, m.deliveryState),
  ]);

  const consents = copy.consents.map((c) => [
    // Read aloud at the desk, the same thing is agreed to by anybody, not only for a child.
    word(t, `${c.method === "DESK_SPOKEN" ? "atDesk" : "consent"}.${c.purpose}`, c.purpose) + (c.version ? ` ${c.version}` : ""),
    at(c.grantedAt),
    t(c.byGuardian ? "consent.guardian" : "consent.you"),
    at(c.withdrawnAt),
  ]);

  return {
    details,
    visits,
    beside,
    history,
    messages,
    consents,
    leftOut: copy.leftOut.map((what) => word(t, `leftOut.${what}`, what)),
    made: at(copy.madeAt),
  };
}

export async function saveMyData(format: "pdf" | "json", copy: MyData, context: Context) {
  const { t } = context;
  const who = [copy.person.givenName, copy.person.familyName].filter(Boolean).join(" ");
  const name = fileName([t("file"), who, copy.madeAt.slice(0, 10)], format);
  if (format === "json") {
    saveFile(new Blob([JSON.stringify(copy, null, 2)], { type: "application/json" }), name);
    return;
  }
  const read = dataTables(copy, context);
  const { AtriaPdf } = await import("./export/pdf");
  const pdf = await AtriaPdf.create(`ATR-DATA · ${t("file")}`);
  pdf.cover({
    kicker: t("file"),
    title: who,
    lede: t("doc.lede"),
    meta: [
      { label: t("doc.hospital"), value: copy.hospital ?? "" },
      { label: t("doc.made"), value: read.made },
      { label: t("details.number"), value: copy.patient.patientNumber ?? "", mono: true },
    ],
  });
  const column = (key: string, width: number) => ({ label: t(`doc.head.${key}` as "file"), width });
  const parts: [string, { label: string; width: number }[], string[][]][] = [
    ["details", [column("what", 2), column("held", 4)], read.details],
    ["visits", [column("reference", 1.3), column("when", 1.8), column("visit", 2), column("with", 2.4), column("state", 1.2)], read.visits],
    ["beside", [column("reference", 1.3), column("what", 2.6), column("held", 4)], read.beside],
    ["history", [column("reference", 1.3), column("when", 1.8), column("happened", 2.6), column("reason", 2.4)], read.history],
    [
      "messages",
      [column("reference", 1.3), column("when", 1.8), column("about", 1.8), column("sentTo", 2.4), column("state", 1.2)],
      read.messages,
    ],
    ["consents", [column("agreed", 3), column("when", 1.8), column("by", 1.4), column("withdrawn", 1.8)], read.consents],
  ];
  parts.forEach(([part, columns, rows], i) => {
    pdf.heading(String(i + 1).padStart(2, "0"), t(`doc.part.${part}` as "file"), t(`doc.about.${part}` as "file"));
    pdf.table(columns, rows, { empty: t(`doc.none.${part}` as "file") });
  });
  pdf.callout(t("leftOut.title"), [...read.leftOut, t("leftOut.ask")]);
  pdf.save(name);
}
