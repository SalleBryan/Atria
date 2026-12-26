/**
 * A disrupted visit: the clinician is no longer available at its time, and
 * the patient chooses a new one in one tap (FR-STF-10).
 *
 * The next free times with the same clinician and the same kind of visit are
 * offered first, since that is what almost everybody wants. "Other times"
 * opens the full Move dialog. Nothing is moved until the patient taps; the
 * visit keeps its reference either way. It stands inside the visit's own
 * statement, which says what happened (VisitDetail.tsx).
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api/client";
import { describeFailure } from "../api/failure";
import { useOnReconnect } from "../api/network";
import { Notice, RippleButton } from "../components/controls";
import { Calendar } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { refusalText } from "../components/refusals";
import { type Appointment, clock, usePatientData } from "./data";
import { useVisitWords } from "./visitWords";

interface Slot {
  startAt: string;
  endAt: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const OFFERED = 3;

export function NewTimeOffer({
  appointment,
  onMoved,
  onMore,
}: {
  appointment: Appointment;
  onMoved: (moved: Appointment) => Promise<void>;
  onMore: () => void;
}) {
  const { t } = useTranslation("visits");
  const { t: tv } = useTranslation("visitPage");
  const { near } = useVisitWords();
  const [offers, setOffers] = useState<Slot[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // After a drop mid-request: the move may have happened, so the visit is read again before anything is offered twice.
  const [unsure, setUnsure] = useState(false);
  const { reload } = usePatientData();
  // The times could not be read (not the same as there being none).
  const [unread, setUnread] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useOnReconnect(() => setAgain((n) => n + 1));

  useEffect(() => {
    let live = true;
    const from = clock.isoDate(new Date());
    const to = clock.isoDate(new Date(Date.now() + 6 * DAY_MS));
    api<{ days: Record<string, Slot[]> }>(
      `/clinicians/${encodeURIComponent(appointment.clinicianProfileId ?? "")}/slots?from=${from}&to=${to}&typeId=${encodeURIComponent(appointment.appointmentTypeId)}`,
    )
      .then((found) => {
        if (!live) return;
        const all = Object.keys(found.days)
          .sort()
          .flatMap((date) => found.days[date] ?? []);
        setUnread(null);
        setOffers(all.slice(0, OFFERED));
      })
      .catch((caught: unknown) => {
        if (!live) return;
        setUnread(describeFailure(caught).text);
        setOffers([]);
      });
    return () => {
      live = false;
    };
  }, [appointment.clinicianProfileId, appointment.appointmentTypeId, again]);

  async function take(slot: Slot) {
    setBusy(slot.startAt);
    setFailed(null);
    try {
      const moved = await api<Appointment>(`/appointments/${appointment.appointmentId}/reschedule`, {
        method: "POST",
        json: { startAt: slot.startAt },
      });
      await onMoved(moved);
    } catch (caught) {
      setBusy(null);
      if (caught instanceof ApiError && caught.status === 409) {
        // The time is gone, or the server names another reason.
        setFailed(refusalText(tv, caught, "patient") ?? t("newTime.taken"));
        setOffers((current) => current?.filter((s) => s.startAt !== slot.startAt) ?? null);
        return;
      }
      // Anything else leaves every offered time in place: the connection or the
      // server failed, not the slot. Nothing is tried again by itself.
      const why = describeFailure(caught, { write: true });
      setUnsure(why.outcomeUnknown);
      setFailed(
        why.outcomeUnknown
          ? t("newTime.checkFirst", { why: why.text })
          : why.kind === "offline" || why.kind === "server"
            ? t("newTime.still", { why: why.text })
            : why.text,
      );
    }
  }

  return (
    <div className="offer">
      {offers === null ? (
        <LoadingPane className="compact" label={t("newTime.finding")} />
      ) : offers.length ? (
        <ul className="offer-times">
          {offers.map((slot) => (
            <li key={slot.startAt}>
              <RippleButton
                className="offer-time"
                aria-label={t("newTime.label", { day: near(slot.startAt), time: clock.time(slot.startAt) })}
                disabled={busy !== null}
                aria-busy={busy === slot.startAt || undefined}
                onClick={() => take(slot)}
              >
                <span className="offer-day">{near(slot.startAt)}</span>
                <span className="offer-at">{clock.time(slot.startAt)}</span>
                <span className="offer-take">
                  {busy === slot.startAt ? <LoadingIndicator size={18} label={t("newTime.book")} /> : t("newTime.book")}
                </span>
              </RippleButton>
            </li>
          ))}
        </ul>
      ) : unread ? (
        <Notice tone="error">
          {t("newTime.unread", { why: unread })}{" "}
          <button type="button" className="link" onClick={() => setAgain((n) => n + 1)}>
            {t("newTime.again")}
          </button>
        </Notice>
      ) : (
        <p className="offer-none">{t("newTime.none")}</p>
      )}
      {failed && (
        <Notice tone="error">
          {failed}
          {unsure && (
            <>
              {" "}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setUnsure(false);
                  setFailed(null);
                  void reload();
                }}
              >
                {t("newTime.check")}
              </button>
            </>
          )}
        </Notice>
      )}
      <RippleButton className="offer-more" onClick={onMore} disabled={busy !== null}>
        <Calendar size={17} />
        {t("newTime.other")}
      </RippleButton>
    </div>
  );
}
