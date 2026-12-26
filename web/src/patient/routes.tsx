/**
 * The patient screens, inside their shell. Shared by the app and by the
 * development preview (src/dev), so both render exactly the same routes.
 */

import { Route } from "react-router-dom";

import { later } from "../components/LaterPage";
import { Booked } from "./Booked";
import { FindCare } from "./FindCare";
import { JoinQueue } from "./JoinQueue";
import { PatientHome } from "./PatientHome";
import { PatientShell } from "./PatientShell";
import { Visits } from "./Visits";

// With the phone number rules, which nothing before it needs.
const account = () => import("./Account").then((m) => ({ default: m.Account }));
const Account = later(account);

/** Fetch what the first screen left out, once it is up. */
export const fetchRest = () => void account().catch(() => undefined);

export const patientRoutes = (
  <Route element={<PatientShell />}>
    <Route path="/home" element={<PatientHome />} />
    <Route path="/find-care" element={<FindCare />} />
    <Route path="/find-care/queue" element={<JoinQueue />} />
    <Route path="/booked/:id" element={<Booked />} />
    <Route path="/visits" element={<Visits />} />
    <Route path="/visits/:id" element={<Visits />} />
    <Route path="/account" element={<Account />} />
  </Route>
);
