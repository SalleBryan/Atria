/**
 * Children, in Account (FR-ACC-16, ADR 0039): whom this person looks after, or,
 * for somebody under age, who looks after them. A child new to the hospital is
 * added here; one with an account of their own is linked by the code they show;
 * one the hospital already knows is linked by the front desk, so that nobody
 * finds a child's visits by knowing a name and a birthday.
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";

import { actFor } from "../api/acting";
import { api, ApiError, type Me } from "../api/client";
import { messageFor } from "../auth/errors";
import { useSession } from "../auth/session";
import { AccountGroup, ChangeButton, Fact } from "../components/AccountPage";
import { BirthDateField, birthDate } from "../components/BirthDateField";
import { Checkbox, Field, Notice } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { isName } from "../components/fieldRules";
import { Close, User, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { SelectMenu } from "../components/Pickers";
import { RowActions } from "../components/RowActions";
import { Ask, Go, Sheet } from "../components/Sheet";
import { Tabs } from "../components/Tabs";
import { useTouched } from "../components/useTouched";
import { type Child, RELATIONS, type Relation, useChildren } from "./children";
import { clock, initials } from "./data";
import { shownDateIn } from "./EditDetails";

/** The rules a refusal can name that this page says in its own words. */
const RULES = [
  "OF_AGE",
  "CODE_WRONG",
  "HAS_GUARDIAN",
  "TOO_MANY_CHILDREN",
  "VISITS_AHEAD",
  "GUARDIAN_AGE_UNKNOWN",
  "GUARDIAN_UNDER_AGE",
  "OWN_ACCOUNT",
] as const;

function useReason() {
  const { t } = useTranslation("children");
  return (caught: unknown): string => {
    const detail =
      caught instanceof ApiError ? (caught.detail as { rule?: string; most?: number; visits?: number } | undefined) : undefined;
    const rule = RULES.find((known) => known === detail?.rule);
    return rule ? t(`refused.${rule}`, { most: detail?.most, count: detail?.visits ?? 1 }) : messageFor(caught);
  };
}

export function ChildrenSection() {
  const { state } = useSession();
  const me = state.status === "signed-in" ? state.me : undefined;
  if (!me) return null;
  return me.underAge ? <MyGuardian me={me} /> : <MyChildren me={me} />;
}

function MyChildren({ me }: { me: Me }) {
  const [params, setParams] = useSearchParams();
  const adding = params.get("add") === "1";
  const setAdding = (open: boolean) => setParams({ section: "children", ...(open ? { add: "1" } : {}) }, { replace: true });
  const [ending, setEnding] = useState<Child | null>(null);
  // The sheet stands apart from the list, so it stays while the list fills behind it.
  return (
    <>
      <ChildList onAdd={() => setAdding(true)} onEnd={setEnding} none={!me.childrenCount} />
      {adding && <AddChild onClose={() => setAdding(false)} />}
      {ending && <StopLookingAfter child={ending} onClose={() => setEnding(null)} />}
    </>
  );
}

function ChildList({ none, onAdd, onEnd }: { none: boolean; onAdd: () => void; onEnd: (child: Child) => void }) {
  const { t } = useTranslation("children");
  const { state, reload } = useChildren();
  if (none) {
    return (
      <>
        <EmptyState icon={Users} title={t("none.title")} body={t("none.body")}>
          <ChangeButton onClick={onAdd}>{t("add.button")}</ChangeButton>
        </EmptyState>
        <p className="account-note">{t("known")}</p>
      </>
    );
  }
  if (state.status === "loading") return <LoadingPane label={t("loading")} />;
  if (state.status === "failed") {
    return (
      <Notice tone="error">
        {state.message}{" "}
        <button type="button" className="link" onClick={() => void reload()}>
          {t("again")}
        </button>
      </Notice>
    );
  }
  const { children, most, ageOfMajority } = state.data;
  return (
    <>
      <div className="child-list">
        {children.map((child) => (
          <ChildCard key={child.patientProfileId} child={child} onEnd={() => onEnd(child)} />
        ))}
      </div>
      {children.length < most ? (
        <ChangeButton onClick={onAdd}>{t("add.another")}</ChangeButton>
      ) : (
        <p className="account-note">{t("refused.TOO_MANY_CHILDREN", { most })}</p>
      )}
      <p className="account-note">
        {t("until", { age: ageOfMajority })} {t("known")}
      </p>
    </>
  );
}

