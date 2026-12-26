/**
 * Booking a time with one doctor (FR-DIR-02, FR-BKG-01, FR-BKG-02, FR-BKG-04,
 * FR-BKG-05).
 *
 * A time is the patient's only once it is booked. If somebody else books it
 * first the API answers 409 and nothing is written; TimeTaken then offers the
 * closest free times. Every booking carries an Idempotency-Key, kept while the
 * same time stays chosen, so a retry after a lost answer returns the booking
 * rather than a false conflict.
 *
 * A kind of visit with questions asks them before the time is held
 * (FR-BKG-15); the patient can book without answering.
 */

import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { describeFailure } from "../api/failure";
import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Calendar } from "../components/icons";
import { IntakeDialog } from "../components/IntakeDialog";
import { refusalOf, refusalText } from "../components/refusals";
import { type Slot, WeekSlots } from "../components/WeekSlots";
import { CareBar, CareDock, GoodToKnow } from "./CareParts";
import { speaks, useCareWords } from "./careWords";
import {
  type Appointment,
  type AppointmentType,
  type Clinician,
  clinicianName,
  clock,
  feeText,
  initials,
  type IntakeAnswers,
  type Loaded,
  specialistTypes,
} from "./data";
import { dayShort } from "./homeText";
import { TimeTaken } from "./TimeTaken";
import { VisitStatement } from "./VisitStatement";

const DAY_MS = 24 * 60 * 60 * 1000;

export function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Ask the API for one time. */
export function askFor(
  type: AppointmentType,
  clinician: Clinician,
  slot: Slot,
  key: string,
  answers?: IntakeAnswers,
): Promise<Appointment> {
  return api<Appointment>("/appointments", {
    method: "POST",
    headers: { "Idempotency-Key": key },
    json: {
      appointmentTypeId: type.appointmentTypeId,
      clinicianProfileId: clinician.clinicianProfileId,
      startAt: slot.startAt,
      ...(answers ? { intake: { answers, consent: true, method: "WEB" } } : {}),
    },
  });
}

