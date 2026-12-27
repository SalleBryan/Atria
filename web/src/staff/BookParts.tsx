/**
 * The four questions of a booking at the desk (staff/BookForPatient.tsx), each
 * its own card: who, how they reached the desk, with whom, and when. On a
 * phone each fills a step, and long choices are cards to tap instead of menus.
 */

import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { type CountryCode, E164 } from "../auth/phone";
import { Field, Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Calendar, Check, Clock, Plus, Search, Stethoscope } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { Pager, usePages } from "../components/Pager";
import { PhoneField } from "../components/PhoneField";
import { SelectMenu } from "../components/Pickers";
import { type Slot, WeekSlots } from "../components/WeekSlots";
import { type AppointmentType, type Clinician, feeText, initials } from "../patient/data";
import { doctor } from "./data";
import { age, fullName, phoneShown, type RegisterEntry, useRegisterSearch } from "./Patients";
import { Broken, Face, PeopleSearch, useTouched } from "./people";

export type Channel = "WALK_IN" | "PHONE" | "REFERRAL";
const CHANNELS: Channel[] = ["PHONE", "WALK_IN", "REFERRAL"];

/** What a booking still needs, in the order it is asked. */
export type Part = "patient" | "callback" | "facility" | "doctor" | "type" | "time";

/** Matches shown under the search; more typing narrows them. */
const MATCHES = 4;
const MATCHES_PHONE = 8;
/** Doctors to a page on a phone, and how many make a search worth having. */
const DOCTORS_PAGE = 20;
const DOCTORS_SEARCH = 6;

/** The parts not answered yet. The number and the facility count only for the channel that asks for them. */
export function missingOf(has: {
  patient: boolean;
  channel: Channel;
  callback: string;
  facility: string;
  clinician: boolean;
  type: boolean;
  slot: boolean;
}): Part[] {
  const missing: Part[] = [];
  if (!has.patient) missing.push("patient");
  if (has.channel === "PHONE" && !E164.test(has.callback)) missing.push("callback");
  if (has.channel === "REFERRAL" && has.facility.trim().length < 2) missing.push("facility");
  if (!has.clinician) missing.push("doctor");
  else if (!has.type) missing.push("type");
  if (!has.slot) missing.push("time");
  return missing;
}

