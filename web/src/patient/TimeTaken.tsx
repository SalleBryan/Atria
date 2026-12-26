/**
 * Somebody else booked the time first (FR-BKG-03): what happened, and the
 * closest free times instead, over the page it was chosen on.
 *
 * The same doctor's times and those of colleagues in the same specialty,
 * nearest to the one that went. It looks a week ahead, then one more, by
 * itself. Answers already given go with the new time.
 */

import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import { describeFailure } from "../api/failure";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { FailureNotice } from "../components/FailureNotice";
import { Calendar, Clock } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { refusalText } from "../components/refusals";
import { Go, Sheet } from "../components/Sheet";
import { freeWeek, shift, type Slot } from "../components/WeekSlots";
import { askFor, newKey } from "./BookDoctor";
import { useCareWords } from "./careWords";
import {
  type Appointment,
  type AppointmentType,
  type Clinician,
  clinicianName,
  clock,
  type IntakeAnswers,
  type Loaded,
  offeredAt,
} from "./data";
import { dayShort } from "./homeText";

/** Times offered: enough to choose from without scrolling a phone twice. */
const OFFERED = 6;
const WEEK = 7;
const WEEKS = 2;

interface Opening {
  clinician: Clinician;
  slot: Slot;
}

export function TimeTaken({
  taken,
  answers,
  clinician,
  type,
  data,
  until,
  onBooked,
  onOther,
}: {
  taken: Slot;
  /** Already given and agreed to, if any. */
  answers?: IntakeAnswers;
  clinician: Clinician;
  type: AppointmentType;
  data: Loaded;
  /** The last date that can be booked. */
  until?: string;
  onBooked: (made: Appointment) => Promise<void>;
  /** Closed without booking: back to this doctor's times, or to everybody. */
  onOther: (anyone: boolean) => void;
}) {
  const { t, lng } = useCareWords();
  const { t: tv } = useTranslation("visitPage");
  const [openings, setOpenings] = useState<Opening[] | null>(null);
  // Nothing could be read, which is not the same as nothing being free.
  const [unread, setUnread] = useState(false);
  const [choice, setChoice] = useState<Opening | null>(null);
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [fresh, setFresh] = useState(0);

  // This doctor, then colleagues who give the same kind of visit.
  const peers = useMemo(
    () => [
      clinician,
      ...data.bookable.filter((c) => c !== clinician && c.specialty === clinician.specialty && offeredAt(type, c.clinicId)),
    ],
    [data.bookable, clinician, type],
  );

  useEffect(() => {
    let live = true;
    setOpenings(null);
    setChoice(null);
    setUnread(false);
    const away = (o: Opening) => Math.abs(Date.parse(o.slot.startAt) - Date.parse(taken.startAt));
    const look = async () => {
      let read = false;
      for (let week = 0; week < WEEKS; week += 1) {
        const from = shift(clock.isoDate(taken.startAt), week * WEEK);
        const last = shift(from, WEEK - 1);
        const to = until && last > until ? until : last;
        if (from > to) break;
        const found = await Promise.all(
          peers.map((peer) =>
            freeWeek(peer.clinicianProfileId, type.appointmentTypeId, from, to)
              .then((days) => Object.values(days).flatMap((slots) => slots.map((slot): Opening => ({ clinician: peer, slot }))))
              .catch(() => null),
          ),
        );
        if (!live) return;
        read ||= found.some((one) => one !== null);
        const near = found
          .flatMap((one) => one ?? [])
          // Only the time that was taken is gone: a colleague may be free at the same hour.
          .filter((o) => o.clinician !== clinician || o.slot.startAt !== taken.startAt)
          .sort((a, b) => away(a) - away(b) || Number(b.clinician === clinician) - Number(a.clinician === clinician))
          .slice(0, OFFERED)
          .sort((a, b) => a.slot.startAt.localeCompare(b.slot.startAt));
        if (near.length) {
          setOpenings(near);
          return;
        }
      }
      setUnread(!read);
      setOpenings([]);
    };
    void look();
    return () => {
      live = false;
    };
  }, [peers, taken, clinician, type, until, fresh]);

  useEffect(() => setKey(newKey()), [choice]);

  async function book(event: FormEvent) {
    event.preventDefault();
    if (!choice) return;
    setBusy(true);
    setFailure(null);
    const lookAgain = (why: string) => {
      setFailure(why);
      setFresh((n) => n + 1);
    };
    try {
      await onBooked(await askFor(type, choice.clinician, choice.slot, key, answers));
    } catch (caught) {
      const refused = refusalText(tv, caught, "patient");
      const failed = describeFailure(caught, { write: true, fallback: t("book.failed") });
      if (refused) lookAgain(refused);
      else if (caught instanceof ApiError && caught.status === 409) lookAgain(t("taken.too"));
      // Not a taken time: the choice stays, and the same key is sent again.
      else if (failed.kind === "offline" || failed.kind === "server")
        setFailure(t(failed.outcomeUnknown ? "taken.againSafe" : "taken.again", { why: failed.text }));
      else lookAgain(failed.text);
      setBusy(false);
    }
  }

  return (
    <Sheet
      className="visit-sheet"
      title={t("taken.title", { time: clock.time(taken.startAt) })}
      lede={t(answers ? "taken.ledeKept" : "taken.lede")}
      icon={Clock}
      held={busy}
      focus="[role=dialog]"
      onClose={() => onOther(false)}
      foot={
        <>
          <RippleButton className="people-pill" disabled={busy} onClick={() => onOther(false)}>
            {t("taken.other")}
          </RippleButton>
          <Go
            form="taken-form"
            busy={busy}
            disabled={!choice}
            busyText={t("book.doing")}
            text={choice ? t("taken.doAt", { time: clock.time(choice.slot.startAt) }) : t("taken.do")}
          />
        </>
      }
    >
      <form id="taken-form" className="care-taken" onSubmit={(event) => void book(event)}>
        {openings === null && <LoadingPane className="compact" label={t("taken.looking")} />}
        {openings && unread && <FailureNotice message={t("taken.unread")} onRetry={() => setFresh((n) => n + 1)} />}
        {openings && !unread && !openings.length && (
          <EmptyState icon={Calendar} title={t("taken.none")} body={t("taken.noneBody")}>
            <RippleButton className="account-change" onClick={() => onOther(true)}>
              {t("doctor.back")}
            </RippleButton>
          </EmptyState>
        )}
        {openings && openings.length > 0 && (
          <>
            <h3 id="taken-closest">{t("taken.closest")}</h3>
            <div className="care-openings" role="radiogroup" aria-labelledby="taken-closest">
              {openings.map((option) => {
                const on = choice === option;
                return (
                  <RippleButton
                    key={`${option.clinician.clinicianProfileId}-${option.slot.startAt}`}
                    role="radio"
                    aria-checked={on}
                    className={`care-opening${on ? " care-opening-on" : ""}`}
                    onClick={() => {
                      setChoice(option);
                      setFailure(null);
                    }}
                  >
                    <span className="offer-day">{dayShort(option.slot.startAt, lng)}</span>
                    <span className="offer-at">{clock.time(option.slot.startAt)}</span>
                    <span className="care-opening-who">{clinicianName(option.clinician)}</span>
                  </RippleButton>
                );
              })}
            </div>
          </>
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}
