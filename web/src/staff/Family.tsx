/**
 * Whose care a patient is in, on their record (FR-ACC-16, ADR 0039): a child's
 * guardian, and the children a patient looks after. The desk links the two
 * once it has seen their papers, ends the link with a reason, and joins a new
 * account to the record it belongs to, such as a child's who came of age.
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { Checkbox, Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Close, Search, Users } from "../components/icons";
import { failureText } from "../components/refusals";
import { RowActions } from "../components/RowActions";
import { Go, Sheet } from "../components/Sheet";
import { useTouched } from "../components/useTouched";
import { initials } from "../patient/data";
import { Person } from "./BookParts";
import { age, fullName, phoneShown, type RegisterEntry, useRegisterSearch } from "./Patients";
import { PeopleSearch } from "./people";
import { Area, Pick } from "./settingsParts";

const RELATIONS = ["PARENT", "GUARDIAN", "RELATIVE"] as const;
type Relation = (typeof RELATIONS)[number];
const RULES = [
  "OF_AGE",
  "GUARDIAN_NO_ACCOUNT",
  "GUARDIAN_AGE_UNKNOWN",
  "GUARDIAN_UNDER_AGE",
  "CHILD_AGE_UNKNOWN",
  "HAS_GUARDIAN",
  "TOO_MANY_CHILDREN",
  "RECORD_HAS_ACCOUNT",
  "NO_ACCOUNT",
  "ACCOUNT_IN_USE",
  "NOT_THE_SAME_PERSON",
] as const;
const SHOWN = 5;

export interface Family {
  underAge?: boolean;
  guardian?: {
    patientProfileId: string | null;
    givenName: string;
    familyName: string;
    phoneE164: string | null;
    relation: Relation;
  } | null;
  children?: {
    patientProfileId: string;
    givenName: string;
    familyName: string;
    dateOfBirth: string | null;
    relation: Relation;
    ofAge: boolean;
  }[];
}

export function FamilyPart({
  patient,
  family,
  keeps,
  onChanged,
}: {
  patient: RegisterEntry;
  family: Family;
  /** Whether this colleague may change it; everybody else only reads. */
  keeps: boolean;
  onChanged: (said: string) => void;
}) {
  const { t } = useTranslation("family");
  const [asking, setAsking] = useState<"link" | "end" | null>(null);
  const { guardian, children = [], underAge } = family;
  const name = fullName(patient);
  if (!underAge && !guardian && !children.length) return null;
  const done = (said: string) => {
    setAsking(null);
    onChanged(said);
  };
  return (
    <section className="family" aria-label={t("title")}>
      {guardian ? (
        <article className="person family-card">
          <Person
            face={initials(guardian.givenName, guardian.familyName)}
            name={fullName(guardian)}
            about={[t(`relation.${guardian.relation}`), phoneShown(guardian.phoneE164)].join(" · ")}
          />
          {guardian.patientProfileId && (
            <Link
              className="people-pill"
              to={`/console/patients/${guardian.patientProfileId}`}
              aria-label={t("openOf", { name: fullName(guardian) })}
            >
              {t("open")}
            </Link>
          )}
          {keeps && (
            <RowActions
              label={t("more", { name: fullName(guardian) })}
              title={fullName(guardian)}
              actions={[{ key: "end", label: t("end.do"), icon: Close, pick: () => setAsking("end"), danger: true }]}
            />
          )}
        </article>
      ) : (
        underAge && (
          <article className="person family-card">
            <span className="person-text">
              <b>{t("none.title")}</b>
              <span>{t(keeps ? "none.body" : "none.read")}</span>
            </span>
            {keeps && (
              <RippleButton className="people-pill" onClick={() => setAsking("link")}>
                {t("link.do")}
              </RippleButton>
            )}
          </article>
        )
      )}
      {children.map((child) => (
        <article key={child.patientProfileId} className="person family-card">
          <Person
            face={initials(child.givenName, child.familyName)}
            name={fullName(child)}
            about={[t(child.ofAge ? "ofAge" : "child"), age(child.dateOfBirth)].filter(Boolean).join(" · ")}
          />
          <Link
            className="people-pill"
            to={`/console/patients/${child.patientProfileId}`}
            aria-label={t("openOf", { name: fullName(child) })}
          >
            {t("open")}
          </Link>
        </article>
      ))}
      {asking === "link" && <LinkSheet child={patient} onClose={() => setAsking(null)} onDone={() => done(t("link.done", { name }))} />}
      {asking === "end" && <EndSheet child={patient} onClose={() => setAsking(null)} onDone={() => done(t("end.done", { name }))} />}
    </section>
  );
}

