/**
 * Seeing a doctor in the outpatient queue (FR-BKG-09, FR-BKG-11).
 *
 * The general line is a place in a session, not a time with a named doctor:
 * the patient chooses a day and a part of the day, the server gives the next
 * place, and the ticket shows when to arrive. It stands beside Find care's
 * list, and is a page of its own on a phone.
 */

import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import { describeFailure } from "../api/failure";
import { RippleButton } from "../components/controls";
import { FailureNotice } from "../components/FailureNotice";
import { Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { refusalText } from "../components/refusals";
import { CareBar, CareDock, CarePoints, GoodToKnow } from "./CareParts";
import { useCareWords } from "./careWords";
import { type Appointment, clock, type Loaded, useContact } from "./data";
import { nextPlaces, openUnits, type QueueUnit, type useQueueSessions } from "./queueSessions";
import { SessionPicker, useSessionChoice } from "./SessionPicker";
import { type Standing, VisitStatement } from "./VisitStatement";

function sentence(text: string): string {
  const trimmed = text.trim();
  const capitalised = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capitalised) ? capitalised : `${capitalised}.`;
}

export function JoinQueue({
  data,
  reload,
  units,
  sessions: { sessions: every, failed, refresh },
  phone,
}: {
  data: Loaded;
  reload: () => Promise<void>;
  /** The units that may run a queue. */
  units: readonly QueueUnit[];
  sessions: ReturnType<typeof useQueueSessions>;
  phone: boolean;
}) {
  const { t, part, range, upper, day: dayName } = useCareWords();
  const { t: tv } = useTranslation("visitPage");
  const contact = useContact();
  const navigate = useNavigate();
  // The unit is only a question when more than one has published sessions.
  const [params, setParams] = useSearchParams();
  const open = useMemo(() => openUnits(units, every ?? []), [units, every]);
  const soonest = useMemo(() => nextPlaces(every ?? [])?.clinicId, [every]);
  const at = (id: string | null | undefined) => open.find(({ unit: u }) => u.clinicId === id);
  const found = at(params.get("unit")) ?? at(soonest) ?? open[0] ?? units[0];
  const unit = found?.unit;
  const sessions = useMemo(() => every && every.filter((s) => s.clinicId === unit?.clinicId), [every, unit?.clinicId]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const choice = useSessionChoice(sessions);
  const { picked, days, onDay, session, next } = choice;
  const today = clock.isoDate(new Date());

  async function take(event: FormEvent) {
    event.preventDefault();
    if (!session) return;
    setBusy(true);
    setFailure(null);
    try {
      const made = await api<Appointment>(`/sessions/${encodeURIComponent(session.sessionId)}/tickets`, { method: "POST" });
      await reload();
      navigate(`/visits/${made.appointmentId}`);
    } catch (caught) {
      const lost = describeFailure(caught, { write: true });
      const why = refusalText(tv, caught, "patient") ?? sentence(lost.text);
      setFailure(
        lost.outcomeUnknown
          ? t("queue.unsure", { why: lost.text })
          : t(lost.kind === "offline" || lost.kind === "server" ? "queue.kept" : "queue.refused", { why }),
      );
      setBusy(false);
      // The places left may be why it was refused.
      refresh();
    }
  }

  const page = (children: ReactNode) => (
    <section className="visit-open care-open" aria-label={t("general.title")}>
      {phone && <CareBar title={t("general.title")} back={t("doctor.backQueue")} />}
      {children}
    </section>
  );
  const how = (
    <section className="visit-card" aria-labelledby="how-title">
      <h3 id="how-title">{t("queue.how")}</h3>
      <CarePoints
        points={[
          { key: "take", title: t("queue.how1") },
          { key: "come", title: t(contact.phone ? "queue.how2" : "queue.how2Here") },
          { key: "seen", title: t("queue.how3") },
        ]}
      />
    </section>
  );
  /** Nothing to take a place in: why, and what else there is. */
  const nothing = (standing: Standing, tag: string, title: string, body: string) =>
    page(
      <>
        <VisitStatement standing={standing} tag={tag} title={title} where={body}>
          {/* Beside the list, the specialists are already in view. */}
          {phone && data.bookable.length > 0 && (
            <div className="visit-answer">
              <Link className="visit-yes" to="/find-care">
                {t("queue.specialist")}
              </Link>
            </div>
          )}
        </VisitStatement>
        <div className="visit-cards">
          {how}
          <GoodToKnow type={found?.type} />
        </div>
      </>,
    );

  if (!unit) {
    if (data.incomplete) return page(<FailureNotice message={tv("directoryUnread")} onRetry={() => void reload()} />);
    return nothing("off", t("queue.noUnitTag"), t("queue.noUnit"), t("queue.noUnitBody"));
  }
  if (!sessions) {
    return page(failed ? <FailureNotice message={t("queue.failed")} onRetry={refresh} /> : <LoadingPane label={t("queue.loading")} />);
  }
  if (!days.length) return nothing("off", t("queue.noneTag"), t("queue.none"), t("queue.noneBody"));
  if (!next) return nothing("off", t("queue.allFullTag"), t("queue.allFull"), t("queue.allFullBody"));

  // What the top says follows the day chosen, before a part of it is.
  const shown = session ?? nextPlaces(onDay) ?? next;
  const tag = shown.sessionDate === today || picked ? "queue.next" : days.includes(today) ? "queue.todayFull" : "queue.todayOver";
  return page(
    <>
      <VisitStatement
        standing="on"
        tag={t(tag)}
        title={upper(part(shown))}
        who={unit.name}
        where={`${range(shown.startTime, shown.endTime)} · ${t("queue.left", { count: shown.remaining })}`}
        face={<Users size={48} />}
      />

      <form id="join-queue" className="visit-card care-when care-queue visit-move" onSubmit={(event) => void take(event)}>
        {open.length > 1 && (
          <div className="visit-reasons care-kinds" role="radiogroup" aria-label={t("queue.unit")}>
            {open.map(({ unit: u }) => (
              <RippleButton
                key={u.clinicId}
                role="radio"
                aria-checked={u === unit}
                className={u === unit ? "visit-reason-on" : undefined}
                onClick={() => {
                  setParams({ unit: u.clinicId }, { replace: true });
                  choice.pickDay(null);
                }}
              >
                {u.name}
              </RippleButton>
            ))}
          </div>
        )}
        <SessionPicker sessions={sessions} choice={choice} onPick={() => setFailure(null)} />
        <CareDock
          form="join-queue"
          failure={failure}
          line={session ? t("queue.yours", { place: session.issuedTickets + 1 }) : null}
          sub={session && `${upper(dayName(session.sessionDate))}, ${range(session.startTime, session.endTime)}`}
          ask={t("queue.chooseOne")}
          text={t("queue.take")}
          busyText={t("queue.taking")}
          busy={busy}
        />
      </form>

      <div className="visit-cards">
        {how}
        <GoodToKnow type={found?.type} />
      </div>
    </>,
  );
}
