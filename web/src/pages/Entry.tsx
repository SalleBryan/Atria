/** Signing in, creating an account and the legal pages, fetched once the front page is up. */

import type { ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { returnTo } from "../auth/returnTo";
import { useSession } from "../auth/session";
import { Unreachable } from "../components/Unreachable";
import { Waiting } from "../components/Waiting";
import { AuthCallback } from "./AuthCallback";
import { CreateAccount } from "./CreateAccount";
import { JoinHospital } from "./JoinHospital";
import { LegalPage } from "./LegalPage";
import { PatientSignIn } from "./PatientSignIn";
import { ResetPassword } from "./ResetPassword";
import { StaffAuthenticatorCode } from "./StaffAuthenticator";
import { StaffFirstSignIn } from "./StaffFirstSignIn";
import { StaffSignIn } from "./StaffSignIn";
import { VerifyEmail } from "./VerifyEmail";

/**
 * The sign-in, sign-up and reset pages are for people who are signed out. A
 * signed-in person who opens one, by typing its address say, is taken to
 * their own dashboard instead of being asked to sign in again.
 */
function SignedOutOnly({ children }: { children: ReactElement }) {
  const { state } = useSession();
  if (state.status === "loading") return <Waiting />;
  if (state.status === "unreachable") return <Unreachable audience={state.audience} />;
  if (state.status === "signed-in") return <Navigate to={returnTo.path(state.audience)} replace />;
  return children;
}

const signedOut = (page: ReactElement) => <SignedOutOnly>{page}</SignedOutOnly>;

export default function Entry() {
  return (
    <Routes>
      <Route path="/sign-in" element={signedOut(<PatientSignIn />)} />
      <Route path="/create-account" element={signedOut(<CreateAccount />)} />
      <Route path="/join/:code" element={signedOut(<JoinHospital />)} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/reset-password" element={signedOut(<ResetPassword />)} />
      <Route path="/staff/sign-in" element={signedOut(<StaffSignIn />)} />
      <Route path="/staff/first-sign-in" element={<StaffFirstSignIn />} />
      <Route path="/staff/authenticator" element={<StaffAuthenticatorCode />} />
      <Route path="/staff/reset-password" element={signedOut(<ResetPassword audience="staff" />)} />
      {/* Open to everyone, signed in or not, so a link to either works on its own. */}
      <Route path="/terms" element={<LegalPage doc="terms" />} />
      <Route path="/privacy" element={<LegalPage doc="privacy" />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
