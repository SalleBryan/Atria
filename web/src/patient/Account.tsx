/**
 * A patient's Account: what Atria holds about them, how it reaches them, and
 * the hospital's units (components/AccountPage.tsx has the page's shape).
 *
 * Which channels reach a patient and how long before a visit are preferences
 * that arrive in a later release, so this states what Atria does today and
 * offers no switch that would change nothing. Words follow the chosen language
 * (NFR-L10N-01), as the notices do.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import { type PushState, pushState, turnPushOff, turnPushOn } from "../api/push";
import { maskedPhone } from "../auth/phone";
import { useSession } from "../auth/session";
import { AccountGroup, AccountPage, ChangeButton, Fact, Setting, ThemeSetting } from "../components/AccountPage";
import { ConfirmPhone } from "../components/ConfirmPhone";
import { Notice } from "../components/controls";
import { DeleteAccountDialog } from "../components/DeleteAccountDialog";
import { EmptyState } from "../components/EmptyState";
import { Bell, Pin, User, Users } from "../components/icons";
import { LoadingPane } from "../components/LoadingPane";
import { TENANT } from "../tenant";
import { clock, initials, join, reminderAt, upcoming, usePatientData } from "./data";
import { ChildrenSection } from "./ChildrenSection";
import { EditDetails, type Editing, shownDateIn } from "./EditDetails";
import { HospitalUnits } from "./HospitalUnits";
import { MyDataRow } from "./MyData";

// The SMS reminder is worded by atria.core.notices in the patient's language,
// but its date is always dd/mm/yyyy on the clinic's clock (SMS_DATE there).
const SMS_DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Douala",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export function Account() {
  const { t } = useTranslation("account");
  const { state } = useSession();
  const me = state.status === "signed-in" ? state.me : undefined;
  return (
    <AccountPage
      kind={t("patientTag")}
      name={[me?.givenName, me?.familyName].filter(Boolean).join(" ") || t("yourAccount")}
      contact={me?.email ?? t("noEmailOnRecord")}
      face={initials(me?.givenName, me?.familyName) || "A"}
      sections={[
        { id: "details", label: t("sections.details"), about: t("about.details"), icon: User, content: <Details /> },
        {
          id: "children",
          label: t(me?.underAge ? "children:guardian.section" : "children:section"),
          about: t(me?.underAge ? "children:guardian.sectionAbout" : "children:sectionAbout"),
          icon: Users,
          content: <ChildrenSection />,
        },
        {
          id: "notifications",
          label: t("sections.notifications"),
          about: t("about.notifications"),
          icon: Bell,
          content: <Notifications />,
        },
        { id: "units", label: t("sections.clinics"), about: t("about.clinics"), icon: Pin, content: <Units /> },
      ]}
    />
  );
}

function Details() {
  const { t, i18n } = useTranslation("account");
  const { state, signOut } = useSession();
  const me = state.status === "signed-in" ? state.me : undefined;
  const [editing, setEditing] = useState<Editing>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirming, setConfirming] = useState<{ number: string; isNew: boolean } | null>(null);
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
  // The form stands where its row was, so what is being changed is never in doubt.
  const form = (
    <EditDetails
      key={editing}
      editing={editing}
      onDone={(message) => {
        setEditing(null);
        setSaid(message);
      }}
      onNewPhone={
        me?.phoneVerified
          ? (number) => {
              setEditing(null);
              setConfirming({ number, isNew: true });
            }
          : undefined
      }
    />
  );

  return (
    <>
      {said && <Notice tone="success">{said}</Notice>}
      <AccountGroup>
        {editing === "name" ? (
          form
        ) : (
          <Fact
            label={t("details.name")}
            value={[me?.givenName, me?.familyName].filter(Boolean).join(" ") || t("details.notGiven")}
            end={change("name", t("details.changeName"))}
          />
        )}
        <Fact label={t("details.email")} value={me?.email ?? t("details.notGiven")} />
        {editing === "phone" ? (
          form
        ) : (
          <Fact
            label={t("details.mobile")}
            value={me?.phoneVerified ? maskedPhone(me.phoneE164) : t("details.notVerified", { phone: maskedPhone(me?.phoneE164) })}
            end={
              <>
                {me?.phoneVerified && <span className="chip chip-confirmed">{t("details.verified")}</span>}
                {me?.phoneCodes && !me.phoneVerified && me.phoneE164 && (
                  <ChangeButton
                    onClick={() => {
                      setSaid(null);
                      setConfirming({ number: me.phoneE164!, isNew: false });
                    }}
                  >
                    {t("confirm.button")}
                  </ChangeButton>
                )}
                {/* A confirmed number changes only by a code to the new one. */}
                {(!me?.phoneVerified || me.phoneCodes) && change("phone", t("details.changePhone"))}
              </>
            }
          />
        )}
        {editing === "born" ? (
          form
        ) : (
          <Fact
            label={t("details.born")}
            value={shownDateIn(me?.dateOfBirth, i18n.language) || t("details.notGiven")}
            end={change("born", t("details.changeBorn"))}
          />
        )}
      </AccountGroup>
      <p className="account-note">{t("details.lede", { hospital: TENANT.name })}</p>
      <ThemeSetting />
      <AccountGroup>
        <Setting
          title={t("details.privacy")}
          sub={t("details.privacySub")}
          end={
            <Link className="account-change" to="/privacy">
              {t("details.privacyLink")}
            </Link>
          }
        />
        <MyDataRow onSaid={setSaid} />
        <Setting
          title={t("delete.title")}
          sub={t("delete.sub")}
          end={
            <ChangeButton danger onClick={() => setDeleting(true)}>
              {t("delete.button")}
            </ChangeButton>
          }
        />
      </AccountGroup>
      {confirming && (
        <ConfirmPhone
          {...confirming}
          audience="patient"
          onClose={() => setConfirming(null)}
          onDone={() => {
            setConfirming(null);
            setSaid(t("confirm.done"));
          }}
        />
      )}
      {deleting && (
        <DeleteAccountDialog
          title={t("delete.dialogTitle")}
          lede={t("delete.lede", { hospital: TENANT.name })}
          points={t("delete.points", { returnObjects: true }) as string[]}
          confirmLabel={t("delete.confirm")}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await api("/me", { method: "DELETE" });
            await signOut();
          }}
        />
      )}
    </>
  );
}

