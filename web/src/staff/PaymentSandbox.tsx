import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ApiError, api } from "../api/client";
import { Notice, RippleButton } from "../components/controls";
import { Info } from "../components/icons";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { Go } from "../components/Sheet";
import { Group, Row } from "./settingsParts";

interface PaymentAttempt {
  checkoutUrl?: string;
  status: Status;
}

type Status = "CREATED" | "PENDING" | "SUCCESSFUL" | "FAILED" | "EXPIRED" | "INITIATING" | "INITIATION_UNKNOWN" | "INITIATION_REJECTED";

const finished = new Set<Status>(["SUCCESSFUL", "EXPIRED", "INITIATION_REJECTED"]);

export function PaymentSandbox() {
  const { t } = useTranslation("settings");
  const [id, setId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<PaymentAttempt | null>(null);
  const [busy, setBusy] = useState<"create" | "status" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(attemptId: string, action: "create" | "status") {
    setBusy(action);
    setError(null);
    try {
      setAttempt(await api<PaymentAttempt>(`/admin/payment-sandbox/${attemptId}`, action === "create" ? { method: "POST" } : undefined));
    } catch (failure) {
      if (action === "status" && failure instanceof ApiError && failure.status === 404) {
        setError(t("sandbox.lost"));
      } else {
        setError(failure instanceof Error ? failure.message : t("sandbox.failed"));
      }
    } finally {
      setBusy(null);
    }
  }

  function create() {
    const next = id && !attempt ? id : crypto.randomUUID();
    setId(next);
    setAttempt(null);
    void send(next, "create");
  }

  return (
    <>
      <p className="set-note">
        <Info size={20} />
        <span>{t("sandbox.lede")}</span>
      </p>
      <Group>
        <Row title={t("sandbox.title")} help={t("sandbox.help")}>
          <Go
            text={t(id && !attempt ? "sandbox.retry" : "sandbox.create")}
            busy={busy === "create"}
            disabled={busy !== null || Boolean(attempt && !finished.has(attempt.status))}
            onClick={create}
          />
        </Row>
        {id && (
          <Row
            title={attempt ? t(`sandbox.status.${attempt.status}`) : t("sandbox.unknown")}
            help={
              attempt?.checkoutUrl &&
              !finished.has(attempt.status) && (
                <a href={attempt.checkoutUrl} target="_blank" rel="noopener noreferrer">
                  {t("sandbox.open")}
                </a>
              )
            }
          >
            <RippleButton
              className="people-pill"
              disabled={busy !== null}
              aria-busy={busy === "status" || undefined}
              onClick={() => void send(id, "status")}
            >
              {busy === "status" && <LoadingIndicator size={20} label={t("sandbox.check")} />}
              {t("sandbox.check")}
            </RippleButton>
          </Row>
        )}
      </Group>
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
}
