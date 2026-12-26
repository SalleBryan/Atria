/**
 * Hospital settings · Intake forms (FR-ADM-06, FR-BKG-15).
 *
 * The questions a visit type asks when it is booked. The administrator writes
 * the questions, never reads the answers: those are care context, for the
 * patient and the clinician only (FR-PRV-10). Saving a form publishes a new
 * version; answers already given keep the version they answered, so a
 * clinician always reads an answer beside the question that was asked.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { Checkbox, Field, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { ArrowLeft, Clipboard, Close, Plus, Shield } from "../components/icons";
import { useTouched } from "../components/useTouched";
import type { IntakeField, IntakeForm } from "../patient/data";
import { sentence } from "./labels";
import { AddButton, Area, FormSheet, Pick, useEditing } from "./settingsParts";

const KINDS: readonly IntakeField["kind"][] = ["text", "longText", "choice", "yesNo", "number"];
const MAX_QUESTIONS = 20;

export function FormsSection({
  forms,
  types,
  onSaved,
}: {
  forms: IntakeForm[];
  types: { name: string; intakeFormId?: string | null; active: boolean | null }[];
  onSaved: (message: string) => void;
}) {
  const { t } = useTranslation("settings");
  const [editing, edit] = useEditing();
  const uses = (id: string) =>
    types
      .filter((type) => type.intakeFormId === id && type.active !== false)
      .map((type) => type.name)
      .join(", ");
  const chosen = forms.find((f) => f.intakeFormId === editing);
  const dialog = (chosen || editing === "new") && (
    <FormDialog
      key={editing}
      form={chosen ?? null}
      onClose={() => edit(null)}
      onDone={(message) => {
        edit(null);
        onSaved(message);
      }}
    />
  );
  const note = (
    <p className="set-note">
      <Shield size={20} />
      <span>{t("forms.note")}</span>
    </p>
  );
  if (!forms.length)
    return (
      <>
        <EmptyState icon={Clipboard} title={t("forms.none")} body={t("forms.noneBody")}>
          <RippleButton className="account-change" onClick={() => edit("new")}>
            {t("forms.addFirst")}
          </RippleButton>
        </EmptyState>
        {note}
        {dialog}
      </>
    );
  return (
    <>
      <div className="set-top">
        <p>{t("forms.lede")}</p>
        <AddButton onClick={() => edit("new")}>{t("forms.add")}</AddButton>
      </div>
      {note}
      <ul className="set-cards" aria-label={t("sections.forms")}>
        {forms.map((f) => (
          <li key={f.intakeFormId} className="set-card">
            <RippleButton className="set-card-open" aria-label={t("change", { name: f.name })} onClick={() => edit(f.intakeFormId)}>
              <span className="unit-face" aria-hidden="true">
                <Clipboard size={20} />
              </span>
              <span className="set-card-name">
                <b>{f.name}</b>
                <span>{uses(f.intakeFormId) ? t("forms.asked", { types: uses(f.intakeFormId) }) : t("forms.unused")}</span>
              </span>
              <span className="set-card-facts">
                <span>{t("forms.questions", { count: f.fields.length })}</span>
                <span>{t("forms.version", { n: f.version })}</span>
              </span>
            </RippleButton>
          </li>
        ))}
      </ul>
      {dialog}
    </>
  );
}

interface Draft {
  key: number;
  id: string;
  kind: IntakeField["kind"];
  label: string;
  hint: string;
  required: boolean;
  options: string;
  min: string;
  max: string;
}

let nextKey = 1;

function draftOf(field?: IntakeField): Draft {
  return {
    key: nextKey++,
    id: field?.id ?? "",
    kind: field?.kind ?? "longText",
    label: field?.label ?? "",
    hint: field?.hint ?? "",
    required: field?.required ?? false,
    options: (field?.options ?? []).map((o) => o.label).join("\n"),
    min: field?.min !== undefined ? String(field.min) : "0",
    max: field?.max !== undefined && field.kind === "number" ? String(field.max) : "999",
  };
}

/** An id from the question's words, kept once a question has one. */
function idFor(draft: Draft, taken: Set<string>): string {
  if (draft.id) return draft.id;
  const words = draft.label
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .split(/\s+/)
    .slice(0, 3);
  let base = words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join("") || "question";
  if (!/^[A-Za-z]/.test(base)) base = `q${base}`;
  let id = base.slice(0, 32);
  for (let n = 2; taken.has(id); n += 1) id = `${base.slice(0, 30)}${n}`;
  return id;
}

function slug(label: string, taken: Set<string>): string {
  let base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 30) || "option";
  if (!/^[a-z]/.test(base)) base = `o-${base}`;
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

