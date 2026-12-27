/**
 * The children a guardian looks after (FR-ACC-16, ADR 0039), and whose visits
 * the pages show. The list is asked for only when the account has one.
 */

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { actFor, useActingFor } from "../api/acting";
import { api, type Me } from "../api/client";
import { describeFailure } from "../api/failure";
import { Chevron } from "../components/Pickers";
import { Plus, User } from "../components/icons";
import { RowActions } from "../components/RowActions";
import { initials } from "./data";

export type Relation = "PARENT" | "GUARDIAN" | "RELATIVE";
export const RELATIONS: readonly Relation[] = ["PARENT", "GUARDIAN", "RELATIVE"];

export interface Child {
  patientProfileId: string;
  patientNumber: string | null;
  givenName: string;
  familyName: string;
  dateOfBirth: string | null;
  relation: Relation;
  hasAccount: boolean;
  comesOfAgeOn: string | null;
  ofAge: boolean;
}

interface Children {
  children: Child[];
  /** How many one account may look after. */
  most: number;
  ageOfMajority: number;
}

type State = { status: "loading" } | { status: "ready"; data: Children } | { status: "failed"; message: string };

const Context = createContext<{ state: State; reload: () => Promise<void> } | null>(null);

export function ChildrenProvider({ me, children }: { me: Me; children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const chosen = useActingFor();
  const any = Boolean(me.childrenCount);

  const reload = useCallback(async () => {
    try {
      setState({ status: "ready", data: await api<Children>("/me/children") });
    } catch (error) {
      setState((shown) => (shown.status === "ready" ? shown : { status: "failed", message: describeFailure(error).text }));
    }
  }, []);
  useEffect(() => {
    if (any) void reload();
  }, [any, reload]);

  // Somebody who came of age, or is no longer looked after, is nobody to act for.
  const listed = state.status === "ready" ? state.data.children : undefined;
  useEffect(() => {
    if (chosen && listed && !listed.some((c) => c.patientProfileId === chosen.patientProfileId && !c.ofAge)) actFor(null);
  }, [chosen, listed]);

  const value = useMemo(() => ({ state, reload }), [state, reload]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useChildren() {
  const value = useContext(Context);
  if (!value) throw new Error("useChildren outside ChildrenProvider");
  return value;
}

/** Whose visits the page is about, and the way to another's. Only for somebody who looks after a child. */
export function WhoseVisits({ me }: { me: Me }) {
  const { t } = useTranslation("children");
  const navigate = useNavigate();
  const { state } = useChildren();
  const chosen = useActingFor();
  const under = state.status === "ready" ? state.data.children.filter((c) => !c.ofAge) : [];
  if (!under.length && !chosen) return null;
  const go = (child: Child | null) => {
    actFor(child);
    // A visit open on the page is somebody else's now.
    void navigate("/home");
  };
  return (
    <div className={`whose${chosen ? " whose-child" : ""}`}>
      <span className="whose-label">{t("whose.label")}</span>
      <RowActions
        label={t("whose.label")}
        title={t("whose.menu")}
        look="whose-button"
        face={
          <>
            <span className="whose-face" aria-hidden="true">
              {initials(chosen ? chosen.givenName : me.givenName) || "A"}
            </span>
            <span className="whose-name">{chosen ? chosen.givenName : t("whose.me")}</span>
            <Chevron />
          </>
        }
        actions={[
          { key: "me", label: t("whose.me"), icon: User, pick: () => go(null) },
          ...under.map((child) => ({
            key: child.patientProfileId,
            label: [child.givenName, child.familyName].filter(Boolean).join(" "),
            icon: User,
            pick: () => go(child),
          })),
          { key: "add", label: t("add.button"), icon: Plus, pick: () => void navigate("/account?section=children&add=1") },
        ]}
      />
    </div>
  );
}