function ChildCard({ child, onEnd }: { child: Child; onEnd: () => void }) {
  const { t, i18n } = useTranslation("children");
  const navigate = useNavigate();
  const name = [child.givenName, child.familyName].filter(Boolean).join(" ");
  return (
    <article className="account-group child-card" aria-label={name}>
      <span className="child-face" aria-hidden="true">
        {initials(child.givenName, child.familyName)}
      </span>
      <span className="account-row-text">
        <span className="account-row-value">{name}</span>
        <span className="account-row-sub">
          {child.ofAge
            ? t("card.ofAge")
            : [t("card.born", { date: shownDateIn(child.dateOfBirth, i18n.language) }), t(`relation.${child.relation}`)].join(" · ")}
        </span>
        {!child.ofAge && child.patientNumber && (
          <span className="account-row-sub">{t("card.number", { number: child.patientNumber })}</span>
        )}
      </span>
      {!child.ofAge && (
        <ChangeButton
          label={t("card.openFor", { name })}
          onClick={() => {
            actFor(child);
            void navigate("/home");
          }}
        >
          {t("card.open")}
        </ChangeButton>
      )}
      <RowActions
        label={t("card.more", { name })}
        title={name}
        actions={[{ key: "end", label: t(child.ofAge ? "end.remove" : "end.button"), icon: Close, pick: onEnd, danger: true }]}
      />
    </article>
  );
}

function StopLookingAfter({ child, onClose }: { child: Child; onClose: () => void }) {
  const { t } = useTranslation("children");
  const { refresh } = useSession();
  const { reload } = useChildren();
  const reason = useReason();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const stop = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await api(`/me/children/${encodeURIComponent(child.patientProfileId)}`, { method: "DELETE" });
      await Promise.all([reload(), refresh("patient")]);
      onClose();
    } catch (caught) {
      setFailure(reason(caught));
      setBusy(false);
    }
  };
  return (
    <Ask
      danger
      icon={User}
      title={t("end.title", { name: child.givenName })}
      lede={t(child.ofAge ? "end.ledeOfAge" : "end.lede", { name: child.givenName })}
      keep={t("end.keep")}
      go={t(child.ofAge ? "end.remove" : "end.button")}
      busyText={t("end.busy")}
      busy={busy}
      failure={failure}
      onGo={() => void stop()}
      onClose={onClose}
    />
  );
}

type Way = "new" | "code";
type Name = "given" | "family" | "born" | "relation" | "code" | "consent";

