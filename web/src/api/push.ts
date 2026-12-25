/**
 * Notifications on this browser (Web Push). The service worker (public/sw.js)
 * shows what arrives; the backend keeps the subscription on the person and
 * pushes each notice beside its SMS and email (services/notify/push.py).
 */
import { api } from "./client";

export type PushState = "unsupported" | "blocked" | "off" | "on";

export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "===".slice((base64url.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const registration = () => navigator.serviceWorker.register("/sw.js");

/** How the backend names a subscription (data/push.py): its address is never sent to be compared. */
async function subscriptionId(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

interface PushSetup {
  publicKey: string | null;
  /** This person's browsers. */
  subscriptions?: string[];
}

/** Whether this browser's subscription is held for the person signed in, not for whoever came before. */
async function ours(subscription: PushSubscription, setup: PushSetup): Promise<boolean> {
  return Boolean(setup.subscriptions?.includes(await subscriptionId(subscription.endpoint)));
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const found = await (await registration()).pushManager.getSubscription();
  if (!found) return "off";
  const setup = await api<PushSetup>("/me/push").catch(() => null);
  return setup && (await ours(found, setup)) ? "on" : "off";
}

/** Ask the browser, subscribe, and hand the subscription to Atria. */
export async function turnPushOn(): Promise<PushState> {
  const setup = await api<PushSetup>("/me/push");
  const { publicKey } = setup;
  if (!publicKey) throw new Error("Notifications are not set up for this hospital yet.");
  const allowed = await Notification.requestPermission();
  if (allowed !== "granted") return allowed === "denied" ? "blocked" : "off";
  const reg = await registration();
  let kept = await reg.pushManager.getSubscription();
  if (kept && !(await ours(kept, setup))) {
    // Another person's on this browser: ended, so their notices stop here.
    await kept.unsubscribe();
    kept = null;
  }
  const subscription = kept ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  await api("/me/push", { method: "POST", json: { ...subscription.toJSON(), label: navigator.userAgent.slice(0, 80) } });
  return "on";
}

export async function turnPushOff(): Promise<PushState> {
  const subscription = await (await registration()).pushManager.getSubscription();
  if (subscription) {
    await api("/me/push", { method: "DELETE", json: { endpoint: subscription.endpoint } });
    await subscription.unsubscribe();
  }
  return "off";
}

/** How long signing out waits for Atria before it goes ahead without it. */
const FORGET_WAIT_MS = 3000;

/**
 * This browser stops showing the person's notices when they sign out, so the
 * next one to use it reads none of them; `everywhere` does the same for all
 * their browsers. Never stands in the way of signing out: offline, ending the
 * subscription in the browser is enough, since its address then takes nothing.
 */
export async function forgetPush({ everywhere = false }: { everywhere?: boolean } = {}): Promise<void> {
  try {
    const found = pushSupported() ? await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null;
    if (!found && !everywhere) return;
    await Promise.race([
      api("/me/push", { method: "DELETE", json: everywhere ? { all: true } : { endpoint: found!.endpoint } }).catch(() => undefined),
      new Promise((resolve) => window.setTimeout(resolve, FORGET_WAIT_MS)),
    ]);
    await found?.unsubscribe();
  } catch {
    // The browser refused; signing out goes on.
  }
}
