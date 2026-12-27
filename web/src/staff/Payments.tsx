/**
 * Payments: what was taken, in cash and by mobile money (ADR 0036), and the
 * mobile payments nobody has answered for (ADR 0035), as two tabs. The page
 * opens on the second while there is something in it, and on the first
 * otherwise.
 *
 * A payment the service settles by itself is never one to look into. The oldest is first and its
 * button is the page's one solid colour; each has its own card with one button
 * and the rest behind three dots. Checking again asks the payment service;
 * closing one takes a few words and never marks the visit paid.
 */

import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate } from "react-router-dom";

import { api, ApiError, type Me } from "../api/client";
import { useSession } from "../auth/session";
import { Notice, RippleButton } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Alert, Calendar, Check, Clock, Close, Undo, Wallet } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingPane } from "../components/LoadingPane";
import { PageTop } from "../components/PageTop";
import { RowActions } from "../components/RowActions";
import { Tabs } from "../components/Tabs";
import { clock } from "../patient/data";
import { dayShort } from "../patient/homeText";
import { can, roleOf, useStaffData } from "./data";
import { Broken, useAddress } from "./logParts";
import { PaymentsTaken } from "./PaymentsTaken";
import { moneyIn, type PaymentAnswer, type UnresolvedPayment, usePayments } from "./paymentsView";
import { AskSheet } from "./QueueSheets";
import { Snackbar } from "./Snackbar";

export function Payments() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  if (!can(roleOf(state.me), "payment.resolve")) return <Navigate to="/console" replace />;
  return <Views me={state.me} />;
}

const VIEWS = ["taken", "open"] as const;
type View = (typeof VIEWS)[number];

function Views({ me }: { me: Me }) {
  const { t } = useTranslation("payments");
  const { params, go } = useAddress();
  const { live } = usePayments(me);
  const waiting = live.status === "ready" ? (live.data?.payments ?? []).length : 0;
  // Settled once, when the list is first read: settling the last one must not turn the page over.
  const [first, setFirst] = useState<View | null>(null);
  if (!first && live.status !== "loading") setFirst(live.status === "ready" && !waiting ? "taken" : "open");
  const view = VIEWS.find((id) => id === params.get("view")) ?? first;
  if (!view)
    return (
      <div className="desk unit log" aria-busy="true">
        <PageTop title={t("title")} />
        <LoadingPane label={t("loading")} />
      </div>
    );
  const views = (
    <Tabs
      label={t("views")}
      options={VIEWS.map((id) => ({ id, label: t(`view.${id}`), ...(id === "open" && waiting ? { count: waiting } : {}) }))}
      value={view}
      onChange={(id) => go({ view: id })}
    />
  );
  return view === "taken" ? <PaymentsTaken me={me} views={views} /> : <Unresolved me={me} views={views} />;
}

function Unresolved({ me, views }: { me: Me; views: ReactNode }) {
  const { t, i18n } = useTranslation(["payments", "patient"]);
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const navigate = useNavigate();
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
  const amountOf = (p: UnresolvedPayment) => moneyIn(p.amountMinor, p.currency, lng);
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

  return (
    <div className={`desk unit log${admin ? " hospital" : ""}`}>
      <PageTop
        title={t("title")}
        under={listed.length > 0 && <p className="top-line">{t(admin ? "countEvery" : "count", { count: listed.length })}</p>}
      />
      {views}
      {failed && <Notice tone="error">{failed}</Notice>}
      {live.status === "loading" ? (
        <LoadingPane label={t("loading")} />
      ) : live.status === "failed" ? (
        <Broken icon={Wallet} title={t("broken")} again={again} />
      ) : !listed.length ? (
        <EmptyState icon={Check} title={t("none.title")} body={t("none.body")}>
          <Link className="account-change" to="/console/payments?view=taken">
            {t("none.do")}
          </Link>
        </EmptyState>
      ) : (
        <div className="pay-cols">
          <ul className="desk-cards" aria-label={t("list")}>
            {listed.map((p, i) => {
              const twicePaid = p.reason === "PAID_AGAIN";
              const asked = p.startedAt ?? p.since;
              const checking = busy === p.paymentId;
              const unit = admin ? unitOf(p.visit.clinicId) : null;
              const settle = () => {
                setRefused(null);
                setClosing(p);
              };
              return (
                <li key={p.paymentId} className="desk-card pay-one">
                  <span className="pay-who">
                    <b>{nameOf(p)}</b>
                    <span>
                      <strong className="pay-sum">{amountOf(p)}</strong>,{" "}
                      <strong className={twicePaid ? "pay-twice" : "pay-open"}>{t(`reason.${p.reason}`)}</strong>
                    </span>
                    <span>{t("asked", { day: dayShort(asked, lng), time: clock.time(asked) })}</span>
                    {p.payerPhone && <span>{t("from", { number: p.payerPhone })}</span>}
                    {unit && <span>{unit}</span>}
                  </span>
                  <RippleButton
                    className={`do${i === 0 ? " do-next" : ""}`}
                    disabled={busy !== null}
                    aria-busy={checking || undefined}
                    onClick={twicePaid ? settle : () => void check(p)}
                  >
                    {checking && <LoadingIndicator size={18} label={t("checking")} />}
                    {t(twicePaid ? "close.PAID_AGAIN" : checking ? "checking" : "check")}
                  </RippleButton>
                  <RowActions
                    label={t("more", { name: nameOf(p) })}
                    title={nameOf(p)}
                    disabled={busy !== null}
                    actions={[
                      ...(twicePaid ? [] : [{ key: "close", label: t("close.UNANSWERED"), icon: Close, pick: settle }]),
                      {
                        key: "visit",
                        label: p.visit.startAt
                          ? t("visit", { day: dayShort(p.visit.startAt, lng), time: clock.time(p.visit.startAt) })
                          : t("visitPlain"),
                        icon: Calendar,
                        pick: () => navigate(`/console/visits/${encodeURIComponent(p.visit.appointmentId)}`),
                      },
                    ]}
                  />
                </li>
              );
            })}
          </ul>
          <section className="pay-ways" aria-label={t("ways.label")}>
            <h2>{t("ways.label")}</h2>
            <ul>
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
