/**
 * Translations (NFR-L10N-01). Locale files are src/i18n/locales/<language>/<namespace>.json;
 * the file name is the namespace, so a screen adds a file and reads it with
 * useTranslation("ns"). English is the fallback for any key a language lacks.
 * Pidgin ("pcm") files carry a "_review" key until a native speaker has read them.
 *
 * Only English for the entry pages and the patient app comes with the first
 * page (NFR-PERF-03). Another language, and the console's own words, are
 * fetched when somebody reads in them (`readIn`) or opens it (`openStaffWords`).
 */

import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import english from "./words/en";

export const LANGUAGES = ["en", "fr", "pcm"] as const;
export type Language = (typeof LANGUAGES)[number];

type Area = "shared" | "staff";
type Files = Record<string, unknown>;

const FILES: Record<Area, Record<Language, () => Promise<{ default: Files }>>> = {
  shared: {
    en: async () => ({ default: english }),
    fr: () => import("./words/fr"),
    pcm: () => import("./words/pcm"),
  },
  staff: {
    en: () => import("./words/staff.en"),
    fr: () => import("./words/staff.fr"),
    pcm: () => import("./words/staff.pcm"),
  },
};

/** The files by namespace, which is each file's name. */
const byNamespace = (files: Files) =>
  Object.fromEntries(Object.entries(files).map(([path, words]) => [path.replace(/^.*\/|\.json$/g, ""), words as object]));

void i18next.use(initReactI18next).init({
  resources: { en: byNamespace(english) },
  lng: "en",
  fallbackLng: "en",
  supportedLngs: [...LANGUAGES],
  defaultNS: "common",
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

const open = new Set<Area>(["shared"]);
const held = new Set<string>(["shared/en"]);
let reading: Language = "en";

/** Add a language's words for one part of the app. */
export function hold(area: Area, language: Language, files: Files) {
  for (const [namespace, words] of Object.entries(byNamespace(files))) i18next.addResourceBundle(language, namespace, words);
  held.add(`${area}/${language}`);
}

async function need(area: Area, language: Language) {
  if (!held.has(`${area}/${language}`)) hold(area, language, (await FILES[area][language]()).default);
}

/**
 * Read in a language: at once when its words are here, or as soon as they have
 * come. Without a connection the screen stays in the language it is in.
 */
export function readIn(language: Language): Promise<void> {
  reading = language;
  const change = () => {
    // Somebody may have chosen again while these words were on their way.
    if (reading === language) void i18next.changeLanguage(language);
  };
  if ([...open].every((area) => held.has(`${area}/${language}`))) {
    change();
    return Promise.resolve();
  }
  return Promise.all([...open].map((area) => need(area, language))).then(change, () => undefined);
}

/** The console's own words, in English for any gap and in the language being read. */
export async function openStaffWords(): Promise<void> {
  open.add("staff");
  await Promise.all([need("staff", "en"), need("staff", reading)]);
}

export const isLanguage = (value: unknown): value is Language => LANGUAGES.includes(value as Language);

export default i18next;
