/**
 * Why a message did not arrive, in words the desk can act on. The sender
 * stores the provider's own text for an administrator; screens show this
 * instead, and keep the provider's words a press away.
 */

export type Reason =
  | {
      id:
        | "noAddress"
        | "cancelled"
        | "sandbox"
        | "system"
        | "refused"
        | "unknownAddress"
        | "busy"
        | "unreadable"
        | "network"
        | "failed"
        | "neverWent"
        | "tooLate"
        | "budget";
    }
  | { id: "moved"; state: string };

/** What the provider's text comes down to. Each screen puts it in its reader's language. */
export function reasonOf(reason: string | null, channel: string): Reason | null {
  if (!reason) return null;
  const text = reason.toLowerCase();
  if (text.startsWith("no sms address") || text.startsWith("no email address")) return { id: "noAddress" };
  if (text.includes("cancelled before the reminder")) return { id: "cancelled" };
  if (text.includes("did not go out")) return { id: "neverWent" };
  if (text.includes("already passed")) return { id: "tooLate" };
  if (text.includes("sms budget")) return { id: "budget" };
  const moved = /^the appointment is (\w+)/.exec(text);
  if (moved?.[1]) return { id: "moved", state: moved[1].toUpperCase() };
  if (text.includes("sandbox")) return { id: "sandbox" };
  if (text.includes("accessdenied") || text.includes("not authorized")) return { id: "system" };
  if (text.includes("not verified") || text.includes("rejected")) return { id: "refused" };
  if (text.includes("bounce")) return { id: "unknownAddress" };
  if (text.includes("throttl")) return { id: "busy" };
  if (text.includes("could not be rendered")) return { id: "unreadable" };
  return { id: channel === "SMS" ? "network" : "failed" };
}

/** The same in English, for the screens that are not translated yet. */
export function plainReason(reason: string | null, channel: string): string | null {
  const found = reasonOf(reason, channel);
  if (!found) return null;
  if (found.id === "moved") return `Not sent: the visit was already ${found.state.toLowerCase().replace(/_/g, " ")}.`;
  const address = channel === "SMS" ? "mobile number" : "email address";
  return {
    noAddress: `No ${address} on file.`,
    cancelled: "Not sent: the visit was cancelled.",
    neverWent: "The reminder was due and did not go out. Phone the patient.",
    tooLate: "Not sent: its time had already passed.",
    budget: "The day's budget for texts was used up.",
    sandbox: "Not sent: the test system only reaches approved numbers and addresses.",
    system: "The system could not send it. Tell your administrator.",
    refused: `The ${address} refused it.`,
    unknownAddress: `The ${address} does not exist or is full.`,
    busy: "The sending service was busy and it did not go out.",
    unreadable: "The message could not be put together. Tell your administrator.",
    network: "The network did not deliver it. The phone may be off or out of reach.",
    failed: "It could not be sent.",
  }[found.id];
}
