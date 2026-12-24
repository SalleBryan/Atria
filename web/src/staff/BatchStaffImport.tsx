/**
 * Many staff accounts at once from a spreadsheet (2026-10-01). Each new
 * account's temporary password is shown once, here, and in the PDF made from
 * the same screen.
 */

import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { Download } from "../components/icons";
import { downloadBatchStaffPdf } from "../utils/credentialPdf";
import { downloadStaffTemplate, type ParsedStaffRow, parseStaffExcel } from "../utils/excelImport";
import { useStaffData } from "./data";
import { ImportSheet } from "./ImportSheet";
import { Secret } from "./people";

interface Made {
  signInName: string;
  temporaryPassword: string;
}

export function BatchStaffImport({ onClose, onDone }: { onClose: () => void; onDone: (createdCount: number) => void }) {
  const { t } = useTranslation(["staffAccounts", "people"]);
  const { state: directory } = useStaffData();
  const clinics = directory.status === "ready" ? directory.data.clinics : [];

  return (
    <ImportSheet<ParsedStaffRow, Made>
      words="staffAccounts"
      template={() => downloadStaffTemplate(clinics)}
      parse={async (file) => {
        // Without the list, a number or email already in use is caught when the row is saved.
        const known = await api<{ accounts?: { phoneE164?: string; email?: string; signInName?: string }[] }>(
          "/admin/staff?limit=50",
        ).catch(() => ({ accounts: [] }));
        return (await parseStaffExcel(file, clinics, undefined, known.accounts ?? [])).rows;
      }}
      line={(row) => [row.role ? t(`role.${row.role}`) : row.roleLabel, row.clinicName ?? row.email, row.specialty]}
      save={(row) =>
        api<Made>("/admin/staff", {
          method: "POST",
          json: {
            givenName: row.givenName,
            familyName: row.familyName,
            phoneE164: row.phoneE164,
            roles: [row.role],
            ...(row.email ? { email: row.email } : {}),
            ...(row.employeeNumber ? { employeeNumber: row.employeeNumber } : {}),
            ...(row.clinicId ? { clinicId: row.clinicId } : {}),
            ...(row.role === "CLINICIAN"
              ? {
                  specialty: row.specialty,
                  registrationYear: row.registrationYear,
                  ordreNumber: row.ordreNumber,
                  languages: row.languages,
                }
              : {}),
          },
        })
      }
      made={(all) =>
        all.length > 0 && (
          <>
            <Notice>{t("created.note")}</Notice>
            <RippleButton
              className="people-pill people-wide"
              onClick={() =>
                downloadBatchStaffPdf(
                  all.map(({ row, made }) => ({
                    name: `${row.givenName} ${row.familyName}`.trim(),
                    role: row.roleLabel,
                    unit: row.clinicName ?? "All units",
                    signInName: made.signInName,
                    temporaryPassword: made.temporaryPassword,
                    email: row.email,
                    phone: row.phoneE164,
                  })),
                )
              }
            >
              <Download size={17} />
              {t("people:secret.pdf")}
            </RippleButton>
            {all.map(({ row, made }) => (
              <section key={row.rowNumber} className="people-person">
                <h3>
                  {row.givenName} {row.familyName}
                </h3>
                <Secret label={t("people:secret.signIn")} value={made.signInName} />
                <Secret label={t("people:secret.password")} value={made.temporaryPassword} mono />
              </section>
            ))}
          </>
        )
      }
      onClose={onClose}
      onDone={onDone}
    />
  );
}
