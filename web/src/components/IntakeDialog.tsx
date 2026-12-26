/**
 * "Before your visit": a visit's intake questions in the product's pop-up
 * (FR-BKG-15).
 *
 * At booking it is the step between choosing a time and holding it: the
 * patient answers what they like, agrees to share, and books; or books without
 * answering, and can add answers from the visit later. From a visit it adds
 * or changes the answers until the visit starts.
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { clock, type IntakeAnswers, type IntakeForm } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { Notice, RippleButton } from "./controls";
import { Clipboard } from "./icons";
import { answered, IntakeFields, missingAnswers } from "./IntakeFields";
import { LoadingIndicator } from "./LoadingIndicator";
import { Go, Sheet } from "./Sheet";
import { useTouched } from "./useTouched";
import { VisitLine } from "./VisitLine";

const CONSENT = "consent";

export function IntakeDialog({
  form,
  clinician,
  initial,
  mode,
  at,
  onClose,
  onSubmit,
  onSkip,
}: {
  form: IntakeForm;
  clinician: string;
  initial?: IntakeAnswers | null;
  /** "book" offers booking without answers; "edit" saves them to a visit. */
  mode: "book" | "edit";
  /** The time about to be booked. */
  at?: string;
  onClose: () => void;
  onSubmit: (answers: IntakeAnswers) => Promise<void>;
  onSkip?: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation("findCare");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const [answers, setAnswers] = useState<IntakeAnswers>(initial ?? {});
  const [consent, setConsent] = useState(Boolean(initial));
  const [busy, setBusy] = useState<"share" | "skip" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const { form: box, said, refuse } = useTouched<string>();
  const missing = missingAnswers(form, answers);

  async function run(which: "share" | "skip", send: () => Promise<void>) {
    setBusy(which);
    setFailure(null);
    try {
      await send();
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : t("intake.failed"));
      setBusy(null);
    }
  }

  function share(event: FormEvent) {
    event.preventDefault();
    if (missing.length || !consent) refuse([...missing.map((field) => field.id), ...(consent ? [] : [CONSENT])]);
    else void run("share", () => onSubmit(answered(answers)));
  }

  return (
    <Sheet
      className="visit-sheet intake-sheet"
      title={t("intake.title")}
      lede={t(mode === "book" ? "intake.book" : "intake.edit", { doctor: clinician })}
      icon={Clipboard}
      held={Boolean(busy)}
      focus="[role=dialog]"
      onClose={onClose}
      foot={
        <>
          {mode === "book" && onSkip ? (
            <RippleButton className="people-pill" disabled={Boolean(busy)} onClick={() => void run("skip", onSkip)}>
              {busy === "skip" && <LoadingIndicator size={18} label={t("book.doing")} />}
              {t(busy === "skip" ? "book.doing" : "intake.skip")}
            </RippleButton>
          ) : (
            <RippleButton className="people-pill" disabled={Boolean(busy)} onClick={onClose}>
              {t("intake.later")}
            </RippleButton>
          )}
          <Go
            form="intake-form"
            busy={busy === "share"}
            disabled={busy === "skip"}
            busyText={t(mode === "book" ? "book.doing" : "intake.saving")}
            text={t(mode === "book" ? "intake.send" : "intake.save")}
          />
        </>
      }
    >
      {at && (
        <VisitLine instant={at} lng={lng} name={clinician}>
          {dayShort(at, lng)}, {clock.time(at)}
        </VisitLine>
      )}
      <form id="intake-form" ref={box} noValidate onSubmit={share}>
        <IntakeFields
          form={form}
          answers={answers}
          onChange={(next) => {
            setAnswers(next);
            setFailure(null);
          }}
          consent={consent}
          onConsent={(next) => {
            setConsent(next);
            setFailure(null);
          }}
          clinician={clinician}
          wrong={(id) => {
            const field = missing.find((f) => f.id === id);
            return said(id, field ? t("intake.missing", { label: field.label }) : null);
          }}
          consentWrong={said(CONSENT, consent ? null : t("intake.consent"))}
        />
      </form>
      {failure && <Notice tone="error">{failure}</Notice>}
    </Sheet>
  );
}
