/**
 * The hospital for its administrator: how the week is going, every unit, and
 * what needs someone. A manager's page one level up (UnitBoard.tsx), built
 * from the same parts: the statement, the cards, the tabs.
 *
 * On a phone or a tablet the needs, the charts, the units and the changes are
 * four tabs, one at a time; on a wide screen the charts stay open and the other
 * three share the column beside them.
 *
 * Every panel is read on its own, so one slow source never holds the others.
 */

import { type ComponentType, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { apiAll } from "../api/client";
import { useSession } from "../auth/session";
import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import {
  Alert,
  Building,
  Calendar,
  Chart,
  Check,
  ChevronRight,
  Clock,
  Mail,
  Plus,
  Pulse,
  Shield,
  Sliders,
  User,
  Wallet,
} from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { useTier } from "../layout/fit";
import { type AppointmentType, type Clinic, type Clinician, clock, initials } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { TENANT } from "../tenant";
import { ACTION_LABEL, type AuditEntry } from "./AuditLog";
import { noonOf, roleOf, today } from "./data";
import { NeedCard } from "./dayParts";
import {
  type Capacity,
  type Delivery,
  type HospitalDirectory,
  type HospitalNeed,
  hospitalNeeds,
  type HospitalReport,
  lacksOf,
  deliveredOf,
} from "./hospitalView";
import { HospitalCharts, WavyShare } from "./HospitalCharts";
import { usePaymentsWaiting } from "./paymentsView";
import { signInsOf } from "./peopleView";
import { type Live, useLive } from "./useLive";

type Show = "needs" | "charts" | "units" | "changes";
const SHOWS: readonly Show[] = ["needs", "charts", "units", "changes"];
/** The hospital moves slower than a desk, and each reading covers every unit. */
const SLOW = { every: 5 * 60_000 };
const CHANGES_SHOWN = 8;
const CHANGES_DAYS = 30;

/** Read afresh, not from the console's own copy, so a unit added a moment ago is here. */
async function readDirectory(): Promise<HospitalDirectory> {
  const [c, p, t] = await Promise.all([
    apiAll<{ clinics: Clinic[]; nextCursor?: string | null }>("/clinics", "clinics"),
    apiAll<{ clinicians: Clinician[]; nextCursor?: string | null }>("/clinicians", "clinicians"),
    apiAll<{ appointmentTypes: AppointmentType[]; nextCursor?: string | null }>("/appointment-types", "appointmentTypes"),
  ]);
  return { clinics: c.clinics, clinicians: p.clinicians, types: t.appointmentTypes };
}
const DIRECTORY = { ...SLOW, read: readDirectory };

const dataOf = <T,>(live: Live<T>): T | null => (live.status === "ready" ? live.data : null);

export function AdminOverview() {
  const { t } = useTranslation(["hospital", "desk"]);
  const { state } = useSession();
  const me = state.status === "signed-in" ? state.me : null;
  const tier = useTier();
  const phone = tier === "mobile";
  /** Room for the units and the needs side by side. */
  const wide = tier !== "mobile" && tier !== "tablet";
  const [params, setParams] = useSearchParams();
  const day = today();
  const since = new Date(noonOf(day).getTime() - CHANGES_DAYS * 86400000).toISOString().slice(0, 10);

  const mine = me !== null && roleOf(me) === "TENANT_ADMIN";
  const directory = useLive<HospitalDirectory>(mine ? "directory" : null, DIRECTORY);
  const report = useLive<HospitalReport>(mine ? "/reports" : null, SLOW);
  const capacity = useLive<Capacity>(mine ? "/capacity" : null, SLOW);
  const delivery = useLive<Delivery>(mine ? "/messages/delivery?days=7" : null, SLOW);
  const staff = useLive<{ facets: { status: Record<string, number> } }>(mine ? "/admin/staff?limit=1" : null, SLOW);
  // Asked for by role: a busy desk would otherwise fill the page before an administrator's change is reached.
  const audit = useLive<{ entries: AuditEntry[] }>(
    mine ? `/audit?kind=WRITE&role=TENANT_ADMIN&from=${since}&to=${day}&limit=${CHANGES_SHOWN}` : null,
    SLOW,
  );

  const payments = usePaymentsWaiting(mine ? me : null);

  // Seen once this session, "/console" is the schedule again (StaffShell).
  useEffect(() => {
    try {
      sessionStorage.setItem("atria.overview", "1");
    } catch {
      // Without storage the administrator simply lands here each time.
    }
  }, []);

  if (me && !mine) return <Navigate to="/console" replace />;

  const tabs = wide ? SHOWS.filter((id) => id !== "charts") : SHOWS;
  const show = tabs.find((id) => id === params.get("show")) ?? "needs";
  const open = (next: Show) => setParams(next === "needs" ? {} : { show: next }, { replace: true });

  const places = dataOf(directory.live);
  const needs = hospitalNeeds({
    capacity: dataOf(capacity.live),
    unreached: dataOf(delivery.live)?.unreached,
    directory: places,
    awaiting: dataOf(staff.live)?.facets.status.awaiting ?? 0,
    payments,
  });
  const checks = [directory, capacity, delivery, staff];
  const unread = checks.filter((c) => c.live.status === "failed");
  const checking = checks.some((c) => c.live.status === "loading");
  const changes = dataOf(audit.live)?.entries ?? [];

  const add = (
    <Link className="desk-book" to="/console/staff?create=1" aria-label={t("add")}>
      <Plus size={18} />
      {phone ? t("addShort") : t("add")}
    </Link>
  );
  const units = <Units directory={directory.live} again={directory.again} report={dataOf(report.live)} capacity={dataOf(capacity.live)} />;

  const charts =
    places && !places.clinics.length ? (
      <EmptyState
        icon={Chart}
        title={t("charts.start")}
        body={t("charts.startBody")}
        points={[
          { icon: Chart, text: t("charts.visits.title") },
          { icon: Mail, text: t("charts.messages.title") },
          { icon: Building, text: t("charts.units.title") },
        ]}
      />
    ) : (
      <HospitalCharts
        report={report.live}
        delivery={delivery.live}
        names={new Map((places?.clinics ?? []).map((c) => [c.clinicId, c.name]))}
        onReport={report.again}
        onDelivery={delivery.again}
      />
    );

  const needList = (
    <div className="unit-needs">
      {unread.length > 0 && (
        <NeedCard icon={Alert} title={t("unread.title")} body={t("unread.body")}>
          <RippleButton className="unit-need-do" onClick={() => unread.forEach((c) => c.again())}>
            {t("desk:tryAgain")}
          </RippleButton>
        </NeedCard>
      )}
      {needs.map((need) => (
        <NeedRow
          key={
            need.id === "leave"
              ? `${need.leave.clinicianProfileId}-${need.leave.from}`
              : need.id === "left"
                ? need.left.clinicianProfileId
                : need.id
          }
          need={need}
        />
      ))}
      {!needs.length && !unread.length && checking && <LoadingPane label={t("checking")} />}
      {!needs.length && !unread.length && !checking && (
        <EmptyState icon={Check} title={t("calm.title")} body={places?.clinics.length ? t("calm.body") : t("calm.new")} />
      )}
    </div>
  );

  const changeList =
    audit.live.status === "loading" ? (
      <LoadingPane label={t("changes.loading")} />
    ) : audit.live.status === "failed" ? (
      <EmptyState icon={Shield} title={t("changes.broken")} body={t("desk:broken.body")}>
        <button type="button" className="account-change" onClick={audit.again}>
          {t("desk:tryAgain")}
        </button>
      </EmptyState>
    ) : !changes.length ? (
      <EmptyState icon={Shield} title={t("changes.none")} body={t("changes.noneBody", { count: CHANGES_DAYS })} />
    ) : (
      <div className="unit-needs">
        <Changes entries={changes} />
        <Link className="unit-week" to="/console/audit">
          <Shield size={20} />
          <span>
            <b>{t("changes.all")}</b>
            {t("changes.allBody")}
          </span>
          <ChevronRight size={18} />
        </Link>
      </div>
    );

  return (
    <div className="desk unit hospital">
      {phone ? (
        <>
          <header className="care-bar">
            <span className="care-logo" aria-hidden="true">
              <Pulse size={20} />
            </span>
            <span className="care-wordmark">ATRIA</span>
            {add}
          </header>
          <div className="desk-head">
            <h1>{TENANT.name}</h1>
          </div>
        </>
      ) : (
        <header className="desk-bar">
          <h1>{TENANT.name}</h1>
          {add}
        </header>
      )}

      <div className="desk-cols">
        <div className="unit-main">
          <Week
            report={report.live}
            again={report.again}
            delivery={dataOf(delivery.live)}
            staff={signInsOf(dataOf(staff.live)?.facets.status ?? {}).able}
            places={places}
          />
          {wide && charts}
        </div>
        <section className="desk-list" aria-label={t(`tab.${show}`)}>
          <div className="desk-tabs" role="group" aria-label={t("desk:filters")}>
            {tabs.map((id) => (
              <RippleButton
                key={id}
                className={`desk-tab${show === id ? " desk-tab-on" : ""}`}
                aria-pressed={show === id}
                onClick={() => open(id)}
              >
                {t(`tab.${id}`)}
                {id === "needs" && <span className="desk-count">{needs.length}</span>}
              </RippleButton>
            ))}
          </div>
          {show === "needs" ? needList : show === "charts" ? charts : show === "units" ? units : changeList}
        </section>
      </div>
    </div>
  );
}

/** The hospital's week in one sentence: of those who were due, how many came. */
function Week({
  report,
  again,
  delivery,
  staff,
  places,
}: {
  report: Live<HospitalReport>;
  again: () => void;
  delivery: Delivery | null;
  /** How many can sign in to the console; 0 until it is read. */
  staff: number;
  places: HospitalDirectory | null;
}) {
  const { t, i18n } = useTranslation(["hospital", "desk"]);
  const fresh = places !== null && !places.clinics.length;
  const found = dataOf(report);
  const due = found ? found.attended + found.noShow : 0;
  const messages = deliveredOf(delivery);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  // Rounded down: one message lost among a thousand is not "100%".
  const percent = (share: number) =>
    new Intl.NumberFormat(lng === "fr" ? "fr-FR" : "en-GB", { style: "percent" }).format(Math.floor(share * 100) / 100);
  const title = fresh
    ? t("week.fresh")
    : report.status === "loading"
      ? t("week.loading")
      : !found
        ? t("week.broken")
        : due
          ? t("week.came", { count: due, attended: found.attended })
          : found.booked
            ? t("week.booked", { count: found.booked })
            : t("week.none");
  return (
    <section className="care-next desk-next" aria-label={t("week.label")} aria-busy={report.status === "loading"}>
      <p className="care-eyebrow">{t("week.label").toUpperCase()}</p>
      <h2>{title}</h2>
      {found && due > 0 && !fresh && <WavyShare share={found.attended / due} label={t("charts.visits.came")} />}
      {fresh ? (
        <p className="care-who">{t("week.freshBody")}</p>
      ) : (
        <>
          {found && due > 0 && <p className="care-who">{t("week.booked", { count: found.booked })}</p>}
          {messages && <p className="care-where">{t("week.delivered", { count: messages.sent, share: percent(messages.share) })}</p>}
          {staff > 0 && <p className="care-where">{t("week.staff", { count: staff })}</p>}
        </>
      )}
      {(fresh || report.status === "failed" || (found && found.booked > 0)) && (
        <div className="care-actions">
          {fresh ? (
            <Link className="care-action care-action-main" to="/console/settings">
              <Building size={19} />
              <b>{t("week.first")}</b>
            </Link>
          ) : report.status === "failed" ? (
            <RippleButton className="care-action care-action-main" onClick={again}>
              <b>{t("desk:tryAgain")}</b>
            </RippleButton>
          ) : (
            <Link className="care-action care-action-main" to="/console/reports">
              <Chart size={19} />
              <b>{t("week.report")}</b>
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

/** Every unit, the busiest this week first. One opens on its day. */
function Units({
  directory,
  again,
  report,
  capacity,
}: {
  directory: Live<HospitalDirectory>;
  again: () => void;
  report: HospitalReport | null;
  capacity: Capacity | null;
}) {
  const { t, i18n } = useTranslation(["hospital", "desk"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  if (directory.status === "loading") return <LoadingPane label={t("units.loading")} />;
  if (directory.status === "failed")
    return (
      <EmptyState icon={Building} title={t("units.broken")} body={t("desk:broken.body")}>
        <button type="button" className="account-change" onClick={again}>
          {t("desk:tryAgain")}
        </button>
      </EmptyState>
    );
  const { clinics } = directory.data;
  if (!clinics.length) return <EmptyState icon={Building} title={t("units.none")} body={t("units.noneBody")} />;
  const rows = clinics
    .map((unit) => ({
      unit,
      figures: report?.units?.find((u) => u.clinicId === unit.clinicId),
      gap: capacity?.uncovered.find((u) => u.clinicId === unit.clinicId),
      unready: lacksOf(unit, directory.data).length > 0,
    }))
    .sort((a, b) => (b.figures?.booked ?? 0) - (a.figures?.booked ?? 0) || a.unit.name.localeCompare(b.unit.name));
  return (
    <ul className="unit-doctors" aria-label={t("tab.units")}>
      {rows.map(({ unit, figures, gap, unready }) => {
        const due = figures ? figures.attended + figures.noShow : 0;
        const [first, ...more] = gap?.dates ?? [];
        return (
          <li key={unit.clinicId}>
            <Link className="unit-doctor" to={`/console?clinic=${encodeURIComponent(unit.clinicId)}`}>
              <span className="unit-face" aria-hidden="true">
                <Building size={20} />
              </span>
              <span className="unit-doctor-name">
                <b>{unit.name}</b>
                {(unready || first) && (
                  <span className="hospital-flag">
                    {unready
                      ? t("units.unready")
                      : more.length
                        ? t("units.gaps", { count: more.length + 1 })
                        : t("units.gap", { day: dayShort(noonOf(first!), lng) })}
                  </span>
                )}
              </span>
              <span className="unit-doctor-day">
                <span>{figures ? t("units.visits", { count: figures.booked }) : t("units.unknown")}</span>
                {due > 0 && figures && <b>{t("units.came", { count: due, attended: figures.attended })}</b>}
              </span>
              {due > 0 && figures && (
                <span
                  className="unit-load"
                  role="meter"
                  aria-label={t("units.share", { name: unit.name })}
                  aria-valuemin={0}
                  aria-valuemax={due}
                  aria-valuenow={figures.attended}
                >
                  <span style={{ width: `${Math.round((figures.attended / due) * 100)}%` }} />
                </span>
              )}
            </Link>
          </li>
        );
      })}
      <li>
        <Link className="unit-week" to="/console/onboarding">
          <Sliders size={20} />
          <span>
            <b>{t("units.setup")}</b>
            {t("units.setupBody")}
          </span>
          <ChevronRight size={18} />
        </Link>
      </li>
    </ul>
  );
}

const NEED_ICON: Record<HospitalNeed["id"], ComponentType<{ size?: number }>> = {
  left: Alert,
  leave: Calendar,
  cover: Clock,
  messages: Mail,
  payments: Wallet,
  manager: Shield,
  setup: Sliders,
  accounts: User,
};

function NeedRow({ need }: { need: HospitalNeed }) {
  const { t, i18n } = useTranslation("hospital");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const day = (date: string) => dayShort(noonOf(date), lng);
  const said = ((): { title: string; body: string; to: string } => {
    switch (need.id) {
      case "left": {
        const { clinicianName, clinicianProfileId, clinicId, firstStartAt, booked } = need.left;
        const first = clock.isoDate(firstStartAt);
        return {
          title: t("left.title", { name: `Dr ${clinicianName}` }),
          body: t("left.body", { count: booked, day: day(first) }),
          to: `/console/week?date=${first}&clinic=${encodeURIComponent(clinicId)}&clinician=${encodeURIComponent(clinicianProfileId)}`,
        };
      }
      case "leave": {
        const { clinicianName, clinicianProfileId, clinicId, from, to, booked } = need.leave;
        return {
          title: t("leave.title", { name: `Dr ${clinicianName}` }),
          body:
            from === to
              ? t("leave.bodyDay", { count: booked, day: day(from) })
              : t("leave.body", { count: booked, from: day(from), to: day(to) }),
          to: `/console/week?date=${from}&clinic=${encodeURIComponent(clinicId)}&clinician=${encodeURIComponent(clinicianProfileId)}`,
        };
      }
      case "cover": {
        const [only] = need.units;
        const days = (dates: string[]) => dates.map(day).join(", ");
        return need.units.length === 1 && only
          ? {
              title: t("cover.title", { name: only.clinicName }),
              body: t("cover.body", { days: days(only.dates) }),
              to: `/console/week?date=${only.dates[0]}&clinic=${encodeURIComponent(only.clinicId)}`,
            }
          : {
              title: t("cover.titleMany", { count: need.units.length }),
              body: t("cover.bodyMany", { units: need.units.map((u) => `${u.clinicName} (${days(u.dates)})`).join("; ") }),
              to: `/console/week?date=${only?.dates[0] ?? today()}`,
            };
      }
      case "messages":
        return {
          title: t("messages.title", { count: need.count }),
          body: t("messages.body"),
          to: `/console/messages?${need.day ? `date=${need.day}&` : ""}show=FAILED`,
        };
      case "payments":
        return { title: t("payments.title", { count: need.count }), body: t("payments.body"), to: "/console/payments" };
      case "manager":
        return {
          title:
            need.units.length === 1
              ? t("manager.title", { name: need.units[0]?.clinicName })
              : t("manager.titleMany", { count: need.units.length }),
          body: `${need.units.length > 1 ? `${need.units.map((u) => u.clinicName).join(", ")}. ` : ""}${t("manager.body")}`,
          to: "/console/staff",
        };
      case "setup": {
        const [only] = need.units;
        return need.units.length === 1 && only
          ? {
              title: t("setup.title", { name: only.unit.name }),
              body: t("setup.body", { lacks: only.lacks.map((lack) => t(`lack.${lack}`)).join(", ") }),
              to: `/console/onboarding?unit=${encodeURIComponent(only.unit.clinicId)}`,
            }
          : {
              title: t("setup.titleMany", { count: need.units.length }),
              body: t("setup.bodyMany", { units: need.units.map((u) => u.unit.name).join(", ") }),
              to: `/console/onboarding?unit=${encodeURIComponent(only?.unit.clinicId ?? "")}`,
            };
      }
      case "accounts":
        return { title: t("accounts.title", { count: need.count }), body: t("accounts.body"), to: "/console/staff?status=awaiting" };
    }
  })();
  // A French month is shortened with a full stop, which a sentence may end on.
  return (
    <NeedCard icon={NEED_ICON[need.id]} title={said.title} body={said.body.replace("..", ".")}>
      <Link className="unit-need-do" to={said.to}>
        {t(`${need.id}.do`)}
      </Link>
    </NeedCard>
  );
}

/** What administrators changed lately, each on its own card. */
function Changes({ entries }: { entries: AuditEntry[] }) {
  const { t, i18n } = useTranslation("hospital");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  return (
    <ul className="hospital-changes" aria-label={t("tab.changes")}>
      {entries.map((e) => {
        const [given, family] = e.actorName.split(" ");
        return (
          <li key={e.auditEntryId}>
            <span className="unit-face" aria-hidden="true">
              {initials(given, family) || "A"}
            </span>
            <span className="unit-doctor-name">
              <b>{t(`action.${e.action.replace(".", "_")}`, { defaultValue: ACTION_LABEL[e.action] ?? e.action })}</b>
              <span>
                {e.actorName}, {dayShort(e.occurredAt, lng)}, {clock.time(e.occurredAt)}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
