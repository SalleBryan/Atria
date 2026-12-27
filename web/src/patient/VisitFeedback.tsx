/**
 * What the patient says of a visit they were seen at (FR-DIR-09, ADR 0041):
 * asked on the visit's own page, for as long as the hospital leaves it open,
 * and once. Nothing is shown where the hospital does not ask, or when the
 * time to answer went by unanswered.
 *
 * The form says who reads it before it is sent, because sending is the
 * agreement; and a concern says that it names the visit.
 */

import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiError } from "../api/client";
import { Checkbox, Notice, RippleButton } from "../components/controls";
import { CheckMark, Lock, Star } from "../components/icons";
import { Choice } from "../components/Choice";
import { failureText } from "../components/refusals";
import { Go, Sheet } from "../components/Sheet";

export const SCORES = ["waitingScore", "clarityScore", "respectScore"] as const;
type Score = (typeof SCORES)[number];
const FROM_ONE_TO_FIVE = ["1", "2", "3", "4", "5"] as const;
const LONGEST = 1000;

export type Answers = Record<Score, number> & { wouldReturn: boolean; comment: string | null; flagged: boolean };
export interface Asked {
  appointmentId: string;
  until: string | null;
  given: (Answers & { submittedAt: string }) | null;
}

export function VisitFeedback({ appointmentId, doctor }: { appointmentId: string; doctor: string }) {
  const { t } = useTranslation("feedback");
  const [asked, setAsked] = useState<Asked | null>(null);
  const [saying, setSaying] = useState(false);

  // Said nowhere when it cannot be read: the visit itself is what the page is for.
  const load = useCallback(() => api<Asked>(`/appointments/${appointmentId}/feedback`).then(setAsked, () => undefined), [appointmentId]);
  useEffect(() => {
    setAsked(null);
    void load();
  }, [load]);

  if (!asked || (!asked.given && !asked.until)) return null;
  return (
    <section className="visit-card" aria-labelledby="feedback-title">
      <h3 id="feedback-title">{t(asked.given ? "given.title" : "ask.title")}</h3>
      {asked.given ? (
        <Given answers={asked.given} />
      ) : (
        <>
          <p className="visit-say">{t("ask.body", { doctor })}</p>
          <RippleButton className="account-change" onClick={() => setSaying(true)}>
            {t("ask.do")}
          </RippleButton>
        </>
      )}
      {saying && (
        <Say
          appointmentId={appointmentId}
          onClose={() => setSaying(false)}
          onSaid={(now) => {
            setAsked(now);
            setSaying(false);
          }}
          onOver={() => {
            setSaying(false);
            void load();
          }}
        />
      )}
    </section>
  );
}

function Given({ answers }: { answers: Answers }) {
  const { t } = useTranslation("feedback");
  return (
    <>
      <dl className="intake-answers">
        {SCORES.map((name) => (
          <div key={name}>
            <dt>{t(`score.${name}`)}</dt>
            <dd>{t(`level.${answers[name] as 1}`)}</dd>
          </div>
        ))}
        <div>
          <dt>{t("again")}</dt>
          <dd>{t(answers.wouldReturn ? "yes" : "no")}</dd>
        </div>
        {answers.comment && (
          <div>
            <dt>{t("comment")}</dt>
            <dd>{answers.comment}</dd>
          </div>
        )}
      </dl>
      <p className="visit-private">
        <CheckMark size={15} />
        {t(answers.flagged ? "given.concern" : "given.note")}
      </p>
    </>
  );
}

type Wrong = Partial<Record<Score | "wouldReturn" | "comment", string>>;

function Say({
  appointmentId,
  onClose,
  onSaid,
  onOver,
}: {
  appointmentId: string;
  onClose: () => void;
  onSaid: (now: Asked) => void;
  onOver: () => void;
}) {
  const { t } = useTranslation("feedback");
  const { t: tv } = useTranslation("visitPage");
  const id = useId();
  const [scores, setScores] = useState<Partial<Record<Score, number>>>({});
  const [again, setAgain] = useState<boolean | null>(null);
  const [comment, setComment] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const wrong: Wrong = {};
  for (const name of SCORES) if (!scores[name]) wrong[name] = t("wrong.score");
  if (again === null) wrong.wouldReturn = t("wrong.again");
  if (flagged && !comment.trim()) wrong.comment = t("wrong.concern");
  const said = (name: keyof Wrong) => (tried ? wrong[name] : undefined);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (Object.keys(wrong).length) {
      setTried(true);
      navigator.vibrate?.([30, 40, 30]);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const json = { ...scores, wouldReturn: again, comment: comment.trim(), flagged };
      onSaid(await api<Asked>(`/appointments/${appointmentId}/feedback`, { method: "POST", json }));
      navigator.vibrate?.(20);
    } catch (caught) {
      // Answered already on another phone, or the time went by while the form was open.
      if (caught instanceof ApiError && caught.status === 409) return onOver();
      setFailure(failureText(tv, caught, tv("failed"), "patient"));
      setBusy(false);
    }
  }

  return (
    <Sheet
      icon={Star}
      title={t("ask.title")}
      lede={t("form.lede")}
      held={busy}
      focus="[role=dialog]"
      onClose={onClose}
      foot={<Go form={id} text={t("form.send")} busyText={t("form.sending")} busy={busy} />}
    >
      <form id={id} className="people-form feedback-form" noValidate onSubmit={(event) => void send(event)}>
        {SCORES.map((name) => (
          <Choice
            key={name}
            label={t(`score.${name}`)}
            said={scores[name] ? t(`level.${scores[name] as 1}`) : t("form.scale")}
            wrong={said(name)}
            value={scores[name] ? String(scores[name]) : null}
            options={FROM_ONE_TO_FIVE.map((n) => ({ id: n, label: n, name: `${n}, ${t(`level.${n}`)}` }))}
            onChange={(n) => setScores((was) => ({ ...was, [name]: Number(n) }))}
          />
        ))}
        <Choice
          label={t("again")}
          wrong={said("wouldReturn")}
          value={again === null ? null : again ? "yes" : "no"}
          options={(["yes", "no"] as const).map((one) => ({ id: one, label: t(one) }))}
          onChange={(one) => setAgain(one === "yes")}
        />
        <div className="field field-filled">
          <label className="field-label" htmlFor={`${id}-comment`}>
            {t(flagged ? "form.what" : "form.comment")}
          </label>
          <textarea
            id={`${id}-comment`}
            className="visit-note"
            rows={3}
            maxLength={LONGEST}
            value={comment}
            aria-invalid={said("comment") ? true : undefined}
            aria-describedby={said("comment") ? `${id}-wrong` : undefined}
            onChange={(event) => setComment(event.target.value)}
          />
          {said("comment") && (
            <p className="field-error" id={`${id}-wrong`}>
              {said("comment")}
            </p>
          )}
        </div>
        <Checkbox checked={flagged} onChange={setFlagged}>
          <b>{t("form.concern")}</b> {t("form.concernNote")}
        </Checkbox>
        <p className="visit-private">
          <Lock size={15} />
          {t("form.readers")}
        </p>
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}
