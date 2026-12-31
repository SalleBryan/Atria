/**
 * A hospital's own way in for its patients: /join/<code> (ADR 0049). It is the
 * usual page for creating an account, once the hospital is known by name, and
 * the account then belongs to that hospital.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

import { api, ApiError } from "../api/client";
import { joining } from "../auth/joining";
import { EntryPage, GoButton } from "../components/EntryPage";
import { Waiting } from "../components/Waiting";
import { servedBy } from "../tenant";
import { CreateAccount } from "./CreateAccount";

type Answer = { status: "asking" } | { status: "found"; name: string } | { status: "unknown" | "failed" };

export function JoinHospital() {
  const { t } = useTranslation("signUp");
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const [answer, setAnswer] = useState<Answer>({ status: "asking" });
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let here = true;
    setAnswer({ status: "asking" });
    api<{ name: string }>(`/hospitals/${encodeURIComponent(code)}`).then(
      ({ name }) => {
        if (!here) return;
        joining.begin(code);
        // The terms they agree to on the next page name this hospital.
        servedBy(name);
        setAnswer({ status: "found", name });
      },
      (caught: unknown) => {
        if (!here) return;
        const unknown = caught instanceof ApiError && caught.status === 404;
        if (unknown) joining.end();
        setAnswer({ status: unknown ? "unknown" : "failed" });
      },
    );
    return () => {
      here = false;
      servedBy(null);
    };
  }, [code, tries]);

  if (answer.status === "asking") return <Waiting />;
  if (answer.status === "found") return <CreateAccount hospital={{ code, name: answer.name }} />;
  const unknown = answer.status === "unknown";
  return (
    <EntryPage
      title={t(unknown ? "join.unknown" : "join.failed")}
      lede={t(unknown ? "join.unknownLede" : "join.failedLede")}
      link={{ to: "/sign-in", text: t("signIn") }}
    >
      <form
        className="people-form entry-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (unknown) void navigate("/");
          else setTries((now) => now + 1);
        }}
      >
        <div className="entry-dock">
          <GoButton phase="idle" going={t("join.again")} done={t("join.again")}>
            {t(unknown ? "join.home" : "join.again")}
          </GoButton>
        </div>
      </form>
    </EntryPage>
  );
}
