/**
 * What a new patient typed, kept in memory while they fetch their code, so
 * correcting the email does not mean typing everything again. Never the
 * password, never in storage, and gone once the email is confirmed.
 */

import { type CountryCode, HOME_COUNTRY } from "../auth/phone";

export interface Details {
  givenName: string;
  familyName: string;
  /** As shown, DD/MM/YYYY. */
  born: string;
  email: string;
  phone: string;
  country: CountryCode;
}

export const BLANK: Details = { givenName: "", familyName: "", born: "", email: "", phone: "", country: HOME_COUNTRY };

let kept: Details = BLANK;

export const draft = {
  keep: (details: Details) => {
    kept = details;
  },
  read: () => kept,
  clear: () => {
    kept = BLANK;
  },
};
