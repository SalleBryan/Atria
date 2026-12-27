/**
 * What somebody else changed in a doctor's hours and time off (ADR 0040), told
 * to that doctor until they say they have read it. They were emailed too, so a
 * reading that fails here shows nothing: it is news, not a state to repair.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { Clock } from "../components/icons";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { type Kind } from "./availabilityView";
import { noonOf } from "./data";
import { useLive } from "./useLive";

type Span = { start: string; end: string };

interface Change {
  changeId: string;
  what: "HOURS" | "TIME_OFF";
  at: string;
  by: string | null;
  days: { weekday: number; before: Span | null; after: Span | null }[] | null;
  kind: Kind | null;
  givenBack: boolean;
  from: string | null;
  to: string | null;
  startTime: string | null;
  endTime: string | null;
}
interface News {
  changes: Change[];
  /** What is read once this is dismissed. A change saved meanwhile is later than it. */
  upTo: string | null;
}

/** So many are spelled out; past that the page of hours says it better. */
const SPELLED = 3;

export function HoursNews({ clinicianId, link = false }: { clinicianId: string | null; link?: boolean }) {
  const { t, i18n } = useTranslation(["availability", "settings"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const path = clinicianId && `/clinicians/${encodeURIComponent(clinicianId)}/changes`;
  const { live } = useLive<News>(path);
  const [read, setRead] = useState("");
  const [failed, setFailed] = useState(false);

  // One read a moment ago may still be in the last answer.
  const news = live.status === "ready" ? live.data : null;
  if (!path || !news?.upTo || news.upTo <= read || !news.changes.length) return null;
  const { changes, upTo } = news;

  const weekdays = t("settings:weekdays", { returnObjects: true, lng }) as unknown as string[];
  const day = (date: string) => dayShort(noonOf(date), lng).replace(/\.$/, "");
  const span = (hours: Span | null) => (hours ? t("week.hours", { from: hours.start, to: hours.end }) : t("week.off"));
  const list = (items: string[]) => new Intl.ListFormat(lng === "pcm" ? "en" : lng, { type: "conjunction" }).format(items);

  function said(change: Change): string {
    if (change.what === "HOURS")
      return (change.days ?? [])
        .map((d) => t("news.day", { day: weekdays[d.weekday], now: span(d.after), was: span(d.before) }))
        .join(". ");
    const from = day(change.from as string);
    const when = change.from === change.to ? from : t("off.range", { from, to: day(change.to as string) });
    return change.startTime && change.endTime ? `${when}, ${t("off.part", { from: change.startTime, to: change.endTime })}` : when;
  }

  const last = changes[changes.length - 1] as Change;
  const names = [...new Set(changes.map((c) => c.by).filter((name): name is string => Boolean(name)))];
  const moment = `${dayShort(last.at, lng).replace(/\.$/, "")}, ${clock.time(last.at)}`;

  async function dismiss() {
    setFailed(false);
    setRead(upTo as string);
    try {
      await api(`${path}/seen`, { method: "POST", json: { upTo } });
    } catch {
      setRead("");
      setFailed(true);
    }
  }

  return (
    <section className="hours-news" aria-labelledby="hours-news">
      <Clock size={22} />
      <div className="hours-news-said">
        <h2 id="hours-news">{t("news.title")}</h2>
        <ul>
          {changes.slice(0, SPELLED).map((change) => (
            <li key={change.changeId}>
              <b>{t(change.what === "HOURS" ? "news.HOURS" : `news.${change.kind}${change.givenBack ? "_BACK" : ""}`)}</b> {said(change)}
            </li>
          ))}
          {changes.length > SPELLED && <li>{t("news.more", { count: changes.length - SPELLED })}</li>}
        </ul>
        <p>{names.length ? t("news.by", { names: list(names), when: moment }) : moment}</p>
        {failed && <Notice tone="error">{t("failed")}</Notice>}
      </div>
      <div className="hours-news-acts">
        {link && (
          <Link className="hours-news-link" to="/console/availability">
            {t("news.look")}
          </Link>
        )}
        <RippleButton className="account-change" onClick={() => void dismiss()}>
          {t("news.read")}
        </RippleButton>
      </div>
    </section>
  );
}
