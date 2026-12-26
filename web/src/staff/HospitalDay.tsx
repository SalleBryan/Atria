/**
 * One day of the whole hospital, or of one unit, for an administrator: how the
 * day stands in a line under its name, every unit (or the chosen unit's
 * doctors), and the visits.
 *
 * An administrator reads visits everywhere and changes none: booking, moving,
 * cancelling and recording arrivals belong to the units (spec/roles.py). So
 * nothing here offers them; a card opens the visit. The unit and the doctor
 * chosen are kept in the address, and carry across to the week and back.
 *
 * On a phone or a tablet the units (or doctors) and the visits are tabs, one at a time; on
 * a wide screen the units stay open and the visits have the column beside them.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import type { Me } from "../api/client";
import { RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Building, Calendar, Check, Close, Search, User, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { SelectMenu } from "../components/Pickers";
import { rank } from "../components/SearchSuggest";
import { Tabs } from "../components/Tabs";
import { useTier } from "../layout/fit";
import type { Appointment } from "../patient/data";
import { dayLong } from "../patient/homeText";
import { doctor, joinDirectory, noonOf, useStaffData } from "./data";
import { DayHead, useDay, useStanding, VisitRow } from "./dayParts";
import { groupOf, sortDay } from "./deskView";
import { type UnitDay, unitsOfDay } from "./hospitalView";
import type { Roster } from "./rosterView";
import { Doctors } from "./UnitBoard";
import { atWork, openFirst, sumOf } from "./unitView";
import { useLive } from "./useLive";

type Show = "places" | "all" | "here" | "check";
/** The unit picker's first choice; also what the address says for it. */
const EVERY = "all";

