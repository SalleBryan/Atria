/**
 * Hospital settings: the sections that hold single settings (the hospital, its
 * messages, its booking rules, its queue), and what each role may do. What is
 * changed here waits in the page's draft until it is saved (Settings.tsx).
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Field } from "../components/controls";
import { Shield } from "../components/icons";
import { SelectMenu } from "../components/Pickers";
import { Tabs } from "../components/Tabs";
import { MATRIX, NOT_BUILT, PERMISSIONS } from "../generated/permissions";
import { useTier } from "../layout/fit";
import { KNOBS } from "./QueueRules";
import { CHOICES, FIRST, permissionGroups, type RegionPack, type TenantSettings } from "./settingsData";
import { choices, Group, Row, Switch, useWords } from "./settingsParts";

interface SectionProps {
  draft: TenantSettings;
  pack: RegionPack;
  set: (patch: Partial<TenantSettings>) => void;
}

export function HospitalSection({ draft, pack, set }: SectionProps) {
  const { t } = useTranslation("settings");
  const { minutes } = useWords();
  return (
    <>
      <Group>
        <div className="set-field">
          <Field label={t("hospital.name")} value={draft.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
        </div>
      </Group>
      <Group title={t("hospital.pack")} note={draft.regionPackLocked ? (draft.lockReason ?? undefined) : t("hospital.packHelp")}>
        <Row title={t("hospital.country")}>
          <span className="set-value">
            {pack.code}
            {draft.regionPackLocked && <span className="set-tag">{t("hospital.locked")}</span>}
          </span>
        </Row>
        <Row title={t("hospital.currency")}>
          <span className="set-value">{pack.currency}</span>
        </Row>
        <Row title={t("hospital.dialCode")}>
          <span className="set-value">{pack.dialCode}</span>
        </Row>
        <Row title={t("hospital.clock")}>
          <span className="set-value">{pack.timezone}</span>
        </Row>
        <Row title={t("hospital.grid")} help={t(draft.regionPackLocked ? "hospital.gridLocked" : "hospital.gridHelp")}>
          <SelectMenu
            label={t("hospital.grid")}
            value={String(draft.gridUnitMinutes)}
            options={choices(CHOICES.gridMinutes, minutes)}
            width={180}
            disabled={draft.regionPackLocked}
            onChange={(v) => set({ gridUnitMinutes: Number(v) })}
          />
        </Row>
      </Group>
    </>
  );
}

export function MessagesSection({ draft, pack, set }: SectionProps) {
  const { t } = useTranslation("settings");
  const { hours, minutes, money } = useWords();
  const before = (n: number) => t("messages.before", { span: hours(n) });
  const second = draft.secondReminderHours > 0;
  return (
    <>
      <Group title={t("messages.reminders")}>
        <Row title={t("messages.first")} help={t("messages.firstHelp")}>
          <SelectMenu
            label={t("messages.first")}
            value={String(draft.reminderLeadHours)}
            options={choices(CHOICES.reminderHours, before)}
            width={200}
            onChange={(v) => set({ reminderLeadHours: Number(v) })}
          />
        </Row>
        <Row title={t("messages.second")} help={t("messages.secondHelp")}>
          <Switch
            label={t("messages.second")}
            checked={second}
            onChange={(on) => set({ secondReminderHours: on ? FIRST.secondReminderHours : 0 })}
          />
        </Row>
        {second && (
          <Row title={t("messages.secondWhen")}>
            <SelectMenu
              label={t("messages.secondWhen")}
              value={String(draft.secondReminderHours)}
              options={choices(CHOICES.secondReminderHours, before)}
              width={200}
              onChange={(v) => set({ secondReminderHours: Number(v) })}
            />
          </Row>
        )}
      </Group>
      <Group title={t("messages.queue")}>
        <Row title={t("messages.moved")} help={t("messages.movedHelp")}>
          <SelectMenu
            label={t("messages.moved")}
            value={String(draft.queueMoveThresholdMinutes)}
            options={choices(CHOICES.queueTextMinutes, minutes)}
            width={180}
            onChange={(v) => set({ queueMoveThresholdMinutes: Number(v) })}
          />
        </Row>
        <Row title={t("messages.appFirst")} help={t("messages.appFirstHelp")}>
          <SelectMenu
            label={t("messages.appFirst")}
            value={String(draft.smsAfterPushMinutes)}
            options={choices(CHOICES.appFirstMinutes, (n) => (n ? minutes(n) : t("messages.atOnce")))}
            width={200}
            onChange={(v) => set({ smsAfterPushMinutes: Number(v) })}
          />
        </Row>
      </Group>
      <Group title={t("messages.cost")}>
        <Row title={t("messages.budget")} help={t("messages.budgetHelp")}>
          <SelectMenu
            label={t("messages.budget")}
            value={String(draft.smsDailyCapXaf)}
            options={choices(CHOICES.smsBudget, (n) => money(n, pack.currency))}
            width={180}
            onChange={(v) => set({ smsDailyCapXaf: Number(v) })}
          />
        </Row>
      </Group>
      <Group title={t("messages.codes")} note={t("messages.codesHelp")}>
        <Row title={t("messages.codesPerDay")} help={t("messages.codesPerDayHelp")}>
          <SelectMenu
            label={t("messages.codesPerDay")}
            value={String(draft.phoneCodesPerDay)}
            options={choices(CHOICES.codesPerDay, (n) => (n ? String(n) : t("messages.codesNone")))}
            width={180}
            onChange={(v) => set({ phoneCodesPerDay: Number(v) })}
          />
        </Row>
        <Row title={t("messages.codesPerNumber")} help={t("messages.codesPerNumberHelp")}>
          <SelectMenu
            label={t("messages.codesPerNumber")}
            value={String(draft.phoneCodesPerNumber)}
            options={choices(CHOICES.codesPerNumber, String)}
            width={180}
            onChange={(v) => set({ phoneCodesPerNumber: Number(v) })}
          />
        </Row>
        <Row title={t("messages.codeWorks")}>
          <SelectMenu
            label={t("messages.codeWorks")}
            value={String(draft.phoneCodeMinutes)}
            options={choices(CHOICES.codeMinutes, minutes)}
            width={180}
            onChange={(v) => set({ phoneCodeMinutes: Number(v) })}
          />
        </Row>
        <Row title={t("messages.codeWait")}>
          <SelectMenu
            label={t("messages.codeWait")}
            value={String(draft.phoneCodeWaitSeconds)}
            options={choices(CHOICES.codeWaitSeconds, (n) => minutes(n / 60))}
            width={180}
            onChange={(v) => set({ phoneCodeWaitSeconds: Number(v) })}
          />
        </Row>
      </Group>
      <Group title={t("messages.senders")}>
        <div className="set-field set-field-pair">
          <Field
            label={t("messages.smsName")}
            hint={t("messages.smsNameHint")}
            value={draft.smsSenderId ?? ""}
            maxLength={11}
            onChange={(e) => set({ smsSenderId: e.target.value })}
          />
          <Field
            label={t("messages.emailName")}
            value={draft.emailSenderName ?? ""}
            maxLength={60}
            onChange={(e) => set({ emailSenderName: e.target.value })}
          />
        </div>
      </Group>
    </>
  );
}

export function RulesSection({ draft, pack, set }: SectionProps) {
  const { t } = useTranslation("settings");
  const strikes = draft.noShowStrikeThreshold > 0;
  return (
    <>
      <Group title={t("rules.missed")}>
        <Row title={t("rules.limit")} help={t("rules.limitHelp")}>
          <Switch label={t("rules.limit")} checked={strikes} onChange={(on) => set({ noShowStrikeThreshold: on ? FIRST.strikes : 0 })} />
        </Row>
        {strikes && (
          <>
            <Row title={t("rules.allowed")}>
              <SelectMenu
                label={t("rules.allowed")}
                value={String(draft.noShowStrikeThreshold)}
                options={choices(CHOICES.strikes, (n) => t("rules.after", { count: n }))}
                width={200}
                onChange={(v) => set({ noShowStrikeThreshold: Number(v) })}
              />
            </Row>
            <Row title={t("rules.window")}>
              <SelectMenu
                label={t("rules.window")}
                value={String(draft.noShowStrikeWindowDays)}
                options={choices(CHOICES.strikeDays, (n) => t("span.days", { count: n }))}
                width={180}
                onChange={(v) => set({ noShowStrikeWindowDays: Number(v) })}
              />
            </Row>
          </>
        )}
      </Group>
      <Group title={t("rules.family")}>
        <Row title={t("rules.children")} help={t("rules.childrenHelp")}>
          <SelectMenu
            label={t("rules.children")}
            value={String(draft.childrenPerGuardian)}
            options={choices(CHOICES.children, String)}
            width={140}
            onChange={(v) => set({ childrenPerGuardian: Number(v) })}
          />
        </Row>
      </Group>
      <Group title={t("rules.quality")}>
        <Row title={t("rules.feedback")} help={t("rules.feedbackHelp")}>
          <Switch
            label={t("rules.feedback")}
            checked={draft.qualityProgrammeEnabled}
            onChange={(on) => set({ qualityProgrammeEnabled: on })}
          />
        </Row>
        {draft.qualityProgrammeEnabled && (
          <>
            <Row title={t("rules.feedbackDays")}>
              <SelectMenu
                label={t("rules.feedbackDays")}
                value={String(draft.feedbackWindowDays)}
                options={choices(CHOICES.feedbackDays, (n) => t("span.days", { count: n }))}
                width={180}
                onChange={(v) => set({ feedbackWindowDays: Number(v) })}
              />
            </Row>
            <Row title={t("rules.feedbackLeast")} help={t("rules.feedbackLeastHelp")}>
              <SelectMenu
                label={t("rules.feedbackLeast")}
                value={String(draft.feedbackLeastAnswers)}
                options={choices(CHOICES.feedbackAnswers, (n) => t("rules.answers", { count: n }))}
                width={180}
                onChange={(v) => set({ feedbackLeastAnswers: Number(v) })}
              />
            </Row>
          </>
        )}
        <Row
          title={t("rules.ratings")}
          help={pack.allowsRatingFeeLink ? t("rules.ratingsHelp") : t("rules.ratingsNever", { code: pack.code })}
        >
          <Switch label={t("rules.ratings")} checked={false} disabled />
        </Row>
      </Group>
    </>
  );
}

const KNOB_FIELD = {
  holdMinutes: "queueHoldMinutes",
  lateGraceMinutes: "queueLateGraceMinutes",
  maxBypass: "queueMaxBypass",
  inviteLeadMinutes: "queueInviteLeadMinutes",
  inviteFanout: "queueInviteFanout",
  inviteOpenMinutes: "queueInviteOpenMinutes",
} as const;

export function QueueSection({ draft, set }: Omit<SectionProps, "pack">) {
  const { t } = useTranslation("settings");
  const { minutes } = useWords();
  /** A few values have words of their own, such as "Once"; the rest are minutes, or a number of patients. */
  const shown = (name: string) => (n: number) =>
    t(`queue.${name}.at.${n}`, { defaultValue: name === "inviteFanout" ? String(n) : minutes(n) });
  const knob = (k: (typeof KNOBS)[number]) => {
    const field = KNOB_FIELD[k.name];
    return (
      <Row key={k.name} title={t(`queue.${k.name}.title`)} help={t(`queue.${k.name}.help`)}>
        <SelectMenu
          label={t(`queue.${k.name}.title`)}
          value={String(draft[field])}
          options={choices(k.values, shown(k.name))}
          width={220}
          onChange={(v) => set({ [field]: Number(v) })}
        />
      </Row>
    );
  };
  const isInvite = (k: (typeof KNOBS)[number]) => k.name.startsWith("invite");
  return (
    <>
      <p className="set-note">
        <Shield size={20} />
        <span>{t("queue.levels")}</span>
      </p>
      <Group title={t("queue.order")}>{KNOBS.filter((k) => !isInvite(k)).map(knob)}</Group>
      <Group title={t("queue.invites")}>
        <Row title={t("queue.mode.title")} help={t("queue.mode.help")}>
          <SelectMenu
            label={t("queue.mode.title")}
            value={draft.queueEarlyCallInvites}
            options={(["desk", "auto"] as const).map((id) => ({ id, label: t(`queue.mode.${id}`) }))}
            width={240}
            onChange={(v) => set({ queueEarlyCallInvites: v as "desk" | "auto" })}
          />
        </Row>
        {KNOBS.filter(isInvite).map(knob)}
      </Group>
    </>
  );
}

