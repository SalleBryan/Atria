/**
 * A copy of what the hospital holds about a patient, or about a child they
 * look after, to keep (FR-PRV-03, ADR 0042). They choose a document to read
 * or an Excel workbook; both are made in the browser from one answer.
 */

import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api/client";
import { describeFailure } from "../api/failure";
import { useSession } from "../auth/session";
import { ChangeButton, Setting } from "../components/AccountPage";
import { Choice } from "../components/Choice";
import { Notice } from "../components/controls";
import { Download } from "../components/icons";
import { SelectMenu } from "../components/Pickers";
import { Go, Sheet } from "../components/Sheet";
import { type MyData, saveMyData } from "../utils/myDataExport";
import { useChildren } from "./children";

export function MyDataRow({ onSaid }: { onSaid: (said: string | null) => void }) {
  const { t } = useTranslation("myData");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Setting
        title={t("title")}
        sub={t("sub")}
        end={
          <ChangeButton
            onClick={() => {
              onSaid(null);
              setOpen(true);
            }}
          >
            {t("button")}
          </ChangeButton>
        }
      />
      {open && (
        <GetCopy
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            onSaid(t("sheet.done"));
          }}
        />
      )}
    </>
  );
}

function GetCopy({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation(["myData", "home", "visitPage", "feedback"]);
  const { state: session } = useSession();
  const { state } = useChildren();
  const mine = session.status === "signed-in" ? session.me.patientProfileId : undefined;
  // A child who has come of age has a record that is theirs alone.
  const children = state.status === "ready" ? state.data.children.filter((c) => !c.ofAge) : [];
  const [whose, setWhose] = useState("me");
  const [as, setAs] = useState<"pdf" | "xlsx">("pdf");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  async function get(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    try {
      const copy = await api<MyData>("/me/export", { method: "POST", json: { patientProfileId: whose === "me" ? mine : whose } });
      await saveMyData(as, copy, { t, lng: i18n.resolvedLanguage ?? i18n.language });
      onDone();
    } catch (caught) {
      setFailure(describeFailure(caught).text);
      setBusy(false);
    }
  }
  return (
    <Sheet
      icon={Download}
      title={t("title")}
      lede={t("sheet.lede")}
      held={busy}
      onClose={onClose}
      foot={<Go form="get-my-data" text={t("sheet.get")} busyText={t("sheet.getting")} busy={busy} />}
    >
      <form id="get-my-data" className="people-form" onSubmit={(event) => void get(event)}>
        {children.length > 0 && (
          <div className="field field-filled">
            <span className="field-label">{t("sheet.whose")}</span>
            <SelectMenu
              label={t("sheet.whose")}
              className="people-select"
              value={whose}
              options={[
                { id: "me", label: t("sheet.me") },
                ...children.map((c) => ({ id: c.patientProfileId, label: [c.givenName, c.familyName].filter(Boolean).join(" ") })),
              ]}
              onChange={setWhose}
            />
          </div>
        )}
        <Choice
          label={t("sheet.as")}
          said={t(`sheet.${as}Said`)}
          value={as}
          options={[
            { id: "pdf", label: t("sheet.pdf") },
            { id: "xlsx", label: t("sheet.xlsx") },
          ]}
          onChange={setAs}
        />
        <Notice tone="info">{t("sheet.private")}</Notice>
        <p className="account-note">{t("sheet.logged")}</p>
        {failure && <Notice tone="error">{failure}</Notice>}
      </form>
    </Sheet>
  );
}