export function BookDoctor({
  clinician,
  data,
  reload,
  phone,
  onOther,
}: {
  clinician: Clinician;
  data: Loaded;
  reload: () => Promise<void>;
  phone: boolean;
  /** Back to the whole list, to choose somebody else. */
  onOther: () => void;
}) {
  const { t, lng, length } = useCareWords();
  const { t: tv } = useTranslation("visitPage");
  const navigate = useNavigate();
  // What can be booked with this doctor: the specialist visits their unit offers.
  const types = useMemo(() => specialistTypes(data.types, clinician.clinicId), [data.types, clinician.clinicId]);
  const [typeId, setTypeId] = useState<string | null>(null);
  const type = types.find((option) => option.appointmentTypeId === typeId) ?? types[0];
  const [slot, setSlot] = useState<Slot | null>(null);
  const [key, setKey] = useState(newKey);
  const [booking, setBooking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // Answers already given and agreed to: a refused time does not lose them.
  const [kept, setKept] = useState<IntakeAnswers | null>(null);
  const [taken, setTaken] = useState<{ slot: Slot; answers?: IntakeAnswers } | null>(null);
  // Bumped to read the free times again.
  const [fresh, setFresh] = useState(0);

  // A new time is a new booking, and the questions belong to a kind of visit.
  useEffect(() => {
    setKey(newKey());
    setFailure(null);
  }, [slot?.startAt, type?.appointmentTypeId]);

  if (!type) return null;
  const name = clinicianName(clinician);
  const unit = data.clinics.find((c) => c.clinicId === clinician.clinicId);
  const minutes = (type.durationUnits ?? 0) * data.gridUnitMinutes;
  const until = type.maxAdvanceDays ? clock.isoDate(new Date(Date.now() + type.maxAdvanceDays * DAY_MS)) : undefined;
  const again = () => {
    setSlot(null);
    setFresh((n) => n + 1);
  };

  /** Until when it can be given up at no cost, said before it is booked. */
  const freeUntil = (chosen: Slot): string => {
    const last = Date.parse(chosen.startAt) - (type.cancellationWindowMinutes ?? 0) * 60000;
    return last > Date.now() ? t("book.until", { day: dayShort(new Date(last), lng), time: clock.time(new Date(last)) }) : t("book.soon");
  };

  const booked = async (made: Appointment) => {
    await reload();
    navigate(`/booked/${made.appointmentId}`, { state: { appointment: made } });
  };

  async function send(answers?: IntakeAnswers) {
    if (!slot || !type) return;
    setBooking(true);
    setFailure(null);
    if (answers) setKept(answers);
    try {
      await booked(await askFor(type, clinician, slot, key, answers));
    } catch (caught) {
      const refused = refusalText(tv, caught, "patient");
      if (refused) {
        // Nobody took this time: say what is in the way, beside the times.
        setAsking(false);
        setFailure(refused);
        if (refusalOf(caught) === "STILL_PROCESSING") void reload();
        if (refusalOf(caught) === "CLINICIAN_NOT_WORKING") setFresh((n) => n + 1);
        return;
      }
      if (caught instanceof ApiError && caught.status === 409) {
        setAsking(false);
        setTaken({ slot, ...(answers ? { answers } : {}) });
        return;
      }
      const failed = describeFailure(caught, { write: true, fallback: t("book.failed") });
      // The choices stay as they are, and the same key is sent again, so a
      // booking that did get through is not made twice.
      const text =
        failed.kind === "offline" || failed.kind === "server"
          ? t(failed.outcomeUnknown ? "book.againSafe" : "book.again", { why: failed.text })
          : failed.text;
      // The questions stay open with their answers, and say why.
      if (asking) throw new Error(text, { cause: caught });
      setFailure(text);
    } finally {
      setBooking(false);
    }
  }

  async function book(event: FormEvent) {
    event.preventDefault();
    if (!slot) return;
    if (type?.intakeForm) setAsking(true);
    else await send();
  }

  const facts: [string, string][] = [
    ["speaks", clinician.languages.map((code) => speaks(code, lng)).join(", ")],
    ["qualifications", (clinician.qualifications ?? []).join(", ")],
    ["register", clinician.registrationYear ? t("doctor.since", { year: clinician.registrationYear }) : ""],
    ["where", [unit?.name, unit?.address].filter(Boolean).join(", ")],
  ];
  const terms = [length(minutes), feeText(type)].filter(Boolean).join(" · ");

  return (
    <section className="visit-open care-open" aria-label={t("doctor.page")}>
      {phone && <CareBar title={t("doctor.page")} back={t("doctor.back")} />}
      <VisitStatement
        standing="on"
        tag={clinician.specialty ?? type.name}
        title={name}
        who={unit?.name}
        where={terms}
        face={initials(clinician.givenName, clinician.familyName)}
      />

      <form id="book-doctor" className="visit-card care-when visit-move" onSubmit={(event) => void book(event)}>
        {types.length > 1 && (
          <div className="visit-reasons care-kinds" role="radiogroup" aria-label={t("doctor.kind")}>
            {types.map((option) => (
              <RippleButton
                key={option.appointmentTypeId}
                role="radio"
                aria-checked={option === type}
                className={option === type ? "visit-reason-on" : undefined}
                onClick={() => {
                  setTypeId(option.appointmentTypeId);
                  setSlot(null);
                  setKept(null);
                }}
              >
                {option.name}
              </RippleButton>
            ))}
          </div>
        )}
        <WeekSlots
          clinicianId={clinician.clinicianProfileId}
          typeId={type.appointmentTypeId}
          slot={slot}
          onSlot={setSlot}
          dayLabel={tv("slots.day")}
          timeLabel={tv("slots.time")}
          fresh={fresh}
          until={until}
          calendar
          none={(nextWeek) => (
            <EmptyState
              icon={Calendar}
              title={t("doctor.none")}
              body={t(nextWeek ? "doctor.noneBody" : "doctor.noneLast", { doctor: name })}
            >
              {nextWeek && (
                <RippleButton className="account-change" onClick={nextWeek}>
                  {t("doctor.nextWeek")}
                </RippleButton>
              )}
            </EmptyState>
          )}
        />
        <CareDock
          form="book-doctor"
          failure={failure}
          line={slot && `${dayShort(slot.startAt, lng)}, ${clock.time(slot.startAt)}`}
          sub={slot ? freeUntil(slot) : undefined}
          ask={t("book.choose")}
          text={t("book.do")}
          busyText={t("book.doing")}
          busy={booking && !asking}
        />
      </form>

      <div className="visit-cards">
        <section className="visit-card" aria-labelledby="about-title">
          <h3 id="about-title">{t("doctor.about", { doctor: name })}</h3>
          <dl className="visit-facts">
            {facts.map(
              ([key, value]) =>
                value && (
                  <div key={key}>
                    <dt>{t(`doctor.${key}`)}</dt>
                    <dd>{value}</dd>
                  </div>
                ),
            )}
          </dl>
        </section>
        <GoodToKnow type={type} />
      </div>

      {asking && type.intakeForm && slot && (
        <IntakeDialog
          form={type.intakeForm}
          clinician={name}
          initial={kept}
          mode="book"
          at={slot.startAt}
          onClose={() => setAsking(false)}
          onSubmit={(answers) => send(answers)}
          onSkip={() => send()}
        />
      )}
      {taken && (
        <TimeTaken
          taken={taken.slot}
          answers={taken.answers}
          clinician={clinician}
          type={type}
          data={data}
          until={until}
          onBooked={booked}
          onOther={(anyone) => {
            setTaken(null);
            again();
            if (anyone) onOther();
          }}
        />
      )}
    </section>
  );
}