function Units() {
  const { t } = useTranslation("account");
  const { state } = usePatientData();
  if (state.status === "failed") return <Notice tone="error">{state.message}</Notice>;
  if (state.status !== "ready") return <LoadingPane label={t("units.loading")} />;
  if (!state.data.clinics.length) {
    return <EmptyState icon={Pin} title={t("units.empty")} body={t("units.emptyBody", { hospital: TENANT.name })} />;
  }
  return <HospitalUnits clinics={state.data.clinics} hospital={TENANT.name} />;
}

function Notifications() {
  const { t } = useTranslation("account");
  return (
    <>
      <AccountGroup>
        <Setting title={t("notifications.sms")} sub={t("notifications.smsSub")} end={<On />} />
        <Setting title={t("notifications.shortNotice")} sub={t("notifications.shortNoticeSub")} end={<On />} />
        <Setting title={t("notifications.emailConfirm")} sub={t("notifications.emailConfirmSub")} end={<On />} />
        <PushRow />
      </AccountGroup>
      <NextReminder />
      <p className="account-note">{t("notifications.lede")}</p>
    </>
  );
}

/** The next text as it will be sent, or what will be here once a visit is booked. */
function NextReminder() {
  const { t } = useTranslation("account");
  const { state } = usePatientData();
  if (state.status !== "ready") return null;
  const { data } = state;
  // A visit a reminder is sent for: a set time with a named clinician, not
  // a queue place, booked before the moment the reminder goes.
  const next = upcoming(data.appointments).find((a) => a.clinicianProfileId && reminderAt(a, data.reminderLeadHours));
  if (!next) {
    return (
      <EmptyState icon={Bell} title={t("notifications.none")} body={t("notifications.noneBody")}>
        <Link className="account-change" to="/find-care">
          {t("notifications.noneAction")}
        </Link>
      </EmptyState>
    );
  }
  const { clinic, clinician } = join(data, next);
  const at = reminderAt(next, data.reminderLeadHours)!;
  return (
    <figure className="account-sms">
      <figcaption>
        {t("notifications.preview")} · {clock.day(at)}, {clock.time(at)}
      </figcaption>
      <p>
        {t("notifications.reminder", {
          date: SMS_DATE.format(new Date(next.startAt)),
          time: clock.time(next.startAt),
          clinic: clinic?.name ?? t("notifications.fallbackClinic"),
          clinician: [clinician?.givenName, clinician?.familyName].filter(Boolean).join(" "),
          reference: next.reference,
          interpolation: { escapeValue: false },
        })}
      </p>
    </figure>
  );
}

/** Notifications on this browser, beside SMS and email, never instead of them. */
function PushRow() {
  const { t } = useTranslation("account");
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    pushState().then(setState, () => setState("unsupported"));
  }, []);
  const change = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      setState(await (state === "on" ? turnPushOff() : turnPushOn()));
    } catch (e) {
      setFailed(e instanceof Error ? e.message : t("push.failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Setting
        title={t("push.title")}
        sub={state ? t(`push.${state}`) : t("push.checking")}
        end={
          state === "on" || state === "off" ? (
            <ChangeButton onClick={() => void change()}>{state === "on" ? t("push.turnOff") : t("push.turnOn")}</ChangeButton>
          ) : undefined
        }
      />
      {failed && <Notice tone="error">{failed}</Notice>}
    </>
  );
}

function On() {
  const { t } = useTranslation("account");
  return <span className="account-on">{t("notifications.on")}</span>;
}