/** For a record nobody signs in to: the desk's way to give it the account its patient made. */
export function JoinAccount({ patient, onChanged }: { patient: RegisterEntry; onChanged: (said: string) => void }) {
  const { t } = useTranslation("family");
  const [asking, setAsking] = useState(false);
  return (
    <>
      <RippleButton className="people-pill people-wide" onClick={() => setAsking(true)}>
        <Users size={17} />
        {t("join.do")}
      </RippleButton>
      {asking && (
        <JoinSheet
          record={patient}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            onChanged(t("join.done", { name: fullName(patient) }));
          }}
        />
      )}
    </>
  );
}

/** Why the desk could not, in its own words where the service names the rule. */
function useRefusal() {
  const { t } = useTranslation("family");
  const { t: tv } = useTranslation("visitPage");
  return (caught: unknown) => {
    const rule = caught instanceof ApiError ? (caught.detail as { rule?: string } | undefined)?.rule : undefined;
    const known = RULES.find((one) => one === rule);
    return known ? t(`refused.${known}`) : failureText(tv, caught, tv("failed"), "staff");
  };
}

/** Finds one patient of the register, leaving out the one whose record this is. */
function Finder({
  label,
  not,
  chosen,
  wrong,
  onChoose,
}: {
  label: string;
  not: string;
  chosen: RegisterEntry | null;
  wrong?: string;
  onChoose: (patient: RegisterEntry | null) => void;
}) {
  const { t } = useTranslation(["family", "patients"]);
  const [words, setWords] = useState("");
  const { results, more, of, busy, failure } = useRegisterSearch(chosen ? "" : words);
  const about = (p: RegisterEntry) => [p.patientNumber, phoneShown(p.phoneE164), age(p.dateOfBirth)].filter(Boolean).join(" · ");
  const found = results?.filter((p) => p.patientProfileId !== not);
  if (chosen)
    return (
      <div className="person person-on">
        <Person face={initials(chosen.givenName, chosen.familyName)} name={fullName(chosen)} about={about(chosen)}>
          <RippleButton className="people-pill" onClick={() => onChoose(null)}>
            {t("another")}
          </RippleButton>
        </Person>
      </div>
    );
  return (
    <div className="family-find">
      <PeopleSearch value={words} onChange={setWords} label={label} busy={busy} />
      {wrong && !found?.length && <p className="field-error">{wrong}</p>}
      {failure ? (
        <Notice tone="error">{failure}</Notice>
      ) : found?.length ? (
        <>
          <ul className="bk-list" aria-label={t("patients:list")}>
            {found.slice(0, SHOWN).map((p) => (
              <li key={p.patientProfileId}>
                <RippleButton className="person" onClick={() => onChoose(p)}>
                  <Person face={initials(p.givenName, p.familyName)} name={fullName(p)} about={about(p)} />
                </RippleButton>
              </li>
            ))}
          </ul>
          {(more || found.length > SHOWN) && <p className="people-note">{t("patients:typeMore")}</p>}
        </>
      ) : found ? (
        <EmptyState icon={Search} title={t("patients:noMatch.title", { words: of })} body={t("noMatch")} />
      ) : null}
    </div>
  );
}

interface SheetProps {
  onClose: () => void;
  onDone: () => void;
}

