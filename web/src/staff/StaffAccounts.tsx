/**
 * Staff accounts: everyone who can sign in to the console, for a tenant
 * administrator (FR-ACC-03, FR-ACC-04). Only an administrator reaches this;
 * the API decides that too (staff.create).
 *
 * A card for each account, from GET /admin/staff, with its role, its unit and
 * how it stands when that is anything but active. The API searches, filters
 * and pages the list (NFR-PERF-04), so the console asks for one page at a
 * time; the search guesses people, roles, units and statuses as the
 * administrator types. What is done to an account is in StaffSheets.tsx.
 *
 * The dashboard's links arrive with ?create=1, which opens the form, and
 * ?status=awaiting, which shows who has not signed in yet.
 */

import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation } from "react-router-dom";

import { api } from "../api/client";
import { useSession } from "../auth/session";
import { RippleButton } from "../components/controls";
import { BatchRestoreDialog, DeleteAccountDialog, daysLeft, RestoreDialog } from "../components/DeleteAccountDialog";
import { EmptyState } from "../components/EmptyState";
import { FilterMenu, type FilterOption } from "../components/FilterMenu";
import {
  Building,
  Check,
  ChevronRight,
  Close,
  Filter,
  Info,
  Key,
  Lock,
  Repeat,
  Search,
  Shield,
  Star,
  Stethoscope,
  Trash,
  Undo,
  Upload,
  User,
  Users,
} from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { Pager } from "../components/Pager";
import { SelectMenu } from "../components/Pickers";
import { type RowAction, RowActions } from "../components/RowActions";
import type { SuggestionGroup } from "../components/SearchSuggest";
import { forEach, SelectionBar, useSelection } from "../components/Selection";
import { useTier } from "../layout/fit";
import { initials } from "../patient/data";
import { BatchStaffImport } from "./BatchStaffImport";
import { ClinicianDetails } from "./ClinicianDetails";
import { roleOf, useStaffData } from "./data";
import { phoneShown } from "./Patients";
import { accountRefusal, Broken, Face, PeopleHead, PeopleSearch } from "./people";
import { signInsOf } from "./peopleView";
import { Snackbar } from "./Snackbar";
import {
  ChangeRole,
  CreateStaff,
  IssuePasswords,
  PriorityAllowance,
  Reinstate,
  ResetAuthenticator,
  STAFF_ROLES,
  type StaffListed,
  Suspend,
  VisitsAhead,
} from "./StaffSheets";

const STATUSES = ["awaiting", "active", "suspended", "deleted"] as const;
type Status = (typeof STATUSES)[number];
const isStatus = (id: string | null): id is Status => STATUSES.includes(id as Status);
const EMPTY_ICON: Record<Status, typeof User> = { awaiting: Check, active: User, suspended: Lock, deleted: Trash };

const SORTS = ["name_asc", "name_desc", "date_desc", "date_asc"] as const;

interface Page {
  count: number;
  total: number;
  accounts: StaffListed[];
  nextCursor: string | null;
  facets: { roles: Record<string, number>; clinics: Record<string, number>; status: Record<string, number> };
}

/**
 * Accounts a page: 50, the API's most (NFR-PERF-04), so a batch selection
 * reaches as many accounts as it can (feedback 2026-10-06).
 */
const PAGE_SIZE = 50;

/** Most accounts first, as the filter menu offers them. */
const byCount = (counts: Record<string, number>, label: (id: string) => string): FilterOption[] =>
  Object.entries(counts)
    .sort(([a, x], [b, y]) => y - x || label(a).localeCompare(label(b)))
    .map(([id, count]) => ({ id, label: label(id), count }));

/** What is being done, and to whom. */
type Doing =
  | { what: "create" | "import" | "deleteMany" | "restoreMany" }
  | {
      what: "role" | "suspend" | "reinstate" | "authenticator" | "delete" | "restore" | "priority" | "details";
      account: StaffListed;
    }
  | { what: "passwords"; accounts: StaffListed[] };

