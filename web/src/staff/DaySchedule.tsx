/** "/console": the day, as each role works with it (FR-STF-01). */

import { useSession } from "../auth/session";
import { roleOf } from "./data";
import { DoctorDay } from "./DoctorDay";
import { FrontDesk } from "./FrontDesk";
import { HospitalDay } from "./HospitalDay";
import { UnitBoard } from "./UnitBoard";

export function DaySchedule() {
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  switch (roleOf(state.me)) {
    case "CLINICIAN":
      return <DoctorDay me={state.me} />;
    case "CLINIC_MANAGER":
      return <UnitBoard me={state.me} />;
    case "TENANT_ADMIN":
      return <HospitalDay me={state.me} />;
    default:
      return <FrontDesk me={state.me} />;
  }
}
