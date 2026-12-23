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
 * refuses to publish that. Per-tenant sites and branding are Phase 3
 * (FR-TEN-03).
 */

import { HOSPITAL } from "./generated/hospital";

export const TENANT = {
  /** The institution's name, as patients know it. */
  name: (import.meta.env.VITE_HOSPITAL_NAME as string | undefined)?.trim() || HOSPITAL.name,
} as const;
