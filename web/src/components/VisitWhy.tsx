/**
 * Why staff cancel or move a visit (FR-VIS-05), one of a few reasons and never
 * chosen for them. Each says whose doing it is; "Other" asks outright.
 */

import { useId } from "react";
import { useTranslation } from "react-i18next";

import { RippleButton } from "./controls";
import type { Side, VisitReason } from "./visitReasons";

export function VisitWhy({
  reasons,
  reason,
  onReason,
  whose,
  whoseLabel = whose,
  sides,
  side,
  onSide,
}: {
  reasons: readonly VisitReason[];
  reason: VisitReason | null;
  onReason: (reason: VisitReason) => void;
  /** Asked for "Other" alone. */
  whose: string;
  whoseLabel?: string;
  sides: Record<Side, string>;
  side: Side | null;
  onSide: (side: Side) => void;
}) {
  const { t } = useTranslation("visitPage");
  const id = useId();
  return (
    <div className="visit-why">
      <h3 id={id}>{t("reason.label")}</h3>
      <div className="visit-reasons" role="radiogroup" aria-labelledby={id}>
        {reasons.map((option) => (
          <RippleButton
            key={option.key}
            role="radio"
            aria-checked={reason === option}
            className={reason === option ? "visit-reason-on" : undefined}
            onClick={() => onReason(option)}
          >
            {t(`reason.${option.key}`)}
          </RippleButton>
        ))}
      </div>
      {reason?.by === null && (
        <div className="visit-whose" role="radiogroup" aria-label={whoseLabel}>
          <span>{whose}</span>
          <div className="visit-reasons">
            {(["PATIENT", "CLINIC"] as const).map((choice) => (
              <RippleButton
                key={choice}
                role="radio"
                aria-checked={side === choice}
                className={side === choice ? "visit-reason-on" : undefined}
                onClick={() => onSide(choice)}
              >
                {sides[choice]}
              </RippleButton>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
