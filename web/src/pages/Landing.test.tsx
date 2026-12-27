import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import { LanguageProvider } from "../i18n/LanguageProvider";
import { TENANT } from "../tenant";
import { Landing } from "./Landing";

const WORDS = import.meta.glob("../i18n/locales/*/{landing,staffMenu}.json", { eager: true, import: "default" }) as Record<string, object>;
const words = (language: string, file: string) => WORDS[`../i18n/locales/${language}/${file}.json`]!;

/** Every sentence of a file by its address, "ask.cost.q", with the values it takes. */
function said(of: object, at = ""): Record<string, string> {
  return Object.entries(of).reduce((all, [key, value]) => {
    if (key === "_review") return all;
    return { ...all, ...(typeof value === "string" ? { [at + key]: value } : said(value as object, `${at}${key}.`)) };
  }, {});
}

function show() {
  return render(
    <MemoryRouter>
      <LanguageProvider>
        <Landing />
      </LanguageProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.clear());

describe("NFR-L10N-01: the front page in every language", () => {
  it.each(["landing", "staffMenu"])("says as much in French and Pidgin as in English (%s)", (file) => {
    const english = said(words("en", file));
    for (const language of ["fr", "pcm"]) {
      const theirs = said(words(language, file));
      expect(Object.keys(theirs).sort()).toEqual(Object.keys(english).sort());
      for (const [key, sentence] of Object.entries(english)) {
        const values = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
        expect(values(theirs[key]!), `${language} ${key}`).toEqual(values(sentence));
      }
    }
  });

  it("opens in English, with the hospital's name", () => {
    show();
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName("Care that keeps time with you.");
    expect(screen.getByRole("heading", { name: `Working at ${TENANT.name}?` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Does Atria cost anything?" })).toHaveAttribute("aria-expanded", "true");
  });

  it("changes language from the footer, and keeps it", async () => {
    show();
    const foot = within(screen.getByRole("contentinfo"));
    await userEvent.click(foot.getByRole("button", { name: "English" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Français" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Des soins qui respectent votre temps." })).toBeInTheDocument();
    expect(foot.getByRole("button", { name: "Français" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Créer un compte" })).toHaveLength(2);
    expect(localStorage.getItem("atria.language")).toBe("fr");
  });

  it("opens in the language this browser last read in", async () => {
    localStorage.setItem("atria.language", "pcm");
    show();
    expect(await screen.findByRole("button", { name: "Yu de pay fo Atria?" })).toBeInTheDocument();
  });
});
