/**
 * Hospital settings, for a tenant administrator (FR-ADM-03, FR-ADM-06,
 * FR-ADM-09, FR-TEN-02 to FR-TEN-07), over one read (GET /admin/settings).
 *
 * Laid out as a phone's settings are: a list of sections, each saying what it
 * holds now, and one open at a time. On a wide screen the list stays beside
 * the open section; on a phone a section is its own page, and Back returns to
 * the list. The section is in the address (?section=), and so is the unit,
 * visit type, form or fee being changed (&edit=), so any page can link to it.
 *
 * What was changed and not yet saved is kept while moving between sections,
 * and the bar that saves it stays in view. Every change is in the audit log.
 */

import { type ComponentType, type FormEvent, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import { useSession } from "../auth/session";
import { Notice, useRipples } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import {
  Building,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Clock,
  Home,
  ListOrdered,
  Mail,
  Phone,
  Shield,
  Sliders,
  Star,
} from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { useTier } from "../layout/fit";
import { roleOf } from "./data";
import { FormsSection } from "./IntakeForms";
import { sentence } from "./labels";
import { PaymentSandbox } from "./PaymentSandbox";
import { changesOf, type Overview, type TenantSettings } from "./settingsData";
import { FeesSection, TypesSection, UnitsSection } from "./SettingsLists";
import { useWords } from "./settingsParts";
import { HospitalSection, MessagesSection, QueueSection, RolesSection, RulesSection } from "./SettingsSections";
import { Snackbar } from "./Snackbar";

type SectionId = "hospital" | "messages" | "rules" | "queue" | "units" | "types" | "forms" | "fees" | "roles" | "payment-sandbox";

const GROUPS: readonly (readonly SectionId[])[] = [
  ["hospital", "messages", "rules", "queue"],
  ["units", "types", "forms", "fees"],
  ["roles", "payment-sandbox"],
];
const ICON: Record<SectionId, ComponentType<{ size?: number }>> = {
  hospital: Home,
  messages: Mail,
  rules: Calendar,
  queue: ListOrdered,
  units: Building,
  types: Clock,
  forms: Clipboard,
  fees: Star,
  roles: Shield,
  "payment-sandbox": Phone,
};

export function Settings() {
  const { t } = useTranslation("settings");
  const { state } = useSession();
  const admin = state.status === "signed-in" && roleOf(state.me) === "TENANT_ADMIN";
  const phone = useTier() === "mobile";
  const [params] = useSearchParams();
  const [found, setFound] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  const [fresh, setFresh] = useState(0);
  /** What was changed and not yet saved, whichever section it is in. */
  const [touched, setTouched] = useState<Partial<TenantSettings>>({});
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    if (!admin) return;
    let live = true;
    setFailed(false);
    api<Overview>("/admin/settings").then(
      (data) => live && setFound(data),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [admin, fresh]);

  if (state.status !== "signed-in") return null;
  if (!admin) return <Navigate to="/console" replace />;

  const groups = GROUPS.map((ids) => ids.filter((id) => id !== "payment-sandbox" || found?.paymentSandboxEnabled));
  const asked = groups.flat().find((id) => id === params.get("section"));
  // A phone starts from the list; wider, the first section is already open.
  const open = asked ?? (phone ? undefined : "hospital");

  const draft = found && { ...found.tenant, ...touched };
  const changes = found && draft ? changesOf(draft, found.tenant) : {};
  const count = Object.keys(changes).length;
  const set = (patch: Partial<TenantSettings>) => {
    setRefused(null);
    setTouched((was) => ({ ...was, ...patch }));
  };
  const done = (message: string) => {
    setSaid(message);
    setFresh((n) => n + 1);
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!count || busy) return;
    setBusy(true);
    setRefused(null);
    try {
      await api("/admin/settings", { method: "PATCH", json: changes });
      // Shown as saved at once; the reading that follows brings the server's own copy.
      setFound((was) => was && { ...was, tenant: { ...was.tenant, ...changes } });
      setTouched({});
      done(t("saved"));
    } catch (caught) {
      setRefused(`${sentence(caught instanceof Error ? caught.message : t("notSaved"))} ${t("nothingChanged")}`);
    } finally {
      setBusy(false);
    }
  }

  const content = (id: SectionId): ReactNode => {
    if (!found || !draft) return null;
    switch (id) {
      case "hospital":
        return <HospitalSection draft={draft} pack={found.regionPack} set={set} />;
      case "messages":
        return <MessagesSection draft={draft} pack={found.regionPack} set={set} />;
      case "rules":
        return <RulesSection draft={draft} pack={found.regionPack} set={set} />;
      case "queue":
        return <QueueSection draft={draft} set={set} />;
      case "units":
        return <UnitsSection found={found} onSaved={done} />;
      case "types":
        return <TypesSection found={found} onSaved={done} />;
      case "forms":
        return <FormsSection forms={found.intakeForms ?? []} types={found.appointmentTypes} onSaved={done} />;
      case "fees":
        return <FeesSection found={found} onSaved={done} />;
      case "roles":
        return <RolesSection />;
      case "payment-sandbox":
        return null;
    }
  };

  const head = open && (
    <header className="account-open-head">
      {phone && (
        <Link className="icon-button" to="?" replace aria-label={t("back")}>
          <ChevronLeft size={22} />
        </Link>
      )}
      <h2 id="settings-open">{t(`sections.${open}`)}</h2>
    </header>
  );

  return (
    <div className="set hospital">
      {(!phone || !open) && (
        <div className="set-side">
          <header className="set-head">
            <h1>{t("title")}</h1>
            <p>{found?.tenant.name}</p>
          </header>
          {(found || !phone) && (
            <nav className="set-nav" aria-label={t("sectionsLabel")}>
              {groups
                .filter((ids) => ids.length)
                .map((ids) => (
                  <div key={ids[0]} className="account-sections">
                    {ids.map((id) => (
                      <SectionLink
                        key={id}
                        id={id}
                        current={id === open}
                        replace={!phone}
                        about={found ? <About id={id} found={found} /> : null}
                      />
                    ))}
                  </div>
                ))}
            </nav>
          )}
        </div>
      )}
      {phone && open && <h1 className="visually-hidden">{t("title")}</h1>}

      {!found && failed && (
        <div className="set-open">
          <EmptyState icon={Sliders} title={t("broken.title")} body={t("broken.body")}>
            <button type="button" className="account-change" onClick={() => setFresh((n) => n + 1)}>
              {t("broken.again")}
            </button>
          </EmptyState>
        </div>
      )}
      {!found && !failed && (
        <div className="set-open">
          <LoadingPane label={t("loading")} />
        </div>
      )}

      {found && open && open !== "payment-sandbox" && (
        <section className={`set-open set-open-${open}`} aria-labelledby="settings-open" key={open}>
          {head}
          {content(open)}
        </section>
      )}
      {/* Kept while another section is open, so a payment being tried is not lost. */}
      {found?.paymentSandboxEnabled && (
        <section className="set-open" hidden={open !== "payment-sandbox"} aria-label={t("sections.payment-sandbox")}>
          {open === "payment-sandbox" && head}
          <PaymentSandbox />
        </section>
      )}

      {count > 0 && (
        <form className="set-save" onSubmit={save} aria-label={t("unsaved", { count })}>
          {refused && <Notice tone="error">{refused}</Notice>}
          <span>{t("unsaved", { count })}</span>
          <button type="button" className="set-undo" disabled={busy} onClick={() => setTouched({})}>
            {t("undo")}
          </button>
          <button type="submit" className="set-keep" disabled={busy} aria-busy={busy || undefined}>
            {busy ? <LoadingIndicator size={20} label={t("saving")} /> : null}
            {busy ? t("saving") : t("save")}
          </button>
        </form>
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

function SectionLink({ id, current, replace, about }: { id: SectionId; current: boolean; replace: boolean; about: ReactNode }) {
  const { t } = useTranslation("settings");
  const { start, layer } = useRipples();
  const IconComponent = ICON[id];
  return (
    <Link
      className={`account-link${current ? " account-link-on" : ""}`}
      to={`?section=${id}`}
      replace={replace}
      aria-current={current ? "true" : undefined}
      onPointerDown={start}
    >
      {layer}
      <span className="account-link-icon" aria-hidden="true">
        <IconComponent size={20} />
      </span>
      <span className="account-link-text">
        <span className="account-link-title">{t(`sections.${id}`)}</span>
        <span className="account-link-sub">{about}</span>
      </span>
      <ChevronRight size={18} />
    </Link>
  );
}

/** What a section holds now, in a few words, so the list answers before it is opened. */
function About({ id, found }: { id: SectionId; found: Overview }) {
  const { t } = useTranslation("settings");
  const { hours, minutes } = useWords();
  const { tenant } = found;
  switch (id) {
    case "hospital":
      return t("about.hospital", { grid: minutes(tenant.gridUnitMinutes) });
    case "messages":
      return t("about.messages", { lead: hours(tenant.reminderLeadHours) });
    case "rules":
      return tenant.noShowStrikeThreshold ? t("about.rulesOn", { count: tenant.noShowStrikeThreshold }) : t("about.rules");
    case "queue":
      return t("about.queue");
    case "units":
      return found.clinics.length ? t("about.units", { count: found.clinics.length }) : t("about.noUnits");
    case "types": {
      const offered = found.appointmentTypes.filter((type) => type.active !== false).length;
      return offered ? t("about.types", { count: offered }) : t("about.noTypes");
    }
    case "forms":
      return found.intakeForms?.length ? t("about.forms", { count: found.intakeForms.length }) : t("about.noForms");
    case "fees":
      return found.feeBands.length ? t("about.fees", { count: found.feeBands.length }) : t("about.noFees");
    case "roles":
      return t("about.roles");
    case "payment-sandbox":
      return t("about.payment-sandbox");
  }
}
