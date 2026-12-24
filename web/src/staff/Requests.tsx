/**
 * The procedure requests still waiting for an answer (FR-STF-15), oldest
 * first: each is placed with a doctor and a time, or declined with a reason
 * the patient reads. For the managers and clinicians of a unit that runs
 * procedures.
 *
 * Patients no longer ask for procedures (ADR 0025), so this list only empties;
 * the menu drops it once nothing waits (StaffShell.tsx).
 *
 * A wide screen shows the list beside the request being answered; a tablet or
 * a phone opens one request at a time. The day, the time and the blue card
 * that carries the booking are the front desk's own (BookParts.tsx).
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { api, ApiError, type Me } from "../api/client";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { ArrowLeft, Calendar, ChevronRight, Inbox, Pulse, Stethoscope } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { SelectMenu } from "../components/Pickers";
import type { Slot } from "../components/WeekSlots";
import { useTier } from "../layout/fit";
import { type Appointment, clock, initials } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { Card, WhenCard } from "./BookParts";
import { doctor, roleOf, today, useStaffData } from "./data";
import { useBooks } from "./Patients";
import { Broken, Face, reasonOf } from "./people";
import { AskSheet } from "./QueueSheets";
import { Snackbar } from "./Snackbar";
import { useLive } from "./useLive";

interface Waiting {
  count: number;
  appointments: Appointment[];
  patients: Record<string, { givenName: string | null; familyName: string | null }>;
}

export function RequestsPage() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  const role = roleOf(state.me);
  if (!state.me.clinicId || !(role === "CLINIC_MANAGER" || role === "CLINICIAN")) return <Navigate to="/console" replace />;
  return <UnitRequests me={state.me} clinicId={state.me.clinicId} ownOnly={role === "CLINICIAN"} />;
}

/** Whole days between a moment and today, by the hospital's calendar. */
const daysSince = (instant: string) =>
  Math.round((Date.parse(`${today()}T12:00:00Z`) - Date.parse(`${clock.isoDate(instant)}T12:00:00Z`)) / 86_400_000);