function AddChild({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("children");
  const navigate = useNavigate();
  const { refresh } = useSession();
  const { state, reload } = useChildren();
  const reason = useReason();
  const fields = useTouched<Name>();
  const [way, setWay] = useState<Way>("new");
  const [given, setGiven] = useState("");
  const [family, setFamily] = useState("");
  const [born, setBorn] = useState("");
  const [code, setCode] = useState("");
  const [relation, setRelation] = useState<Relation | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [added, setAdded] = useState<Child | null>(null);

  const isNew = way === "new";
  const wrong: Record<Name, string | null> = {
    given: isNew && !isName(given) ? t("add.needGiven") : null,
    family: isNew && !isName(family) ? t("add.needFamily") : null,
    born: isNew && !birthDate(born) ? t("add.needBorn") : null,
    code: !isNew && !code.trim() ? t("add.needCode") : null,
    relation: relation ? null : t("add.needRelation"),
    consent: consent ? null : t("add.needConsent"),
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    const missing = (Object.keys(wrong) as Name[]).filter((name) => wrong[name]);
    if (missing.length) return fields.refuse(missing);
    setBusy(true);
    setFailure(null);
    try {
      const child = await api<Child>("/me/children", {
        method: "POST",
        json: {
          relation,
          consent,
          ...(isNew ? { givenName: given.trim(), familyName: family.trim(), dateOfBirth: birthDate(born) } : { code: code.trim() }),
        },
      });
      await Promise.all([reload(), refresh("patient")]);
      navigator.vibrate?.(20);
      setAdded(child);
    } catch (caught) {
      setFailure(reason(caught));
      setBusy(false);
    }
  }

  if (added) {
    const book = () => {
      actFor(added);
      void navigate("/find-care");
    };
    return (
      <Sheet
        done
        icon={User}
        title={t("added.title", { name: added.givenName })}
        lede={t("added.lede", { name: added.givenName })}
        onClose={onClose}
        foot={
          <>
            <ChangeButton onClick={onClose}>{t("added.done")}</ChangeButton>
            <Go text={t("added.book", { name: added.givenName })} onClick={book} />
          </>
        }
      />
    );
  }

  return (
    <Sheet
      icon={User}
      title={t("add.button")}
      lede={t("add.lede")}
      held={busy}
      onClose={onClose}
      foot={<Go form="add-child" text={t("add.save")} busyText={t("add.saving")} busy={busy} />}
    >
      <form id="add-child" ref={fields.form} className="people-form" noValidate onSubmit={(event) => void save(event)}>
        <Tabs
          label={t("add.way")}
          value={way}
          options={(["new", "code"] as const).map((id) => ({ id, label: t(`add.ways.${id}`) }))}
          onChange={(next) => {
            setWay(next);
            setFailure(null);
          }}
        />
        {isNew ? (
          <>
            <div className="people-pair">
              <Field
                label={t("add.given")}
                autoComplete="off"
                maxLength={60}
                value={given}
                error={fields.said("given", wrong.given)}
                onChange={(e) => setGiven(e.target.value)}
                {...fields.leaving("given")}
              />
              <Field
                label={t("add.family")}
                autoComplete="off"
                maxLength={60}
                value={family}
                error={fields.said("family", wrong.family)}
                onChange={(e) => setFamily(e.target.value)}
                {...fields.leaving("family")}
              />
            </div>
            <div className="people-field" {...fields.leaving("born")}>
              <BirthDateField label={t("add.born")} value={born} onChange={setBorn} error={fields.said("born", wrong.born)} yearsBack={8} />
            </div>
          </>
        ) : (
          <Field
            label={t("add.code")}
            hint={t("add.codeHint")}
            autoComplete="off"
            autoCapitalize="characters"
            value={code}
            error={fields.said("code", wrong.code)}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            {...fields.leaving("code")}
          />
        )}
        <div className="field field-filled" {...fields.leaving("relation")}>
          <span className="field-label">{t("add.relation")}</span>
          <SelectMenu
            className="people-select"
            label={t("add.relation")}
            placeholder={t("add.choose")}
            value={relation}
            options={RELATIONS.map((id) => ({ id, label: t(`relation.${id}`) }))}
            onChange={(id) => setRelation(id as Relation)}
          />
          {fields.said("relation", wrong.relation) && <Wrong>{wrong.relation}</Wrong>}
        </div>
        <div>
          <Checkbox checked={consent} onChange={setConsent}>
            {t("add.consent")}
          </Checkbox>
          {fields.said("consent", wrong.consent) && <Wrong>{wrong.consent}</Wrong>}
        </div>
        {isNew && <Notice>{t("known")}</Notice>}
        {state.status === "ready" && state.data.children.length >= state.data.most && (
          <Notice tone="error">{t("refused.TOO_MANY_CHILDREN", { most: state.data.most })}</Notice>
        )}
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}

function Wrong({ children }: { children: string | null }) {
  return (
    <p className="field-error" role="alert">
      {children}
    </p>
  );
}

/** For somebody under age: who books for them, or the code that lets a guardian start. */
function MyGuardian({ me }: { me: Me }) {
  const { t } = useTranslation("children");
  const reason = useReason();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [given, setGiven] = useState<{ code: string; until: string } | null>(null);
  const ask = async () => {
    setBusy(true);
    setFailure(null);
    try {
      setGiven(await api<{ code: string; until: string }>("/me/guardian-code", { method: "POST" }));
    } catch (caught) {
      setFailure(reason(caught));
    } finally {
      setBusy(false);
    }
  };
  if (me.guardian) {
    return (
      <>
        <AccountGroup>
          <Fact label={t("guardian.label")} value={[me.guardian.givenName, me.guardian.familyName].filter(Boolean).join(" ")} />
        </AccountGroup>
        <p className="account-note">{t("guardian.note")}</p>
      </>
    );
  }
  return (
    <>
      {failure && <Notice tone="error">{failure}</Notice>}
      {given ? (
        <div className="account-group child-code" role="status">
          <span className="account-row-label">{t("guardian.codeLabel")}</span>
          <strong>{given.code}</strong>
          <span className="account-row-sub">{t("guardian.codeUntil", { time: clock.time(given.until), day: clock.day(given.until) })}</span>
        </div>
      ) : (
        <EmptyState icon={Users} title={t("guardian.none")} body={t("guardian.noneBody")}>
          <ChangeButton onClick={() => void (busy || ask())}>{busy ? t("guardian.asking") : t("guardian.getCode")}</ChangeButton>
        </EmptyState>
      )}
      <p className="account-note">{t("guardian.desk")}</p>
    </>
  );
}
