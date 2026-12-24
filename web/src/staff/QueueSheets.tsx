/** The queue's forms: a reason or a yes before a call, a walk-in, and publishing or closing a session. */

import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Calendar, Clipboard, Search, Users } from "../components/icons";
import { DatePicker, SelectMenu } from "../components/Pickers";
import { timeOptions } from "../components/WeekHours";
import { clock, initials } from "../patient/data";
import { fullName, type RegisterEntry, useRegisterSearch } from "./Patients";
import { Face, Go, PeopleSearch, reasonOf, Sheet, useTouched } from "./people";
import type { Session } from "./queueView";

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
  failure = null,
  onClose,
  onGo,
}: {
  title: string;
  lede: string;
  go: string;
  reason?: boolean;
  /** Why it did not go through, when the sheet stays open to try again. */
  failure?: string | null;
  onClose: () => void;
  onGo: (reason: string) => Promise<void>;
}) {
  const { t } = useTranslation("queue");
  const id = useId();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const fields = useTouched<"reason">();
  const wrong = needsReason && !reason.trim() ? t("reason.missing") : null;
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
      onClose={onClose}
      held={busy}
      foot={
        <>
          <Cancel held={busy} onClose={onClose} />
          <Go text={go} busyText={t("working")} busy={busy} form={`${id}-form`} />
        </>
      }
    >
      <form id={`${id}-form`} ref={fields.form} className="people-form" onSubmit={(event) => void submit(event)} noValidate>
        {needsReason && (
          <div className="field" {...fields.leaving("reason")}>
            <label className="field-label" htmlFor={id}>
              {t("reason.label")}
            </label>
            <textarea
              id={id}
              className={`qd-reason${said ? " input-invalid" : ""}`}
              maxLength={REASON_MAX}
              rows={3}
              autoFocus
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
  fee,
  onClose,
  onDone,
}: {
  sessionId: string;
  /** What they will be asked for at the hospital; nothing when the visit has no fee band. */
  fee: string | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("queue");
  const [query, setQuery] = useState("");
  const { results, busy: looking } = useRegisterSearch(query);
  const [patient, setPatient] = useState<RegisterEntry | null>(null);
  const [channel, setChannel] = useState<"WALK_IN" | "PHONE">("WALK_IN");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function add() {
    if (!patient) return;
    setBusy(true);
    setFailure(null);
    try {
      const made = await api<{ position: number }>(`/sessions/${sessionId}/tickets`, {
        method: "POST",
        json: { patientProfileId: patient.patientProfileId, channel },
      });
      onDone(t("said.added", { name: fullName(patient), place: made.position }));
    } catch (caught) {
      setFailure(`${reasonOf(caught, t("failed"))} ${t("walkIn.nothing")}`);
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
          <Go text={t("walkIn.go")} busyText={t("walkIn.adding")} busy={busy} disabled={!patient} onClick={() => void add()} />
        </>
      }
    >
      <div className="people-form qd-walk-in">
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
              <ul className="qd-found" aria-label={t("walkIn.found")}>
                {results.slice(0, MATCHES).map((p) => (
                  <li key={p.patientProfileId}>
                    <RippleButton className="person" onClick={() => setPatient(p)}>
                      {person(p)}
                    </RippleButton>
                  </li>
                ))}
              </ul>
            ) : results && !looking ? (
              <EmptyState icon={Search} title={t("walkIn.noMatch", { words: query.trim() })} body={t("walkIn.noMatchBody")}>
                <Link className="people-pill" to="/console/patients">
                  {t("walkIn.register")}
                </Link>
              </EmptyState>
            ) : null}
          </>
        )}
        <div className="qd-choice" role="radiogroup" aria-label={t("walkIn.how")}>
          {(["WALK_IN", "PHONE"] as const).map((c) => (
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
        {fee && <p className="people-note">{fee === t("fee.free") ? t("walkIn.free") : t("walkIn.fee", { amount: fee })}</p>}
        {failure && <Notice tone="error">{failure}</Notice>}
      </div>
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
            <SelectMenu
              className="people-select"
              label={t("publish.doctors")}
              value={rostered}
              width={220}
              options={Array.from({ length: MAX_ROSTERED }, (_, n) => ({
                id: String(n + 1),
                label: t("publish.count", { count: n + 1 }),
              }))}
              onChange={setRostered}
            />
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

/** Closing ends a session for good, so it is asked first. */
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
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function close() {
    setBusy(true);
    setFailure(null);
    try {
      await api(`/sessions/${session.sessionId}/close`, { method: "POST" });
      onDone(t("said.closed"));
    } catch (caught) {
      setFailure(reasonOf(caught, t("failed")));
      setBusy(false);
    }
  }
  return (
    <Sheet
      title={t("close.title", { name })}
      lede={t("close.lede")}
      icon={Alert}
      onClose={onClose}
      held={busy}
      foot={
        <>
          <Cancel held={busy} onClose={onClose} />
          <Go text={t("close.go")} busyText={t("working")} busy={busy} onClick={() => void close()} />
        </>
      }
    >
      {failure && <Notice tone="error">{failure}</Notice>}
    </Sheet>
  );
}