export function HospitalDay({ me }: { me: Me }) {
  const { t, i18n } = useTranslation(["hospital", "desk", "unit"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const navigate = useNavigate();
  const tier = useTier();
  const phone = tier === "mobile";
  const wide = tier === "desktop";
  const { state: directory } = useStaffData();
  const data = directory.status === "ready" ? directory.data : undefined;
  const [address] = useSearchParams();
  const asked = address.get("clinic");
  // A unit that is not there, from an old link, reads as every unit.
  const unitId = asked && asked !== EVERY && (!data || data.clinics.some((c) => c.clinicId === asked)) ? asked : null;
  const reader: Me = { ...me, clinicId: unitId };
  const { params, go, date, isToday, toDay, state, reload, visits, named } = useDay("TENANT_ADMIN", { ...me, clinicId: unitId ?? EVERY });
  const roster = useLive<Roster>(unitId && `/clinics/${encodeURIComponent(unitId)}/roster?date=${date}`);
  const standing = useStanding();

  // Opened from a link, this is the schedule from here on: "All units" and
  // "Today" clear the address, and must not lead to the overview (StaffShell).
  useEffect(() => {
    try {
      sessionStorage.setItem("atria.overview", "1");
    } catch {
      // Without storage the plain address opens the overview, as it does at sign-in.
    }
  }, []);

  const [query, setQuery] = useState("");
  const words = query.trim();
  const unit = data?.clinics.find((c) => c.clinicId === unitId);
  const chosen = params.get("clinician");
  const chosenName = chosen ? doctor(data?.clinicians.find((c) => c.clinicianProfileId === chosen)) : null;

  const theirs = visits.filter((v) => !chosen || v.clinicianProfileId === chosen);
  const day = sortDay(theirs);
  const tabs: Show[] = [
    ...(wide ? [] : (["places"] as const)),
    "all",
    ...(isToday ? (["here"] as const) : []),
    ...(isToday || day.check.length ? (["check"] as const) : []),
  ];
  const wanted = tabs.find((id) => id === params.get("show"));
  const show: Show = words ? "all" : (wanted ?? (!wide && !chosen ? "places" : "all"));

  const open = openFirst(theirs);
  const listed = words
    ? open.filter((v) => {
        const { clinician, type, clinic } = joinDirectory(data, v);
        return rank([named(v), v.reference, doctor(clinician, ""), type?.name ?? "", clinic?.name ?? ""].join(" "), words) > 0;
      })
    : show === "here"
      ? day.here
      : show === "check"
        ? day.check
        : open;
  const pages = usePages(listed, PAGE_ROWS, `${date}|${unitId}|${show}|${chosen}|${words}`);

  const pickUnit = (id: string | null) => {
    setQuery("");
    go({ clinic: id, clinician: null, show: null });
  };
  const pickDoctor = (id: string | null) => {
    setQuery("");
    // From every unit, a doctor found by name brings their own unit with them.
    const theirUnit = data?.clinicians.find((c) => c.clinicianProfileId === id)?.clinicId;
    go({ clinician: id, show: null, ...(id && !unitId && theirUnit ? { clinic: theirUnit } : {}) });
  };

  const rows = unitsOfDay(visits, data?.clinics ?? [], date);
  const doctors = roster.live.status === "ready" ? roster.live.data.clinicians : null;
  const sum = sumOf(visits, isToday);
  const booked = t(`unit:sum.${sum.kind}`, "count" in sum ? { count: sum.count } : {});
  const opened = rows.filter((r) => r.hours).length;
  const line =
    state.status !== "ready"
      ? ""
      : // On a wide screen the rest stands over the units, or over the unit's doctors.
        wide || !(unitId ? doctors?.length : rows.length)
        ? booked
        : t("unit:sum.both", {
            visits: booked,
            doctors: unitId
              ? t("unit:sum.working", { count: doctors?.length ?? 0, working: atWork(doctors ?? [], isToday).length })
              : t("day.open", { count: rows.length, open: opened }),
          });

  const places =
    doctors && !doctors.length ? (
      <EmptyState icon={User} title={t("unit:doctors.none")} body={t("day.noDoctors")}>
        <Link className="account-change" to="/console/staff?create=1">
          {t("add")}
        </Link>
      </EmptyState>
    ) : unitId ? (
      <Doctors roster={roster.live} again={roster.again} chosen={chosen} onPick={(id) => pickDoctor(id === chosen ? null : id)} />
    ) : directory.status === "loading" ? (
      <LoadingPane label={t("units.loading")} />
    ) : directory.status === "failed" ? (
      <EmptyState icon={Building} title={t("units.broken")} body={t("desk:broken.body")} />
    ) : (
      <UnitCards rows={rows} isToday={isToday} onPick={pickUnit} />
    );

  const visitList =
    listed.length > 0 ? (
      <>
        <ul className="desk-cards" aria-label={t("desk:list")}>
          {pages.shown.map((visit) => (
            <VisitRow
              key={visit.appointmentId}
              visit={visit}
              name={named(visit)}
              detail={whereAndWho(visit)}
              standing={groupOf(visit) === "check" ? { text: t("day.unrecorded"), tone: "awaiting" } : standing(visit, isToday)}
              busy={null}
              onOpen={() => navigate(`/console/visits/${visit.appointmentId}?date=${date}`)}
            />
          ))}
        </ul>
        {pages.pages > 1 && (
          <Pager
            first={pages.first}
            last={pages.last}
            total={pages.total}
            page={pages.page}
            pages={pages.pages}
            onPrevious={pages.previous}
            onNext={pages.next}
          />
        )}
      </>
    ) : words ? (
      <EmptyState icon={Search} title={t("desk:noMatch.title", { words })} body={t("day.noMatchBody")}>
        <Link className="account-change" to="/console/patients">
          {t("desk:noMatch.register")}
        </Link>
      </EmptyState>
    ) : show === "here" ? (
      <EmptyState icon={Users} title={t("desk:empty.here")} body={t("day.hereBody")} />
    ) : show === "check" ? (
      <EmptyState icon={Check} title={t("day.checkNone")} body={t("day.checkBody")} />
    ) : chosenName ? (
      <EmptyState icon={User} title={t("desk:none.clinician", { name: chosenName })} body={t("unit:empty.doctor")}>
        <button type="button" className="account-change" onClick={() => pickDoctor(null)}>
          {t("desk:none.everyone")}
        </button>
      </EmptyState>
    ) : (
      <EmptyState
        icon={Calendar}
        title={isToday ? t("desk:none.today") : t("desk:none.day", { day: dayLong(noonOf(date), lng) })}
        body={t(unitId ? "day.noneUnit" : "day.noneBody")}
      />
    );

  /** The unit when all are shown, then the doctor, and the kind of visit when there is one unit. */
  function whereAndWho(visit: Appointment) {
    const { clinician, type, clinic } = joinDirectory(data, visit);
    const who = visit.sessionId ? t("desk:place", { place: visit.position ?? "" }) : clinician && doctor(clinician);
    return unitId ? [who, type?.name] : [clinic?.name, who];
  }

  return (
    <div className="desk unit hospital hospital-day">
      <DayHead
        me={reader}
        phone={phone}
        date={date}
        onPick={toDay}
        clinician={chosen}
        query={query}
        onQuery={setQuery}
        onClinician={pickDoctor}
        reading
        line={line}
      >
        {data && data.clinics.length > 0 && (
          <SelectMenu
            className="top-when"
            label={t("day.unit")}
            value={unitId ?? EVERY}
            width={300}
            options={[{ id: EVERY, label: t("day.every") }, ...data.clinics.map((c) => ({ id: c.clinicId, label: c.name }))]}
            onChange={(id) => pickUnit(id === EVERY ? null : id)}
          />
        )}
      </DayHead>

      {data && !data.clinics.length ? (
        <EmptyState icon={Building} title={t("units.none")} body={t("day.newBody")}>
          <Link className="account-change" to="/console/settings">
            {t("week.first")}
          </Link>
        </EmptyState>
      ) : state.status === "loading" ? (
        <LoadingPane label={t("desk:loading")} />
      ) : state.status === "failed" ? (
        <EmptyState icon={Calendar} title={t("desk:broken.title")} body={t("desk:broken.body")}>
          <button type="button" className="account-change" onClick={() => reload()}>
            {t("desk:tryAgain")}
          </button>
        </EmptyState>
      ) : (
        <div className="desk-cols">
          {wide && (
            <section className="unit-main" aria-label={unit?.name ?? t("tab.units")}>
              <div className="unit-now-head">
                <h2>{t(unitId ? "unit:tab.doctors" : "tab.units")}</h2>
                {unitId
                  ? doctors &&
                    doctors.length > 0 && (
                      <p className="top-line">
                        {t("unit:people.working", { count: doctors.length, working: atWork(doctors, isToday).length })}
                      </p>
                    )
                  : rows.length > 0 && <p className="top-line">{t("day.open", { count: rows.length, open: opened })}</p>}
              </div>
              {places}
            </section>
          )}
          <section className="desk-list" aria-label={t("unit:tab.visits")}>
            {!words && tabs.length > 1 && (
              <Tabs
                label={t("desk:filters")}
                options={tabs.map((id) =>
                  id === "places"
                    ? { id, label: t(unitId ? "unit:tab.doctors" : "tab.units") }
                    : { id, label: t(`day.show.${id}`), count: day[id].length },
                )}
                value={show}
                onChange={(id) => go({ show: id })}
              />
            )}
            {chosenName && !words && show !== "places" && (
              <RippleButton className="desk-who" onClick={() => pickDoctor(null)} aria-label={t("desk:everyone", { name: chosenName })}>
                {chosenName}
                <Close size={14} />
              </RippleButton>
            )}
            {show === "places" ? places : visitList}
          </section>
        </div>
      )}
    </div>
  );
}

/** Every unit on this day, the busiest first. One opens on its own day. */
function UnitCards({ rows, isToday, onPick }: { rows: UnitDay[]; isToday: boolean; onPick: (id: string) => void }) {
  const { t } = useTranslation(["hospital", "unit"]);
  return (
    <ul className="unit-doctors" aria-label={t("tab.units")}>
      {rows.map(({ unit, hours, booked, seen, here, check, moves }) => (
        <li key={unit.clinicId}>
          <RippleButton className="open-row unit-row" onClick={() => onPick(unit.clinicId)}>
            <span className="unit-need-icon open-row-plain" aria-hidden="true">
              <Building size={20} />
            </span>
            <span className="day-row-who">
              <b>{unit.name}</b>
              <span>{hours ? t("unit:doctors.hours", { from: hours.start, to: hours.end }) : t("day.closed")}</span>
              {(hours || booked > 0) && <span>{booked ? t("units.visits", { count: booked }) : t("day.nobody")}</span>}
              {isToday && booked > 0 && <span>{t("day.seen", { count: seen })}</span>}
              {here > 0 && <strong className="said-good">{t("day.hereNow", { count: here })}</strong>}
              {moves > 0 && <strong className="said-wait">{t("day.moves", { count: moves })}</strong>}
              {check > 0 && <strong className="said-wait">{t("day.check", { count: check })}</strong>}
            </span>
            {isToday && booked > 0 && (
              <span
                className="unit-load"
                role="meter"
                aria-label={t("day.share", { name: unit.name })}
                aria-valuemin={0}
                aria-valuemax={booked}
                aria-valuenow={seen}
              >
                <span style={{ width: `${Math.round((seen / booked) * 100)}%` }} />
              </span>
            )}
          </RippleButton>
        </li>
      ))}
    </ul>
  );
}
