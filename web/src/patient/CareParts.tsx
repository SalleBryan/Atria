/** What the two ways to book share: the bar with the way back, the closing line with its button, and what to know first. */

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { useActingFor } from "../api/acting";
import { Notice } from "../components/controls";
import { Calendar, ChevronLeft, Clipboard, Clock } from "../components/icons";
import { Go } from "../components/Sheet";
import { useCareWords } from "./careWords";
import { type AppointmentType, feeText } from "./data";

export function CareBar({ title, back }: { title: string; back: string }) {
  return (
    <header className="visit-bar">
      <Link className="icon-button" to="/find-care" aria-label={back}>
        <ChevronLeft size={22} />
      </Link>
      <h1>{title}</h1>
    </header>
  );
}

/** What was chosen and the button that takes it. It stays in view under a long list of times. */
export function CareDock({
  failure,
  line,
  ask,
  sub,
  text,
  busyText,
  busy,
  form,
}: {
  failure: string | null;
  /** The choice made, or nothing yet. */
  line: string | null;
  /** What there is to choose, said until it is. */
  ask: string;
  sub?: string;
  text: string;
  busyText: string;
  busy: boolean;
  form: string;
}) {
  const { t } = useTranslation("children");
  const child = useActingFor();
  return (
    <div className="care-dock">
      {failure && <Notice tone="error">{failure}</Notice>}
      <div className="care-dock-row">
        <span className="care-dock-text" aria-live="polite">
          <span key={line}>
            {line ? <b>{line}</b> : <span>{ask}</span>}
            {line && child && <span>{t("whose.for", { name: child.givenName })}</span>}
            {line && sub && <span>{sub}</span>}
          </span>
        </span>
        <Go form={form} text={text} busyText={busyText} busy={busy} disabled={!line} />
      </div>
    </div>
  );
}

/**
 * Said before anything is booked: the fee and how it is paid, until when it
 * can be given up at no cost (FR-BKG-05), and what to bring. Whether the
 * hospital takes mobile money is known only once a visit exists, so this says
 * where it would show and never promises it (ADR 0023).
 */
export function GoodToKnow({ type }: { type: AppointmentType | undefined }) {
  const { t, length } = useCareWords();
  const fee = feeText(type);
  const points: [string, typeof Clock, string, string][] = [
    ["fee", Clipboard, fee ? t("know.fee", { amount: fee }) : t("know.feeAsk"), t("know.pay")],
  ];
  if (type?.cancellationWindowMinutes)
    points.push(["cancel", Calendar, t("know.cancel", { ahead: length(type.cancellationWindowMinutes) }), t("know.cancelBody")]);
  points.push(["bring", Clock, t("know.bring"), t("know.bringBody")]);
  return (
    <section className="visit-card" aria-labelledby="know-title">
      <h3 id="know-title">{t("know.title")}</h3>
      <CarePoints points={points.map(([key, icon, title, body]) => ({ key, icon, title, body }))} />
    </section>
  );
}

export function CarePoints({ points }: { points: { key: string; icon?: typeof Clock; title: ReactNode; body?: ReactNode }[] }) {
  return (
    <ul className="care-points">
      {points.map(({ key, icon: Icon, title, body }, i) => (
        <li key={key}>
          <span className="care-point-mark" aria-hidden="true">
            {Icon ? <Icon size={19} /> : i + 1}
          </span>
          <span>
            <b>{title}</b>
            {body && <span>{body}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
