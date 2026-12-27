/**
 * The patient app's frame: four places, always in the same spot. A laptop
 * has a quiet rail on the page's own ground (no card, no headings), a tablet
 * the same rail as icons, and a phone a bar along the bottom edge. The
 * person's initials are the Account item, so they are shown once.
 *
 * It is a layout route, so it stays mounted while the screens change and the
 * selected pill slides from one item to the next. Account stands at the base of
 * the menu with the language and signing out (components/MenuBase.tsx). Its look is styles/care.css;
 * the shape is shared with the staff console.
 *
 * The Rev A sidebar also lists Notifications. The patient's messages have no
 * endpoint until Phase 2 (FR-MSG-05), so the item is left out rather than
 * leading to an empty screen.
 */

import { RestoreAccount } from "../pages/RestoreAccount";
import { type ComponentType, type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, NavLink, Outlet, useLocation } from "react-router-dom";

import { useActingFor } from "../api/acting";
import type { Me } from "../api/client";
import { BottomBar } from "../components/BottomBar";
import { later } from "../components/LaterPage";
import { returnTo } from "../auth/returnTo";
import { useSession } from "../auth/session";
import { ToSignIn } from "../auth/ToSignIn";
import { ConnectionBanner } from "../components/ConnectionBanner";
import { Calendar, Home, Pulse, Search, User } from "../components/icons";
import { MenuBase } from "../components/MenuBase";
import { Unreachable } from "../components/Unreachable";
import { Waiting } from "../components/Waiting";
import { ChildrenProvider, WhoseVisits } from "./children";
import { initials, PatientDataProvider, upcoming, usePatientData } from "./data";
import { revealSelected } from "../layout/side";
import { useScrollTopOnNavigate } from "../layout/scrollTop";

const CompleteProfile = later<{ me: Me }>(async () => ({ default: (await import("../pages/CompleteProfile")).CompleteProfile }));

interface Destination {
  to: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
  count?: number;
  /** The person's initials, worn in place of the icon. */
  face?: string;
}

export function PatientShell() {
  const { state } = useSession();
  if (state.status === "loading") return <Waiting />;
  if (state.status === "unreachable") return <Unreachable audience={state.audience} />;
  if (state.status !== "signed-in") return <ToSignIn audience="patient" />;
  if (state.audience === "staff" || !state.me.patientProfileId) return <Navigate to="/console" replace />;
  // A deleted account signed in again within its 30 days is offered back first.
  if (state.me.deletion) return <RestoreAccount me={state.me} />;
  // A record without a mobile, a date of birth or agreed terms is finished first.
  if (state.me.missing?.length) return <CompleteProfile me={state.me} />;
  return (
    <ChildrenProvider me={state.me}>
      <Visits me={state.me} />
    </ChildrenProvider>
  );
}

/** The visits of the person the pages are about, read afresh when that changes. */
function Visits({ me }: { me: Me }) {
  const child = useActingFor();
  return (
    <PatientDataProvider key={child?.patientProfileId ?? "self"}>
      <Shell me={me} />
    </PatientDataProvider>
  );
}

function Shell({ me }: { me: Me }) {
  const { t } = useTranslation("common");
  const { pathname } = useLocation();
  useScrollTopOnNavigate(pathname);
  // They are here: the page kept while they signed in has done its work.
  useEffect(() => returnTo.clear(), []);
  const { state } = usePatientData();
  const ahead = state.status === "ready" ? upcoming(state.data.appointments).length : undefined;

  const destinations: Destination[] = [
    { to: "/home", label: t("menu.home"), icon: Home },
    { to: "/find-care", label: t("menu.findCare"), icon: Search },
    { to: "/visits", label: t("menu.visits"), icon: Calendar, count: ahead || undefined },
  ];
  const account: Destination = { to: "/account", label: t("menu.account"), icon: User, face: initials(me.givenName, me.familyName) || "A" };
  // -1 when the page is not in the list, as Account is not: no pill then.
  const selected = destinations.findIndex((d) => pathname === d.to || pathname.startsWith(`${d.to}/`));

  // The pill springs to the new item: the old position is settled first, then
  // the new one set before paint (as the sign-in segmented control does).
  const [at, setAt] = useState(selected);
  const pill = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    pill.current?.getBoundingClientRect();
    setAt(selected);
    revealSelected(pill.current, selected);
  }, [selected]);

  return (
    <div className="patient-app care-app">
      <ConnectionBanner />

      <aside className="side-margin">
        <div className="side">
          <div className="side-brand">
            <span className="side-mark">
              <Pulse size={21} />
            </span>
            <span className="side-name">ATRIA</span>
          </div>
          <div className="side-scroll">
            <nav className="side-nav" aria-label={t("menu.patient")}>
              <span
                ref={pill}
                className={`side-pill${at < 0 ? " side-pill-none" : ""}`}
                aria-hidden="true"
                style={{ "--at": Math.max(at, 0) } as CSSProperties}
              />
              {destinations.map(({ to, label, icon: IconComponent, count }) => (
                <NavLink key={to} to={to} className="side-item">
                  {/* Material 3's large badge, pinned to the icon as on a navigation rail. */}
                  <span className="side-icon">
                    <IconComponent size={21} />
                    {count ? (
                      <span key={count} className="m3-badge" aria-label={t("menu.upcoming", { count })}>
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null}
                  </span>
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
          </div>
          <MenuBase to={account.to} face={account.face ?? "A"} label={account.label} signOut={t("signOut.title")} />
        </div>
      </aside>

      <main className="patient-main" id="main">
        {pathname !== "/account" && <WhoseVisits me={me} />}
        <Outlet />
      </main>

      <BottomBar
        label={t("menu.patient")}
        places={destinations.length}
        at={selected}
        account={{ to: account.to, label: account.label, face: account.face ?? "A" }}
      >
        {destinations.map(({ to, label, icon: IconComponent, count }) => (
          <NavLink key={to} to={to} className="bottom-item">
            <span className="bottom-icon">
              <IconComponent size={22} />
              {count ? (
                <span key={count} className="m3-badge" aria-hidden="true">
                  {count > 99 ? "99+" : count}
                </span>
              ) : null}
            </span>
            <span className="bottom-label">{label}</span>
          </NavLink>
        ))}
      </BottomBar>
    </div>
  );
}