function LinkSheet({ child, onClose, onDone }: { child: RegisterEntry } & SheetProps) {
  const { t } = useTranslation("family");
  const refusal = useRefusal();
  const [guardian, setGuardian] = useState<RegisterEntry | null>(null);
  const [relation, setRelation] = useState<Relation | "">("");
  const [seen, setSeen] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function link(event: FormEvent) {
    event.preventDefault();
    if (!guardian || !relation || !seen) {
      setTried(true);
      navigator.vibrate?.([30, 40, 30]);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      await api(`/patients/${encodeURIComponent(child.patientProfileId)}/guardian`, {
        method: "PUT",
        json: { guardianPatientProfileId: guardian.patientProfileId, relation, consent: true },
      });
      onDone();
    } catch (caught) {
      setFailure(refusal(caught));
      setBusy(false);
    }
  }
  return (
    <Sheet
      icon={Users}
      title={t("link.title", { name: fullName(child) })}
      lede={t("link.lede")}
      held={busy}
      onClose={onClose}
      foot={<Go form="link-guardian" text={t("link.save")} busyText={t("saving")} busy={busy} />}
    >
      <form id="link-guardian" className="people-form" noValidate onSubmit={(event) => void link(event)}>
        <Finder
          label={t("link.find")}
          not={child.patientProfileId}
          chosen={guardian}
          wrong={tried && !guardian ? t("link.needGuardian") : undefined}
          onChoose={setGuardian}
        />
        <Pick
          label={t("link.relation")}
          value={relation}
          options={[
            ...(relation ? [] : [{ id: "", label: t("link.choose") }]),
            ...RELATIONS.map((id) => ({ id, label: t(`relation.${id}`) })),
          ]}
          onChange={(id) => setRelation(id as Relation)}
        />
        {tried && !relation && <p className="field-error">{t("link.needRelation")}</p>}
        <Checkbox checked={seen} onChange={setSeen}>
          {t("link.seen")}
        </Checkbox>
        {tried && !seen && <p className="field-error">{t("link.needSeen")}</p>}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

function EndSheet({ child, onClose, onDone }: { child: RegisterEntry } & SheetProps) {
  const { t } = useTranslation("family");
  const refusal = useRefusal();
  const fields = useTouched<"reason">();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const wrong = reason.trim().length < 3 ? t("end.need") : null;
  async function end(event: FormEvent) {
    event.preventDefault();
    if (wrong) return fields.refuse(["reason"]);
    setBusy(true);
    setFailure(null);
    try {
      await api(`/patients/${encodeURIComponent(child.patientProfileId)}/guardian`, { method: "DELETE", json: { reason: reason.trim() } });
      onDone();
    } catch (caught) {
      setFailure(refusal(caught));
      setBusy(false);
    }
  }
  return (
    <Sheet
      icon={Close}
      title={t("end.title", { name: fullName(child) })}
      lede={t("end.lede")}
      held={busy}
      onClose={onClose}
      foot={<Go form="end-guardian" text={t("end.do")} busyText={t("saving")} busy={busy} danger />}
    >
      <form id="end-guardian" ref={fields.form} className="people-form" noValidate onSubmit={(event) => void end(event)}>
        <Area
          label={t("end.reason")}
          rows={3}
          maxLength={200}
          value={reason}
          error={fields.said("reason", wrong)}
          {...fields.leaving("reason")}
          onChange={(event) => setReason(event.target.value)}
        />
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

function JoinSheet({ record, onClose, onDone }: { record: RegisterEntry } & SheetProps) {
  const { t } = useTranslation("family");
  const refusal = useRefusal();
  const [account, setAccount] = useState<RegisterEntry | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function join(event: FormEvent) {
    event.preventDefault();
    if (!account) return setTried(true);
    setBusy(true);
    setFailure(null);
    try {
      await api(`/patients/${encodeURIComponent(record.patientProfileId)}/account`, {
        method: "POST",
        json: { accountPatientProfileId: account.patientProfileId },
      });
      onDone();
    } catch (caught) {
      setFailure(refusal(caught));
      setBusy(false);
    }
  }
  return (
    <Sheet
      icon={Users}
      title={t("join.title", { name: fullName(record) })}
      lede={t("join.lede")}
      held={busy}
      onClose={onClose}
      foot={<Go form="join-account" text={t("join.save")} busyText={t("saving")} busy={busy} />}
    >
      <form id="join-account" className="people-form" noValidate onSubmit={(event) => void join(event)}>
        <Finder
          label={t("join.find")}
          not={record.patientProfileId}
          chosen={account}
          wrong={tried && !account ? t("join.need") : undefined}
          onChoose={setAccount}
        />
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}
