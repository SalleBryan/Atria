/**
 * What a patient's search bar guesses from: doctors, specialties, units and
 * the languages doctors speak, most popular first. Home and Find care search
 * the same things, so they share this; each says what picking a suggestion
 * does (Home goes to Find care, Find care narrows its list).
 */

import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { byPopularity, type FilterOption } from "../components/FilterMenu";
import { Building, Globe, Stethoscope, User } from "../components/icons";
import type { SuggestionGroup } from "../components/SearchSuggest";
import { speaks } from "./careWords";
import { type Clinic, type Clinician, clinicianName } from "./data";

export interface CareChoices {
  specialties: FilterOption[];
  clinics: FilterOption[];
  languages: FilterOption[];
}

/** The filter options, each with how many doctors it leaves. */
export function careChoices(clinicians: readonly Clinician[], clinics: readonly Clinic[], lng: string): CareChoices {
  return {
    specialties: byPopularity(clinicians, (c) => c.specialty),
    clinics: byPopularity(clinicians, (c) => c.clinicId).map((o) => ({
      ...o,
      label: clinics.find((c) => c.clinicId === o.id)?.name ?? o.id,
    })),
    languages: byPopularity(
      clinicians.flatMap((c) => c.languages),
      (code) => code,
    ).map((o) => ({ ...o, label: speaks(o.id, lng) })),
  };
}

const NOBODY: Clinician[] = [];
const NOWHERE: Clinic[] = [];

/** The filters and the search's guesses for a directory. */
export function useCareSearch(
  data: { bookable: Clinician[]; clinics: Clinic[] } | undefined,
  pick: {
    clinician: (id: string) => void;
    specialty: (name: string) => void;
    clinic: (id: string) => void;
    language: (code: string) => void;
  },
): { choices: CareChoices; groups: SuggestionGroup[] } {
  const { t, i18n } = useTranslation("findCare");
  const lng = i18n.resolvedLanguage ?? i18n.language;
  const clinicians = data?.bookable ?? NOBODY;
  const clinics = data?.clinics ?? NOWHERE;
  const choices = useMemo(() => careChoices(clinicians, clinics, lng), [clinicians, clinics, lng]);
  const clinicOf = (id: string | null) => clinics.find((k) => k.clinicId === id);
  const many = (count: number | undefined) => t("search.count", { count: count ?? 0 });
  return {
    choices,
    groups: [
      {
        id: "clinicians",
        label: t("search.doctors"),
        icon: User,
        items: clinicians.map((c) => ({
          id: c.clinicianProfileId,
          label: clinicianName(c),
          match: [c.givenName, c.familyName].filter(Boolean).join(" "),
          hint: [c.specialty, clinicOf(c.clinicId)?.name].filter(Boolean).join(" · "),
          onPick: () => pick.clinician(c.clinicianProfileId),
        })),
      },
      {
        id: "specialties",
        label: t("search.specialties"),
        icon: Stethoscope,
        items: choices.specialties.map((o) => ({ id: o.id, label: o.label, hint: many(o.count), onPick: () => pick.specialty(o.id) })),
      },
      {
        id: "clinics",
        label: t("search.units"),
        icon: Building,
        items: choices.clinics.map((o) => {
          const address = clinicOf(o.id)?.address ?? undefined;
          return { id: o.id, label: o.label, hint: address, also: address ? [address] : [], onPick: () => pick.clinic(o.id) };
        }),
      },
      {
        id: "languages",
        label: t("search.languages"),
        icon: Globe,
        items: choices.languages.map((o) => ({ id: o.id, label: o.label, hint: many(o.count), onPick: () => pick.language(o.id) })),
      },
    ],
  };
}
