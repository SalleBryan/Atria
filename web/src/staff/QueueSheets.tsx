/** The queue's forms: a reason or a yes before a call, a walk-in, and publishing or closing a session. */

import { type FormEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api/client";
import { E164, type CountryCode, HOME_COUNTRY, nationalInput, normalisePhone } from "../auth/phone";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Calendar, Clipboard, Search, Users } from "../components/icons";
import { PhoneField } from "../components/PhoneField";
import { DatePicker, SelectMenu } from "../components/Pickers";
import { staffFailure } from "../components/refusals";
import { timeOptions } from "../components/WeekHours";
import { clock, initials } from "../patient/data";
import { fullName, NewPatient, type RegisterEntry, useRegisterSearch } from "./Patients";
import { Ask, Face, Go, PeopleSearch, reasonOf, Sheet, useTouched } from "./people";
import { type LiveQueue, type Session, sortQueue } from "./queueView";

/** The most the API keeps of a reason (services/booking/queue.py). */
const REASON_MAX = 200;
/** The most doctors one session may be given (core/queue.py::MAX_ROSTERED). */
const MAX_ROSTERED = 20;
/** How many of the register's matches the sheet lists: the desk types until it is one of them. */
const MATCHES = 5;

const Cancel = ({ held, onClose }: { held: boolean; onClose: () => void }) => {
  const { t } = useTranslation("queue");
  return (
    <RippleButton className="people-pill" disabled={held} onClick={onClose}>
      {t("cancel")}
    </RippleButton>
  );
};

