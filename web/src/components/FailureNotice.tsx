/**
 * A failed read, in words, with a way to try again. For a screen that could
 * not load at all; a form that failed to send keeps its own notice so that
 * what the person typed stays where it is.
 */

import { useTranslation } from "react-i18next";

import "../i18n";
import { Notice } from "./controls";

export function FailureNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation("common");
  return (
    <Notice tone="error">
      {message}{" "}
      <button type="button" className="link" onClick={onRetry}>
        {t("tryAgain")}
      </button>
    </Notice>
  );
}
