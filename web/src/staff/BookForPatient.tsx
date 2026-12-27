/**
 * Booking for a patient at the desk (FR-BKG-07, FR-STF-14).
 *
 * Who, how they reached the desk, with whom, and when, in that order. A phone
 * asks one of them at a time; a wider screen shows all four, with the visit
 * being put together under the times. The patient comes from the register (or
 * is added there first); the channel is a walk-in, a phone call with the
 * number to call back on, or a referral with where it came from, and never
 * "online", which only a patient's own booking is. A walk-in is for today; a
 * referral is for a specialist visit or a procedure. The booking is recorded
 * against the staff account.
 *
 * A clinician books only themselves (user, 2026-10-05; the API's
 * appointment.create is "own" for them): the clinician is fixed, not picked,
 * and the visit type starts on the specialist follow-up.
 */

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { type CountryCode, HOME_COUNTRY, nationalInput, normalisePhone } from "../auth/phone";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { ArrowLeft, Calendar, Check, ListOrdered, Stethoscope } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { refusalText } from "../components/refusals";
import type { Slot } from "../components/WeekSlots";
import { useTier } from "../layout/fit";
import { type Appointment, clock, feeText, offeredAt } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { type Channel, HowCard, missingOf, type Part, WhenCard, WhoCard, WithCard } from "./BookParts";
import { can, clinicianBooks, doctor, roleOf, useStaffData } from "./data";
import { fullName, NewPatient, type RegisterEntry } from "./Patients";
import { Broken, reasonOf } from "./people";

const STEPS = ["who", "how", "with", "when"] as const;
type Step = (typeof STEPS)[number];
/** Which step of the phone's form answers each part of the booking. */
const STEP_OF: Record<Part, Step> = { patient: "who", callback: "how", facility: "how", doctor: "with", type: "with", time: "when" };
/** How long the check mark stands before the visit opens. */
const BOOKED_MS = 500;

