/**
 * The healthcare institution this deployment of Atria serves.
 *
 * Every tenant is a healthcare institution (a hospital, say), and the places
 * inside it where patients are seen are its units; the API calls them clinics.
 * No hospital is named in the code. The name is the one its administrator set
 * in Settings, read from the tenant record when the site is published
 * (tools/web_env.py), so a change there shows on these screens from the next
 * publication. Without it, as in the preview and the tests, the invented
 * demonstration hospital stands in (atria_spec.hospital); tools/deploy_web.py
 * refuses to publish that.
 *
 * One site may serve several hospitals (ADR 0049). Somebody signed in belongs to
 * one of them, and from then on the pages call the hospital by that one's name;
 * signed out, it is the site's own again. Per-tenant sites and branding are
 * Phase 3 (FR-TEN-03).
 */

import { HOSPITAL } from "./generated/hospital";

const SITE = (import.meta.env.VITE_HOSPITAL_NAME as string | undefined)?.trim() || HOSPITAL.name;
let name = SITE;

export const TENANT = {
  /** The institution's name, as patients know it. Read it while drawing, never keep it. */
  get name() {
    return name;
  },
};

/** Whose pages these are now: the hospital of whoever signed in, or the site's own. */
export function servedBy(hospital: string | null | undefined): void {
  name = hospital?.trim() || SITE;
}
