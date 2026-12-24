/**
 * Setting up a unit (business lane B4): what a unit still needs before it can
 * take bookings, each step read from what is on record, with the screen that
 * does it one tap away. Nothing is stored: a step is done when the data says so
 * (lacksOf, the rule the overview uses too), so the list cannot drift from the
 * truth. The unit is in the address (?unit=).
 *
 * On a wide screen every unit stands beside the open one with how far it has
 * come; narrower ones choose it from a menu.
 */

import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { apiAll } from "../api/client";
import { useSession } from "../auth/session";
import { RippleButton, useRipples } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Building, Check, ChevronRight, Clock, Star, User, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { SelectMenu } from "../components/Pickers";
import { useTier } from "../layout/fit";
import { type AppointmentType, type Clinic, type Clinician, offeredAt } from "../patient/data";
import { roleOf } from "./data";
import { WavyShare } from "./HospitalCharts";
import { type Lack, lacksOf } from "./hospitalView";
import { useLive } from "./useLive";

interface Found {
  clinics: Clinic[];
  clinicians: Clinician[];
  types: AppointmentType[];
}

/** Read afresh here: the console's own copy is loaded once, and would miss a unit added a moment ago. */
const readUnits = async (): Promise<Found> => {
  const [c, p, t] = await Promise.all([
    apiAll<{ clinics: Clinic[]; nextCursor?: string | null }>("/clinics", "clinics"),
    apiAll<{ clinicians: Clinician[]; nextCursor?: string | null }>("/clinicians", "clinicians"),
    apiAll<{ appointmentTypes: AppointmentType[]; nextCursor?: string | null }>("/appointment-types", "appointmentTypes"),
  ]);
  return { clinics: c.clinics, clinicians: p.clinicians, types: t.appointmentTypes };
};

type StepId = Lack | "patients";
type StepState = "done" | "todo" | "checking" | "unread";
const STEPS: readonly StepId[] = ["details", "types", "fees", "doctors", "patients"];
const ICON: Record<StepId, ComponentType<{ size?: number }>> = {
  details: Building,
  types: Clock,
  fees: Star,
  doctors: User,
  patients: Users,
};

