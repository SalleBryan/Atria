/** Day, week, month or year: how much of the schedule a page shows (FR-VIS-09). */

import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { SelectMenu } from "../components/Pickers";
import { type Range, RANGES, scheduleAt } from "./densityRules";

export function RangeMenu({ range, ...at }: { range: Range; date: string; clinic?: string | null; clinician?: string | null }) {
  const { t } = useTranslation("months");
  const navigate = useNavigate();
  return (
    <SelectMenu
      className="top-when range-menu"
      label={t("show")}
      value={range}
      width={180}
      options={RANGES.map((id) => ({ id, label: t(`range.${id}`) }))}
      onChange={(id) => id !== range && navigate(scheduleAt(id as Range, at))}
    />
  );
}
