/**
 * Correct a clinician's professional details (2026-10-07): the specialty, the
 * year on the Order's roll, the Ordre number and the languages they consult
 * in. A typo made at creation or in an import ("General Practioner") was on
 * the directory for good. Only what changed is sent; patients see it at once.
 *
 * The name, mobile and unit are not here: the name and mobile are the
 * person's own (their account page), and the unit is fixed at creation.
 */

import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { Stethoscope } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { Broken, Go, reasonOf, Sheet, useTouched } from "./people";
import { type Professional, PROFESSIONAL, type ProfessionalField, ProfessionalFields, wrongProfessional } from "./ProfessionalFields";

interface Details {
  staffId: string;
  specialty: string | null;
  registrationYear: number | null;
  ordreNumber: string | null;
  languages: string[];
}

export function ClinicianDetails({
  staffId,
  name,
  onClose,
  onDone,
}: {
  staffId: string;
  name: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const [found, setFound] = useState<Details | null>(null);
  const [now, setNow] = useState<Professional>({ specialty: "", registrationYear: "", ordreNumber: "", languages: [] });
  const [broken, setBroken] = useState(false);
  const [again, setAgain] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = useTouched<ProfessionalField>();

  useEffect(() => {
    let live = true;
    setBroken(false);
    api<Details>(`/admin/staff/${encodeURIComponent(staffId)}/clinician`)
      .then((details) => {
        if (!live) return;
        setFound(details);
        setNow({
          specialty: details.specialty ?? "",
          registrationYear: details.registrationYear ? String(details.registrationYear) : "",
          ordreNumber: details.ordreNumber ?? "",
          languages: details.languages,
        });
      })
      .catch(() => live && setBroken(true));
    return () => {
      live = false;
    };
  }, [staffId, again]);

  const changes = (): Record<string, unknown> => {
    if (!found) return {};
    const out: Record<string, unknown> = {};
    if (now.specialty.trim() !== (found.specialty ?? "")) out.specialty = now.specialty.trim();
    if (Number(now.registrationYear) !== found.registrationYear) out.registrationYear = Number(now.registrationYear);
    if (now.ordreNumber.trim() !== (found.ordreNumber ?? "")) out.ordreNumber = now.ordreNumber.trim() || null;
    if ([...now.languages].sort().join() !== [...found.languages].sort().join()) out.languages = now.languages;
    return out;
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (Object.values(wrongProfessional(now, false)).some(Boolean)) return fields.refuse([...PROFESSIONAL]);
    const changed = changes();
    if (!Object.keys(changed).length) return onClose();
    setBusy(true);
    setFailure(null);
    try {
      await api(`/admin/staff/${encodeURIComponent(staffId)}/clinician`, { method: "PATCH", json: changed });
      onDone(t("said.corrected", { name }));
    } catch (caught) {
      setFailure(t("people:nothingChanged", { reason: reasonOf(caught, t("people:unknown")) }));
      setBusy(false);
    }
  }

  return (
    <Sheet
      title={t("details.title", { name })}
      lede={t("details.lede")}
      icon={Stethoscope}
      held={busy}
      onClose={onClose}
      foot={
        <>
          <RippleButton className="people-pill" disabled={busy} onClick={onClose}>
            {t("people:cancel")}
          </RippleButton>
          <Go form="clinician-details-form" text={t("details.save")} busyText={t("people:saving")} busy={busy} disabled={!found} />
        </>
      }
    >
      {broken ? (
        <Broken icon={Stethoscope} title={t("details.broken")} again={() => setAgain((n) => n + 1)} />
      ) : !found ? (
        <LoadingPane label={t("details.loading")} />
      ) : (
        <form id="clinician-details-form" ref={fields.form} className="people-form" onSubmit={(event) => void save(event)} noValidate>
          <ProfessionalFields value={now} onChange={setNow} ordreNeeded={false} fields={fields} also={found.languages} />
          {failure && <Notice tone="error">{failure}</Notice>}
        </form>
      )}
    </Sheet>
  );
}
