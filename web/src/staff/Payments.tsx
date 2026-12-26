/**
 * Payments: the mobile payments nobody has answered for (ADR 0035).
 *
 * Reached from the page a day starts on, and only while there is one: a
 * payment the service settles never comes here. The oldest is first, each on
 * its own card with what to do about it. Checking again asks the payment
 * service; closing one takes a few words and never marks the visit paid.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";

import { api, ApiError, type Me } from "../api/client";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Check, Clock, Undo, Wallet } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { useTier } from "../layout/fit";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { can, roleOf, useStaffData } from "./data";
import { Broken, PageHead, Said } from "./logParts";
import { type PaymentAnswer, type UnresolvedPayment, usePayments } from "./paymentsView";
import { AskSheet } from "./QueueSheets";
import { Snackbar } from "./Snackbar";

export function Payments() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  if (!can(roleOf(state.me), "payment.resolve")) return <Navigate to="/console" replace />;
  return <Unresolved me={state.me} />;
}

function Unresolved({ me }: { me: Me }) {
  const { t, i18n } = useTranslation(["payments", "patient"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const wide = useTier() === "desktop";
  const admin = roleOf(me) === "TENANT_ADMIN";
  const { state: directory } = useStaffData();
  const { live, again } = usePayments(me);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [closing, setClosing] = useState<UnresolvedPayment | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  /** Dealt with here, and out of the way before the list is read again. */
  const [gone, setGone] = useState<string[]>([]);

  const units = directory.status === "ready" ? directory.data.clinics : [];
  const unitOf = (id: string | null) => units.find((c) => c.clinicId === id)?.name ?? null;
  const nameOf = (p: UnresolvedPayment) => [p.patient.givenName, p.patient.familyName].filter(Boolean).join(" ") || t("unknown");
  const amountOf = (p: UnresolvedPayment) =>
    `${new Intl.NumberFormat(lng.startsWith("fr") ? "fr-FR" : "en-GB").format(p.amountMinor)}\u00a0${p.currency}`;
  const words = (p: UnresolvedPayment) => ({ name: nameOf(p), amount: amountOf(p) });

  const listed = live.status === "ready" ? (live.data?.payments ?? []).filter((p) => !gone.includes(p.paymentId)) : [];
  const twice = listed.filter((p) => p.reason === "PAID_AGAIN").length;

  const send = (p: UnresolvedPayment, what: "check" | "close", json?: object) =>
    api<PaymentAnswer>(`/payments/${encodeURIComponent(p.paymentId)}/${what}`, { method: "POST", json: json ?? {} });

  async function check(p: UnresolvedPayment) {
    setBusy(p.paymentId);
    setFailed(null);
    try {
      const answer = await send(p, "check");
      if (!answer.listed) setGone((was) => [...was, p.paymentId]);
      setSaid(t(answer.paid && !answer.listed ? "said.paid" : answer.listed ? "said.still" : "said.unpaid", words(p)));
    } catch {
      setFailed(t("noAnswer"));
    } finally {
      setBusy(null);
    }
  }

  async function close(p: UnresolvedPayment, note: string) {
    setRefused(null);
    try {
      await send(p, "close", { note });
    } catch (caught) {
      // Somebody else, or the payment service itself, dealt with it first.
      if (!(caught instanceof ApiError && caught.status === 409)) return setRefused(t("notClosed"));
    }
    setGone((was) => [...was, p.paymentId]);
    setClosing(null);
    setSaid(t(`said.${p.reason}`, words(p)));
  }

  const ways = (
    <ul className="pay-ways" aria-label={t("ways.label")}>
      <li>
        <Clock size={19} />
        {t("ways.check")}
      </li>
      <li>
        <Alert size={19} />
        {t("ways.close")}
      </li>
      {twice > 0 && (
        <li>
          <Undo size={19} />
          {t("ways.back")}
        </li>
      )}
    </ul>
  );

  return (
    <div className={`desk unit log${admin ? " hospital" : ""}`}>
      <PageHead title={t("title")} />
      {failed && <Notice tone="error">{failed}</Notice>}
      {live.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : live.status === "failed" ? (
        <Broken icon={Wallet} title={t("broken")} again={again} />
      ) : !listed.length ? (
        <EmptyState icon={Check} title={t("none.title")} body={t("none.body")}>
          <Link className="account-change" to="/console">
            {t("none.do")}
          </Link>
        </EmptyState>
      ) : (
        <div className="log-cols">
          <aside className="log-aside" aria-label={t("summary")}>
            <Said over={(admin ? null : unitOf(me.clinicId)) ?? t("every")} title={t("count", { count: listed.length })}>
              <p className="care-where">{t(twice ? "countTwice" : "countBody", { count: twice })}</p>
            </Said>
            {wide && ways}
          </aside>
          <section className="log-main" aria-label={t("list")}>
            <ul className="desk-cards" aria-label={t("list")}>
              {listed.map((p) => {
                const twicePaid = p.reason === "PAID_AGAIN";
                const asked = p.startedAt ?? p.since;
                const checking = busy === p.paymentId;
                return (
                  <li key={p.paymentId} className="desk-card log-message pay-one">
                    <span className="desk-card-name">{nameOf(p)}</span>
                    <b className="pay-sum">{amountOf(p)}</b>
                    <span className="desk-card-what">
                      <span className={`desk-standing desk-standing-${twicePaid ? "cancelled" : "awaiting"}`}>
                        {t(`reason.${p.reason}`)}
                      </span>
                      <span>{t("asked", { day: dayShort(asked, lng), time: clock.time(asked) })}</span>
                      {p.payerPhone && <span>{t("from", { number: p.payerPhone })}</span>}
                      {admin && unitOf(p.visit.clinicId) && <span>{unitOf(p.visit.clinicId)}</span>}
                    </span>
                    <p className="log-why">{t(`why.${p.reason}`)}</p>
                    <span className="log-acts">
                      {!twicePaid && (
                        <RippleButton
                          className="log-act log-act-main"
                          disabled={busy !== null}
                          aria-busy={checking || undefined}
                          onClick={() => void check(p)}
                        >
                          {checking && <LoadingIndicator size={18} label={t("checking")} />}
                          {t(checking ? "checking" : "check")}
                        </RippleButton>
                      )}
                      <RippleButton
                        className={`log-act${twicePaid ? " log-act-main" : ""}`}
                        disabled={busy !== null}
                        onClick={() => {
                          setRefused(null);
                          setClosing(p);
                        }}
                      >
                        {t(`close.${p.reason}`)}
                      </RippleButton>
                      <Link className="log-act" to={`/console/visits/${encodeURIComponent(p.visit.appointmentId)}`}>
                        {p.visit.startAt
                          ? t("visit", { day: dayShort(p.visit.startAt, lng), time: clock.time(p.visit.startAt) })
                          : t("visitPlain")}
                      </Link>
                    </span>
                  </li>
                );
              })}
            </ul>
            {!wide && ways}
          </section>
        </div>
      )}
      {closing && (
        <AskSheet
          title={t(`ask.${closing.reason}.title`)}
          lede={t(`ask.${closing.reason}.lede`, words(closing))}
          go={t(`ask.${closing.reason}.go`)}
          label={t("ask.label")}
          missing={t("ask.missing")}
          failure={refused}
          onClose={() => setClosing(null)}
          onGo={(note) => close(closing, note)}
        />
      )}
      <Snackbar message={said} onDone={() => setSaid(null)} />
    </div>
  );
}
