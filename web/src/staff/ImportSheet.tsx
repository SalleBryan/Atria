/**
 * Many people at once from a spreadsheet: choose the file, check its rows,
 * watch it run, see what came of it. Patients and staff accounts each say how
 * a row is read, shown and saved (BatchPatientImport.tsx, BatchStaffImport.tsx).
 */

import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { atItsPace } from "../api/failure";
import { Notice, RippleButton } from "../components/controls";
import { CheckMark, Download, Upload, Users } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { Go, reasonOf, Sheet } from "./people";

interface Row {
  rowNumber: number;
  givenName: string;
  familyName: string;
  phoneRaw: string;
  valid: boolean;
  errors: string[];
}

export function ImportSheet<R extends Row, Made>({
  words,
  template,
  parse,
  line,
  save,
  made: showMade,
  onClose,
  onDone,
}: {
  /** The namespace whose `import.*` strings name what is imported. */
  words: "patients" | "staffAccounts";
  template: () => Promise<void>;
  parse: (file: File) => Promise<R[]>;
  /** What a row holds besides the name and the mobile. */
  line: (row: R) => (string | null)[];
  save: (row: R) => Promise<Made>;
  /** What to show of those that went through. */
  made: (all: { row: R; made: Made }[]) => ReactNode;
  onClose: () => void;
  onDone: (count: number) => void;
}) {
  const { t } = useTranslation([words, "people"]);
  const [step, setStep] = useState<"choose" | "check" | "running" | "done">("choose");
  const [rows, setRows] = useState<R[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [at, setAt] = useState(0);
  const [saved, setSaved] = useState<{ row: R; made: Made }[]>([]);
  const [missed, setMissed] = useState<{ row: R; reason: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const good = rows.filter((r) => r.valid);
  const wrong = rows.length - good.length;
  const name = (row: R) => `${row.givenName} ${row.familyName}`.trim() || t("people:import.row", { row: row.rowNumber });

  async function read(file: File | undefined) {
    if (!file) return;
    setFailure(null);
    setReading(true);
    try {
      const found = await parse(file);
      if (!found.length) setFailure(t("people:import.empty"));
      else {
        setRows(found);
        setStep("check");
      }
    } catch {
      setFailure(t("people:import.unread"));
    } finally {
      setReading(false);
    }
  }

  async function run() {
    setStep("running");
    const through: { row: R; made: Made }[] = [];
    const not: { row: R; reason: string }[] = [];
    for (const [i, row] of good.entries()) {
      setAt(i + 1);
      try {
        through.push({ row, made: await atItsPace(() => save(row)) });
      } catch (caught) {
        not.push({ row, reason: reasonOf(caught, t("people:unknown")) });
      }
    }
    setSaved(through);
    setMissed(not);
    setStep("done");
  }

  if (step === "running")
    return (
      <Sheet title={t("import.running")} icon={Users} held onClose={onClose}>
        <div className="people-running">
          <LoadingIndicator size={48} label={t("import.running")} />
          <p aria-live="polite">{t("people:import.progress", { current: at, total: good.length })}</p>
          <span className="unit-load" aria-hidden="true">
            <span style={{ width: `${(at / Math.max(1, good.length)) * 100}%` }} />
          </span>
        </div>
      </Sheet>
    );

  if (step === "done")
    return (
      <Sheet
        title={t("import.finished", { count: saved.length })}
        lede={saved.length ? t("import.finishedBody") : undefined}
        icon={Users}
        done={saved.length > 0}
        held
        onClose={onClose}
        foot={<Go text={t("people:done")} onClick={() => onDone(saved.length)} />}
      >
        {missed.length > 0 && (
          <>
            <Notice tone="error">{t("import.failed", { count: missed.length })}</Notice>
            <ul className="people-rows">
              {missed.map(({ row, reason }) => (
                <li key={row.rowNumber} className="people-row people-row-wrong">
                  <b>{name(row)}</b>
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {showMade(saved)}
      </Sheet>
    );

  if (step === "check")
    return (
      <Sheet
        title={t("import.check")}
        icon={Users}
        onClose={onClose}
        foot={
          <>
            <RippleButton className="people-pill" onClick={() => setStep("choose")}>
              {t("people:import.another")}
            </RippleButton>
            <Go text={t("import.do", { count: good.length })} disabled={!good.length} onClick={() => void run()} />
          </>
        }
      >
        <p className="hospital-flags">
          <span className="desk-standing desk-standing-confirmed">{t("people:import.ready", { count: good.length })}</span>
          {wrong > 0 && <span className="desk-standing desk-standing-awaiting">{t("people:import.wrong", { count: wrong })}</span>}
        </p>
        {wrong > 0 && <Notice>{t("people:import.skip")}</Notice>}
        <ul className="people-rows" aria-label={t("people:import.rows")}>
          {/* What needs correcting first, then the rest as the file has them. */}
          {[...rows]
            .sort((a, b) => Number(a.valid) - Number(b.valid))
            .map((row) => (
              <li key={row.rowNumber} className={`people-row${row.valid ? "" : " people-row-wrong"}`}>
                <b>{name(row)}</b>
                <span>{[t("people:import.row", { row: row.rowNumber }), row.phoneRaw, ...line(row)].filter(Boolean).join(" · ")}</span>
                {row.valid ? (
                  <i>
                    <CheckMark size={14} />
                    {t("people:import.rowReady")}
                  </i>
                ) : (
                  row.errors.map((error) => <em key={error}>{error}</em>)
                )}
              </li>
            ))}
        </ul>
      </Sheet>
    );

  return (
    <Sheet title={t("import.title")} lede={t("import.lede")} icon={Upload} onClose={onClose}>
      <div className="unit-week people-template">
        <Download size={20} />
        <span>
          <b>{t("people:import.template")}</b>
          {t("import.templateBody")}
        </span>
        <RippleButton className="people-pill" onClick={() => void template()}>
          {t("people:import.templateDo")}
        </RippleButton>
      </div>
      <RippleButton
        className={`people-drop${over ? " people-drop-over" : ""}`}
        disabled={reading}
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void read(event.dataTransfer.files[0]);
        }}
      >
        {reading ? <LoadingIndicator size={34} label={t("people:import.drop")} /> : <Upload size={30} />}
        <b>{t("people:import.drop")}</b>
        <span>{t("people:import.kinds")}</span>
      </RippleButton>
      <input
        ref={input}
        type="file"
        accept=".xlsx, .xls"
        hidden
        aria-label={t("people:import.drop")}
        onChange={(event) => {
          void read(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {failure && <Notice tone="error">{failure}</Notice>}
    </Sheet>
  );
}
