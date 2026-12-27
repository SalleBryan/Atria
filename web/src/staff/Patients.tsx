/**
 * The patient register and a patient's record, for staff (FR-STF-06, FR-STF-07, FR-BKG-07).
 *
 * The register is one search: a name, a mobile number or a patient number,
 * answered as the desk types, over a card for each person. A patient not yet
 * in it is added with a name and a mobile, and booked straight away. The
 * record holds contact details, whether they can sign in and what has been
 * proven, and the visits the viewer's role may see: a unit's desk its unit's,
 * a clinician their own. What a patient writes ahead of a visit is never
 * here. Every search and record is in the audit log, with the patients it
 * showed.
 */

import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";

import { api, apiAll, ApiError } from "../api/client";
import { type CountryCode, HOME_COUNTRY, isMobile, normalisePhone } from "../auth/phone";
import { useSession } from "../auth/session";
import { BirthDateField, birthDate } from "../components/BirthDateField";
import { Checkbox, Field, Notice, RippleButton } from "../components/controls";
import { BatchRestoreDialog, DeleteAccountDialog, daysLeft, RestoreDialog } from "../components/DeleteAccountDialog";
import { EmptyState } from "../components/EmptyState";
import { Calendar, CheckMark, ChevronRight, Clock, Search, Shield, Trash, Undo, Upload, User, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { PAGE_ROWS, Pager, usePages } from "../components/Pager";
import { PhoneField } from "../components/PhoneField";
import { SelectMenu } from "../components/Pickers";
import { Tabs } from "../components/Tabs";
import { forEach, SelectionBar, useSelection } from "../components/Selection";
import { MATRIX } from "../generated/permissions";
import i18n from "../i18n";
import { useTier } from "../layout/fit";
import { type Appointment, clock, initials } from "../patient/data";
import { shownDateIn } from "../patient/EditDetails";
import { dayShort } from "../patient/homeText";
import { BatchPatientImport } from "./BatchPatientImport";
import { clinicianBooks, doctor, roleOf, useStaffData } from "./data";
import { sentence, staffState } from "./labels";
import { answered, NoticePart, type NoticeStanding, NoticeToRead, type Said, useReading } from "./DeskNotice";
import { type Family, FamilyPart, JoinAccount } from "./Family";
import { Broken, Face, Go, PeopleSearch, reasonOf, Sheet, useTouched } from "./people";
import { visitsOf, yearsOld } from "./peopleView";
import { Snackbar } from "./Snackbar";

export interface RegisterEntry {
  patientProfileId: string;
  givenName: string | null;
  familyName: string | null;
  phoneE164: string | null;
  patientNumber: string | null;
  dateOfBirth: string | null;
  /** Deleted and waiting out its 30 days (the administrator sees these). */
  deletionPurgeAt?: string | null;
}

interface PatientRecord extends RegisterEntry, Family {
  email: string | null;
  preferredLanguage: string | null;
  hasAccount: boolean;
  phoneVerified: boolean;
  emailVerified: boolean;
  source: "SELF" | "DESK";
  createdAt: string | null;
  visitScope: "own" | "clinic" | "tenant";
  appointments: Appointment[];
  /** Null until somebody has read them the privacy notice (FR-PRV-01). */
  privacyNotice?: NoticeStanding | null;
}

export const fullName = (p: Pick<RegisterEntry, "givenName" | "familyName">) =>
  [p.givenName, p.familyName].filter(Boolean).join(" ") || i18n.t("patients:unnamed");

/** +237 6 91 23 45 67, as the desk reads a Cameroonian mobile. */
export function phoneShown(phone: string | null | undefined): string {
  if (!phone) return i18n.t("patients:noPhone");
  const cm = /^\+237(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(phone);
  if (cm) return `+237 ${cm.slice(1).join(" ")}`;
  // The fictional North American numbers used in testing: +1 202 555 0147.
  const nanp = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return nanp ? `+1 ${nanp.slice(1).join(" ")}` : phone;
}

export function age(dateOfBirth: string | null | undefined): string | null {
  const years = yearsOld(dateOfBirth);
  if (years === null) return null;
  return years < 1 ? i18n.t("patients:under1") : i18n.t("patients:years", { count: years });
}

const can = (role: string, permission: keyof typeof MATRIX) => (MATRIX[permission] as Record<string, string>)[role] !== "none";

/** Whether the signed-in staff member books visits: see clinicianBooks. */
export function useBooks(): boolean {
  const { state } = useSession();
  const { state: directory } = useStaffData();
  if (state.status !== "signed-in") return false;
  const role = roleOf(state.me);
  if (!can(role, "appointment.create")) return false;
  return role !== "CLINICIAN" || (directory.status === "ready" && clinicianBooks(directory.data.types, state.me.clinicId));
}

/**
 * Searched as the desk types, a beat after they pause. With `everyone`, no
 * search lists the whole register, newest first (2026-09-28).
 */
export function useRegisterSearch(
  query: string,
  { everyone = false, fresh = 0, sort = "date_desc" }: { everyone?: boolean; fresh?: number; sort?: string } = {},
) {
  const [results, setResults] = useState<RegisterEntry[] | null>(null);
  /** More match than the API sends: typing more of the name brings the rest. */
  const [more, setMore] = useState(false);
  /** The words the results answer, which trail what is being typed. */
  const [of, setOf] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    const words = query.trim();
    const listing = everyone && words.length === 0;
    if (words.length < 2 && !listing) {
      setResults(null);
      setFailure(null);
      setBusy(false);
      return;
    }
    let live = true;
    setBusy(true);
    const sortParam = `sort=${encodeURIComponent(sort)}`;
    const later = window.setTimeout(
      () => {
        (listing
          ? apiAll<{ results: RegisterEntry[]; nextCursor?: string | null }>(`/patients?${sortParam}`, "results")
          : api<{ results: RegisterEntry[]; more?: boolean }>(`/patients?q=${encodeURIComponent(words)}&${sortParam}`)
        )
          .then((found) => {
            if (!live) return;
            setResults(found.results);
            setMore("more" in found && !!found.more);
            setOf(words);
            setFailure(null);
          })
          .catch((error: unknown) => live && setFailure(error instanceof Error ? sentence(error.message) : i18n.t("patients:broken.title")))
          .finally(() => live && setBusy(false));
      },
      listing ? 0 : 250,
    );
    return () => {
      live = false;
      window.clearTimeout(later);
    };
  }, [query, everyone, fresh, sort]);
  return { results, more, of, busy, failure };
}

