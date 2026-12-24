/**
 * The queue's three rules, set by level (ADR 0022): how long the next free doctor is held for a
 * booked patient who was passed over, how long after a window a patient counts as late, and how
 * many times someone who is here may be called ahead of a booked patient who has not arrived.
 *
 * The tenant sets defaults (Settings), a unit overrides them (its manager) and the desk adjusts
 * one session for the day. This sheet is the unit's and the session's: each rule either uses
 * what the level above says or is set here. The server says which level set each rule. Its
 * words are the ones the hospital's settings use (settings.json, "queue").
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { Sliders } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { SelectMenu } from "../components/Pickers";
import { Go, reasonOf, Sheet } from "./people";

export interface QueuePolicy {
  holdMinutes: number;
  lateGraceMinutes: number;
  maxBypass: number;
  inviteLeadMinutes: number;
  inviteFanout: number;
  inviteOpenMinutes: number;
  earlyCallInvites: "desk" | "auto";
  source: Record<string, string>;
}

type NumberKnob = "holdMinutes" | "lateGraceMinutes" | "maxBypass" | "inviteLeadMinutes" | "inviteFanout" | "inviteOpenMinutes";
type Knob = NumberKnob | "earlyCallInvites";
type Level = "unit" | "session";

const INHERIT = "inherit";

export const KNOBS: { name: NumberKnob; values: number[] }[] = [
  { name: "holdMinutes", values: [0, 1, 2, 3, 5, 8, 10, 15, 20, 30] },
  { name: "lateGraceMinutes", values: [0, 5, 10, 15, 20, 30, 45, 60] },
  { name: "maxBypass", values: [0, 1, 2, 3] },
  { name: "inviteLeadMinutes", values: [0, 3, 5, 10, 15, 20, 30] },
  { name: "inviteFanout", values: [0, 1, 2, 3, 4, 5, 8, 10] },
  { name: "inviteOpenMinutes", values: [5, 10, 15, 20, 30, 45, 60, 90, 120] },
];
const MODES = ["desk", "auto"] as const;

/** Every rule the sheet edits, in two groups: who is called, then who is invited. */
const GROUPS: { title: string; rules: Knob[] }[] = [
  { title: "queue.order", rules: ["holdMinutes", "lateGraceMinutes", "maxBypass"] },
  { title: "queue.invites", rules: ["earlyCallInvites", "inviteLeadMinutes", "inviteFanout", "inviteOpenMinutes"] },
];
const ALL = GROUPS.flatMap((g) => g.rules);
const blank = () => Object.fromEntries(ALL.map((name) => [name, INHERIT])) as Record<Knob, string>;

/** A rule's name, its explanation and its values, in the reader's language. */
export function useRuleWords() {
  const { t } = useTranslation("settings");
  const { t: tq } = useTranslation("queue");
  const shown = (name: Knob, value: number | string) =>
    name === "earlyCallInvites"
      ? t(`queue.mode.${value}`)
      : t(`queue.${name}.at.${value}`, {
          defaultValue: name === "inviteFanout" ? String(value) : tq("rules.minutes", { count: Number(value) }),
        });
  const key = (name: Knob) => (name === "earlyCallInvites" ? "queue.mode" : `queue.${name}`);
  return { t, shown, title: (name: Knob) => t(`${key(name)}.title`), help: (name: Knob) => t(`${key(name)}.help`) };
}

export function QueueRulesDialog({
  level,
  path,
  title,
  initial,
  onClose,
  onDone,
}: {
  level: Level;
  /** The unit's or the session's policy route. */
  path: string;
  title: string;
  /** The session's policy as the live queue gave it; a unit's is read from the server. */
  initial?: QueuePolicy;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("queue");
  const words = useRuleWords();
  // Kept as it was when the sheet opened: the live queue is read again under it.
  const [policy, setPolicy] = useState<QueuePolicy | null>(initial ?? null);
  const [chosen, setChosen] = useState<Record<Knob, string>>(() => blank());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const read = useCallback(() => {
    setFailure(null);
    api<QueuePolicy>(path)
      .then(setPolicy)
      .catch(() => setFailure(t("rules.broken")));
  }, [path, t]);
  const given = !!initial;
  useEffect(() => {
    if (!given) read();
  }, [given, read]);

  // What each rule is set to at this level now: its own value, or inherited.
  const current = useMemo<Record<Knob, string>>(() => {
    const own = (name: Knob) => (policy && policy.source[name] === level ? String(policy[name]) : INHERIT);
    return Object.fromEntries(ALL.map((name) => [name, own(name)])) as Record<Knob, string>;
  }, [policy, level]);
  useEffect(() => setChosen(current), [current]);

  const changed = ALL.filter((name) => chosen[name] !== current[name]);

  async function save() {
    setBusy(true);
    setFailure(null);
    try {
      const body: Record<string, number | string | null> = {};
      for (const name of changed) {
        const value = chosen[name];
        body[name] = value === INHERIT ? null : name === "earlyCallInvites" ? value : Number(value);
      }
      await api(path, { method: "PATCH", json: body });
      onDone(t(level === "session" ? "said.sessionRules" : "said.unitRules"));
    } catch (caught) {
      setFailure(`${reasonOf(caught, t("failed"))} ${t("rules.nothing")}`);
      setBusy(false);
    }
  }

  const values = (name: Knob) => (name === "earlyCallInvites" ? [...MODES] : (KNOBS.find((k) => k.name === name)?.values ?? []));
  return (
    <Sheet
      title={title}
      lede={t(level === "session" ? "rules.sessionLede" : "rules.unitLede")}
      icon={Sliders}
      onClose={onClose}
      held={busy}
      foot={
        <>
          <RippleButton className="people-pill" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </RippleButton>
          <Go
            text={t("rules.save")}
            busyText={t("rules.saving")}
            busy={busy}
            disabled={!policy || changed.length === 0}
            onClick={() => void save()}
          />
        </>
      }
    >
      {failure && <Notice tone="error">{failure}</Notice>}
      {!policy ? (
        failure ? (
          <RippleButton className="people-pill" onClick={read}>
            {t("tryAgain")}
          </RippleButton>
        ) : (
          <LoadingPane label={t("loading")} />
        )
      ) : (
        GROUPS.map((group) => (
          <section key={group.title} className="qd-rule-group">
            <h3>{words.t(group.title)}</h3>
            {group.rules.map((name) => (
              <div key={name} className="qd-rule">
                <b>{words.title(name)}</b>
                <SelectMenu
                  label={words.title(name)}
                  value={chosen[name]}
                  width={260}
                  options={[
                    { id: INHERIT, label: t("rules.inherit") },
                    ...values(name).map((v) => ({ id: String(v), label: words.shown(name, v) })),
                  ]}
                  onChange={(id) => setChosen((c) => ({ ...c, [name]: id }))}
                />
                <small>
                  {words.help(name)}{" "}
                  {chosen[name] === INHERIT &&
                    t("rules.now", {
                      value: words.shown(name, policy[name]),
                      by: t(`rules.by.${policy.source[name] === level ? "above" : (policy.source[name] ?? "default")}`),
                    })}
                </small>
              </div>
            ))}
          </section>
        ))
      )}
    </Sheet>
  );
}
