/**
 * The development preview: the real patient app and staff console, signed in
 * as an invented person, against the stand-in API (mockApi.ts).
 *
 *     http://localhost:5173/__preview                       patient, Home
 *     http://localhost:5173/__preview?at=/visits            patient, another screen
 *     http://localhost:5173/__preview?as=receptionist       the console, as the front desk
 *     http://localhost:5173/__preview?as=clinician          a clinician's own calendar
 *     http://localhost:5173/__preview?as=manager            a clinic manager
 *     http://localhost:5173/__preview?as=opd-manager        the outpatient department's manager (runs the queue)
 *     http://localhost:5173/__preview?as=admin              a tenant administrator
 *     http://localhost:5173/__preview?as=admin-new          one yet to set up an authenticator
 *     http://localhost:5173/__preview?as=patient-google     a Google sign-up yet to finish their record
 *     http://localhost:5173/__preview?as=patient-young      somebody under age with no guardian yet (patient-guarded: with one)
 *     http://localhost:5173/__preview?as=patient-deleted    one who deleted their account and came back
 *     http://localhost:5173/__preview?as=visitor&at=/reset-password   someone signed out, on the way in
 *     http://localhost:5173/__preview?as=visitor&at=/staff/sign-in    the same, for staff
 *
 *     http://localhost:5173/__preview?state=unreachable     nothing answers; add as=receptionist for staff, state=loading to wait
 *
 * A visitor can go all the way in with any password: new@ has a temporary one,
 * admin@ an authenticator, wrong@ is refused. Code 000000 is wrong, 111111 late.
 *
 * It exists so screens can be looked at and clicked through without anyone
 * signing in with a real password. main.tsx loads it only on the dev server
 * (import.meta.env.DEV), so it is never part of a production build.
 */

