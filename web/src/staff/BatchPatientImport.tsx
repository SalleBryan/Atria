/** Many patients at once from a spreadsheet (2026-10-01): each a minimal record, as New patient makes one. */

import { api } from "../api/client";
import { downloadPatientTemplate, type ParsedPatientRow, parsePatientExcel } from "../utils/excelImport";
import { ImportSheet } from "./ImportSheet";
import type { RegisterEntry } from "./Patients";

export function BatchPatientImport({ onClose, onDone }: { onClose: () => void; onDone: (createdCount: number) => void }) {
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
      )}
      onClose={onClose}
      onDone={onDone}
    />
  );
}
