/**
 * A staff member's Account, on the page every account shares
 * (components/AccountPage.tsx): their own details, which they can change, and
 * their role and unit, which an administrator sets.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";

import type { Me } from "../api/client";
import { maskedPhone } from "../auth/phone";
import { useSession } from "../auth/session";
import { AccountGroup, AccountPage, ChangeButton, Fact, ThemeSetting } from "../components/AccountPage";
import { ConfirmPhone } from "../components/ConfirmPhone";
import { Notice } from "../components/controls";
import { EmptyState } from "../components/EmptyState";
import { Building, Shield, User } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { initials, languageName } from "../patient/data";
import { EditDetails, type Editing, shownDateIn } from "../patient/EditDetails";
import { ROLE_LABEL, roleOf, useStaffData } from "./data";
import { phoneShown } from "./Patients";

export function StaffAccount() {
  const { t } = useTranslation("account");
  const { state } = useSession();
  if (state.status !== "signed-in") return null;
  const { me } = state;
  if (!me.roles.length || me.roles.includes("PATIENT")) return <Navigate to="/account" replace />;
  return (
    <AccountPage
      kind={ROLE_LABEL[roleOf(me)]}
      name={[me.givenName, me.familyName].filter(Boolean).join(" ") || t("yourAccount")}
      contact={me.email ?? phoneShown(me.phoneE164)}
      face={initials(me.givenName, me.familyName) || "A"}
      sections={[
        { id: "details", label: t("sections.details"), about: t("about.details"), icon: User, content: <Details me={me} /> },
        { id: "role", label: t("staff.role"), about: t("staff.roleAbout"), icon: Shield, content: <Assignment me={me} /> },
      ]}
    />
  );
}

function Details({ me }: { me: Me }) {
  const { t, i18n } = useTranslation("account");
  const [editing, setEditing] = useState<Editing>(null);
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const change = (what: Exclude<Editing, null>, label: string) => (
    <ChangeButton
      label={label}
      onClick={() => {
        setSaid(null);
        setEditing(what);
      }}
    >
      {t("details.change")}
    </ChangeButton>
  );
  const form = (
    <EditDetails
      key={editing}
      editing={editing}
      audience="staff"
      onDone={(message) => {
        setEditing(null);
        setSaid(message);
      }}
    />
  );
  return (
    <>
      {said && <Notice tone="success">{said}</Notice>}
      {confirming && me.phoneE164 && (
        <ConfirmPhone
          number={me.phoneE164}
          audience="staff"
          onClose={() => setConfirming(false)}
          onDone={() => {
            setConfirming(false);
            setSaid(t("confirm.done"));
          }}
        />
      )}
      <AccountGroup>
        {editing === "name" ? (
          form
        ) : (
          <Fact
            label={t("details.name")}
            value={[me.givenName, me.familyName].filter(Boolean).join(" ") || t("details.notGiven")}
            end={change("name", t("details.changeName"))}
          />
        )}
        <Fact label={t("staff.email")} value={me.email ?? t("staff.noEmail")} />
        {editing === "phone" ? (
          form
        ) : (
          <Fact
            label={t("staff.mobile")}
            value={me.phoneVerified ? maskedPhone(me.phoneE164) : t("details.notVerified", { phone: phoneShown(me.phoneE164) })}
            end={
              <>
                {me.phoneCodes && !me.phoneVerified && me.phoneE164 && (
                  <ChangeButton
                    onClick={() => {
                      setSaid(null);
                      setConfirming(true);
                    }}
                  >
                    {t("confirm.button")}
                  </ChangeButton>
                )}
                {change("phone", t("details.changePhone"))}
              </>
            }
          />
        )}
        {editing === "born" ? (
          form
        ) : (
          <Fact
            label={t("details.born")}
            value={shownDateIn(me.dateOfBirth, i18n.language) || t("details.notGiven")}
            end={change("born", t("details.changeBorn"))}
          />
        )}
      </AccountGroup>
      <p className="account-note">{t("staff.detailsNote")}</p>
      <ThemeSetting />
    </>
  );
}

function Assignment({ me }: { me: Me }) {
  const { t } = useTranslation("account");
  const { state } = useStaffData();
  const role = roleOf(me);
  if (state.status === "failed") return <Notice tone="error">{state.message}</Notice>;
  if (state.status !== "ready") return <LoadingPane label={t("staff.loading")} />;
  const unit = state.data.clinics.find((c) => c.clinicId === me.clinicId);
  const clinician = state.data.clinicians.find((c) => c.clinicianProfileId === me.staffId);
  return (
    <>
      <AccountGroup>
        <Fact label={t("staff.access")} value={ROLE_LABEL[role]} />
        {(unit || role === "TENANT_ADMIN") && <Fact label={t("staff.unit")} value={unit?.name ?? t("staff.everyUnit")} />}
        {role === "CLINICIAN" && clinician && (
          <>
            {clinician.specialty && <Fact label={t("staff.specialty")} value={clinician.specialty} />}
            {clinician.registrationYear && <Fact label={t("staff.registered")} value={String(clinician.registrationYear)} />}
            {clinician.qualifications.length > 0 && <Fact label={t("staff.qualifications")} value={clinician.qualifications.join(", ")} />}
            {clinician.languages.length > 0 && (
              <Fact label={t("staff.consultsIn")} value={clinician.languages.map((l) => languageName(l)).join(", ")} />
            )}
          </>
        )}
      </AccountGroup>
      {!unit && role !== "TENANT_ADMIN" ? (
        <EmptyState icon={Building} title={t("staff.noUnit")} body={t("staff.noUnitBody")} />
      ) : (
        role !== "TENANT_ADMIN" && <p className="account-note">{t("staff.roleNote")}</p>
      )}
    </>
  );
}