export function Onboarding() {
  const { t } = useTranslation("onboarding");
  const { state } = useSession();
  const admin = state.status === "signed-in" && roleOf(state.me) === "TENANT_ADMIN";
  const wide = useTier() === "desktop";
  const [params, setParams] = useSearchParams();
  const { live, again } = useLive<Found>(admin ? "units" : null, { read: readUnits });
  const { live: register } = useLive<{ results: unknown[] }>(admin ? "/patients" : null);

  if (state.status !== "signed-in") return null;
  if (!admin) return <Navigate to="/console" replace />;

  const patients: StepState =
    register.status === "loading" ? "checking" : register.status === "failed" ? "unread" : register.data.results.length ? "done" : "todo";

  const found = live.status === "ready" ? live.data : null;
  const units = (found?.clinics ?? [])
    .map((unit) => {
      const lacks = lacksOf(unit, found!);
      return { unit, lacks, done: STEPS.length - 1 - lacks.length + (patients === "done" ? 1 : 0) };
    })
    // Units that still need something come first: they are why this page is opened.
    .sort((a, b) => Number(b.lacks.length > 0) - Number(a.lacks.length > 0));
  const chosen = units.find((u) => u.unit.clinicId === params.get("unit")) ?? units[0];
  const choose = (id: string) => setParams({ unit: id }, { replace: true });

  return (
    <div className="desk unit hospital setup">
      <header className="setup-head">
        <h1>{t("title")}</h1>
        {chosen && !wide && (
          <SelectMenu
            className="hospital-pick"
            label={t("unit")}
            value={chosen.unit.clinicId}
            width={300}
            options={units.map((u) => ({
              id: u.unit.clinicId,
              label: u.unit.name,
              hint: t("progress", { done: u.done, all: STEPS.length }),
            }))}
            onChange={choose}
          />
        )}
      </header>
      {live.status === "loading" && <LoadingPane label={t("loading")} />}
      {live.status === "failed" && (
        <div>
          <EmptyState icon={Building} title={t("broken.title")} body={t("broken.body")}>
            <button type="button" className="account-change" onClick={again}>
              {t("broken.again")}
            </button>
          </EmptyState>
        </div>
      )}
      {found && !chosen && (
        <div>
          <EmptyState icon={Building} title={t("none.title")} body={t("none.body")}>
            <Link className="account-change" to="/console/settings?section=units&edit=new">
              {t("none.do")}
            </Link>
          </EmptyState>
        </div>
      )}
      {found && chosen && (
        <div className="setup-cols">
          <UnitSteps key={chosen.unit.clinicId} {...chosen} found={found} patients={patients} />
          {wide && (
            <aside className="setup-side" aria-labelledby="setup-units">
              <h2 id="setup-units">{t("units")}</h2>
              <ul className="setup-units">
                {units.map(({ unit, done }) => (
                  <li key={unit.clinicId}>
                    <RippleButton
                      className="setup-unit"
                      aria-pressed={unit.clinicId === chosen.unit.clinicId}
                      onClick={() => choose(unit.clinicId)}
                    >
                      <b>{unit.name}</b>
                      <span>{t("progress", { done, all: STEPS.length })}</span>
                      <span className="setup-bar" aria-hidden="true">
                        <span style={{ width: `${(done / STEPS.length) * 100}%` }} />
                      </span>
                    </RippleButton>
                  </li>
                ))}
              </ul>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}

function UnitSteps({
  unit,
  lacks,
  done,
  found,
  patients,
}: {
  unit: Clinic;
  lacks: Lack[];
  done: number;
  found: Found;
  patients: StepState;
}) {
  const { t } = useTranslation("onboarding");
  const offered = found.types.filter((type) => offeredAt(type, unit.clinicId));
  const unpriced = offered.filter((type) => type.feeAmountMinor == null);
  const doctors = found.clinicians.filter((c) => c.clinicId === unit.clinicId).length;
  const settings = (section: string, edit?: string) =>
    `/console/settings?section=${section}${edit ? `&edit=${encodeURIComponent(edit)}` : ""}`;

  const detail: Record<StepId, string> = {
    details: t("details.about"),
    types: offered.length ? t("types.offered", { count: offered.length }) : t("types.none"),
    fees: !offered.length
      ? t("fees.first")
      : unpriced.length
        ? t("fees.missing", { count: unpriced.length, all: offered.length })
        : t("fees.all"),
    doctors: doctors ? t("doctors.here", { count: doctors }) : t("doctors.none"),
    patients: t(patients === "unread" ? "patients.unread" : "patients.about"),
  };
  // Each opens on the very thing to change.
  const to: Record<StepId, string> = {
    details: settings("units", unit.clinicId),
    types: offered.length ? settings("types") : settings("types", "new"),
    fees: !offered.length ? settings("types", "new") : unpriced[0] ? settings("types", unpriced[0].appointmentTypeId) : settings("fees"),
    doctors: "/console/staff",
    patients: "/console/patients",
  };
  const stateOf = (id: StepId): StepState => (id === "patients" ? patients : lacks.includes(id) ? "todo" : "done");
  const next = STEPS.find((id) => stateOf(id) === "todo");

  return (
    <div className="setup-main">
      <section className="care-next desk-next" aria-label={unit.name}>
        <p className="care-eyebrow">{unit.name}</p>
        <h2>{next || done < STEPS.length ? t("done", { done, count: STEPS.length }) : t("ready")}</h2>
        <WavyShare share={done / STEPS.length} label={t("share")} />
        <p className="care-who">{lacks.length ? t("notYet") : t("open")}</p>
        {next && (
          <div className="care-actions">
            <Link className="care-action care-action-main" to={to[next]}>
              <b>{t(`${next}.do`)}</b>
            </Link>
          </div>
        )}
      </section>
      <ul className="setup-steps" aria-label={t("steps")}>
        {STEPS.map((id) => (
          <Step key={id} id={id} state={stateOf(id)} detail={detail[id]} to={to[id]} />
        ))}
      </ul>
    </div>
  );
}

function Step({ id, state, detail, to }: { id: StepId; state: StepState; detail: string; to: string }) {
  const { t } = useTranslation("onboarding");
  const { start, layer } = useRipples();
  const IconComponent = state === "done" ? Check : ICON[id];
  return (
    <li>
      <Link className={`setup-step setup-${state}`} to={to} onPointerDown={start}>
        {layer}
        <span className="setup-face" aria-hidden="true">
          <IconComponent size={22} />
        </span>
        <span>
          <b>{t(`${id}.title`)}</b>
          {detail}
          {state === "todo" && <em>{t(`${id}.do`)}</em>}
        </span>
        <span className="setup-state">{t(`state.${state}`)}</span>
        <ChevronRight size={20} />
      </Link>
    </li>
  );
}