/** Asks for a reason, or only a yes, before something others will see on the record. */
export function AskSheet({
  title,
  lede,
  go,
  reason: needsReason = true,
  label,
  missing,
  failure,
  onClose,
  onGo,
}: {
  title: string;
  lede: string;
  go: string;
  reason?: boolean;
  /** What is asked for, when it is not a reason. */
  label?: string;
  /** What is said when it was left empty. */
  missing?: string;
  /** Why it did not go through, for a sheet that stays open to say so. */
  failure?: string | null;
  onClose: () => void;
  onGo: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation("queue");
  const id = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const fields = useTouched<"reason">();
  const wrong = needsReason && !reason.trim() ? (missing ?? t("reason.missing")) : null;
  const said = fields.said("reason", wrong);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (wrong) return fields.refuse(["reason"]);
    setBusy(true);
    await onGo(reason.trim());
    setBusy(false);
  }
  return (
    <Sheet
      title={title}
      lede={lede}
      icon={needsReason ? Clipboard : Alert}
      focus="textarea"
      onClose={onClose}
      held={busy}
      foot={
        <>
          <Cancel held={busy} onClose={onClose} />
          <Go text={go} busyText={t("working")} busy={busy} form={`${id}-form`} />
        </>
      }
    >
      <form
        id={`${id}-form`}
        ref={fields.form}
        className="people-form"
        hidden={!needsReason && !failure}
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        {needsReason && (
          <div className="field" {...fields.leaving("reason")}>
            <label className="field-label" htmlFor={id}>
              {label ?? t("reason.label")}
            </label>
            <textarea
              id={id}
              className={`qd-reason${said ? " input-invalid" : ""}`}
              maxLength={REASON_MAX}
              rows={3}
              value={reason}
              aria-invalid={!!said || undefined}
              aria-describedby={said ? `${id}-wrong` : undefined}
              onChange={(event) => setReason(event.target.value)}
            />
            {said && (
              <span id={`${id}-wrong`} className="field-error" role="alert">
                {said}
              </span>
            )}
          </div>
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

/** A place for someone at the desk or on the phone: find them, say how they came, and they have a number. */
export function WalkInSheet({
  sessionId,
  today,
  registers,
  fee,
  onClose,
  onDone,
}: {
  sessionId: string;
  /** Only today's queue takes someone who is here now; a later one takes a phone call. */
  today: boolean;
  /** Whether this person may add someone new to the register. */
  registers: boolean;
  /** What they will be asked for at the hospital; nothing when the visit has no fee band. */
  fee: string | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation(["queue", "patients"]);
  const { t: tv } = useTranslation("visitPage");
  const [query, setQuery] = useState("");
  const { results, more, busy: looking } = useRegisterSearch(query);
  const [adding, setAdding] = useState(false);
  const [patient, setPatient] = useState<RegisterEntry | null>(null);
  const [channel, setChannel] = useState<"WALK_IN" | "PHONE">(today ? "WALK_IN" : "PHONE");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState<CountryCode>(HOME_COUNTRY);
  const fields = useTouched<"phone">();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const id = useId();

  const callback = normalisePhone(phone, country);
  // Someone who phoned is not here: the desk needs the number they answer on.
  const wrong = channel === "PHONE" && !E164.test(callback) ? t("walkIn.phoneWrong") : null;

  function pick(found: RegisterEntry) {
    setPatient(found);
    const known = nationalInput(found.phoneE164 ?? "", HOME_COUNTRY);
    setCountry(known.country);
    setPhone(known.text);
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!patient) return;
    if (wrong) {
      fields.refuse(["phone"]);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const made = await api<{ position: number }>(`/sessions/${sessionId}/tickets`, {
        method: "POST",
        json: { patientProfileId: patient.patientProfileId, channel, ...(channel === "PHONE" ? { callbackPhone: callback } : {}) },
      });
      onDone(t(channel === "WALK_IN" ? "said.addedHere" : "said.added", { name: fullName(patient), place: made.position }));
    } catch (caught) {
      const lost = caught instanceof ApiError && caught.outcomeUnknown;
      setFailure(lost ? t("walkIn.lost") : `${staffFailure(tv, caught, t("failed"))} ${t("walkIn.nothing")}`);
      setBusy(false);
    }
  }
  const person = (p: RegisterEntry) => (
    <>
      <Face text={initials(p.givenName, p.familyName)} />
      <span className="person-text">
        <b>{fullName(p)}</b>
        <span>{p.patientNumber}</span>
      </span>
    </>
  );

  // Registered here, so the place being given is not lost on the way.
  if (adding) {
    const chosen = (p: RegisterEntry) => {
      pick(p);
      setAdding(false);
    };
    return <NewPatient start={query} books={false} onClose={() => setAdding(false)} onDone={chosen} onPick={chosen} />;
  }
  return (
    <Sheet
      title={t("walkIn.title")}
      lede={t("walkIn.lede")}
      icon={Users}
      onClose={onClose}
      held={busy}
      foot={
        <>
          <Cancel held={busy} onClose={onClose} />
          <Go text={t("walkIn.go")} busyText={t("walkIn.adding")} busy={busy} disabled={!patient} form={`${id}-form`} />
        </>
      }
    >
      <form id={`${id}-form`} ref={fields.form} className="people-form qd-walk-in" onSubmit={(event) => void add(event)} noValidate>
        {patient ? (
          <div className="person qd-chosen">
            {person(patient)}
            <RippleButton className="people-pill" onClick={() => setPatient(null)}>
              {t("walkIn.change")}
            </RippleButton>
          </div>
        ) : (
          <>
            <PeopleSearch value={query} onChange={setQuery} label={t("walkIn.find")} busy={looking} focus />
            {results?.length ? (
              <>
                <ul className="qd-found" aria-label={t("walkIn.found")}>
                  {results.slice(0, MATCHES).map((p) => (
                    <li key={p.patientProfileId}>
                      <RippleButton className="person" onClick={() => pick(p)}>
                        {person(p)}
                      </RippleButton>
                    </li>
                  ))}
                </ul>
                {(more || results.length > MATCHES) && <p className="people-note">{t("patients:typeMore")}</p>}
              </>
            ) : results && !looking ? (
              <EmptyState icon={Search} title={t("walkIn.noMatch", { words: query.trim() })} body={t("walkIn.noMatchBody")}>
                {registers && (
                  <RippleButton className="people-pill" onClick={() => setAdding(true)}>
                    {t("walkIn.register")}
                  </RippleButton>
                )}
              </EmptyState>
            ) : null}
          </>
        )}
        <div className="qd-choice" role="radiogroup" aria-label={t("walkIn.how")}>
          {(today ? (["WALK_IN", "PHONE"] as const) : (["PHONE"] as const)).map((c) => (
            <RippleButton
              key={c}
              role="radio"
              aria-checked={channel === c}
              className={`desk-tab${channel === c ? " desk-tab-on" : ""}`}
              onClick={() => setChannel(c)}
            >
              {t(`channel.${c}`)}
            </RippleButton>
          ))}
        </div>
        <p className="people-note">
          {t(`walkIn.about.${channel}`)}
          {fee && <> {fee === t("fee.free") ? t("walkIn.free") : t("walkIn.fee", { amount: fee })}</>}
        </p>
        {channel === "PHONE" && (
          <div className="people-field" {...fields.leaving("phone")}>
            <PhoneField
              label={t("walkIn.phone")}
              value={phone}
              country={country}
              onCountry={setCountry}
              onChange={setPhone}
              error={fields.said("phone", wrong)}
            />
          </div>
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

/** Publishes a session. Its places are worked out by the server from the hours, the doctors and the pace kept. */
export function PublishSheet({ clinicId, onClose, onDone }: { clinicId: string; onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useTranslation("queue");
  const today = clock.isoDate(new Date());
  const [date, setDate] = useState(today);
  const [start, setStart] = useState("07:30");
  const [end, setEnd] = useState("12:00");
  const [rostered, setRostered] = useState("2");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const backwards = end <= start;

  async function publish() {
    setBusy(true);
    setFailure(null);
    try {
      const made = await api<Session>(`/clinics/${encodeURIComponent(clinicId)}/sessions`, {
        method: "POST",
        json: { date, startTime: start, endTime: end, rosteredClinicianCount: Number(rostered) },
      });
      onDone(t("said.published", { count: made.capacity }));
    } catch (caught) {
      setFailure(`${reasonOf(caught, t("failed"))} ${t("publish.nothing")}`);
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={t("publish.open")}
      lede={t("publish.lede")}
      icon={Calendar}
      onClose={onClose}
      held={busy}
      foot={
        <>
          <Cancel held={busy} onClose={onClose} />
          <Go text={t("publish.go")} busyText={t("publish.going")} busy={busy} disabled={backwards} onClick={() => void publish()} />
        </>
      }
    >
      <div className="people-form">
        <div className="people-pair">
          <div className="field qd-day">
            <span className="field-label">{t("publish.day")}</span>
            <DatePicker label={t("publish.day")} value={date} min={today} onChange={setDate} />
          </div>
          <div className="field">
            <span className="field-label">{t("publish.doctors")}</span>
            <DoctorCount value={rostered} onChange={setRostered} />
          </div>
          <div className="field">
            <span className="field-label">{t("publish.from")}</span>
            <SelectMenu
              className="people-select"
              label={t("publish.from")}
              value={start}
              width={200}
              options={timeOptions(start)}
              onChange={setStart}
            />
          </div>
          <div className="field">
            <span className="field-label">{t("publish.until")}</span>
            <SelectMenu
              className={`people-select${backwards ? " select-invalid" : ""}`}
              label={t("publish.until")}
              value={end}
              width={200}
              options={timeOptions(end)}
              onChange={setEnd}
            />
            {backwards && (
              <span className="field-error" role="alert">
                {t("publish.backwards")}
              </span>
            )}
          </div>
        </div>
        {failure && <Notice tone="error">{failure}</Notice>}
      </div>
    </Sheet>
  );
}

/** How many doctors run it now: its places and everyone's arrival time follow. */
export function DoctorsSheet({ session, onClose, onDone }: { session: Session; onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useTranslation("queue");
  const { t: tv } = useTranslation("visitPage");
  const [count, setCount] = useState(String(session.rosteredClinicianCount));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setFailure(null);
    try {
      const { moved } = await api<{ moved: number }>(`/sessions/${encodeURIComponent(session.sessionId)}`, {
        method: "PATCH",
        json: { rosteredClinicianCount: Number(count) },
      });
      onDone(moved ? t("said.doctorsMoved", { count: moved }) : t("said.doctors"));
    } catch (caught) {
      setFailure(staffFailure(tv, caught, t("failed")));
      setBusy(false);
    }
  }
  return (
    <Sheet
      title={t("doctors.title")}
      lede={t("doctors.lede")}
      icon={Users}
      onClose={onClose}
      held={busy}
      foot={
        <>
          <Cancel held={busy} onClose={onClose} />
          <Go
            text={t("doctors.go")}
            busyText={t("working")}
            busy={busy}
            disabled={Number(count) === session.rosteredClinicianCount}
            onClick={() => void save()}
          />
        </>
      }
    >
      <div className="people-form">
        <div className="field">
          <span className="field-label">{t("publish.doctors")}</span>
          <DoctorCount value={count} onChange={setCount} />
        </div>
        <p className="people-note">{t("doctors.none")}</p>
        {failure && <Notice tone="error">{failure}</Notice>}
      </div>
    </Sheet>
  );
}

/** Closing ends a session for good and calls off whoever still waits, so who that is comes first. */
export function CloseSheet({
  session,
  name,
  onClose,
  onDone,
}: {
  session: Session;
  name: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("queue");
  const { t: tv } = useTranslation("visitPage");
  const [who, setWho] = useState<{ waiting: number; here: number } | null>(null);
  const [unread, setUnread] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const path = `/sessions/${encodeURIComponent(session.sessionId)}`;
  useEffect(() => {
    let live = true;
    api<LiveQueue>(`${path}/queue`)
      .then((queue) => {
        if (!live) return;
        const { waiting, here, with: inside } = sortQueue(queue.appointments);
        // Someone already late did not come: they are not called off (services/booking/queue.py).
        setWho({ waiting: waiting.filter((ticket) => !ticket.late).length, here: here.length + inside.length });
      })
      .catch(() => live && setUnread(true));
    return () => {
      live = false;
    };
  }, [path]);
  // Nobody who is here is closed on, at any hour: they could no longer be called.
  const held = !!who?.here;

  async function close() {
    setBusy(true);
    setFailure(null);
    try {
      const { cancelled } = await api<{ cancelled: number }>(`${path}/close`, { method: "POST" });
      onDone(cancelled ? t("said.closedTold", { count: cancelled }) : t("said.closed"));
    } catch (caught) {
      setFailure(staffFailure(tv, caught, t("failed")));
      setBusy(false);
    }
  }
  return (
    <Ask
      danger
      title={t("close.title", { name })}
      lede={t("close.lede")}
      icon={Alert}
      busy={busy}
      failure={failure}
      keep={t("close.keep")}
      go={t("close.go")}
      busyText={t("working")}
      disabled={held || (!who && !unread)}
      onGo={() => void close()}
      onClose={onClose}
    >
      <Notice tone={held ? "error" : "info"}>
        {unread
          ? t("close.unread")
          : !who
            ? t("close.looking")
            : held
              ? t("close.here", { count: who.here })
              : who.waiting
                ? t("close.waiting", { count: who.waiting })
                : t("close.nobody")}
      </Notice>
    </Ask>
  );
}

/** A number of doctors, from one to the most a session may have. */
function DoctorCount({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation("queue");
  return (
    <SelectMenu
      className="people-select"
      label={t("publish.doctors")}
      value={value}
      width={220}
      options={Array.from({ length: MAX_ROSTERED }, (_, n) => ({ id: String(n + 1), label: t("publish.count", { count: n + 1 }) }))}
      onChange={onChange}
    />
  );
}
