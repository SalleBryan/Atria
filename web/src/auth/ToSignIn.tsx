/** Sends a signed-out person to their sign-in page, keeping the page they asked for (returnTo.ts). */

import { useLayoutEffect } from "react";
import { Navigate, useLocation } from "react-router-dom";

import type { Audience } from "./config";
import { returnTo } from "./returnTo";
import { useSession } from "./session";

export function ToSignIn({ audience }: { audience: Audience }) {
  const { state } = useSession();
  const { pathname, search } = useLocation();
  const left = state.status === "signed-out" && state.why === "chosen";
  // Before the redirect below, which runs as an ordinary effect.
  useLayoutEffect(() => {
    if (left) returnTo.clear();
    else returnTo.keep(pathname + search);
  }, [left, pathname, search]);
  return <Navigate to={audience === "staff" ? "/staff/sign-in" : "/sign-in"} replace />;
}
