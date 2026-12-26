/**
 * "Before your visit": the questions a visit asks and the patient's answers,
 * on the visit (FR-BKG-15). Only the patient and their clinician read them;
 * the card says so, and lets the patient add or change them until the visit
 * starts.
 */

import type { TFunction } from "i18next";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { RippleButton } from "../components/controls";
import { FailureNotice } from "../components/FailureNotice";
import { IntakeDialog } from "../components/IntakeDialog";
import { Lock } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import type { CareContext, IntakeAnswers, IntakeForm } from "./data";

/** An answer as a person reads it, against the question it answered. */
export function answerText(t: TFunction<"visits">, form: IntakeForm, fieldId: string, value: unknown): string {
  const field = form.fields.find((f) => f.id === fieldId);
  if (field?.kind === "yesNo") return t(value ? "before.yes" : "before.no");
  if (field?.kind === "choice") return field.options?.find((o) => o.id === value)?.label ?? String(value);
  return String(value);
}

export function AnswerList({ form, answers }: { form: IntakeForm; answers: IntakeAnswers }) {
  const { t } = useTranslation("visits");
  const shown = form.fields.filter((f) => answers[f.id] !== undefined);
  if (!shown.length) return <p className="empty">{t("before.empty")}</p>;
  return (
    <dl className="intake-answers">
      {shown.map((field) => (
        <div key={field.id}>
          <dt>{field.label}</dt>
          <dd>{answerText(t, form, field.id, answers[field.id])}</dd>
        </div>
      ))}
    </dl>
  );
}

export function BeforeVisit({ appointmentId, clinician }: { appointmentId: string; clinician: string }) {
  const { t } = useTranslation("visits");
  const { t: tv } = useTranslation("visitPage");
  const [care, setCare] = useState<CareContext | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setCare(await api<CareContext>(`/appointments/${appointmentId}/care-context`));
    } catch {
      setFailed(true);
    }
  }, [appointmentId]);

  useEffect(() => {
    setCare(null);
    setFailed(false);
    void load();
  }, [load]);

  if (failed) {
    return (
      <section className="visit-card" aria-labelledby="before-title">
        <h3 id="before-title">{t("before.title")}</h3>
        <FailureNotice message={tv("answers.unread")} onRetry={() => void load()} />
      </section>
    );
  }
  if (!care) {
    return (
      <section className="visit-card" aria-label={t("before.title")}>
        <LoadingPane label={t("before.loading")} />
      </section>
    );
  }
  const answered = care.answers && Object.keys(care.answers).length > 0;
  // Over and never answered: there is nothing left to say about it.
  if (!care.form || (!answered && !care.editable)) return null;

  return (
    <section className="visit-card" aria-labelledby="before-title">
      <h3 id="before-title">{t("before.title")}</h3>
      {answered && care.answers ? (
        <AnswerList form={care.form} answers={care.answers} />
      ) : (
        <p className="visit-say">{t("before.ask", { doctor: clinician })}</p>
      )}
      {care.editable && (
        <RippleButton className="account-change" onClick={() => setEditing(true)}>
          {t(answered ? "before.change" : "before.add")}
        </RippleButton>
      )}
      <p className="visit-private">
        <Lock size={15} />
        {t("before.private", { doctor: clinician })}
      </p>
      {editing && (
        <IntakeDialog
          form={care.form}
          clinician={clinician}
          initial={care.answers}
          mode="edit"
          onClose={() => setEditing(false)}
          onSubmit={async (answers) => {
            setCare(
              await api<CareContext>(`/appointments/${appointmentId}/care-context`, {
                method: "PUT",
                json: { answers, consent: true, method: "WEB" },
              }),
            );
            setEditing(false);
          }}
        />
      )}
    </section>
  );
}