/** One question. On a phone the step already names it, so its heading is for screen readers only. */
/** One question of a booking, in a card of its own. */
function Card({
  name,
  title,
  parts,
  wrong = false,
  hideTitle = false,
  children,
}: {
  name: string;
  title: string;
  parts: string;
  wrong?: boolean;
  hideTitle?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`bk-card bk-${name}${wrong ? " bk-wrong" : ""}`} data-part={parts} aria-labelledby={`bk-${name}`}>
      <h2 id={`bk-${name}`} className={hideTitle ? "visually-hidden" : undefined}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Person({ face, name, about, children }: { face: string; name: string; about: string; children?: ReactNode }) {
  return (
    <>
      <Face text={face} />
      <span className="person-text">
        <b>{name}</b>
        <span>{about}</span>
      </span>
      {children}
    </>
  );
}

/** One of a few, as a card that ticks when it is chosen. */
function Choice({ on, title, about, onPick }: { on: boolean; title: string; about?: string | null; onPick: () => void }) {
  return (
    <RippleButton
      role="radio"
      aria-checked={on}
      aria-label={title}
      className={`people-choice${on ? " people-choice-on" : ""}`}
      onClick={onPick}
    >
      <b>{title}</b>
      <i aria-hidden="true">{on && <Check size={14} />}</i>
      {about && <span>{about}</span>}
    </RippleButton>
  );
}

export function WhoCard({
  phone,
  patient,
  loading,
  unread,
  query,
  onQuery,
  wrong,
  onChoose,
  onNew,
  onClear,
}: {
  phone: boolean;
  patient: RegisterEntry | null;
  loading: boolean;
  /** The patient named in the address could not be read. */
  unread: "gone" | "broken" | null;
  query: string;
  onQuery: (words: string) => void;
  wrong: boolean;
  onChoose: (patient: RegisterEntry) => void;
  onNew: () => void;
  onClear: () => void;
}) {
  const { t } = useTranslation(["deskBooking", "patients"]);
  const { results, more, of, busy, failure } = useRegisterSearch(patient ? "" : query);
  const add = (text: string) => (
    <button type="button" className="account-change" onClick={onNew}>
      <Plus size={17} />
      {text}
    </button>
  );
  const about = (p: RegisterEntry) => [p.patientNumber, phoneShown(p.phoneE164), age(p.dateOfBirth)].filter(Boolean).join(" · ");
  return (
    <Card name="who" title={t("step.who")} parts="patient" wrong={wrong} hideTitle={phone}>
      {loading ? (
        <LoadingPane className="compact" label={t("who.loading")} />
      ) : patient ? (
        <div className="person person-on">
          <Person face={initials(patient.givenName, patient.familyName)} name={fullName(patient)} about={about(patient)}>
            <RippleButton className="people-pill" aria-label={t("who.another")} onClick={onClear}>
              {t("change")}
            </RippleButton>
          </Person>
        </div>
      ) : (
        <>
          {unread && <Notice tone={unread === "gone" ? "info" : "error"}>{t(`who.${unread}`)}</Notice>}
          <PeopleSearch value={query} onChange={onQuery} label={t("patients:search")} busy={busy} focus={!phone} />
          {failure ? (
            <Notice tone="error">{failure}</Notice>
          ) : results?.length ? (
            <>
              <ul className="bk-list" aria-label={t("patients:list")}>
                {results.slice(0, phone ? MATCHES_PHONE : MATCHES).map((p) => (
                  <li key={p.patientProfileId}>
                    <RippleButton className="person" onClick={() => onChoose(p)}>
                      <Person face={initials(p.givenName, p.familyName)} name={fullName(p)} about={about(p)} />
                    </RippleButton>
                  </li>
                ))}
              </ul>
              {(more || results.length > (phone ? MATCHES_PHONE : MATCHES)) && <p className="people-note">{t("patients:typeMore")}</p>}
              <button type="button" className="people-pill bk-new" onClick={onNew}>
                <Plus size={17} />
                {t("patients:noMatch.add")}
              </button>
            </>
          ) : results ? (
            <EmptyState icon={Search} title={t("patients:noMatch.title", { words: of })} body={t("patients:noMatch.body")}>
              {add(t("patients:noMatch.add"))}
            </EmptyState>
          ) : (
            <EmptyState icon={Search} title={t("who.find")} body={t("who.findBody")}>
              {add(t("patients:add"))}
            </EmptyState>
          )}
        </>
      )}
    </Card>
  );
}

export function HowCard({
  phone,
  channel,
  onChannel,
  callback,
  onCallback,
  country,
  onCountry,
  facility,
  onFacility,
  referrer,
  onReferrer,
  note,
  onNote,
  wrong,
  refused,
}: {
  phone: boolean;
  channel: Channel;
  onChannel: (channel: Channel) => void;
  callback: string;
  onCallback: (value: string) => void;
  country: CountryCode;
  onCountry: (country: CountryCode) => void;
  facility: string;
  onFacility: (value: string) => void;
  referrer: string;
  onReferrer: (value: string) => void;
  note: string;
  onNote: (value: string) => void;
  wrong: { callback: boolean; facility: boolean };
  refused: boolean;
}) {
  const { t } = useTranslation("deskBooking");
  const fields = useTouched<"callback" | "facility">();
  const said = (name: "callback" | "facility") =>
    fields.said(name, wrong[name] ? t(`how.wrong.${name}`) : null) ?? (refused && wrong[name] ? t(`how.wrong.${name}`) : undefined);
  return (
    <Card name="how" title={t("step.how")} parts="callback facility" hideTitle={phone}>
      <div className="bk-choices" role="radiogroup" aria-label={t("step.how")}>
        {CHANNELS.map((c) => (
          <Choice
            key={c}
            on={channel === c}
            title={t(`how.${c}.name`)}
            about={phone ? t(`how.${c}.hint`) : null}
            onPick={() => onChannel(c)}
          />
        ))}
      </div>
      {!phone && <p className="bk-hint">{t(`how.${channel}.hint`)}</p>}
      {channel === "PHONE" && (
        <div className="people-form" key="phone">
          <div className="people-field" {...fields.leaving("callback")}>
            <PhoneField
              label={t("how.callback")}
              value={callback}
              country={country}
              onCountry={onCountry}
              onChange={onCallback}
              error={said("callback")}
            />
          </div>
        </div>
      )}
      {channel === "REFERRAL" && (
        <div className="people-form" key="referral">
          <Field
            label={t("how.facility")}
            placeholder=" "
            value={facility}
            maxLength={120}
            error={said("facility")}
            onChange={(e) => onFacility(e.target.value)}
            {...fields.leaving("facility")}
          />
          <Field label={t("how.referrer")} placeholder=" " value={referrer} maxLength={120} onChange={(e) => onReferrer(e.target.value)} />
          <div className="field bk-note">
            <label className="field-label" htmlFor="bk-note">
              {t("how.note")}
            </label>
            <textarea id="bk-note" placeholder=" " rows={2} maxLength={500} value={note} onChange={(e) => onNote(e.target.value)} />
          </div>
        </div>
      )}
    </Card>
  );
}

export function WithCard({
  phone,
  selfOnly,
  unit,
  clinicians,
  clinician,
  onClinician,
  types,
  type,
  onType,
  referral,
  wrong,
}: {
  phone: boolean;
  /** A clinician books only themselves. */
  selfOnly: boolean;
  /** The unit whose doctors these are, by name. */
  unit: string | undefined;
  clinicians: Clinician[];
  clinician: Clinician | undefined;
  onClinician: (id: string | null) => void;
  types: AppointmentType[];
  type: AppointmentType | undefined;
  onType: (id: string) => void;
  referral: boolean;
  wrong: boolean;
}) {
  const { t } = useTranslation("deskBooking");
  const [find, setFind] = useState("");
  const about = (c: Clinician) => c.specialty ?? "";
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = clinicians.filter((c) => words.every((w) => `${doctor(c)} ${about(c)}`.toLowerCase().includes(w)));
  const pages = usePages(matching, DOCTORS_PAGE, find);

  return (
    <Card name="with" title={t("step.with")} parts="doctor type" wrong={wrong} hideTitle={phone}>
      {clinician && (phone || selfOnly) ? (
        <div className="person person-on">
          <Person
            face={initials(clinician.givenName, clinician.familyName)}
            name={selfOnly ? t("with.you", { name: doctor(clinician) }) : doctor(clinician)}
            about={about(clinician)}
          >
            {!selfOnly && clinicians.length > 1 && (
              <RippleButton className="people-pill" aria-label={t("with.another")} onClick={() => onClinician(null)}>
                {t("change")}
              </RippleButton>
            )}
          </Person>
        </div>
      ) : phone ? (
        <>
          {unit && <p className="bk-unit">{t("with.unit", { unit })}</p>}
          {clinicians.length > DOCTORS_SEARCH && <PeopleSearch value={find} onChange={setFind} label={t("with.find")} />}
          {matching.length ? (
            <ul className="bk-list" aria-label={t("with.list")}>
              {pages.shown.map((c) => (
                <li key={c.clinicianProfileId}>
                  <RippleButton className="person" onClick={() => onClinician(c.clinicianProfileId)}>
                    <Person face={initials(c.givenName, c.familyName)} name={doctor(c)} about={about(c)} />
                  </RippleButton>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Search} title={t("with.noMatch", { words: find.trim() })} body={t("with.noMatchBody")}>
              <button type="button" className="account-change" onClick={() => setFind("")}>
                {t("with.all")}
              </button>
            </EmptyState>
          )}
          {pages.pages > 1 && <Pager {...pages} onPrevious={pages.previous} onNext={pages.next} noun={t("with.noun")} />}
        </>
      ) : (
        <SelectMenu
          label={t("with.doctor")}
          value={clinician?.clinicianProfileId ?? null}
          width={360}
          className="people-select"
          placeholder={t("with.choose")}
          heading={unit && t("with.unit", { unit })}
          searchable
          icon={<Stethoscope size={17} />}
          onChange={onClinician}
          options={clinicians.map((c) => ({
            id: c.clinicianProfileId,
            label: doctor(c),
            hint: about(c),
            lead: (
              <span className="picker-avatar" aria-hidden="true">
                {initials(c.givenName, c.familyName)}
              </span>
            ),
          }))}
        />
      )}
      {clinician &&
        (types.length ? (
          <>
            <h3>{t("with.type")}</h3>
            <div className="bk-types" role="radiogroup" aria-label={t("with.type")}>
              {types.map((one) => {
                const fee = feeText(one);
                return (
                  <Choice
                    key={one.appointmentTypeId}
                    on={one.appointmentTypeId === type?.appointmentTypeId}
                    title={one.name}
                    about={fee && t("fee", { fee })}
                    onPick={() => onType(one.appointmentTypeId)}
                  />
                );
              })}
            </div>
          </>
        ) : (
          <EmptyState icon={Calendar} title={t("with.noTypes")} body={t(referral ? "with.noTypesReferral" : "with.noTypesBody")} />
        ))}
    </Card>
  );
}

export function WhenCard({
  clinician,
  type,
  today,
  slot,
  onSlot,
  fresh,
  again,
  wrong,
  onOther,
}: {
  clinician: Clinician | undefined;
  type: AppointmentType | undefined;
  /** A walk-in: today only. */
  today: boolean;
  slot: Slot | null;
  onSlot: (slot: Slot | null) => void;
  fresh: number;
  again: () => void;
  wrong: boolean;
  /** Opens the choice of doctor; absent for a clinician, who books only themselves. */
  onOther?: () => void;
}) {
  const { t } = useTranslation("deskBooking");
  const [broken, setBroken] = useState(false);
  const what = `${clinician?.clinicianProfileId}-${type?.appointmentTypeId}-${today}`;
  useEffect(() => setBroken(false), [what, fresh]);
  return (
    <Card name="when" title={t("step.when")} parts="time" wrong={wrong && Boolean(clinician && type)}>
      {!clinician || !type ? (
        <EmptyState icon={Clock} title={t("when.first")} body={t("when.firstBody")} />
      ) : broken ? (
        <Broken icon={Clock} title={t("when.broken")} again={again} />
      ) : (
        <WeekSlots
          key={what}
          clinicianId={clinician.clinicianProfileId}
          typeId={type.appointmentTypeId}
          slot={slot}
          onSlot={onSlot}
          fresh={fresh}
          onlyToday={today}
          dayLabel={t("when.day")}
          timeLabel={t("when.time")}
          onFailure={() => setBroken(true)}
          none={(nextWeek) => (
            <EmptyState
              icon={Calendar}
              title={t(today ? "when.noneToday" : "when.noneWeek")}
              body={t(today ? "when.noneTodayBody" : "when.noneWeekBody", { name: doctor(clinician) })}
            >
              {(!today || onOther) && (
                <button type="button" className="account-change" onClick={today ? onOther : nextWeek}>
                  {t(today ? "when.other" : "when.next")}
                </button>
              )}
            </EmptyState>
          )}
        />
      )}
    </Card>
  );
}