import { useEffect, useMemo, useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import type { Audience } from "../auth/config";
import { SessionContext } from "../auth/session";
import "../i18n";
import { LanguageProvider } from "../i18n/LanguageProvider";
import Entry from "../pages/Entry";
import { patientRoutes } from "../patient/routes";
import { staffRoutes } from "../staff/routes";
import { Landing } from "../pages/Landing";
import { configureFor, settings } from "../auth/config";
import { dropInventedTokens, holdInventedTokens, feedbackShown, previewChildren, previewName, setPreviewCaller } from "./mockApi";

const BASE = {
  tenantId: "t-cm-001",
  phoneE164: "+12025550142",
  phoneVerified: true,
  permissions: {},
  landing: [],
};

const PEOPLE: Record<string, Me> = {
  patient: {
    ...BASE,
    personId: "p-preview",
    givenName: "Amina",
    familyName: "Ngo",
    email: "amina.ngo@example.com",
    roles: ["PATIENT"],
    patientProfileId: "pp-preview",
    staffId: null,
    clinicId: null,
    languages: ["fr", "en"],
    landing: ["Upcoming visits"],
  },
  // The outpatient department's desk and one of its doctors, who run the queue.
  opd: {
    ...BASE,
    personId: "p-ngassa",
    givenName: "Kofi",
    familyName: "Ngassa",
    email: null,
    roles: ["RECEPTIONIST"],
    patientProfileId: null,
    staffId: "s-ngassa",
    clinicId: "u-rhb-opd",
    languages: ["en"],
  },
  gp: {
    ...BASE,
    personId: "p-mbua",
    givenName: "Walters",
    familyName: "Mbua",
    email: null,
    roles: ["CLINICIAN"],
    patientProfileId: null,
    staffId: "s-mbua",
    clinicId: "u-rhb-opd",
    languages: ["en"],
  },
  surgeon: {
    ...BASE,
    personId: "p-ekane",
    givenName: "Emmanuel",
    familyName: "Ekane",
    email: null,
    roles: ["CLINICIAN"],
    patientProfileId: null,
    staffId: "s-ekane",
    clinicId: "u-rhb-surgery",
    languages: ["en"],
  },
  receptionist: {
    ...BASE,
    personId: "p-desk",
    givenName: "Nadine",
    familyName: "Fotso",
    email: "n.fotso@example.com",
    roles: ["RECEPTIONIST"],
    patientProfileId: null,
    staffId: "s-desk",
    clinicId: "u-rhb-medicine",
    languages: ["fr", "en"],
  },
  clinician: {
    ...BASE,
    personId: "p-nkoulou",
    givenName: "Jean-Paul",
    familyName: "Nkoulou",
    email: "j.nkoulou@example.com",
    roles: ["CLINICIAN"],
    patientProfileId: null,
    staffId: "s-nkoulou",
    clinicId: "u-rhb-medicine",
    languages: ["fr", "en"],
  },
  manager: {
    ...BASE,
    personId: "p-manager",
    givenName: "Rodrigue",
    familyName: "Owona",
    email: "r.owona@example.com",
    roles: ["CLINIC_MANAGER"],
    patientProfileId: null,
    staffId: "s-manager",
    clinicId: "u-rhb-medicine",
    languages: ["fr"],
  },
  // The outpatient department's manager: the unit that runs the queue, so its queue rules can be set.
  "opd-manager": {
    ...BASE,
    personId: "p-opd-manager",
    givenName: "Beatrice",
    familyName: "Tabi",
    email: null,
    roles: ["CLINIC_MANAGER"],
    patientProfileId: null,
    staffId: "s-opd-manager",
    clinicId: "u-rhb-opd",
    languages: ["en"],
  },
  admin: {
    ...BASE,
    personId: "p-admin",
    givenName: "Sandrine",
    familyName: "Eyenga",
    email: "s.eyenga@example.com",
    roles: ["TENANT_ADMIN"],
    patientProfileId: null,
    staffId: "s-admin",
    clinicId: null,
    languages: ["fr", "en"],
  },
};
// FR-ACC-11: the console asks for an authenticator before anything else.
PEOPLE["admin-new"] = { ...PEOPLE.admin!, secondFactorRequired: true };
PEOPLE["patient-deleted"] = {
  ...PEOPLE.patient!,
  deletion: {
    purgeAt: new Date(Date.now() + 23 * 86400000).toISOString(),
    requestedAt: new Date(Date.now() - 7 * 86400000).toISOString(),
    by: "SELF",
    graceDays: 30,
  },
};
PEOPLE["patient-google"] = { ...PEOPLE.patient!, phoneE164: null, phoneVerified: false, missing: ["phone", "dateOfBirth", "terms"] };

PEOPLE["patient-young"] = { ...PEOPLE.patient!, givenName: "Samuel", dateOfBirth: "2010-08-09", underAge: true, guardian: null };
PEOPLE["patient-guarded"] = {
  ...PEOPLE["patient-young"],
  guardian: { givenName: "Amina", familyName: "Ngo", relation: "PARENT" },
};
PEOPLE.patient!.childrenCount = previewChildren.length;

// &feedback=on, few or none: a hospital that asks how a visit went.
if (feedbackShown) for (const person of Object.values(PEOPLE)) if (person.staffId) person.qualityProgramme = true;

// &phone=new: a number not confirmed yet, where codes are sent; &phone=codes: a confirmed one.
const phoneShown = new URLSearchParams(window.location.search).get("phone");
if (phoneShown) {
  for (const person of Object.values(PEOPLE)) Object.assign(person, { phoneCodes: true, phoneVerified: phoneShown !== "new" });
}

window.addEventListener("pagehide", dropInventedTokens);

export default function Preview() {
  const query = new URLSearchParams(window.location.search);
  const as = query.get("as") ?? "patient";
  const initialMe = PEOPLE[as] ?? PEOPLE.patient!;
  const [me, setMe] = useState(() => {
    dropInventedTokens();
    // Setting up an authenticator asks Cognito for a key, as the person signed in.
    if (initialMe.secondFactorRequired) {
      configureFor("staff");
      holdInventedTokens(settings.clients.staff);
    }
    return initialMe;
  });
  const [visitor, setVisitor] = useState(as === "visitor");
  setPreviewCaller(me);

  useEffect(() => {
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setMe((prev) => ({ ...prev, ...detail }));
    };
    window.addEventListener("atria:me-updated", onUpdated);
    return () => window.removeEventListener("atria:me-updated", onUpdated);
  }, []);

  const audience = me.roles.includes("PATIENT") ? ("patient" as const) : ("staff" as const);
  const start = query.get("at") ?? (visitor ? "/sign-in" : audience === "staff" ? "/console" : "/home");
  const status = query.get("state");
  const held = useMemo(
    () =>
      status === "unreachable"
        ? { status: "unreachable" as const, audience }
        : status === "loading"
          ? { status: "loading" as const }
          : null,
    [status, audience],
  );
  const session = useMemo(
    () => ({
      state: held ? held : visitor ? { status: "signed-out" as const } : { status: "signed-in" as const, me, audience },
      refresh: async (asked: Audience) => {
        if (held) {
          await new Promise((done) => setTimeout(done, 1200));
          return held;
        }
        const next: Me = visitor
          ? PEOPLE[asked === "patient" ? "patient" : previewName.startsWith("admin") ? "admin" : "receptionist"]!
          : { ...me, secondFactorRequired: false, deletion: null };
        // What changed while this was asked for stays, such as a child just added.
        setMe((now) => (visitor ? next : { ...now, secondFactorRequired: false, deletion: null }));
        setVisitor(false);
        return { status: "signed-in" as const, me: next, audience: asked };
      },
      signOut: async () => {
        window.location.assign("/__preview");
      },
    }),
    [me, audience, visitor, held],
  );
  return (
    <SessionContext.Provider value={session}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[start]}>
          <Routes>
            {visitor ? (
              <>
                <Route path="/" element={<Landing />} />
                <Route path="*" element={<Entry />} />
              </>
            ) : (
              <>
                {patientRoutes}
                {staffRoutes}
                <Route path="*" element={<p style={{ padding: 24 }}>The preview has no screen at this address.</p>} />
              </>
            )}
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </SessionContext.Provider>
  );
}
