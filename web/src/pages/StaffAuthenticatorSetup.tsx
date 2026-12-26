/**
 * Setting up an administrator's authenticator (FR-ACC-11), in two steps: add
 * Atria to the app, then enter the code it shows.
 *
 * The API holds an administrator's powers back until their sign-in carries an
 * authenticator, so this is the first thing the console asks, and nothing else
 * in it opens until it is done. Refreshing the session straight away gives the
 * token that says so.
 *
 * A phone cannot scan its own screen, so there a button hands the key to the
 * authenticator app instead of a QR code.
 */

import { fetchAuthSession, setUpTOTP, updateMFAPreference, verifyTOTPSetup } from "aws-amplify/auth";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Me } from "../api/client";
import { messageFor } from "../auth/errors";
import { useSession } from "../auth/session";
import { CodeInput, isComplete } from "../components/CodeInput";
import { Notice } from "../components/controls";
import { EntryPage, GoButton } from "../components/EntryPage";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { useTouched } from "../components/useTouched";
import { Secret } from "../staff/people";

const ISSUER = "Atria";

/** The key in groups of four, which is how an authenticator app asks for it. */
export function grouped(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

type Setup = { status: "loading" } | { status: "ready"; secret: string; uri: string; qr: string } | { status: "failed"; message: string };

export function StaffAuthenticatorSetup({ me }: { me: Me }) {
  const { t } = useTranslation("signIn");
  const { refresh, signOut } = useSession();
  const [setup, setSetup] = useState<Setup>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [at, setAt] = useState(0);
  const [code, setCode] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const { form, refuse } = useTouched<never>();
  const account = me.email ?? [me.givenName, me.familyName].filter(Boolean).join(" ");

  useEffect(() => {
    let live = true;
    setSetup({ status: "loading" });
    setUpTOTP()
      .then(async (details) => {
        const uri = details.getSetupUri(ISSUER, account || undefined).toString();
        const { default: QRCode } = await import("qrcode");
        const qr = await QRCode.toDataURL(uri, { margin: 1, width: 368, errorCorrectionLevel: "M" });
        if (live) setSetup({ status: "ready", secret: details.sharedSecret, uri, qr });
      })
      .catch((caught: unknown) => live && setSetup({ status: "failed", message: messageFor(caught) }));
    return () => {
      live = false;
    };
  }, [account, attempt]);

  function fail(message: string) {
    setError(message);
    setPhase("idle");
    refuse([]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase !== "idle" || setup.status === "loading") return;
    if (setup.status === "failed") return setAttempt(attempt + 1);
    if (at === 0) return setAt(1);
    setError(null);
    if (!isComplete(code)) return fail(t("signUp:verify.incomplete"));
    setPhase("working");
    try {
      await verifyTOTPSetup({ code });
      await updateMFAPreference({ totp: "PREFERRED" });
      setPhase("done");
      navigator.vibrate?.(12);
      // A fresh token is the one that carries the authenticator.
      await fetchAuthSession({ forceRefresh: true });
      const next = await refresh("staff");
      if (next.status === "unreachable") fail(t("errors.NetworkError"));
    } catch (caught) {
      setCode("");
      fail(messageFor(caught, "authenticator"));
    }
  }

  const back = () => {
    setError(null);
    setCode("");
    setAt(0);
  };
  return (
    <EntryPage
      staff
      title={t(at === 0 ? "console.setup.title" : "console.setup.codeTitle")}
      lede={t(at === 0 ? "console.setup.lede" : "console.setup.codeLede")}
      link={{ onClick: () => void signOut(), text: t("console.signOut") }}
      step={{ at, of: 2, onBack: at === 0 ? undefined : back }}
      help={t(at === 0 ? "console.setup.why" : "console.setup.help")}
    >
      <form ref={form} className="people-form entry-form" onSubmit={submit} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        {at === 0 && setup.status === "failed" && <Notice tone="error">{setup.message}</Notice>}
        {at === 0 && setup.status !== "failed" && (
          <div className="entry-totp">
            <div className="entry-qr">
              {setup.status === "ready" ? (
                <img src={setup.qr} width="184" height="184" alt={t("console.setup.qr")} />
              ) : (
                <LoadingIndicator size={40} label={t("console.setup.loading")} />
              )}
            </div>
            <div className="entry-key">
              {setup.status === "ready" && (
                <>
                  <a className="entry-other" href={setup.uri}>
                    {t("console.setup.open")}
                  </a>
                  <Secret label={t("console.setup.key")} value={setup.secret} shown={grouped(setup.secret)} mono />
                </>
              )}
            </div>
          </div>
        )}
        {at === 1 && <CodeInput value={code} onChange={setCode} label={t("console.code.label")} invalid={Boolean(error)} />}
        <div className="entry-dock">
          <GoButton phase={phase} going={t("signUp:verify.going")} done={t("console.setup.done")}>
            {t(setup.status === "failed" ? "console.setup.again" : at === 0 ? "signUp:next" : "console.setup.go")}
          </GoButton>
        </div>
      </form>
    </EntryPage>
  );
}
