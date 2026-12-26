/**
 * Where Google returns a patient (FR-ACC-02). Amplify trades the code in the
 * address for tokens in the background; the session provider hears the
 * result and resolves the patient through GET /me. This screen only waits,
 * and says so if Google or Cognito refused.
 */

import { Hub } from "aws-amplify/utils";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";

import { returnTo } from "../auth/returnTo";
import { useSession } from "../auth/session";
import { Notice } from "../components/controls";
import { EntryPage } from "../components/EntryPage";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { Unreachable } from "../components/Unreachable";

export function AuthCallback() {
  const { t } = useTranslation("signUp");
  const { state } = useSession();
  const [failed, setFailed] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("error_description") ?? params.get("error");
  });

  useEffect(
    () =>
      Hub.listen("auth", ({ payload }) => {
        if (payload.event === "signInWithRedirect_failure") {
          setFailed(t("google.failed"));
        }
      }),
    [t],
  );

  if (state.status === "signed-in") return <Navigate to={returnTo.path("patient")} replace />;
  if (state.status === "unreachable") return <Unreachable audience="patient" />;

  const problem = failed ?? (state.status === "unresolved" ? state.message : null);
  return (
    <EntryPage title={t(problem ? "google.stopped" : "google.title")} lede={t(problem ? "google.stoppedLede" : "google.lede")}>
      {problem ? (
        <div className="entry-form entry-wait">
          <Notice tone="error">{problem}</Notice>
          <Link className="entry-go" to="/sign-in">
            {t("google.back")}
          </Link>
        </div>
      ) : (
        <div className="entry-form entry-wait">
          <LoadingIndicator size={52} contained label={t("google.title")} />
        </div>
      )}
    </EntryPage>
  );
}
