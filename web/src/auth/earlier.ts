/**
 * Amplify refuses a sign-in while an earlier one is still on this device, even
 * one the API no longer accepts, and says so in its own English. What the
 * person typed now is what they mean, so the earlier one is ended first.
 */

import { signOut } from "aws-amplify/auth";

import { errorName } from "./errors";

export async function pastEarlier<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (caught) {
    if (errorName(caught) !== "UserAlreadyAuthenticatedException") throw caught;
    await signOut();
    return attempt();
  }
}
