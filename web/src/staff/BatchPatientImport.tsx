/** Many patients at once from a spreadsheet (2026-10-01): each a minimal record, as New patient makes one. */

import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { downloadPatientTemplate, type ParsedPatientRow, parsePatientExcel } from "../utils/excelImport";
import { Shield } from "../components/icons";
import { ImportSheet } from "./ImportSheet";
import type { RegisterEntry } from "./Patients";

export function BatchPatientImport({ onClose, onDone }: { onClose: () => void; onDone: (createdCount: number) => void }) {
  const { t } = useTranslation("patients");
  return (
    <ImportSheet<ParsedPatientRow, RegisterEntry>
      words="patients"
      template={downloadPatientTemplate}
      parse={async (file) => {
        // Without the register, a number already on it is caught when the row is saved.
        const known = await api<{ results?: RegisterEntry[] }>("/patients").catch(() => ({ results: [] }));
        return (await parsePatientExcel(file, undefined, known.results ?? [])).rows;
      }}
      line={(row) => [row.dateOfBirth]}
      save={(row) =>
        api<RegisterEntry>("/patients", {
          method: "POST",
          json: {
            givenName: row.givenName,
            familyName: row.familyName,
            phoneE164: row.phoneE164,
            ...(row.dateOfBirth ? { dateOfBirth: row.dateOfBirth } : {}),
          },
        })
      }
      made={(all) => (
        <>
          <p className="people-note">
            <Shield size={18} />
            {t("notice.imported")}
          </p>
          <ul className="people-rows">
            {all.map(({ row, made }) => (
              <li key={row.rowNumber} className="people-row">
                <b>
                  {row.givenName} {row.familyName}
                </b>
                <span>{[made.patientNumber, row.phoneRaw].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      onClose={onClose}
      onDone={onDone}
    />
  );
}
