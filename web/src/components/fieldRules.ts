/** What the patient's forms accept, asked in one place. */

import { type CountryCode, isMobile, normalisePhone } from "../auth/phone";

/** Something, an at sign, and a name with a dot in it; Cognito has the last word. */
export const isEmail = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());

/** A name as the API takes it (services/identity/handler.py): 60 characters at most, no digits. */
export const isName = (text: string) => /^[^\d@#<>]{1,60}$/.test(text.trim());

export const isPhone = (text: string, country: CountryCode) => isMobile(normalisePhone(text, country));