const SORTS = ["date_desc", "date_asc", "name_asc", "name_desc"] as const;

const removePatient = (id: string) => api<{ purgeAt: string }>(`/admin/patients/${encodeURIComponent(id)}`, { method: "DELETE" });
const restorePatient = (id: string) => api(`/admin/patients/${encodeURIComponent(id)}/restore`, { method: "POST" });

export function Patients() {
  const { t } = useTranslation(["patients", "people"]);
  const { state } = useSession();
  const role = state.status === "signed-in" ? roleOf(state.me) : "RECEPTIONIST";
  const books = useBooks();
  const navigate = useNavigate();
  const tier = useTier();
  const phone = tier === "mobile";
  const wide = tier === "desktop";
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<(typeof SORTS)[number]>("date_desc");
  const [fresh, setFresh] = useState(0);
  const { results, more, of, busy, failure } = useRegisterSearch(query, { everyone: true, fresh, sort });
  const [show, setShow] = useState<"all" | "leaving">("all");
  const [open, setOpen] = useState<"add" | "import" | "delete" | "restore" | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  // The register as a whole, kept from the last time it was listed without a search.
  const [whole, setWhole] = useState<RegisterEntry[] | null>(null);
  useEffect(() => {
    if (results && !of) setWhole(results);
  }, [results, of]);

  const creates = can(role, "patient.create");
  // An administrator may delete patients' accounts, several at once from the
  // page shown; deleted ones wait out their 30 days and can be restored.
  const deletes = role === "TENANT_ADMIN";
  const leaving = whole?.filter((p) => p.deletionPurgeAt).length ?? 0;
  const tabs = deletes && (leaving > 0 || show === "leaving");
  const words = query.trim();
  const listed = results && show === "leaving" ? results.filter((p) => p.deletionPurgeAt) : results;
  const pages = usePages(listed ?? [], PAGE_ROWS, `${query}|${sort}|${show}`);
  const selection = useSelection(deletes ? pages.shown.map((p) => p.patientProfileId) : [], `${pages.page}|${query}|${sort}|${show}`);
  const chosen = pages.shown.filter((p) => selection.has(p.patientProfileId));
  const toDelete = chosen.filter((p) => !p.deletionPurgeAt);
  const toRestore = chosen.filter((p) => p.deletionPurgeAt);
  const isNew = whole?.length === 0 && !words;

  async function each(who: RegisterEntry[], one: (id: string) => Promise<unknown>, what: "deleted" | "restored") {
    const { done, failed } = await forEach(
      who.map((p) => p.patientProfileId),
      one,
    );
    setOpen(null);
    selection.stop();
    setFresh((n) => n + 1);
    setSaid(failed ? t(`said.${what}Some`, { done, failed }) : t(`said.${what}`, { count: done }));
  }

  const importRow = deletes && !wide && (
    <RippleButton className="unit-week people-import" onClick={() => setOpen("import")}>
      <Upload size={20} />
      <span>
        <b>{t("people:import.open")}</b>
        {t("import.lede")}
      </span>
      <ChevronRight size={18} />
    </RippleButton>
  );

  const list = (): ReactNode => {
    if (failure) return <Broken icon={Users} title={t("broken.title")} again={() => setFresh((n) => n + 1)} />;
    if (words.length === 1) return <EmptyState icon={Search} title={t("more.title")} body={t("more.body")} />;
    if (!listed) return <LoadingPane label={t("loading")} />;
    if (isNew)
      return (
        <EmptyState icon={Users} title={t("none.title")} body={t("none.body")}>
          {creates && (
            <div className="desk-empty-acts">
              <button type="button" className="account-change" onClick={() => setOpen("add")}>
                {t("add")}
              </button>
              {deletes && (
                <button type="button" className="account-change" onClick={() => setOpen("import")}>
                  {t("people:import.open")}
                </button>
              )}
            </div>
          )}
        </EmptyState>
      );
    if (!listed.length && show === "leaving")
      return (
        <EmptyState icon={Trash} title={t("leavingNone.title")} body={t("leavingNone.body")}>
          <button type="button" className="account-change" onClick={() => setShow("all")}>
            {t("leavingNone.do")}
          </button>
        </EmptyState>
      );
    if (!listed.length)
      return (
        <EmptyState icon={Search} title={t("noMatch.title", { words: of || words })} body={t("noMatch.body")}>
          <div className="desk-empty-acts">
            {creates && (
              <button type="button" className="account-change" onClick={() => setOpen("add")}>
                {t("noMatch.add")}
              </button>
            )}
            <button type="button" className="account-change" onClick={() => setQuery("")}>
              {t("people:clearSearch")}
            </button>
          </div>
        </EmptyState>
      );
    return (
      <>
        <ul className="people-cards" aria-label={t("list")}>
          {pages.shown.map((p) => (
            <li key={p.patientProfileId}>
              <PatientCard
                patient={p}
                chosen={selection.on ? selection.has(p.patientProfileId) : undefined}
                onChoose={() => selection.toggle(p.patientProfileId)}
              />
            </li>
          ))}
          {importRow && <li>{importRow}</li>}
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
    );
  };

  // Finding somebody is the page, so on a phone the field stays in sight.
  const search = <PeopleSearch value={query} onChange={setQuery} label={t("search")} busy={busy} focus={!phone && !selection.on} />;

  return (
    <div className={`desk people${deletes ? " hospital" : ""}`}>
      <PageTop
        title={t("title")}
        search={phone || isNew ? undefined : { value: query, onChange: setQuery, label: t("search"), field: search }}
        add={creates ? { text: t("add"), run: () => setOpen("add") } : undefined}
      />
      {phone && !isNew && search}
      <div className="desk-cols">
        <section className="desk-list" aria-label={t("title")}>
          {!isNew && !failure && listed && words.length !== 1 && (
            <div className="people-tools">
              {selection.on ? (
                <SelectionBar
                  selection={selection}
                  onDelete={toDelete.length && !toRestore.length ? () => setOpen("delete") : undefined}
                  onRestore={toRestore.length && !toDelete.length ? () => setOpen("restore") : undefined}
                />
              ) : (
                <>
                  {tabs && (
                    <Tabs
                      label={t("list")}
                      options={(["all", "leaving"] as const).map((id) => ({
                        id,
                        label: t(`tab.${id}`),
                        count: (id === "all" ? results : results?.filter((p) => p.deletionPurgeAt))?.length,
                      }))}
                      value={show}
                      onChange={setShow}
                    />
                  )}
                  {listed.length > 0 && (
                    <>
                      <p className="people-count" aria-live="polite">
                        {t("shown", { count: listed.length })}
                        {of && results && more && <span>{t("capped", { max: results.length })}</span>}
                      </p>
                      <SelectMenu
                        className="people-sort"
                        label={t("people:sort.label")}
                        value={sort}
                        options={SORTS.map((id) => ({ id, label: t(`people:sort.${id}`) }))}
                        onChange={(id) => setSort(id as (typeof SORTS)[number])}
                        width={210}
                      />
                      {deletes && (
                        <RippleButton className="people-pill" onClick={selection.start}>
                          {t("people:select.start")}
                        </RippleButton>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}
          {list()}
        </section>
        {wide && !isNew && whole && (
          <aside className="desk-open">
            <section className="care-next desk-next" aria-label={t("register.label")}>
              <p className="care-eyebrow">{t("register.label").toUpperCase()}</p>
              <h2>{t("register.count", { count: whole.length })}</h2>
              {leaving > 0 && <p className="care-who">{t("register.leaving", { count: leaving })}</p>}
              <p className="care-where">{t("register.note")}</p>
              {(books || deletes) && (
                <div className="care-actions">
                  {books && (
                    <Link className="care-action care-action-main" to="/console/book">
                      <Calendar size={19} />
                      <b>{t("register.book")}</b>
                    </Link>
                  )}
                  {deletes && (
                    <RippleButton className={`care-action${books ? "" : " care-action-main"}`} onClick={() => setOpen("import")}>
                      <Upload size={19} />
                      <b>{t("people:import.open")}</b>
                    </RippleButton>
                  )}
                </div>
              )}
            </section>
          </aside>
        )}
      </div>

      {open === "add" && (
        <NewPatient
          start={query}
          books={books}
          onClose={() => setOpen(null)}
          onDone={(made, book) => {
            setOpen(null);
            if (book) navigate(`/console/book?patient=${made.patientProfileId}`);
            else navigate(`/console/patients/${made.patientProfileId}`, { state: { added: true } });
          }}
        />
      )}
      {open === "delete" && (
        <DeleteAccountDialog
          title={t("deletion.titleMany", { count: toDelete.length })}
          lede={t("deletion.ledeMany")}
          points={[t("deletion.visits"), t("deletion.restore"), t("deletion.erase")]}
          confirmLabel={t("deletion.doMany", { count: toDelete.length })}
          onClose={() => setOpen(null)}
          onConfirm={() => each(toDelete, removePatient, "deleted")}
        />
      )}
      {open === "restore" && (
        <BatchRestoreDialog
          count={toRestore.length}
          noun="patients"
          onClose={() => setOpen(null)}
          onConfirm={() => each(toRestore, restorePatient, "restored")}
        />
      )}
      {open === "import" && (
        <BatchPatientImport
          onClose={() => setOpen(null)}
          onDone={(count) => {
            setOpen(null);
            setFresh((n) => n + 1);
            if (count) setSaid(t("said.imported", { count }));
          }}
        />
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

/** One person on the register: opens their record, or is chosen while several are being chosen. */
function PatientCard({ patient: p, chosen, onChoose }: { patient: RegisterEntry; chosen?: boolean; onChoose: () => void }) {
  const { t } = useTranslation(["patients", "people"]);
  const inside = (
    <>
      <Face text={initials(p.givenName, p.familyName)} chosen={chosen} />
      <span className="person-text">
        <b>{fullName(p)}</b>
        <span>{[p.patientNumber ?? t("noNumber"), age(p.dateOfBirth)].filter(Boolean).join(" · ")}</span>
        <span>{phoneShown(p.phoneE164)}</span>
        {p.deletionPurgeAt && (
          <span className="desk-standing desk-standing-cancelled">{t("people:erased", { count: daysLeft(p.deletionPurgeAt) })}</span>
        )}
      </span>
      {chosen === undefined && (
        <span className="person-go" aria-hidden="true">
          <ChevronRight size={18} />
        </span>
      )}
    </>
  );
  return chosen === undefined ? (
    <Link className="person" to={`/console/patients/${p.patientProfileId}`}>
      {inside}
    </Link>
  ) : (
    <RippleButton
      role="checkbox"
      aria-checked={chosen}
      aria-label={t("people:select.one", { name: fullName(p) })}
      className={`person${chosen ? " person-on" : ""}`}
      onClick={onChoose}
    >
      {inside}
    </RippleButton>
  );
}

/**
 * A minimal record: a name, a mobile number, the date of birth if known (FR-BKG-07).
 * Then the privacy notice, read aloud, and what they say to it (FR-PRV-01). The
 * register is asked first, so nobody is read to who turns out to be on it.
 */
export function NewPatient({
  start = "",
  books = true,
  onClose,
  onDone,
  onPick,
}: {
  start?: string;
  /** False for a clinician who books no one: the record is saved, not booked. */
  books?: boolean;
  onClose: () => void;
  onDone: (made: RegisterEntry, book: boolean) => void;
  /** Chooses a record already on file, where a patient is being chosen; elsewhere it opens. */
  onPick?: (known: RegisterEntry) => void;
}) {
  const { t } = useTranslation(["patients", "people"]);
  const guess = /\d/.test(start) ? { name: "", phone: start } : { name: start.trim(), phone: "" };
  const [given, setGiven] = useState(guess.name.split(" ")[0] ?? "");
  const [family, setFamily] = useState(guess.name.split(" ").slice(1).join(" "));
  const [phone, setPhone] = useState(guess.phone);
  const [country, setCountry] = useState<CountryCode>(HOME_COUNTRY);
  const [bornText, setBornText] = useState("");
  const born = birthDate(bornText);
  const [shared, setShared] = useState<RegisterEntry[] | null>(null);
  const [sameNumber, setSameNumber] = useState(false);
  /** Of the same name and born the same day: most likely already here under another number. */
  const [alike, setAlike] = useState<RegisterEntry[] | null>(null);
  const [another, setAnother] = useState(false);
  const [busy, setBusy] = useState<"check" | "save" | "book" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const fields = useTouched<"given" | "family" | "phone" | "born">();
  const [step, setStep] = useState<"who" | "notice">("who");
  const [language, setLanguage] = useReading();
  const [said, setSaid] = useState<Said | null>(null);
  /** Under age, as the service counts it: the notice is read to their parent or guardian. */
  const [child, setChild] = useState(false);
  const answer = useTouched<"said">();

  const wrong = {
    given: given.trim() ? null : t("new.wrongGiven"),
    family: family.trim() ? null : t("new.wrongFamily"),
    phone: isMobile(normalisePhone(phone, country)) ? null : t("new.wrongPhone"),
    born: bornText.trim() && !born ? t("new.wrongBorn") : null,
  };

  /** Asks the service: first whether they are new, then to keep them. */
  async function send(what: "check" | "save" | "book") {
    if (busy) return;
    if (Object.values(wrong).some(Boolean)) return fields.refuse(["given", "family", "phone", "born"]);
    if (what !== "check" && !said) return answer.refuse(["said"]);
    setBusy(what);
    setFailure(null);
    try {
      const made = await api<RegisterEntry & { underAge?: boolean }>("/patients", {
        method: "POST",
        json: {
          ...(what === "check" ? { checkOnly: true } : said === "AGREED" ? { privacyNotice: answered("AGREED", language) } : {}),
          givenName: given.trim(),
          familyName: family.trim(),
          phoneE164: normalisePhone(phone, country),
          ...(born ? { dateOfBirth: born } : {}),
          ...(sameNumber ? { sameNumberConfirmed: true } : {}),
          ...(another ? { samePersonConfirmed: true } : {}),
        },
      });
      if (what !== "check") return onDone(made, what === "book");
      setChild(Boolean(made.underAge));
      setStep("notice");
      setBusy(null);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        const detail = caught.detail as { rule?: string; patients?: RegisterEntry[] } | undefined;
        (detail?.rule === "SAME_PERSON" ? setAlike : setShared)(detail?.patients ?? []);
        setStep("who");
      } else setFailure(t("people:nothingSaved", { reason: reasonOf(caught, t("people:unknown")) }));
      setBusy(null);
    }
  }

  const waiting = (Boolean(shared) && !sameNumber) || (Boolean(alike) && !another);
  // Another name or date is another question to the register.
  const renamed = () => {
    setAlike(null);
    setAnother(false);
  };
  const known = (p: RegisterEntry) => {
    const inside = (
      <>
        <Face text={initials(p.givenName, p.familyName)} />
        <span className="person-text">
          <b>{fullName(p)}</b>
          <span>{[p.patientNumber ?? t("noNumber"), phoneShown(p.phoneE164)].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="person-go" aria-hidden="true">
          <ChevronRight size={18} />
        </span>
      </>
    );
    return onPick ? (
      <RippleButton key={p.patientProfileId} className="person" onClick={() => onPick(p)}>
        {inside}
      </RippleButton>
    ) : (
      <Link key={p.patientProfileId} className="person" to={`/console/patients/${p.patientProfileId}`} onClick={onClose}>
        {inside}
      </Link>
    );
  };
  if (step === "notice") {
    const no = said === "REFUSED";
    return (
      <Sheet
        key="notice"
        className="notice-sheet"
        title={t(child ? "notice.readChild" : "notice.readTo", { name: given.trim() })}
        lede={
          <span className="notice-who">
            {`${given.trim()} ${family.trim()}, `}
            <span>{phoneShown(normalisePhone(phone, country))}</span>
            <RippleButton className="notice-change" disabled={busy !== null} onClick={() => setStep("who")}>
              {t("notice.change")}
            </RippleButton>
          </span>
        }
        icon={Shield}
        held={busy !== null}
        focus=".notice-words"
        onClose={onClose}
        foot={
          no ? (
            <Go text={t("notice.closeUnsaved")} onClick={onClose} />
          ) : (
            <>
              {books && (
                <RippleButton className="people-pill" disabled={busy !== null} onClick={() => void send("save")}>
                  {t("new.saveOnly")}
                </RippleButton>
              )}
              <Go
                form="new-patient-notice"
                text={books ? t("new.saveBook") : t("new.save")}
                busyText={t("people:saving")}
                busy={busy !== null}
              />
            </>
          )
        }
      >
        <form
          id="new-patient-notice"
          ref={answer.form}
          className="people-form"
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (!no) void send(books ? "book" : "save");
          }}
        >
          <NoticeToRead
            child={child}
            language={language}
            onLanguage={setLanguage}
            options={["AGREED", "REFUSED", "LATER"]}
            said={said}
            onSaid={setSaid}
            wrong={answer.said("said", said ? null : t("notice.missing"))}
          >
            {said && said !== "AGREED" && <Notice tone="info">{t(no ? "notice.noKept" : "notice.laterKept")}</Notice>}
          </NoticeToRead>
          {failure && <Notice tone="error">{failure}</Notice>}
        </form>
      </Sheet>
    );
  }
  return (
    <Sheet
      title={t("add")}
      lede={t("new.lede")}
      icon={User}
      held={busy !== null}
      onClose={onClose}
      foot={<Go form="new-patient-form" text={t("new.next")} busyText={t("new.checking")} busy={busy !== null} disabled={waiting} />}
    >
      <form
        id="new-patient-form"
        ref={fields.form}
        className="people-form"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void send("check");
        }}
      >
        <div className="people-pair">
          <Field
            label={t("new.given")}
            placeholder=" "
            autoComplete="off"
            value={given}
            maxLength={60}
            error={fields.said("given", wrong.given)}
            onChange={(e) => {
              setGiven(e.target.value);
              renamed();
            }}
            {...fields.leaving("given")}
          />
          <Field
            label={t("new.family")}
            placeholder=" "
            autoComplete="off"
            value={family}
            maxLength={60}
            error={fields.said("family", wrong.family)}
            onChange={(e) => {
              setFamily(e.target.value);
              renamed();
            }}
            {...fields.leaving("family")}
          />
        </div>
        <div className="people-field" {...fields.leaving("phone")}>
          <PhoneField
            label={t("new.phone")}
            hint={t("new.phoneHint")}
            value={phone}
            country={country}
            onCountry={setCountry}
            error={fields.said("phone", wrong.phone)}
            onChange={(next) => {
              setPhone(next);
              setShared(null);
              setSameNumber(false);
            }}
          />
        </div>
        <div className="people-field" {...fields.leaving("born")}>
          <BirthDateField
            label={t("new.born")}
            value={bornText}
            onChange={(next) => {
              setBornText(next);
              renamed();
            }}
            error={fields.said("born", wrong.born)}
          />
        </div>
        {shared && (
          <div className="people-shared">
            <Notice tone="info">{t("new.shared", { count: Math.max(1, shared.length) })}</Notice>
            {shared.map(known)}
            <Checkbox checked={sameNumber} onChange={setSameNumber}>
              {t("new.someoneElse")}
            </Checkbox>
          </div>
        )}
        {alike && (
          <div className="people-shared">
            <Notice tone="info">{t("new.alike", { count: Math.max(1, alike.length) })}</Notice>
            {alike.map(known)}
            <Checkbox checked={another} onChange={setAnother}>
              {t("new.another")}
            </Checkbox>
          </div>
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

type Show = "coming" | "history" | "details";

export function PatientRecordPage() {
  const { t } = useTranslation(["patients", "people"]);
  const { id = "" } = useParams();
  const { state } = useSession();
  const role = state.status === "signed-in" ? roleOf(state.me) : "RECEPTIONIST";
  const manages = role === "TENANT_ADMIN";
  const books = useBooks();
  const phone = useTier() === "mobile";
  const [record, setRecord] = useState<PatientRecord | null>(null);
  const [failure, setFailure] = useState<"gone" | "broken" | null>(null);
  const [again, setAgain] = useState(0);
  const [picked, setPicked] = useState<Show | null>(null);
  const [asking, setAsking] = useState<"delete" | "restore" | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const navigate = useNavigate();
  const added = Boolean((useLocation().state as { added?: boolean } | null)?.added);
  // Registered a moment ago: said once, and not again on a reload.
  useEffect(() => {
    if (!added || !record) return;
    setSaid(t("said.added", { name: fullName(record), number: record.patientNumber }));
    navigate(".", { replace: true, state: null });
  }, [added, record, navigate, t]);

  useEffect(() => {
    let live = true;
    setRecord(null);
    setFailure(null);
    api<PatientRecord>(`/patients/${encodeURIComponent(id)}`)
      .then((found) => live && setRecord(found))
      .catch((error: unknown) => live && setFailure(error instanceof ApiError && error.status === 404 ? "gone" : "broken"));
    return () => {
      live = false;
    };
  }, [id, again]);

  const visits = visitsOf(record?.appointments ?? []);
  const first: Show = visits.coming.length || !visits.history.length ? "coming" : "history";
  const show = picked && (phone || picked !== "details") ? picked : first;

  const aside = record && (
    <section className="care-next desk-next" aria-label={fullName(record)}>
      <p className="care-eyebrow">{record.patientNumber ?? t("noNumber").toUpperCase()}</p>
      <h2>{fullName(record)}</h2>
      <p className="care-who">{[age(record.dateOfBirth), phoneShown(record.phoneE164)].filter(Boolean).join(" · ")}</p>
      {record.deletionPurgeAt && (
        <p className="care-reminder">{t(manages ? "record.erased" : "people:erased", { count: daysLeft(record.deletionPurgeAt) })}</p>
      )}
      {((books && !record.deletionPurgeAt) || (manages && record.deletionPurgeAt)) && (
        <div className="care-actions">
          {record.deletionPurgeAt ? (
            <RippleButton className="care-action care-action-main" onClick={() => setAsking("restore")}>
              <Undo size={19} />
              <b>{t("people:restoring.do")}</b>
            </RippleButton>
          ) : (
            <Link className="care-action care-action-main" to={`/console/book?patient=${record.patientProfileId}`}>
              <Calendar size={19} />
              <b>{t("record.book")}</b>
            </Link>
          )}
        </div>
      )}
    </section>
  );
  const keeps = can(role, "patient.update") && !record?.deletionPurgeAt;
  const changed = (text: string) => {
    setSaid(text);
    setAgain((n) => n + 1);
  };
  const notice = record && !record.deletionPurgeAt && record.privacyNotice !== undefined && (
    <NoticePart
      id={record.patientProfileId}
      name={record.givenName ?? fullName(record)}
      child={Boolean(record.underAge)}
      standing={record.privacyNotice}
      keeps={keeps}
      onChanged={changed}
    />
  );
  // Still to be read, or refused: said before anything else about them.
  const open = record?.privacyNotice?.answer !== "AGREED";
  const details = record && (
    <>
      {!open && notice}
      <FamilyPart patient={record} family={record} keeps={keeps} onChanged={changed} />
      <RecordFacts record={record} />
      {keeps && !record.hasAccount && <JoinAccount patient={record} onChanged={changed} />}
      <p className="people-note">
        <Shield size={18} />
        {t("record.privacy")}
      </p>
      {manages && !record.deletionPurgeAt && (
        <RippleButton className="people-pill people-pill-danger people-wide" onClick={() => setAsking("delete")}>
          <Trash size={17} />
          {t("deletion.do")}
        </RippleButton>
      )}
    </>
  );

  return (
    <div className={`desk people record${manages ? " hospital" : ""}`}>
      <PageTop back={{ to: "/console/patients", text: t("record.back") }} title={t("record.title")} />

      {failure === "gone" ? (
        <EmptyState icon={User} title={t("record.gone")} body={t("record.goneBody")}>
          <Link className="account-change" to="/console/patients">
            {t("record.toRegister")}
          </Link>
        </EmptyState>
      ) : failure ? (
        <Broken icon={User} title={t("record.broken")} again={() => setAgain((n) => n + 1)} />
      ) : !record ? (
        <LoadingPane label={t("record.loading")} />
      ) : (
        <div className="desk-cols">
          <aside className="desk-open">
            {aside}
            {open && notice}
            {!phone && details}
          </aside>
          <section className="desk-list" aria-label={t("visits.label")}>
            <div className="people-tools">
              {(phone || record.appointments.length > 0) && (
                <Tabs
                  label={t("visits.label")}
                  options={(["coming", "history", ...(phone ? (["details"] as const) : [])] as const).map((id) => ({
                    id,
                    label: t(`show.${id}`),
                    count: id === "details" ? undefined : visits[id].length,
                  }))}
                  value={show}
                  onChange={setPicked}
                />
              )}
              {show !== "details" && <p className="people-count">{t(`visits.${record.visitScope}`)}</p>}
            </div>
            {show === "details" ? (
              <div className="record-details">{details}</div>
            ) : (
              <RecordVisits key={show} record={record} show={show} visits={visits[show]} />
            )}
          </section>
        </div>
      )}

      {asking === "delete" && record && (
        <DeleteAccountDialog
          title={t("deletion.title", { name: fullName(record) })}
          lede={t("deletion.lede")}
          points={[t("deletion.visits"), t("deletion.restore"), t("deletion.erase")]}
          confirmLabel={t("deletion.do")}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            const done = await removePatient(record.patientProfileId);
            setAsking(null);
            setRecord({ ...record, deletionPurgeAt: done.purgeAt });
            setSaid(t("record.saidDeleted"));
          }}
        />
      )}
      {asking === "restore" && record && (
        <RestoreDialog
          name={t("record.account", { name: fullName(record) })}
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            await restorePatient(record.patientProfileId);
            setAsking(null);
            setRecord({ ...record, deletionPurgeAt: null });
            setSaid(t("record.saidRestored"));
          }}
        />
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}

function RecordFacts({ record }: { record: PatientRecord }) {
  const { t, i18n: language } = useTranslation("patients");
  const lng = language.resolvedLanguage ?? language.language;
  const proven = (yes: boolean) => (
    <span className={`desk-standing desk-standing-${yes ? "confirmed" : "neutral"}`}>
      {yes && <CheckMark size={12} />}
      {t(yes ? "fact.verified" : "fact.unverified")}
    </span>
  );
  const facts: [string, ReactNode][] = [
    [
      t("fact.mobile"),
      <>
        {phoneShown(record.phoneE164)}
        {record.phoneE164 && proven(record.phoneVerified)}
      </>,
    ],
    [
      t("fact.email"),
      record.email ? (
        <>
          <span className="record-email">{record.email}</span>
          {proven(record.emailVerified)}
        </>
      ) : (
        t("fact.none")
      ),
    ],
    [t("fact.born"), shownDateIn(record.dateOfBirth, lng) || t("fact.notGiven")],
    [t("fact.account"), t(record.hasAccount ? "fact.signsIn" : "fact.noAccount")],
    [t("fact.registered"), t(`fact.${record.source === "DESK" ? "DESK" : "SELF"}`)],
  ];
  return (
    <dl className="desk-facts">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RecordVisits({ record, show, visits }: { record: PatientRecord; show: "coming" | "history"; visits: Appointment[] }) {
  const { t, i18n: language } = useTranslation(["patients", "desk"]);
  const lng = language.resolvedLanguage ?? language.language;
  const { state: directory } = useStaffData();
  const clinicians = directory.status === "ready" ? directory.data.clinicians : [];
  const clinics = directory.status === "ready" ? directory.data.clinics : [];
  const pages = usePages(visits, PAGE_ROWS, `${record.patientProfileId}|${show}`);
  if (!record.appointments.length)
    return <EmptyState icon={Calendar} title={t("visits.none")} body={t(`visits.noneBody.${record.visitScope}`)} />;
  if (!visits.length)
    return show === "coming" ? (
      <EmptyState icon={Calendar} title={t("visits.noComing")} body={t("visits.noComingBody")} />
    ) : (
      <EmptyState icon={Clock} title={t("visits.noHistory")} body={t("visits.noHistoryBody")} />
    );
  return (
    <>
      <ul className="desk-cards record-visits">
        {pages.shown.map((visit) => {
          const clinician = clinicians.find((c) => c.clinicianProfileId === visit.clinicianProfileId);
          const unit = clinics.find((c) => c.clinicId === visit.clinicId)?.name;
          const channel = t(`desk:channel.${visit.channel ?? "ONLINE"}`, { defaultValue: "" });
          const name = clinician ? doctor(clinician) : unit;
          return (
            <li key={visit.appointmentId} className={`desk-card${show === "history" ? " desk-card-done" : ""}`}>
              <Link className="desk-card-open" to={`/console/visits/${visit.appointmentId}`}>
                <span className="desk-card-when">
                  <b>{dayShort(visit.startAt, lng)}</b>
                  <span>{clock.time(visit.startAt)}</span>
                </span>
                <span className="desk-card-name">{name}</span>
                <span className="desk-card-what">
                  {[clinician ? unit : null, channel].filter(Boolean).map((part) => (
                    <span key={part}>{part}</span>
                  ))}
                </span>
                <span className={`desk-standing desk-standing-${staffState(visit.state).tone}`}>
                  {t(`state.${visit.state}`, { defaultValue: staffState(visit.state).label })}
                </span>
              </Link>
            </li>
          );
        })}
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
  );
}