function FormDialog({ form, onClose, onDone }: { form: IntakeForm | null; onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useTranslation("settings");
  const [name, setName] = useState(form?.name ?? "");
  const [fields, setFields] = useState<Draft[]>(form ? form.fields.map(draftOf) : [draftOf()]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const change = (key: number, patch: Partial<Draft>) => setFields((all) => all.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  const move = (index: number, by: number) =>
    setFields((all) => {
      const next = [...all];
      const [taken] = next.splice(index, 1);
      next.splice(index + by, 0, taken!);
      return next;
    });

  const touched = useTouched<string>();
  const wrongName = name.trim() ? null : t("form.nameNeeded");
  /** What is wrong with a question, by the field to put right. */
  const wrongIn = (f: Draft) => ({
    [`${f.key}.label`]: f.label.trim() ? null : t("form.needsWords"),
    [`${f.key}.options`]: f.kind === "choice" && f.options.split("\n").filter((o) => o.trim()).length < 2 ? t("form.needsOptions") : null,
    [`${f.key}.range`]: f.kind === "number" && !(Number(f.min) <= Number(f.max)) ? t("form.needsRange") : null,
  });
  const wrong: Record<string, string | null> = Object.assign({ name: wrongName }, ...fields.map(wrongIn));
  const said = (id: string) => touched.said(id, wrong[id] ?? null);

  async function submit() {
    setBusy(true);
    setFailure(null);
    const ids = new Set<string>();
    const body = {
      name: name.trim(),
      fields: fields.map((f) => {
        const id = idFor(f, ids);
        ids.add(id);
        const optionIds = new Set<string>();
        return {
          id,
          kind: f.kind,
          label: f.label.trim(),
          required: f.required,
          ...(f.hint.trim() ? { hint: f.hint.trim() } : {}),
          ...(f.kind === "choice"
            ? {
                options: f.options
                  .split("\n")
                  .map((o) => o.trim())
                  .filter(Boolean)
                  .map((label) => ({ id: slug(label, optionIds), label })),
              }
            : {}),
          ...(f.kind === "number" ? { min: Number(f.min), max: Number(f.max) } : {}),
        };
      }),
    };
    try {
      if (form) {
        await api(`/admin/intake-forms/${encodeURIComponent(form.intakeFormId)}`, { method: "PUT", json: body });
      } else {
        await api("/admin/intake-forms", { method: "POST", json: body });
      }
      onDone(form ? t("form.saved", { name: body.name, n: form.version + 1 }) : t("form.added", { name: body.name }));
    } catch (caught) {
      setFailure(`${sentence(caught instanceof Error ? caught.message : t("notSaved"))} ${t("nothingChanged")}`);
      setBusy(false);
    }
  }

  return (
    <FormSheet
      title={form?.name ?? t("form.new")}
      lede={t(form ? "form.lede" : "form.newLede")}
      icon={Clipboard}
      fresh={!form}
      fields={touched}
      busy={busy}
      failure={failure}
      save={t(form ? "form.save" : "forms.add")}
      onSave={() => void submit()}
      onClose={onClose}
      parts={[
        {
          id: "questions",
          label: t("form.questions"),
          wrong,
          body: (
            <>
              <Field
                label={t("form.name")}
                placeholder=" "
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                {...touched.leaving("name")}
                error={said("name")}
              />
              <h3>{t("form.questions")}</h3>
              <ol className="set-questions">
                {fields.map((f, index) => (
                  <li key={f.key}>
                    <div className="set-question-top">
                      <b aria-hidden="true">{index + 1}</b>
                      <RippleButton
                        className="icon-button"
                        aria-label={t("form.up")}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowLeft size={18} className="turn-up" />
                      </RippleButton>
                      <RippleButton
                        className="icon-button"
                        aria-label={t("form.down")}
                        disabled={index === fields.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowLeft size={18} className="turn-down" />
                      </RippleButton>
                      <RippleButton
                        className="icon-button"
                        aria-label={t("form.remove")}
                        disabled={fields.length === 1}
                        onClick={() => setFields((all) => all.filter((x) => x.key !== f.key))}
                      >
                        <Close size={18} />
                      </RippleButton>
                    </div>
                    <Field
                      label={t("form.question")}
                      placeholder=" "
                      value={f.label}
                      maxLength={160}
                      onChange={(e) => change(f.key, { label: e.target.value })}
                      {...touched.leaving(`${f.key}.label`)}
                      error={said(`${f.key}.label`)}
                    />
                    <Pick
                      label={t("form.kind")}
                      value={f.kind}
                      options={KINDS.map((id) => ({ id, label: t(`form.kinds.${id}`) }))}
                      onChange={(kind) => change(f.key, { kind: kind as IntakeField["kind"] })}
                    />
                    {f.kind === "choice" && (
                      <Area
                        label={t("form.options")}
                        value={f.options}
                        onChange={(e) => change(f.key, { options: e.target.value })}
                        {...touched.leaving(`${f.key}.options`)}
                        error={said(`${f.key}.options`)}
                      />
                    )}
                    {f.kind === "number" && (
                      <div className="people-pair" {...touched.leaving(`${f.key}.range`)}>
                        <Field
                          label={t("form.lowest")}
                          placeholder=" "
                          inputMode="numeric"
                          value={f.min}
                          onChange={(e) => change(f.key, { min: e.target.value.replace(/\D/g, "") })}
                        />
                        <Field
                          label={t("form.highest")}
                          placeholder=" "
                          inputMode="numeric"
                          value={f.max}
                          onChange={(e) => change(f.key, { max: e.target.value.replace(/\D/g, "") })}
                          error={said(`${f.key}.range`)}
                        />
                      </div>
                    )}
                    <Field
                      label={t("form.help")}
                      placeholder=" "
                      value={f.hint}
                      maxLength={200}
                      onChange={(e) => change(f.key, { hint: e.target.value })}
                    />
                    <Checkbox checked={f.required} onChange={(required) => change(f.key, { required })}>
                      {t("form.required")}
                    </Checkbox>
                  </li>
                ))}
              </ol>
              <RippleButton
                className="people-pill set-here"
                disabled={fields.length >= MAX_QUESTIONS}
                onClick={() => setFields((all) => [...all, draftOf()])}
              >
                <Plus size={16} />
                {t("form.addQuestion")}
              </RippleButton>
            </>
          ),
        },
      ]}
    />
  );
}
