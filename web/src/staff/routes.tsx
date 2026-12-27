/**
 * The staff console's screens, inside their shell. Shared by the app and by
 * the development preview (src/dev), so both render exactly the same routes.
 */

import { Route } from "react-router-dom";

import { AdminOverview } from "./AdminOverview";
import { AuditLog } from "./AuditLog";
import { Availability } from "./Availability";
import { BookForPatient } from "./BookForPatient";
import { PatientRecordPage, Patients } from "./Patients";
import { QueuePage } from "./Queue";
import { Feedback } from "./Feedback";
import { Messages } from "./Messages";
import { MonthView, YearView } from "./MonthYear";
import { Onboarding } from "./Onboarding";
import { Payments } from "./Payments";
import { Reports } from "./Reports";
import { RosterPage } from "./Roster";
import { DaySchedule } from "./DaySchedule";
import { Settings } from "./Settings";
import { StaffAccount } from "./StaffAccount";
import { StaffAccounts } from "./StaffAccounts";
import { StaffShell } from "./StaffShell";
import { VisitPage } from "./VisitPage";
import { WeekView } from "./WeekView";

export const staffRoutes = (
  <Route element={<StaffShell />}>
    <Route path="/console" element={<DaySchedule />} />
    <Route path="/console/account" element={<StaffAccount />} />
    <Route path="/console/overview" element={<AdminOverview />} />
    <Route path="/console/week" element={<WeekView />} />
    <Route path="/console/month" element={<MonthView />} />
    <Route path="/console/year" element={<YearView />} />
    <Route path="/console/visits/:id" element={<VisitPage />} />
    <Route path="/console/availability" element={<Availability />} />
    <Route path="/console/staff" element={<StaffAccounts />} />
    <Route path="/console/audit" element={<AuditLog />} />
    <Route path="/console/settings" element={<Settings />} />
    <Route path="/console/patients" element={<Patients />} />
    <Route path="/console/patients/:id" element={<PatientRecordPage />} />
    <Route path="/console/book" element={<BookForPatient />} />
    <Route path="/console/roster" element={<RosterPage />} />
    <Route path="/console/queue" element={<QueuePage />} />
    <Route path="/console/reports" element={<Reports />} />
    <Route path="/console/feedback" element={<Feedback />} />
    <Route path="/console/messages" element={<Messages />} />
    <Route path="/console/payments" element={<Payments />} />
    <Route path="/console/onboarding" element={<Onboarding />} />
  </Route>
);