export function StaffAccounts() {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const { state } = useSession();
  const { state: directory } = useStaffData();
  const tier = useTier();
  const phone = tier === "mobile";
  const wide = tier === "desktop";
  const location = useLocation();
  // The page shown, with where it sits in the list, and whether the next one is on its way.
  const [page, setPage] = useState<(Page & { at: number; of: string }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [fresh, setFresh] = useState(0);
  const [query, setQuery] = useState("");
  const [words, setWords] = useState("");
  const [status, setStatus] = useState<Status | null>(() => {
    const asked = new URLSearchParams(location.search).get("status");
    return isStatus(asked) ? asked : null;
  });
  const [role, setRole] = useState<string | null>(null);
  const [clinic, setClinic] = useState<string | null>(null);
  const [sort, setSort] = useState<(typeof SORTS)[number]>("name_asc");
  // The cursor of each page reached so far, so Previous can go back.
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [menuOpen, setMenuOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const [doing, setDoing] = useState<Doing | null>(() =>
    new URLSearchParams(location.search).get("create") === "1" ? { what: "create" } : null,
  );
  const [said, setSaid] = useState<string | null>(null);
  const admin = state.status === "signed-in" && roleOf(state.me) === "TENANT_ADMIN";
  const mine = state.status === "signed-in" ? state.me.staffId : null;
  const selection = useSelection(
    (page?.accounts ?? []).filter((a) => a.staffId !== mine).map((a) => a.staffId),
    `${cursors.length}|${words}|${status}|${role}|${clinic}|${sort}`,
  );

  // On a phone the tabs run past the edge; the one chosen is brought into sight.
  const tabs = useRef<HTMLDivElement>(null);
  const listed = page !== null;
  useEffect(() => {
    const row = tabs.current;
    const on = row?.querySelector<HTMLElement>(".desk-tab-on");
    if (row && on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [status, listed]);

  // Search as the administrator types, a beat after they pause.
  useEffect(() => {
    const later = window.setTimeout(() => setWords(query.trim()), 220);
    return () => window.clearTimeout(later);
  }, [query]);
  // A new search, filter or sort starts again at the first page.
  useEffect(() => setCursors([null]), [words, status, role, clinic, sort]);

  useEffect(() => {
    if (!admin) return;
    let live = true;
    const ask = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (words) ask.set("q", words);
    if (status) ask.set("status", status);
    if (role) ask.set("role", role);
    if (clinic) ask.set("clinic", clinic);
    if (sort !== "name_asc") ask.set("sort", sort);
    const cursor = cursors[cursors.length - 1];
    if (cursor) ask.set("cursor", cursor);
    setLoading(true);
    api<Page>(`/admin/staff?${ask}`)
      .then((found) => {
        if (!live) return;
        setPage({ ...found, at: cursors.length - 1, of: words });
        setFailed(false);
      })
      .catch(() => live && setFailed(true))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [admin, fresh, words, status, role, clinic, sort, cursors]);

  if (state.status !== "signed-in") return null;
  if (!admin) return <Navigate to="/console" replace />;

  const clinics = directory.status === "ready" ? directory.data.clinics : [];
  const clinicName = (id: string | null) => clinics.find((c) => c.clinicId === id)?.name;
  const roleName = (id: string) => t(`role.${id}`, { defaultValue: id });
  const nameOf = (a: StaffListed) => [a.givenName, a.familyName].filter(Boolean).join(" ") || t("people:unnamed");
  const facets = page?.facets ?? { roles: {}, clinics: {}, status: {} };
  const roleOptions = byCount(facets.roles, roleName);
  const clinicOptions = byCount(facets.clinics, (id) => clinicName(id) ?? t("otherUnit"));
  const accounts = page?.accounts ?? [];
  const chosen = accounts.filter((a) => selection.has(a.staffId));
  const gone = chosen.filter((a) => a.status === "DELETION_PENDING");
  // A new temporary password is for an account that can sign in: not one
  // suspended or being deleted.
  const passwordable = chosen.filter((a) => a.status === "INVITED" || a.status === "ACTIVE");
  const signIns = signInsOf(facets.status);
  const narrowed = Boolean(words || status || role || clinic);
  /** Nobody but the administrator reading this. */
  const alone = page !== null && page.total <= 1 && !narrowed;

  const showAll = () => {
    setQuery("");
    setWords("");
    setStatus(null);
    setRole(null);
    setClinic(null);
  };
  const close = () => setDoing(null);
  const done = (message: string) => {
    setDoing(null);
    setSaid(message);
    setFresh((n) => n + 1);
  };
  const many = async (method: "DELETE" | "POST", what: "deleted" | "restored") => {
    const result = await forEach([...selection.chosen], (id) =>
      api(`/admin/staff/${encodeURIComponent(id)}${method === "POST" ? "/restore" : ""}`, { method }),
    );
    selection.stop();
    done(result.failed ? t(`said.${what}Some`, result) : t(`said.${what}`, { count: result.done }));
  };

  // What the search guesses from: the people it finds, and every filter it could mean.
  const pick = (set: (id: string) => void) => (o: FilterOption) => ({
    id: o.id,
    label: o.label,
    hint: t("shown", { count: o.count }),
    onPick: () => {
      setQuery("");
      setWords("");
      set(o.id);
    },
  });
  const statusOptions = STATUSES.filter((id) => facets.status[id]).map((id) => ({
    id,
    label: t(`status.${id}`),
    count: facets.status[id] ?? 0,
  }));
  const suggestions: SuggestionGroup[] = [
    {
      id: "people",
      label: t("suggest.people"),
      icon: User,
      items:
        page && words && page.of === query.trim()
          ? accounts.slice(0, 4).map((a) => ({
              id: a.staffId,
              label: nameOf(a),
              hint: [a.roles.map(roleName).join(", "), a.signInName].filter(Boolean).join(" · "),
              also: [a.signInName ?? ""],
              onPick: () => setQuery(nameOf(a)),
            }))
          : [],
    },
    { id: "roles", label: t("suggest.roles"), icon: Shield, items: roleOptions.map(pick(setRole)) },
    { id: "clinics", label: t("suggest.units"), icon: Building, items: clinicOptions.map(pick(setClinic)) },
    { id: "status", label: t("suggest.status"), icon: Info, items: statusOptions.map(pick((id) => isStatus(id) && setStatus(id))) },
  ];

  const importRow = !wide && (
    <RippleButton className="unit-week people-import" onClick={() => setDoing({ what: "import" })}>
      <Upload size={20} />
      <span>
        <b>{t("people:import.open")}</b>
        {t("import.lede")}
      </span>
      <ChevronRight size={18} />
    </RippleButton>
  );

  const actionsFor = (account: StaffListed): RowAction[] => {
    const off = account.status === "SUSPENDED" || account.status === "ENDED";
    const self = account.staffId === mine;
    const notNow = off ? t("why.suspended") : self ? t("why.self") : null;
    const act = (key: string, icon: RowAction["icon"], pick: () => void, unavailable: string | null = null, danger = false) => ({
      key,
      label: t(`act.${key}`),
      icon,
      pick,
      unavailable,
      danger,
    });
    return [
      act(
        "priority",
        Star,
        () => setDoing({ what: "priority", account }),
        off ? t("why.suspended") : account.roles.includes("TENANT_ADMIN") ? t("why.admin") : null,
      ),
      act("password", Key, () => setDoing({ what: "passwords", accounts: [account] }), notNow),
      ...(account.roles.includes("CLINICIAN") ? [act("details", Stethoscope, () => setDoing({ what: "details", account }))] : []),
      act("authenticator", Shield, () => setDoing({ what: "authenticator", account }), notNow),
      act("role", Repeat, () => setDoing({ what: "role", account }), notNow),
      account.status === "SUSPENDED"
        ? act("reinstate", Undo, () => setDoing({ what: "reinstate", account }))
        : act("suspend", Close, () => setDoing({ what: "suspend", account }), notNow, true),
      act("delete", Trash, () => setDoing({ what: "delete", account }), self ? t("why.self") : null, true),
    ];
  };

  const card = (account: StaffListed) => {
    const deleted = account.status === "DELETION_PENDING";
    const off = deleted || account.status === "SUSPENDED" || account.status === "ENDED";
    const name = nameOf(account);
    const picking = selection.on;
    const on = picking && selection.has(account.staffId);
    const inside = (
      <>
        <Face text={initials(account.givenName, account.familyName)} chosen={on} />
        <span className="person-text">
          <b>
            {name}
            {account.staffId === mine && <i>{t("you")}</i>}
          </b>
          <span>
            {[
              account.roles.map(roleName).join(", "),
              clinicName(account.clinicId) ?? (account.roles.includes("TENANT_ADMIN") ? t("everyUnit") : null),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span>
            {account.signInName
              ? account.signInName.startsWith("+")
                ? phoneShown(account.signInName)
                : account.signInName
              : t("noSignIn")}
          </span>
          {account.priorityAllowance && (
            <span>{t("priority", { used: account.priorityAllowance.usedThisMonth, quota: account.priorityAllowance.quotaPerMonth })}</span>
          )}
          {(off || account.mustSetPassword) && (
            <span className={`desk-standing desk-standing-${deleted ? "cancelled" : off ? "neutral" : "awaiting"}`}>
              {deleted ? t("people:erased", { count: daysLeft(account.purgeAt) }) : t(off ? "status.suspended" : "status.awaiting")}
            </span>
          )}
        </span>
      </>
    );
    if (picking)
      return (
        <RippleButton
          role="checkbox"
          aria-checked={on}
          aria-label={t("people:select.one", { name })}
          disabled={account.staffId === mine}
          className={`person${on ? " person-on" : ""}`}
          onClick={() => selection.toggle(account.staffId)}
        >
          {inside}
        </RippleButton>
      );
    return (
      <div className={`person person-still${off ? " person-off" : ""}`}>
        {inside}
        {deleted ? (
          <RippleButton className="people-pill" onClick={() => setDoing({ what: "restore", account })}>
            <Undo size={16} />
            {t("people:restore")}
          </RippleButton>
        ) : (
          <RowActions label={t("actionsFor", { name })} actions={actionsFor(account)} />
        )}
      </div>
    );
  };

  const list = (): ReactNode => {
    if (failed) return <Broken icon={Users} title={t("broken")} again={() => setFresh((n) => n + 1)} />;
    if (!page) return <LoadingPane label={t("loading")} />;
    if (alone)
      return (
        <>
          {accounts.length > 0 && (
            <ul className="people-cards people-alone">
              {accounts.map((a) => (
                <li key={a.staffId}>{card(a)}</li>
              ))}
            </ul>
          )}
          <EmptyState icon={Users} title={t("none.title")} body={t("none.body")}>
            <div className="desk-empty-acts">
              <button type="button" className="account-change" onClick={() => setDoing({ what: "create" })}>
                {t("add")}
              </button>
              <button type="button" className="account-change" onClick={() => setDoing({ what: "import" })}>
                {t("people:import.open")}
              </button>
            </div>
          </EmptyState>
        </>
      );
    if (!accounts.length && status && !words && !role && !clinic)
      return (
        <EmptyState icon={EMPTY_ICON[status]} title={t(`empty.${status}`)} body={t(`empty.${status}Body`)}>
          <button type="button" className="account-change" onClick={showAll}>
            {t("noMatch.do")}
          </button>
        </EmptyState>
      );
    if (!accounts.length)
      return (
        <EmptyState icon={Search} title={page.of ? t("noMatch.words", { words: page.of }) : t("noMatch.title")} body={t("noMatch.body")}>
          <button type="button" className="account-change" onClick={showAll}>
            {t("noMatch.do")}
          </button>
        </EmptyState>
      );
    const first = page.at * PAGE_SIZE + 1;
    return (
      <>
        <ul className={`people-cards${loading ? " people-waiting" : ""}`} aria-label={t("list")} aria-busy={loading || undefined}>
          {accounts.map((a) => (
            <li key={a.staffId}>{card(a)}</li>
          ))}
          {importRow && <li>{importRow}</li>}
        </ul>
        {page.count > PAGE_SIZE && (
          <Pager
            first={first}
            last={first + accounts.length - 1}
            total={page.count}
            page={page.at}
            pages={Math.ceil(page.count / PAGE_SIZE)}
            busy={loading}
            hasNext={Boolean(page.nextCursor)}
            onPrevious={() => setCursors((c) => c.slice(0, -1))}
            onNext={() => {
              const next = page.nextCursor;
              if (next) setCursors((c) => [...c, next]);
            }}
          />
        )}
      </>
    );
  };

  const filters = [
    role && { id: "role", label: roleName(role), clear: () => setRole(null) },
    clinic && { id: "clinic", label: clinicName(clinic) ?? t("otherUnit"), clear: () => setClinic(null) },
  ].filter((f) => f !== null && f !== "");
  const most = Math.max(1, ...Object.values(facets.roles));

  return (
    <div className="desk people hospital">
      <PeopleHead
        title={t("title")}
        phone={phone}
        add={{ text: t("add"), short: t("addShort"), run: () => setDoing({ what: "create" }) }}
        search={
          !alone && (
            <PeopleSearch
              value={query}
              onChange={setQuery}
              label={t("search")}
              groups={suggestions}
              busy={loading && page !== null}
              trailing={
                <button
                  ref={filterButton}
                  type="button"
                  className={`icon-button people-filter${menuOpen || filters.length ? " people-filter-on" : ""}`}
                  aria-label={t("filter.open")}
                  aria-haspopup="dialog"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen(true)}
                >
                  <Filter size={18} />
                </button>
              }
            />
          )
        }
      />
      <FilterMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={filterButton}
        title={t("filter.title")}
        sections={[
          { id: "role", label: t("filter.role"), options: roleOptions, value: role, onChange: setRole, allLabel: t("filter.anyRole") },
          {
            id: "clinic",
            label: t("filter.unit"),
            options: clinicOptions,
            value: clinic,
            onChange: setClinic,
            allLabel: t("filter.anyUnit"),
          },
        ]}
        results={t("filter.results", { count: page?.count ?? 0 })}
        onClear={() => {
          setRole(null);
          setClinic(null);
        }}
      />

      <div className="desk-cols">
        <section className="desk-list" aria-label={t("list")} aria-busy={!page || undefined}>
          {page && !alone && !failed && (
            <div className="people-tools">
              {selection.on ? (
                <SelectionBar
                  selection={selection}
                  onDelete={chosen.length && !gone.length ? () => setDoing({ what: "deleteMany" }) : undefined}
                  onRestore={gone.length && gone.length === chosen.length ? () => setDoing({ what: "restoreMany" }) : undefined}
                >
                  {passwordable.length > 0 && (
                    <RippleButton className="people-pill" onClick={() => setDoing({ what: "passwords", accounts: passwordable })}>
                      <Key size={16} />
                      {t("act.passwords")}
                    </RippleButton>
                  )}
                </SelectionBar>
              ) : (
                <>
                  <div className="desk-tabs" role="group" aria-label={t("filter.show")} ref={tabs}>
                    {([null, ...STATUSES] as const)
                      .filter((id) => id === null || id === status || facets.status[id])
                      .map((id) => (
                        <RippleButton
                          key={id ?? "all"}
                          className={`desk-tab${status === id ? " desk-tab-on" : ""}`}
                          aria-pressed={status === id}
                          onClick={() => setStatus(id)}
                        >
                          {id ? t(`status.${id}`) : t("filter.all")}
                          <span className="desk-count">{id ? (facets.status[id] ?? 0) : page.total}</span>
                        </RippleButton>
                      ))}
                  </div>
                  {filters.map((f) => (
                    <RippleButton
                      key={f.id}
                      className="people-pill people-chip"
                      aria-label={t("filter.remove", { name: f.label })}
                      onClick={f.clear}
                    >
                      {f.label}
                      <Close size={15} />
                    </RippleButton>
                  ))}
                  <p className={accounts.length ? "people-count" : "visually-hidden"} aria-live="polite">
                    {page.count === page.total ? t("shown", { count: page.total }) : t("of", { count: page.count, total: page.total })}
                  </p>
                  {accounts.length > 0 && (
                    <>
                      <SelectMenu
                        className="people-sort"
                        label={t("people:sort.label")}
                        value={sort}
                        width={210}
                        options={SORTS.map((id) => ({ id, label: t(`people:sort.${id}`) }))}
                        onChange={(id) => setSort(id as (typeof SORTS)[number])}
                      />
                      <RippleButton className="people-pill" onClick={selection.start}>
                        {t("people:select.start")}
                      </RippleButton>
                    </>
                  )}
                </>
              )}
            </div>
          )}
          {list()}
        </section>

        {wide && page && !alone && !failed && (
          <aside className="desk-open">
            <section className="care-next desk-next" aria-label={t("now.label")}>
              <p className="care-eyebrow">{t("now.label").toUpperCase()}</p>
              <h2>{t("now.count", { count: signIns.able })}</h2>
              <p className="care-who">{signIns.awaiting ? t("now.awaiting", { count: signIns.awaiting }) : t("now.everyone")}</p>
              {signIns.awaiting > 0 && <p className="care-where">{t("now.awaitingBody")}</p>}
              <div className="care-actions">
                {signIns.awaiting > 0 && status !== "awaiting" && (
                  <RippleButton
                    className="care-action care-action-main"
                    onClick={() => {
                      showAll();
                      setStatus("awaiting");
                    }}
                  >
                    <User size={19} />
                    <b>{t("now.see")}</b>
                  </RippleButton>
                )}
                <RippleButton className="care-action" onClick={() => setDoing({ what: "import" })}>
                  <Upload size={19} />
                  <b>{t("people:import.open")}</b>
                </RippleButton>
              </div>
            </section>
            <section className="people-panel" aria-labelledby="roles-title">
              <h2 id="roles-title">{t("roles.title")}</h2>
              <p>{t("roles.body")}</p>
              <ul className="people-bars">
                {STAFF_ROLES.filter((id) => facets.roles[id]).map((id, i) => (
                  <li key={id}>
                    <RippleButton aria-pressed={role === id} onClick={() => setRole(role === id ? null : id)}>
                      <span>{roleName(id)}</span>
                      <b>{facets.roles[id]}</b>
                      <i aria-hidden="true">
                        <span style={{ width: `${((facets.roles[id] ?? 0) / most) * 100}%`, "--i": i } as CSSProperties} />
                      </i>
                    </RippleButton>
                  </li>
                ))}
              </ul>
            </section>
          </aside>
        )}
      </div>

      {doing?.what === "create" && <CreateStaff onClose={close} onDone={(name) => done(t("said.created", { name }))} />}
      {doing?.what === "import" && (
        <BatchStaffImport onClose={close} onDone={(count) => (count ? done(t("said.imported", { count })) : close())} />
      )}
      {doing?.what === "details" && (
        <ClinicianDetails staffId={doing.account.staffId} name={nameOf(doing.account)} onClose={close} onDone={done} />
      )}
      {doing?.what === "role" && <ChangeRole account={doing.account} name={nameOf(doing.account)} onClose={close} onDone={done} />}
      {doing?.what === "suspend" && <Suspend account={doing.account} name={nameOf(doing.account)} onClose={close} onDone={done} />}
      {doing?.what === "reinstate" && <Reinstate account={doing.account} name={nameOf(doing.account)} onClose={close} onDone={done} />}
      {doing?.what === "authenticator" && (
        <ResetAuthenticator account={doing.account} name={nameOf(doing.account)} onClose={close} onDone={done} />
      )}
      {doing?.what === "priority" && (
        <PriorityAllowance account={doing.account} name={nameOf(doing.account)} onClose={close} onDone={done} />
      )}
      {doing?.what === "passwords" && (
        <IssuePasswords
          accounts={doing.accounts}
          nameOf={nameOf}
          onClose={close}
          onDone={(message) => {
            selection.stop();
            done(message);
          }}
        />
      )}
      {doing?.what === "delete" && (
        <DeleteAccountDialog
          title={t("deletion.title", { name: nameOf(doing.account) })}
          lede={t("deletion.lede")}
          points={[t("deletion.roles"), t("deletion.erase"), t("deletion.kept")]}
          before={<VisitsAhead account={doing.account} />}
          refusal={(caught) => accountRefusal(t, caught)}
          confirmLabel={t("deletion.do")}
          onClose={close}
          onConfirm={async () => {
            await api(`/admin/staff/${encodeURIComponent(doing.account.staffId)}`, { method: "DELETE" });
            done(t("said.deleted", { count: 1 }));
          }}
        />
      )}
      {doing?.what === "deleteMany" && (
        <DeleteAccountDialog
          title={t("deletion.titleMany", { count: selection.count })}
          lede={t("deletion.ledeMany")}
          points={[t("deletion.roles"), t("deletion.erase")]}
          confirmLabel={t("deletion.doMany", { count: selection.count })}
          onClose={close}
          onConfirm={() => many("DELETE", "deleted")}
        />
      )}
      {doing?.what === "restore" && (
        <RestoreDialog
          name={nameOf(doing.account)}
          onClose={close}
          onConfirm={async () => {
            await api(`/admin/staff/${encodeURIComponent(doing.account.staffId)}/restore`, { method: "POST" });
            done(t("said.restored", { count: 1 }));
          }}
        />
      )}
      {doing?.what === "restoreMany" && (
        <BatchRestoreDialog count={selection.count} noun="accounts" onClose={close} onConfirm={() => many("POST", "restored")} />
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}