export function BookForPatient() {
  const { t, i18n } = useTranslation(["deskBooking", "people"]);
  const { t: tv } = useTranslation("visitPage");
  // One form, one booking: sending the same choices again after a lost answer
  // returns the first booking, and the next form starts a new one. Without it,
  // booking the same time again after a cancellation answered with the old visit.
  const [opening] = useState(() => crypto.randomUUID());
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state } = useSession();
  const { state: directory } = useStaffData();
  const me = state.status === "signed-in" ? state.me : undefined;
  const role = me ? roleOf(me) : "RECEPTIONIST";
  const selfOnly = role === "CLINICIAN";
  const phone = useTier() === "mobile";
  const navigate = useNavigate();
  const { key } = useLocation();
  const [params, setParams] = useSearchParams();

  const [patient, setPatient] = useState<RegisterEntry | null>(null);
  const [patientId, setPatientId] = useState<string | null>(params.get("patient"));
  const [unread, setUnread] = useState<"gone" | "broken" | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);

  const [channel, setChannel] = useState<Channel>("PHONE");
  const [callback, setCallback] = useState("");
  const [callbackCountry, setCallbackCountry] = useState<CountryCode>(HOME_COUNTRY);
  const [facility, setFacility] = useState("");
  const [referrer, setReferrer] = useState("");
  const [note, setNote] = useState("");

  const [clinicianId, setClinicianId] = useState<string | null>(selfOnly ? (me?.staffId ?? null) : params.get("clinician"));
  const [typeId, setTypeId] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [fresh, setFresh] = useState(0);
  const [work, setWork] = useState<"booking" | "booked" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** Booking was pressed with something missing: every missing part says so. */
  const [refused, setRefused] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const leaving = useRef(0);
  useEffect(() => () => window.clearTimeout(leaving.current), []);

  // A number on the register is stored with its country code: split it into
  // the flag and the national number, or a +1 number reads as "+237 (202)...".
  const takeCallback = (e164: string | null | undefined) => {
    const split = nationalInput(e164 ?? "", HOME_COUNTRY);
    setCallbackCountry(split.country);
    setCallback(split.text);
  };

  // A patient named in the address: read their register entry for the card.
  useEffect(() => {
    if (!patientId || patient?.patientProfileId === patientId) return;
    let live = true;
    api<RegisterEntry>(`/patients/${encodeURIComponent(patientId)}`)
      .then((found) => {
        if (!live) return;
        setPatient(found);
        if (!callback) takeCallback(found.phoneE164);
      })
      .catch((caught: unknown) => {
        if (!live) return;
        setUnread(caught instanceof ApiError && caught.status === 404 ? "gone" : "broken");
        setPatientId(null);
      });
    return () => {
      live = false;
    };
    // The number typed meanwhile is kept; it is not a reason to read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, patient?.patientProfileId]);

  const clinicians = useMemo(() => {
    if (directory.status !== "ready") return [];
    const all = directory.data.clinicians;
    // The desk books in its own unit; a clinician only themselves.
    if (selfOnly) return all.filter((c) => c.clinicianProfileId === me?.staffId);
    return all.filter((c) => c.clinicId === me?.clinicId || c.clinicianProfileId === me?.staffId);
  }, [directory, selfOnly, me?.clinicId, me?.staffId]);
  const clinician = clinicians.find((c) => c.clinicianProfileId === clinicianId);
  const types = useMemo(() => {
    if (directory.status !== "ready" || !clinician) return [];
    return directory.data.types.filter(
      (type) =>
        type.durationUnits &&
        type.bookableBy !== "PATIENT" &&
        offeredAt(type, clinician.clinicId) &&
        (channel !== "REFERRAL" || type.serviceLine === "SPECIALIST" || type.serviceLine === "PROCEDURE"),
    );
  }, [directory, clinician, channel]);
  // A clinician booking is most often the next visit with them.
  const preferred = selfOnly ? types.find((type) => type.code === "SPEC_FOLLOW") : undefined;
  const type = types.find((one) => one.appointmentTypeId === typeId) ?? preferred ?? types[0];

  const missing = missingOf({
    patient: Boolean(patient),
    channel,
    callback: normalisePhone(callback, callbackCountry),
    facility,
    clinician: Boolean(clinician),
    type: Boolean(type),
    slot: Boolean(slot),
  });
  const wrong = (part: Part) => refused && missing.includes(part);

  // One step at a time on a phone, each with its own place in the history, so
  // the phone's own back button turns back a step. A step whose answers are
  // missing, as after a reload, gives way to the first that needs them.
  const wanted = params.get("step") ?? (patientId ? "how" : "who");
  const firstOpen = STEPS.findIndex((s) => missing.some((part) => STEP_OF[part] === s && !(part === "patient" && patientId)));
  const at = Math.min(Math.max(0, STEPS.indexOf(wanted as Step)), firstOpen < 0 ? STEPS.length - 1 : firstOpen);
  const step = STEPS[at] as Step;
  const goTo = (next: Step, chosen = patientId) =>
    setParams({ ...(chosen ? { patient: chosen } : {}), ...(clinicianId ? { clinician: clinicianId } : {}), step: next });
  useEffect(() => {
    if (phone) window.scrollTo(0, 0);
  }, [phone, step]);

  const choose = (found: RegisterEntry) => {
    setPatient(found);
    setPatientId(found.patientProfileId);
    setUnread(null);
    setQuery("");
    takeCallback(found.phoneE164);
    if (phone) goTo("how", found.patientProfileId);
  };

  /** Points at what is missing: shakes it, and puts the cursor in it where there is one. */
  function refuse(parts: Part[]) {
    setRefused(true);
    navigator.vibrate?.([30, 40, 30]);
    const first = parts[0] as Part;
    if (phone && STEP_OF[first] !== step) goTo(STEP_OF[first]);
    requestAnimationFrame(() => {
      const card = page.current?.querySelector<HTMLElement>(`[data-part~="${first}"]`);
      if (!card) return;
      card.classList.remove("input-nudge");
      void card.offsetWidth; // restart the animation
      card.classList.add("input-nudge");
      card.scrollIntoView?.({ block: "nearest" });
      card.querySelector<HTMLElement>("[aria-invalid=true], input, .picker-field, [role=radio]")?.focus({ preventScroll: true });
    });
  }

  function next() {
    const here = missing.filter((part) => STEP_OF[part] === step);
    if (here.length) return refuse(here);
    setRefused(false);
    goTo(STEPS[at + 1] as Step);
  }

  async function book(event: FormEvent) {
    event.preventDefault();
    if (work) return;
    if (phone && step !== "when") return next();
    if (missing.length || !patient || !clinician || !type || !slot) return refuse(missing);
    setWork("booking");
    setFailure(null);
    try {
      const booked = await api<Appointment>("/appointments", {
        method: "POST",
        headers: { "Idempotency-Key": `desk-${opening}-${patient.patientProfileId}-${slot.startAt}-${clinician.clinicianProfileId}` },
        json: {
          patientProfileId: patient.patientProfileId,
          clinicianProfileId: clinician.clinicianProfileId,
          appointmentTypeId: type.appointmentTypeId,
          startAt: slot.startAt,
          channel,
          ...(channel === "PHONE" ? { callbackPhone: normalisePhone(callback, callbackCountry) } : {}),
          ...(channel === "REFERRAL"
            ? { referringFacility: facility.trim(), referringClinicianName: referrer.trim(), referralNote: note.trim() }
            : {}),
        },
      });
      setWork("booked");
      navigator.vibrate?.(12);
      leaving.current = window.setTimeout(
        () =>
          navigate(`/console/visits/${booked.appointmentId}`, {
            replace: true,
            state: { said: t("said", { reference: booked.reference, name: fullName(patient) }) },
          }),
        BOOKED_MS,
      );
    } catch (caught) {
      setWork(null);
      // The answer was lost, so it may be booked. The same request again is
      // safe: its key makes the server answer with the first booking.
      if (caught instanceof ApiError && caught.outcomeUnknown) return setFailure(t("unsure"));
      setFailure(`${refusalText(tv, caught, "staff") ?? reasonOf(caught, t("failed"))} ${t("nothing")}`);
      setSlot(null);
      setRefused(false);
      setFresh((n) => n + 1);
    }
  }

  // The matrix gives an administrator no booking (appointment.create "none").
  if (me && !can(role, "appointment.create")) return <Navigate to="/console/patients" replace />;

  const back = () => {
    if (key !== "default") navigate(-1);
    else if (phone && at > 0) setParams({ ...(patientId ? { patient: patientId } : {}), step: STEPS[at - 1] as Step }, { replace: true });
    else navigate("/console/patients");
  };
  const head = (
    <header className="desk-bar vp-bar">
      <button type="button" className="icon-button" aria-label={t("people:back")} onClick={back}>
        <ArrowLeft size={20} />
      </button>
      <h1>{t("title")}</h1>
    </header>
  );
  const alone = (what: React.ReactNode) => (
    <div className="desk people unit vp bk">
      {head}
      {what}
    </div>
  );

  if (directory.status === "loading") return alone(<LoadingPane label={t("loading")} />);
  if (directory.status === "failed") return alone(<Broken icon={Stethoscope} title={t("broken")} again={() => window.location.reload()} />);
  // A general practitioner books no one: their patients come through the
  // queue, and a specialist visit is booked by the front desk from the
  // referral (audit 2026-10-05).
  if (selfOnly && !clinicianBooks(directory.data.types, me?.clinicId))
    return alone(
      <EmptyState icon={ListOrdered} title={t("queueOnly.title")} body={t("queueOnly.body")}>
        <Link className="account-change" to="/console/queue">
          {t("queueOnly.do")}
        </Link>
      </EmptyState>,
    );
  if (!clinicians.length)
    return alone(
      <EmptyState icon={Stethoscope} title={t("noDoctors.title")} body={t("noDoctors.body")}>
        <Link className="account-change" to="/console">
          {t("noDoctors.do")}
        </Link>
      </EmptyState>,
    );

  const who = (
    <WhoCard
      phone={phone}
      patient={patient}
      loading={Boolean(patientId) && !patient}
      unread={unread}
      query={query}
      onQuery={setQuery}
      wrong={wrong("patient")}
      onChoose={choose}
      onNew={() => setAdding(true)}
      onClear={() => {
        setPatient(null);
        setPatientId(null);
        // The address would otherwise bring them back on a reload.
        if (params.get("patient")) setParams(phone ? { step: "who" } : {}, { replace: true });
      }}
    />
  );
  const how = (
    <HowCard
      phone={phone}
      channel={channel}
      onChannel={(chosen) => {
        setChannel(chosen);
        setSlot(null);
        setRefused(false);
      }}
      callback={callback}
      onCallback={setCallback}
      country={callbackCountry}
      onCountry={setCallbackCountry}
      facility={facility}
      onFacility={setFacility}
      referrer={referrer}
      onReferrer={setReferrer}
      note={note}
      onNote={setNote}
      wrong={{ callback: missing.includes("callback"), facility: missing.includes("facility") }}
      refused={refused}
    />
  );
  const withWhom = (
    <WithCard
      phone={phone}
      selfOnly={selfOnly}
      unit={directory.data.clinics.find((c) => c.clinicId === me?.clinicId)?.name}
      clinicians={clinicians}
      clinician={clinician}
      onClinician={(id) => {
        setClinicianId(id);
        setTypeId(null);
        setSlot(null);
      }}
      types={types}
      type={type}
      onType={(id) => {
        setTypeId(id);
        setSlot(null);
      }}
      referral={channel === "REFERRAL"}
      wrong={wrong("doctor")}
    />
  );
  const when = (
    <WhenCard
      clinician={clinician}
      type={type}
      today={channel === "WALK_IN"}
      slot={slot}
      onSlot={(chosen) => {
        setSlot(chosen);
        if (chosen) setFailure(null);
      }}
      fresh={fresh}
      again={() => setFresh((n) => n + 1)}
      wrong={wrong("time")}
      onOther={
        selfOnly ? undefined : () => (phone ? goTo("with") : page.current?.querySelector<HTMLElement>(".bk-with .picker-field")?.click())
      }
    />
  );

  const time = slot && `${dayShort(slot.startAt, lng)}, ${clock.time(slot.startAt)}`;
  const fee = feeText(type);
  const dock = (
    <section className="care-next bk-dock" aria-label={t("dock.label")}>
      {failure && <Notice tone="error">{failure}</Notice>}
      <span className="bk-dock-text">
        <h2>{patient ? fullName(patient) : t("dock.nobody")}</h2>
        <p className="care-who" aria-live="polite">
          {missing.length ? t(`need.${missing[0]}`) : time}
        </p>
        {clinician && <p className="care-where">{[doctor(clinician), type?.name, fee && t("fee", { fee })].filter(Boolean).join(" · ")}</p>}
      </span>
      <RippleButton
        type="submit"
        className="care-action care-action-main"
        aria-busy={work === "booking" || undefined}
        disabled={work !== null}
      >
        {work === "booking" ? (
          <LoadingIndicator size={20} label={t("dock.booking")} />
        ) : (
          <span key={work ?? "ready"} className="swap-in" aria-hidden="true">
            {work === "booked" ? <Check size={19} /> : <Calendar size={18} />}
          </span>
        )}
        <b>{t(work === "booking" ? "dock.booking" : work === "booked" ? "dock.booked" : "dock.book")}</b>
      </RippleButton>
    </section>
  );

  return (
    <div className="desk people unit vp bk" ref={page}>
      {head}
      {phone ? (
        <form className="bk-steps" noValidate onSubmit={book}>
          <div className="people-steps">
            <p aria-live="polite">
              {t("step.of", { step: at + 1, steps: STEPS.length })}
              <b>{t(`step.${step}`)}</b>
            </p>
            <span aria-hidden="true">
              {STEPS.map((s, i) => (
                <i key={s} className={i <= at ? "on" : undefined} />
              ))}
            </span>
          </div>
          <div className="bk-step" key={step}>
            {{ who, how, with: withWhom, when }[step]}
          </div>
          {step === "when" ? (
            dock
          ) : step === "who" && !patient ? null : (
            <footer className="bk-foot">
              <RippleButton type="submit" className="people-go">
                {t("people:next")}
              </RippleButton>
            </footer>
          )}
        </form>
      ) : (
        <form className="bk-cols" noValidate onSubmit={book}>
          <div className="bk-ask">
            {who}
            {how}
            {withWhom}
          </div>
          <div className="bk-time">
            {when}
            {dock}
          </div>
        </form>
      )}
      {adding && (
        <NewPatient
          start={query}
          books={false}
          onClose={() => setAdding(false)}
          onDone={(made) => {
            setAdding(false);
            choose(made);
          }}
          onPick={(known) => {
            setAdding(false);
            choose(known);
          }}
        />
      )}
    </div>
  );
}
