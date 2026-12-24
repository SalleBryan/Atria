import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import i18n from "../i18n";
import { DatePicker } from "./Pickers";

describe("the calendar's words (NFR-L10N-01)", () => {
  afterEach(() => i18n.changeLanguage("en"));

  it("nfr_l10n_01: reads in French, months, weekdays and buttons", async () => {
    await i18n.changeLanguage("fr");
    render(<DatePicker label="Jour" value="2026-12-24" min="2026-12-01" onChange={() => undefined} />);
    const field = screen.getByRole("button", { name: /^Jour: jeudi 24 décembre 2026/ });
    await userEvent.setup().click(field);
    expect(screen.getByText("décembre 2026")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mois suivant" })).toBeInTheDocument();
    expect(screen.getAllByText("L")).toHaveLength(1);
  });
});
