/**
 * What an administrator does to a staff account, each in its own sheet or
 * dialog: create one (FR-ACC-03, FR-ACC-04), change its role (FR-ACC-18),
 * suspend it, give it a new first password, and set its priority places
 * (FR-STF-13). Which fields a role needs, and what each role may do, are read
 * from the specification (src/generated), never restated here.
 *
 * A temporary password is shown once, to be passed on in person, and is never
 * kept by the console.
 */

import { type ComponentType, type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { type CountryCode, HOME_COUNTRY, normalisePhone, PACK } from "../auth/phone";
import { Field, Notice, RippleButton } from "../components/controls";
import { CheckMark, Close, Download, Key, Lock, Repeat, Shield, Star, Undo, User } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { PhoneField } from "../components/PhoneField";
import { SelectMenu } from "../components/Pickers";
import { MATRIX, REQUIRED_ON_CREATE, type Role } from "../generated/permissions";
import { downloadBatchStaffPdf, downloadSingleStaffPdf, type StaffCredential } from "../utils/credentialPdf";
import { ROLE_LABEL, useStaffData } from "./data";
import { dayShort } from "../patient/homeText";
import { accountRefusal, Go, reasonOf, Secret, Sheet, useFocusInside, useTouched } from "./people";
import { type Professional, PROFESSIONAL, type ProfessionalField, ProfessionalFields, wrongProfessional } from "./ProfessionalFields";

export type StaffRole = Exclude<Role, "PATIENT">;

/** In the order the form offers them: the most common first. */
export const STAFF_ROLES: StaffRole[] = ["RECEPTIONIST", "CLINICIAN", "CLINIC_MANAGER", "TENANT_ADMIN"];

export interface StaffListed {
  staffId: string;
  givenName: string | null;
  familyName: string | null;
  signInName: string | null;
  clinicId: string | null;
  roles: StaffRole[];
  status: "INVITED" | "ACTIVE" | "SUSPENDED" | "DELETION_PENDING" | "ENDED";
  mustSetPassword: boolean | null;
  /** Deleted and waiting out its 30 days: when it becomes final. */
  purgeAt?: string | null;
  /** The only staff priority there is: explicit, monthly, and shown with its usage (FR-STF-13). */
  priorityAllowance?: { quotaPerMonth: number; usedThisMonth: number } | null;
}

type Done = (message: string) => void;
interface Acting {
  account: StaffListed;
  name: string;
  onClose: () => void;
  onDone: Done;
}

/** What the role may do, read from the permission matrix. */
function allowances(role: StaffRole): { key: string; yes: boolean }[] {
  const read = MATRIX["appointment.read"][role];
  return [
    { key: read === "own" ? "calendarOwn" : read === "tenant" ? "calendarAll" : "calendarUnit", yes: read !== "none" },
    { key: "book", yes: MATRIX["appointment.create"][role] !== "none" && MATRIX["appointment.cancel"][role] !== "none" },
    { key: "checkIn", yes: MATRIX["appointment.check_in"][role] !== "none" },
    { key: "context", yes: MATRIX["care_context.read"][role] !== "none" },
    { key: "accounts", yes: MATRIX["staff.create"][role] !== "none" },
  ];
}

/** Roles an account can move between without new details: both work at one clinic and need nothing more. */
const INTERCHANGEABLE: StaffRole[] = ["RECEPTIONIST", "CLINIC_MANAGER"];

const E164 = /^\+[1-9]\d{7,14}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** The priority places a month that can be given. */
const PLACES = [0, 1, 2, 3, 4, 5];

function RoleChoice({
  roles,
  value,
  onChange,
  label,
}: {
  roles: StaffRole[];
  value: StaffRole | null;
  onChange: (role: StaffRole) => void;
  label: string;
}) {
  const { t } = useTranslation("staffAccounts");
  return (
    <div className="people-choices" role="radiogroup" aria-label={label}>
      {roles.map((role) => (
        <RippleButton
          key={role}
          role="radio"
          aria-checked={value === role}
          aria-labelledby={`role-${role}`}
          aria-describedby={`role-${role}-about`}
          className={`people-choice${value === role ? " people-choice-on" : ""}`}
          onClick={() => onChange(role)}
        >
          <i aria-hidden="true">{value === role && <CheckMark size={13} />}</i>
          <b id={`role-${role}`}>{t(`role.${role}`)}</b>
          <span id={`role-${role}-about`}>{t(`about.${role}`)}</span>
        </RippleButton>
      ))}
    </div>
  );
}

const STEPS = ["access", "person", "work"] as const;
type Step = (typeof STEPS)[number];
type PersonField = "givenName" | "familyName" | "phone" | "email";

export function CreateStaff({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const { state: directory } = useStaffData();
  const clinics = directory.status === "ready" ? directory.data.clinics : [];
  const [step, setStep] = useState<Step>("access");
  const [role, setRole] = useState<StaffRole>("RECEPTIONIST");
  const [form, setForm] = useState({ givenName: "", familyName: "", phone: "", email: "", clinicId: "", employeeNumber: "" });
  const [work, setWork] = useState<Professional>({ specialty: "", registrationYear: "", ordreNumber: "", languages: [] });
  const [country, setCountry] = useState<CountryCode>(HOME_COUNTRY);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [created, setCreated] = useState<{ signInName: string; temporaryPassword: string } | null>(null);
  const fields = useTouched<PersonField | "clinicId" | ProfessionalField>();

  const needs = new Set(REQUIRED_ON_CREATE[role] ?? []);
  const steps = STEPS.filter((s) => s !== "work" || needs.has("clinicId"));
  const last = steps[steps.length - 1] === step;
  const at = steps.indexOf(step);
  const name = [form.givenName.trim(), form.familyName.trim()].filter(Boolean).join(" ");
  const phone = normalisePhone(form.phone, country);
  const email = form.email.trim();

  const wrong = {
    givenName: form.givenName.trim() ? null : t("wrong.givenName"),
    familyName: form.familyName.trim() ? null : t("wrong.familyName"),
    phone: E164.test(phone) ? null : t("wrong.phone", { dial: PACK.dialCode ?? "+237" }),
    email: needs.has("email") && !email ? t("wrong.emailNeeded") : email && !EMAIL.test(email) ? t("wrong.email") : null,
    clinicId: needs.has("clinicId") && !form.clinicId ? t("wrong.clinicId") : null,
  };
  const roll = wrongProfessional(work, needs.has("ordreNumber"));

  const set = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));
  const text = (field: "givenName" | "familyName" | "email") => ({
    placeholder: " ",
    autoComplete: "off",
    value: form[field],
    error: fields.said(field, wrong[field]),
    onChange: set(field),
    ...fields.leaving(field),
  });

  // Each step starts at its first field.
  const seen = useRef(step);
  useEffect(() => {
    if (seen.current === step) return;
    seen.current = step;
    const box = fields.form.current;
    box?.closest(".people-sheet-body")?.scrollTo?.({ top: 0 });
    box?.querySelector<HTMLElement>("input, [aria-checked=true], .picker-field")?.focus();
  }, [step, fields.form]);

  function next(event: FormEvent) {
    event.preventDefault();
    if (step === "person" && (wrong.givenName || wrong.familyName || wrong.phone || wrong.email))
      return fields.refuse(["givenName", "familyName", "phone", "email"]);
    if (step === "work" && (wrong.clinicId || (role === "CLINICIAN" && Object.values(roll).some(Boolean))))
      return fields.refuse(["clinicId", ...PROFESSIONAL]);
    if (last) void create();
    else setStep(steps[at + 1]!);
  }

  async function create() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      setCreated(
        await api("/admin/staff", {
          method: "POST",
          json: {
            givenName: form.givenName.trim(),
            familyName: form.familyName.trim(),
            phoneE164: phone,
            roles: [role],
            ...(email ? { email } : {}),
            ...(form.employeeNumber.trim() ? { employeeNumber: form.employeeNumber.trim() } : {}),
            ...(needs.has("clinicId") ? { clinicId: form.clinicId } : {}),
            ...(role === "CLINICIAN"
              ? {
                  specialty: work.specialty.trim(),
                  registrationYear: Number(work.registrationYear),
                  ordreNumber: work.ordreNumber.trim(),
                  languages: work.languages,
                }
              : {}),
          },
        }),
      );
      navigator.vibrate?.(12);
    } catch (caught) {
      setFailure(t("create.failed", { reason: reasonOf(caught, t("people:unknown")) }));
    } finally {
      setBusy(false);
    }
  }

  if (created)
    return (
      <Sheet
        key="created"
        title={t("created.title", { name })}
        lede={t("created.lede")}
        icon={User}
        done
        held
        onClose={onClose}
        foot={
          <>
            <Pdf
              people={[
                {
                  name,
                  role: ROLE_LABEL[role] ?? role,
                  unit: clinics.find((c) => c.clinicId === form.clinicId)?.name ?? "All units",
                  signInName: created.signInName,
                  temporaryPassword: created.temporaryPassword,
                  email: email || null,
                  phone,
                },
              ]}
            />
            <Go text={t("people:done")} onClick={() => onDone(name)} />
          </>
        }
      >
        <Secret label={t("people:secret.signIn")} value={created.signInName} />
        <Secret label={t("people:secret.password")} value={created.temporaryPassword} mono />
        <Notice>{t("created.note")}</Notice>
      </Sheet>
    );

  return (
    <Sheet
      title={t("create.title")}
      lede={t("create.logged")}
      icon={User}
      held={busy}
      onClose={onClose}
      top={
        <div className="people-steps">
          <p aria-live="polite">
            {t("create.step", { step: at + 1, steps: steps.length })}
            <b>{t(`create.${step}`)}</b>
          </p>
          <span aria-hidden="true">
            {steps.map((s, i) => (
              <i key={s} className={i <= at ? "on" : undefined} />
            ))}
          </span>
        </div>
      }
      foot={
        <>
          <RippleButton className="people-pill" disabled={busy} onClick={() => (at ? setStep(steps[at - 1]!) : onClose())}>
            {t(at ? "people:back" : "people:cancel")}
          </RippleButton>
          <Go
            form="create-staff-form"
            text={t(last ? "create.do" : "people:next")}
            busyText={t("create.busy")}
            busy={busy}
            disabled={step === "work" && directory.status === "ready" && !clinics.length}
          />
        </>
      }
    >
      <form id="create-staff-form" ref={fields.form} className="people-form" key={step} onSubmit={next} noValidate>
        {step === "access" && (
          <>
            <RoleChoice roles={STAFF_ROLES} value={role} onChange={setRole} label={t("create.level")} />
            <h3 id="role-can">{t("create.can")}</h3>
            <ul className="people-can" aria-labelledby="role-can">
              {allowances(role).map(({ key, yes }) => (
                <li key={key} className={yes ? "yes" : undefined}>
                  <span aria-hidden="true">{yes ? <CheckMark size={13} /> : <Close size={13} />}</span>
                  {t(`allow.${key}`)}
                  <span className="visually-hidden">: {t(yes ? "create.yes" : "create.no")}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {step === "person" && (
          <>
            <div className="people-pair">
              <Field label={t("create.given")} maxLength={60} {...text("givenName")} />
              <Field label={t("create.family")} maxLength={60} {...text("familyName")} />
            </div>
            <div className="people-field" {...fields.leaving("phone")}>
              <PhoneField
                label={t("create.phone")}
                value={form.phone}
                onChange={(value) => setForm((current) => ({ ...current, phone: value }))}
                country={country}
                onCountry={setCountry}
                error={fields.said("phone", wrong.phone)}
              />
            </div>
            <Field
              label={t(needs.has("email") ? "create.email" : "create.emailOptional")}
              type="email"
              hint={t("create.emailHint")}
              {...text("email")}
            />
            <Field
              label={t("create.employee")}
              placeholder=" "
              autoComplete="off"
              value={form.employeeNumber}
              onChange={set("employeeNumber")}
            />
          </>
        )}
        {step === "work" &&
          (directory.status === "ready" && !clinics.length ? (
            <div className="people-shared">
              <Notice>{t("create.noUnits")}</Notice>
              <Link className="people-pill" to="/console/settings">
                {t("create.toSettings")}
              </Link>
            </div>
          ) : (
            <>
              <div className={`field${form.clinicId ? " field-filled" : ""}`}>
                <span className="field-label">{t("create.unit")}</span>
                <SelectMenu
                  label={t("create.unit")}
                  placeholder={t("create.chooseUnit")}
                  value={form.clinicId || null}
                  width={320}
                  searchable={clinics.length > 8}
                  className={`people-select${fields.said("clinicId", wrong.clinicId) ? " select-invalid" : ""}`}
                  options={clinics.map((clinic) => ({ id: clinic.clinicId, label: clinic.name }))}
                  onChange={(id) => setForm((current) => ({ ...current, clinicId: id }))}
                />
                {fields.said("clinicId", wrong.clinicId) && <p className="field-error">{wrong.clinicId}</p>}
              </div>
              {role === "CLINICIAN" && (
                <ProfessionalFields value={work} onChange={setWork} ordreNeeded={needs.has("ordreNumber")} fields={fields} />
              )}
            </>
          ))}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

function Pdf({ people }: { people: StaffCredential[] }) {
  const { t } = useTranslation("people");
  return (
    <RippleButton
      className="people-pill"
      onClick={() => (people.length === 1 ? downloadSingleStaffPdf(people[0]!) : downloadBatchStaffPdf(people))}
    >
      <Download size={17} />
      {t("secret.pdf")}
    </RippleButton>
  );
}

/**
 * A fresh temporary password for one account or a selection: for a first one
 * that expired before it was used (the pool then refuses it for good), or a
 * colleague who forgot theirs (2026-10-06). Each is shown once, here, with the
 * same credentials sheet as a new account.
 */
export function IssuePasswords({
  accounts,
  nameOf,
  onClose,
  onDone,
}: {
  accounts: StaffListed[];
  nameOf: (account: StaffListed) => string;
  onClose: () => void;
  onDone: Done;
}) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const { state: directory } = useStaffData();
  const clinics = directory.status === "ready" ? directory.data.clinics : [];
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [issued, setIssued] = useState<StaffCredential[] | null>(null);
  const [missed, setMissed] = useState(0);
  const one = accounts.length === 1 ? accounts[0] : undefined;
  const title = one ? t("issue.title", { name: nameOf(one) }) : t("issue.titleMany", { count: accounts.length });

  async function issue() {
    setBusy(true);
    setFailure(null);
    const made: StaffCredential[] = [];
    let reason: string | null = null;
    for (const account of accounts) {
      try {
        const got = await api<{ signInName: string; temporaryPassword: string; email: string | null; phoneE164: string | null }>(
          `/admin/staff/${account.staffId}/temporary-password`,
          { method: "POST" },
        );
        made.push({
          name: nameOf(account),
          role: account.roles.map((r) => ROLE_LABEL[r] ?? r).join(", "),
          unit: clinics.find((c) => c.clinicId === account.clinicId)?.name ?? "All units",
          signInName: got.signInName,
          temporaryPassword: got.temporaryPassword,
          email: got.email,
          phone: got.phoneE164,
        });
      } catch (caught) {
        reason ??= reasonOf(caught, t("people:unknown"));
      }
    }
    setBusy(false);
    if (made.length) {
      setMissed(accounts.length - made.length);
      setIssued(made);
    } else setFailure(one ? t("people:nothingChanged", { reason }) : t("issue.none", { reason }));
  }

  if (issued)
    return (
      <Sheet
        key="issued"
        title={title}
        lede={t("issue.shown")}
        icon={Key}
        done
        held
        onClose={onClose}
        foot={
          <>
            <Pdf people={issued} />
            <Go
              text={t("people:done")}
              onClick={() =>
                onDone(issued.length === 1 ? t("said.password", { name: issued[0]!.name }) : t("said.passwords", { count: issued.length }))
              }
            />
          </>
        }
      >
        {missed > 0 && <Notice tone="error">{t("issue.missed", { count: missed })}</Notice>}
        {issued.map((c) => (
          <section key={c.signInName} className="people-person">
            {!one && <h3>{c.name}</h3>}
            <Secret label={t("people:secret.signIn")} value={c.signInName} />
            <Secret label={t("people:secret.password")} value={c.temporaryPassword} mono />
          </section>
        ))}
        <Notice>{t("created.note")}</Notice>
      </Sheet>
    );

  return (
    <SmallDialog icon={Key} title={title} lede={t("issue.lede")} busy={busy} failure={failure} onClose={onClose}>
      <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
        {t("people:cancel")}
      </button>
      <DialogGo text={t(one ? "issue.do" : "issue.doMany")} busyText={t("issue.busy")} busy={busy} onClick={() => void issue()} />
    </SmallDialog>
  );
}

/** One question over the page, with its answers side by side. */
function SmallDialog({
  icon: IconComponent,
  title,
  lede,
  busy,
  failure,
  onClose,
  body,
  children,
}: {
  icon: ComponentType<{ size?: number }>;
  title: string;
  lede: string;
  busy: boolean;
  failure: string | null;
  onClose: () => void;
  body?: ReactNode;
  /** The answers. */
  children: ReactNode;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  const box = useRef<HTMLDivElement>(null);
  useFocusInside(box, ".keep");
  useEffect(() => {
    if (busy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector(".menu-layer")) close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy]);
  return createPortal(
    <div className="scrim" onClick={() => !busy && onClose()}>
      <div
        ref={box}
        className="dialog staff-dialog people-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <span className="dialog-icon dialog-icon-blue accounts-dialog-icon" aria-hidden="true">
          <IconComponent size={22} />
        </span>
        <h2 id="staff-dialog-title">{title}</h2>
        <p className="dialog-lede">{lede}</p>
        {body}
        {failure && <Notice tone="error">{failure}</Notice>}
        <div className="dialog-actions">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

function DialogGo({
  text,
  busyText,
  busy,
  disabled = false,
  danger = false,
  onClick,
}: {
  text: string;
  busyText: string;
  busy: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <RippleButton
      className={danger ? "danger-button" : "staff-primary"}
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      onClick={onClick}
    >
      {busy ? <LoadingIndicator size={20} label={busyText} /> : null}
      {busy ? busyText : text}
    </RippleButton>
  );
}

/** Sends one change and says what came of it: on success the caller's words, else why nothing changed. */
function useSend(onDone: Done) {
  const { t } = useTranslation("people");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** `said` may read the reply, for a change that can be done only in part. */
  const send = async <T,>(path: string, init: { method: string; json?: unknown }, said: string | ((reply: T) => string)) => {
    setBusy(true);
    setFailure(null);
    try {
      const reply = await api<T>(path, init);
      onDone(typeof said === "string" ? said : said(reply));
    } catch (caught) {
      setFailure(t("nothingChanged", { reason: accountRefusal(t, caught) ?? reasonOf(caught, t("unknown")) }));
      setBusy(false);
    }
  };
  return { busy, failure, send };
}

/**
 * FR-ACC-18: a role change applies at the account's next sign-in, because
 * roles travel in the token, and it is recorded. Only a move between front
 * desk and clinic manager is offered here: a clinician needs their roll
 * details and an administrator an email and no clinic, so either is a new
 * account rather than a changed one.
 */
export function ChangeRole({ account, name, onClose, onDone }: Acting) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const current = account.roles[0];
  const movable = account.roles.length === 1 && current !== undefined && INTERCHANGEABLE.includes(current);
  const [role, setRole] = useState<StaffRole | null>(null);
  const { busy, failure, send } = useSend(onDone);
  return (
    <SmallDialog
      icon={Repeat}
      title={t("change.title", { name })}
      lede={t("change.lede")}
      busy={busy}
      failure={failure}
      onClose={onClose}
      body={
        movable ? (
          <RoleChoice roles={INTERCHANGEABLE.filter((r) => r !== current)} value={role} onChange={setRole} label={t("change.new")} />
        ) : (
          <Notice>{t("change.cannot")}</Notice>
        )
      }
    >
      <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
        {t(movable ? "change.keep" : "people:close")}
      </button>
      {movable && (
        <DialogGo
          text={t("act.role")}
          busyText={t("people:saving")}
          busy={busy}
          disabled={!role}
          onClick={() =>
            role &&
            void send(
              `/admin/staff/${account.staffId}/roles`,
              { method: "PATCH", json: { roles: [role] } },
              t("said.role", { name, role: t(`role.${role}`).toLowerCase() }),
            )
          }
        />
      )}
    </SmallDialog>
  );
}

/**
 * The visits still booked with a clinician, said before their account stops
 * (GET /admin/staff/{id}/visits): stopping it moves nobody. Nothing is said of
 * an account no patient is booked with.
 */
export function VisitsAhead({ account }: { account: StaffListed }) {
  const { t, i18n } = useTranslation("staffAccounts");
  const clinician = account.roles.includes("CLINICIAN");
  const [found, setFound] = useState<{ count: number; firstStartAt: string | null } | "loading" | "failed">("loading");
  useEffect(() => {
    if (!clinician) return;
    let live = true;
    api<{ count: number; firstStartAt: string | null }>(`/admin/staff/${encodeURIComponent(account.staffId)}/visits`)
      .then((reply) => live && setFound(reply))
      .catch(() => live && setFound("failed"));
    return () => {
      live = false;
    };
  }, [clinician, account.staffId]);
  if (!clinician) return null;
  if (found === "loading") return <Notice>{t("ahead.checking")}</Notice>;
  if (found === "failed") return <Notice tone="error">{t("ahead.unknown")}</Notice>;
  if (!found.count || !found.firstStartAt) return null;
  const day = dayShort(found.firstStartAt, i18n.resolvedLanguage ?? i18n.language);
  return <Notice>{t("ahead.count", { count: found.count, day })}</Notice>;
}

/** FR-ADM-02: a suspended account is taken back, as it was. */
export function Reinstate({ account, name, onClose, onDone }: Acting) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const { busy, failure, send } = useSend(onDone);
  return (
    <SmallDialog
      icon={Undo}
      title={t("reinstate.title", { name })}
      lede={t("reinstate.lede")}
      busy={busy}
      failure={failure}
      onClose={onClose}
    >
      <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
        {t("reinstate.keep")}
      </button>
      <DialogGo
        text={t("act.reinstate")}
        busyText={t("reinstate.busy")}
        busy={busy}
        onClick={() => void send(`/admin/staff/${account.staffId}/reinstate`, { method: "POST" }, t("said.reinstated", { name }))}
      />
    </SmallDialog>
  );
}

/** FR-ACC-11: a colleague whose phone is lost sets up a new authenticator. */
export function ResetAuthenticator({ account, name, onClose, onDone }: Acting) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const { busy, failure, send } = useSend(onDone);
  return (
    <SmallDialog
      icon={Shield}
      title={t("authenticator.title", { name })}
      lede={t("authenticator.lede")}
      busy={busy}
      failure={failure}
      onClose={onClose}
    >
      <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
        {t("authenticator.keep")}
      </button>
      <DialogGo
        text={t("authenticator.do")}
        busyText={t("authenticator.busy")}
        busy={busy}
        onClick={() => void send(`/admin/staff/${account.staffId}/authenticator`, { method: "POST" }, t("said.authenticator", { name }))}
      />
    </SmallDialog>
  );
}

export function Suspend({ account, name, onClose, onDone }: Acting) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const { busy, failure, send } = useSend(onDone);
  return (
    <SmallDialog
      icon={Lock}
      title={t("suspend.title", { name })}
      lede={t("suspend.lede")}
      busy={busy}
      failure={failure}
      onClose={onClose}
      body={<VisitsAhead account={account} />}
    >
      <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
        {t("suspend.keep")}
      </button>
      <DialogGo
        danger
        text={t("act.suspend")}
        busyText={t("suspend.busy")}
        busy={busy}
        onClick={() =>
          void send<{ sessionsEnded?: boolean }>(`/admin/staff/${account.staffId}/suspend`, { method: "POST" }, (reply) =>
            t(reply.sessionsEnded === false ? "said.stillIn" : "said.suspended", { name }),
          )
        }
      />
    </SmallDialog>
  );
}

/**
 * A staff member's monthly priority allowance (FR-STF-13, guard BOUNDED_PRIORITY).
 *
 * The only staff priority Atria has: a number of priority places a month,
 * granted here by an administrator, shown with its usage, and nowhere
 * implicit. None withdraws it.
 */
export function PriorityAllowance({ account, name, onClose, onDone }: Acting) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const held = account.priorityAllowance;
  const [quota, setQuota] = useState(held?.quotaPerMonth ?? 0);
  const { busy, failure, send } = useSend(onDone);
  // An allowance outside the usual range is still shown as it stands.
  const places = [...new Set([...PLACES, held?.quotaPerMonth ?? 0])].sort((a, b) => a - b);
  return (
    <SmallDialog
      icon={Star}
      title={t("allowance.title", { name })}
      lede={t("allowance.lede")}
      busy={busy}
      failure={failure}
      onClose={onClose}
      body={
        <>
          <div className="field field-filled">
            <span className="field-label">{t("allowance.month")}</span>
            <SelectMenu
              label={t("allowance.month")}
              className="people-select"
              value={String(quota)}
              width={260}
              options={places.map((n) => ({ id: String(n), label: n ? t("allowance.places", { count: n }) : t("allowance.none") }))}
              onChange={(id) => setQuota(Number(id))}
            />
          </div>
          {held && (
            <p className="people-used">
              {t("allowance.used")}
              <b>{t("allowance.usedOf", { used: held.usedThisMonth, quota: held.quotaPerMonth })}</b>
            </p>
          )}
        </>
      }
    >
      <button type="button" className="outline-button keep" onClick={onClose} disabled={busy}>
        {t("people:cancel")}
      </button>
      <DialogGo
        text={t("allowance.save")}
        busyText={t("people:saving")}
        busy={busy}
        onClick={() =>
          void send(
            `/admin/staff/${account.staffId}/priority-allowance`,
            { method: "PUT", json: { quotaPerMonth: quota } },
            quota ? t("said.allowance", { name, count: quota }) : t("said.noAllowance", { name }),
          )
        }
      />
    </SmallDialog>
  );
}