const ROLES = ["PATIENT", "RECEPTIONIST", "CLINICIAN", "CLINIC_MANAGER", "TENANT_ADMIN"] as const;
type Role = (typeof ROLES)[number];
const scopeOf = (permission: string, role: Role) => ((MATRIX as Record<string, Record<string, string>>)[permission] ?? {})[role] ?? "none";

/**
 * What each role may do, read-only, from the same matrix the API enforces.
 * Wide screens compare the roles side by side; narrower ones show one role at
 * a time and only what it may do.
 */
export function RolesSection() {
  const { t } = useTranslation("settings");
  const wide = useTier() === "desktop";
  const [role, setRole] = useState<Role>("RECEPTIONIST");
  const groups = permissionGroups(PERMISSIONS.filter((p) => !NOT_BUILT.includes(p)));
  // i18next reads a full stop as a step into the file, so the keys use a dash.
  const named = (permission: string) => t(`roles.may.${permission.replace(".", "-")}`, { defaultValue: permission });
  const reach = (permission: string, who: Role) => {
    const scope = scopeOf(permission, who);
    return scope === "none" ? null : <span className={`set-reach set-reach-${scope}`}>{t(`roles.reach.${scope}`)}</span>;
  };
  const note = (
    <p className="set-note">
      <Shield size={20} />
      <span>{t("roles.note")}</span>
    </p>
  );
  if (!wide) {
    const held = groups.map((g) => ({ ...g, permissions: g.permissions.filter((p) => scopeOf(p, role) !== "none") }));
    return (
      <>
        {note}
        <Tabs
          label={t("sections.roles")}
          options={ROLES.map((r) => ({ id: r, label: t(`roles.name.${r}`) }))}
          value={role}
          onChange={setRole}
        />
        {held
          .filter((g) => g.permissions.length)
          .map((g) => (
            <Group key={g.id} title={t(`roles.group.${g.id}`)}>
              {g.permissions.map((p) => (
                <Row key={p} title={named(p)}>
                  {reach(p, role)}
                </Row>
              ))}
            </Group>
          ))}
      </>
    );
  }
  return (
    <>
      {note}
      <table className="set-matrix">
        <thead>
          <tr>
            <th scope="col">{t("roles.permission")}</th>
            {ROLES.map((r) => (
              <th key={r} scope="col">
                {t(`roles.name.${r}`)}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.id}>
            <tr>
              <th scope="colgroup" colSpan={ROLES.length + 1} className="set-matrix-group">
                {t(`roles.group.${g.id}`)}
              </th>
            </tr>
            {g.permissions.map((p) => (
              <tr key={p}>
                <th scope="row">{named(p)}</th>
                {ROLES.map((r) => (
                  <td key={r}>{reach(p, r) ?? <span className="visually-hidden">{t("roles.no")}</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </>
  );
}