function UnitRequests({ me, clinicId, ownOnly }: { me: Me; clinicId: string; ownOnly: boolean }) {
  const { t, i18n } = useTranslation("requests");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const { state: directory } = useStaffData();
  const tier = useTier();
  const phone = tier === "mobile";
  const wide = tier === "desktop";
  const books = useBooks();
  const [params, setParams] = useSearchParams();
  const open = (id: string | null) => {
    setParams(id ? { request: id } : {}, { replace: true });
    setSlot(null);
  };

  const { live, again, refresh } = useLive<Waiting>(`/clinics/${encodeURIComponent(clinicId)}/requests`);
  const [clinicianId, setClinicianId] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [fresh, setFresh] = useState(0);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState<Appointment | null>(null);
  const [notDeclined, setNotDeclined] = useState<string | null>(null);
  // Held by request: the one it is about may be gone from the list by the time it is read.
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  // Answered here, so gone at once, whatever the next reading says.
  const [done, setDone] = useState<readonly string[]>([]);
  const waiting = live.status === "ready" ? live.data.appointments.filter((a) => !done.includes(a.appointmentId)) : [];
  const pages = usePages(waiting, PAGE_ROWS, clinicId);
  const chosen = waiting.find((a) => a.appointmentId === params.get("request")) ?? (wide ? waiting[0] : undefined);

  const { clinicians: all, types } = directory.status === "ready" ? directory.data : { clinicians: [], types: [] };
  const clinicians = all
    .filter((c) => (ownOnly ? c.clinicianProfileId === me.staffId : c.clinicId === clinicId))
    .sort((a, b) => doctor(a).localeCompare(doctor(b)));
  const clinician = clinicians.find((c) => c.clinicianProfileId === clinicianId) ?? clinicians[0];
  const typeOf = (a: Appointment) => types.find((type) => type.appointmentTypeId === a.appointmentTypeId);
  const nameOf = (a: Appointment) => {
    const found = live.status === "ready" ? live.data.patients[a.patientProfileId] : undefined;
    return [found?.givenName, found?.familyName].filter(Boolean).join(" ") || t("patient");
  };
  const faceOf = (a: Appointment) => {
    const found = live.status === "ready" ? live.data.patients[a.patientProfileId] : undefined;
    return initials(found?.givenName ?? null, found?.familyName ?? null);
  };
  const askedOn = (a: Appointment) => {
    const days = daysSince(a.createdAt);
    return days > 0 ? t("askedAgo", { day: dayShort(a.createdAt, lng), count: days }) : t("askedToday");
  };

  const answered = (id: string, message: string) => {
    setDone((ids) => [...ids, id]);
    setSaid(message);
    setProblem(null);
    open(null);
    refresh();
  };

  async function place(event: FormEvent) {
    event.preventDefault();
    if (!chosen || !clinician) return;
    if (!slot) {
      navigator.vibrate?.([30, 40, 30]);
      return setAsked(true);
    }
    setBusy(true);
    setProblem(null);
    try {
      await api(`/appointments/${encodeURIComponent(chosen.appointmentId)}/place`, {
        method: "POST",
        json: { clinicianProfileId: clinician.clinicianProfileId, startAt: slot.startAt, durationUnits: typeOf(chosen)?.durationUnits },
      });
      answered(
        chosen.appointmentId,
        t("said.placed", { name: nameOf(chosen), day: dayShort(slot.startAt, lng), time: clock.time(slot.startAt) }),
      );
    } catch (caught) {
      const unsure = caught instanceof ApiError && caught.outcomeUnknown;
      const taken = caught instanceof ApiError && caught.status === 409;
      setProblem({
        id: chosen.appointmentId,
        text: unsure ? t("unsure.placed") : taken ? t("taken") : `${reasonOf(caught, t("failed"))} ${t("nothingPlaced")}`,
      });
      setSlot(null);
      setFresh((n) => n + 1);
      if (unsure || taken) refresh();
    } finally {
      setBusy(false);
      setAsked(false);
    }
  }

  async function decline(reason: string) {
    if (!declining) return;
    setNotDeclined(null);
    try {
      await api(`/appointments/${encodeURIComponent(declining.appointmentId)}/decline`, { method: "POST", json: { reason } });
      setDeclining(null);
      answered(declining.appointmentId, t("said.declined", { name: nameOf(declining) }));
    } catch (caught) {
      if (caught instanceof ApiError && (caught.outcomeUnknown || caught.status === 409)) {
        setProblem({ id: declining.appointmentId, text: t(caught.outcomeUnknown ? "unsure.declined" : "gone") });
        setDeclining(null);
        refresh();
      } else setNotDeclined(`${reasonOf(caught, t("failed"))} ${t("nothingChanged")}`);
    }
  }

  const list = (
    <section className="rq-list" aria-label={t("title")}>
      <ul className="bk-list">
        {pages.shown.map((a) => {
          const on = wide && a === chosen;
          return (
            <li key={a.appointmentId}>
              <RippleButton
                className={`person${on ? " person-on" : ""}`}
                aria-pressed={wide ? on : undefined}
                onClick={() => open(a.appointmentId)}
              >
                <Face text={faceOf(a)} />
                <span className="person-text">
                  <b>{nameOf(a)}</b>
                  <span className="rq-what">{typeOf(a)?.name ?? t("procedure")}</span>
                  <span>{askedOn(a)}</span>
                </span>
                {!wide && (
                  <span className="person-go" aria-hidden="true">
                    <ChevronRight size={20} />
                  </span>
                )}
              </RippleButton>
            </li>
          );
        })}
      </ul>
      {pages.pages > 1 && <Pager {...pages} onPrevious={pages.previous} onNext={pages.next} />}
    </section>
  );

  const noDoctor = !clinicians.length && (
    <EmptyState
      icon={Stethoscope}
      title={t(ownOnly ? "noDoctor.own" : "noDoctor.title")}
      body={t(ownOnly ? "noDoctor.ownBody" : "noDoctor.body")}
    />
  );
  const answer = chosen && {
    about: (
      <Card name="about" title={typeOf(chosen)?.name ?? t("procedure")} parts="about">
        <p className="rq-note">{chosen.requestNote || t("noNote")}</p>
        <p className="bk-hint">
          {`${askedOn(chosen)} · `}
          <span className="rq-ref">{chosen.reference}</span>
        </p>
        {clinicians.length > 1 && (
          <div className="people-form">
            <div className="field">
              <span className="field-label">{t("doctor")}</span>
              <SelectMenu
                className="people-select"
                label={t("doctor")}
                value={clinician?.clinicianProfileId ?? null}
                width={340}
                searchable={clinicians.length > 8}
                options={clinicians.map((c) => ({ id: c.clinicianProfileId, label: doctor(c), hint: c.specialty ?? undefined }))}
                onChange={(id) => {
                  setClinicianId(id);
                  setSlot(null);
                }}
              />
            </div>
          </div>
        )}
      </Card>
    ),
    when: noDoctor || (
      <WhenCard
        key={chosen.appointmentId}
        clinician={clinician}
        type={typeOf(chosen)}
        today={false}
        slot={slot}
        onSlot={setSlot}
        fresh={fresh}
        again={() => setFresh((n) => n + 1)}
        wrong={asked && !slot}
      />
    ),
    dock: (
      <section className="care-next bk-dock" aria-label={t("dock.label")}>
        {problem?.id === chosen.appointmentId && <Notice tone="error">{problem.text}</Notice>}
        <span className="bk-dock-text">
          <h2>{nameOf(chosen)}</h2>
          <p className="care-who" aria-live="polite">
            {slot
              ? t("dock.time", { day: dayShort(slot.startAt, lng), from: clock.time(slot.startAt), to: clock.time(slot.endAt) })
              : t("dock.choose")}
          </p>
          <p className="care-where">
            {[typeOf(chosen)?.name ?? t("procedure"), clinician && doctor(clinician)].filter(Boolean).join(" · ")}
          </p>
        </span>
        <span className="rq-acts">
          <RippleButton className="care-action" disabled={busy} onClick={() => setDeclining(chosen)}>
            <b>{t("decline")}</b>
          </RippleButton>
          {!noDoctor && (
            <RippleButton type="submit" className="care-action care-action-main" disabled={busy} aria-busy={busy || undefined}>
              {busy ? <LoadingIndicator size={20} label={t("placing")} /> : <Calendar size={18} />}
              <b>{t(busy ? "placing" : "place")}</b>
            </RippleButton>
          )}
        </span>
      </section>
    ),
  };

  const alone = chosen && !wide;
  return (
    <div className="desk people unit vp bk rq">
      {alone ? (
        <header className="desk-bar vp-bar">
          <button type="button" className="icon-button" aria-label={t("back")} disabled={busy} onClick={() => open(null)}>
            <ArrowLeft size={20} />
          </button>
          <h1>{t("one")}</h1>
        </header>
      ) : phone ? (
        <header>
          <div className="care-bar">
            <span className="care-logo" aria-hidden="true">
              <Pulse size={20} />
            </span>
            <span className="care-wordmark">ATRIA</span>
          </div>
          <div className="desk-head">
            <h1>{t("title")}</h1>
          </div>
        </header>
      ) : (
        <header className="desk-bar">
          <h1>{t("title")}</h1>
        </header>
      )}
      {problem && problem.id !== chosen?.appointmentId && <Notice tone="error">{problem.text}</Notice>}

      {live.status === "loading" || directory.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : live.status === "failed" ? (
        <Broken icon={Inbox} title={t("broken")} again={again} />
      ) : directory.status === "failed" ? (
        <Broken icon={Inbox} title={t("broken")} again={() => window.location.reload()} />
      ) : !waiting.length ? (
        <EmptyState icon={Inbox} title={t("none.title")} body={t(books ? "none.books" : "none.body")}>
          {books && (
            <Link className="account-change" to="/console/book">
              {t("none.do")}
            </Link>
          )}
        </EmptyState>
      ) : !answer ? (
        list
      ) : phone ? (
        <form className="bk-steps" noValidate onSubmit={(event) => void place(event)}>
          {answer.about}
          {answer.when}
          {answer.dock}
        </form>
      ) : (
        <form className={`bk-cols${wide ? " rq-beside" : ""}`} noValidate onSubmit={(event) => void place(event)}>
          <div className="bk-ask">{wide ? list : answer.about}</div>
          <div className="bk-time">
            {wide && answer.about}
            {answer.when}
            {answer.dock}
          </div>
        </form>
      )}

      {declining && (
        <AskSheet
          title={t("declineAsk.title", { name: nameOf(declining) })}
          lede={t("declineAsk.lede", { name: nameOf(declining) })}
          go={t("decline")}
          failure={notDeclined}
          onClose={() => {
            setDeclining(null);
            setNotDeclined(null);
          }}
          onGo={decline}
        />
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}
