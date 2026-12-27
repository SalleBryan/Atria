/**
 * Which part of the app an address belongs to. The front page comes with the
 * first download; signing in, the patient app and the staff console are each
 * fetched when somebody opens them (NFR-PERF-03).
 */

import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";

import { useSession } from "./auth/session";
import { later } from "./components/LaterPage";
import { Unreachable } from "./components/Unreachable";
import { Waiting } from "./components/Waiting";
import { openStaffWords } from "./i18n";
import { Landing } from "./pages/Landing";
import { hadHome, rememberHome, useLightOnly } from "./theme";

const entry = () => import("./pages/Entry");
const Entry = later(entry);
const PatientApp = later(() => import("./patient/PatientApp"));
const Console = later(async () => {
  const [part] = await Promise.all([import("./staff/Console"), openStaffWords()]);
  return part;
});

/** Where the patient app lives. Every other address is the console's or an entry page's. */
const PATIENT = /^\/(home|find-care|booked|visits|account)(\/|$)/;

function Elsewhere() {
  const { pathname } = useLocation();
  const staff = /^\/console(\/|$)/.test(pathname);
  const app = staff || PATIENT.test(pathname);
  useEffect(() => {
    if (app) rememberHome(true);
  }, [app]);
  if (staff) return <Console />;
  return app ? <PatientApp /> : <Entry />;
}

/** The front page for anyone signed out; a signed-in person goes straight to their dashboard. */
function Front() {
  const { state } = useSession();
  // The next page from here is nearly always signing in, so it is fetched
  // ahead. When that fails it is fetched again on opening it.
  const front = state.status !== "loading" && state.status !== "signed-in";
  useEffect(() => {
    if (front) void entry().catch(() => undefined);
  }, [front]);
  // The front page is drawn in light, so nobody on their way to it waits in the dark.
  useLightOnly(state.status === "loading" && !hadHome());
  if (state.status === "loading") return <Waiting />;
  if (state.status === "unreachable") return <Unreachable audience={state.audience} />;
  if (state.status !== "signed-in") return <Landing />;
  return <Navigate to={state.audience === "staff" ? "/console" : "/home"} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Front />} />
      <Route path="*" element={<Elsewhere />} />
    </Routes>
  );
}
