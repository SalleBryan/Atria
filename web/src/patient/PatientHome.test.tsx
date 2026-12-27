import { render, screen, within, waitFor } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Me } from "../api/client";
import { SessionContext } from "../auth/session";
import { clock, PatientDataProvider } from "./data";
import en from "../i18n/locales/en/home.json";
import fr from "../i18n/locales/fr/home.json";
import pcm from "../i18n/locales/pcm/home.json";
import { PatientHome } from "./PatientHome";

/** An isolated instance with the real Home resources, so each test picks its language. */
async function instance(lng: "en" | "fr" | "pcm") {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({
    lng,
    fallbackLng: "en",
    ns: ["home"],
    defaultNS: "home",
    resources: { en: { home: en }, fr: { home: fr }, pcm: { home: pcm } },
    interpolation: { escapeValue: false },
  });
  return i18n;
}

const api = vi.hoisted(() => vi.fn());
vi.mock("../api/client", () => ({ api, apiAll: (path: string) => api(path) }));
// The phone's bar holds it, and it needs the whole app's language; each test here picks its own.
vi.mock("../i18n/LanguageSwitcher", () => ({ LanguageSwitcher: () => null }));

const ME = { personId: "p-1", givenName: "Amina", familyName: "Ngo", patientProfileId: "pp-1" } as Me;
const AHEAD = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

const MBARGA = {
  clinicianProfileId: "s-mbarga",
  clinicId: "c-akwa",
  givenName: "Esther",
  familyName: "Mbarga",
  specialty: "Paediatrics",
  languages: [],
  qualifications: [],
  registrationYear: 2008,
  seniorityBand: "EXPERIENCED",
};

function visit(overrides: Record<string, unknown> = {}) {
  return {
    appointmentId: "a-1",
    reference: "APT-4958",
    clinicId: "c-akwa",
    appointmentTypeId: "at-1",
    clinicianProfileId: "s-mbarga",
    startAt: AHEAD,
    endAt: AHEAD,
    state: "BOOKED",
    createdAt: "2026-09-20T10:00:00Z",
    ...overrides,
  };
}

/** A unit that runs the outpatient queue, answered with these sessions, or failing. */
let queue: { sessions: unknown[] } | "failing" | undefined;
const TODAY = clock.isoDate(new Date());
const TOMORROW = clock.isoDate(new Date(Date.now() + 24 * 3600 * 1000));
const session = (sessionDate: string, overrides: Record<string, unknown> = {}) => ({
  sessionId: `se-${sessionDate}`,
  sessionDate,
  startTime: "00:00",
  endTime: "24:00",
  remaining: 12,
  partOfDay: "MORNING",
  ...overrides,
});

function respond(appointments: unknown[]) {
  api.mockImplementation(async (path: string) => {
    if (path.startsWith("/patients/me/appointments")) return { appointments };
    if (path === "/clinicians") return { clinicians: [MBARGA] };
    if (path === "/clinics") {
      return {
        clinics: [{ clinicId: "c-akwa", name: "Medical Outpatient Unit", address: "Example Town", phone: null, openingHours: null }],
      };
    }
    if (path === "/clinics/c-akwa/sessions") {
      if (!queue || queue === "failing") throw new Error("offline");
      return queue;
    }
    return {
      gridUnitMinutes: 10,
      appointmentTypes: [
        ...(queue ? [{ appointmentTypeId: "at-gen", name: "General consultation", serviceLine: "GENERAL", bookableBy: "BOTH" }] : []),
        { appointmentTypeId: "at-1", name: "First specialist consultation", serviceLine: "SPECIALIST", bookableBy: "BOTH" },
        { appointmentTypeId: "at-proc", name: "Minor procedure", serviceLine: "PROCEDURE", bookableBy: "STAFF" },
      ],
    };
  });
}

async function renderHome(lng: "en" | "fr" | "pcm" = "en") {
  const i18n = await instance(lng);
  const session = { state: { status: "signed-in", me: ME, audience: "patient" }, refresh: vi.fn(), signOut: vi.fn() };
  return render(
    <I18nextProvider i18n={i18n}>
      <SessionContext.Provider value={session as never}>
        <MemoryRouter initialEntries={["/home"]}>
          <PatientDataProvider>
            <Routes>
              <Route path="/home" element={<PatientHome />} />
            </Routes>
          </PatientDataProvider>
        </MemoryRouter>
      </SessionContext.Provider>
    </I18nextProvider>,
  );
}

describe("PatientHome", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queue = undefined;
  });

  it("greets nobody: the page is named, and the patient is not", async () => {
    respond([visit()]);
    await renderHome();
    await screen.findByRole("region", { name: "Your next visit" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Home");
    expect(document.body).not.toHaveTextContent(/good (morning|afternoon|evening)|welcome|Amina/i);
  });

  it("leads with the next visit, named from the directory", async () => {
    respond([visit()]);
    await renderHome();
    const hero = await screen.findByRole("region", { name: "Your next visit" });
    expect(hero).toHaveTextContent("Dr Esther Mbarga");
    expect(hero).toHaveTextContent("Paediatrics · Medical Outpatient Unit");
    expect(hero).not.toHaveClass("care-calm");
    expect(within(hero).getByRole("link", { name: "View details" })).toHaveAttribute("href", "/visits/a-1");
    // Three days ahead is more than a day away, so a reminder is on its way.
    expect(hero).toHaveTextContent(/We will text you .+ at \d\d:\d\d/);
    // Said once: the visit in the statement is not listed again under it.
    expect(screen.queryByRole("region", { name: "Coming up" })).not.toBeInTheDocument();
  });

  it("promises no reminder once the day before has gone", async () => {
    const soon = new Date(Date.now() + 3600 * 1000).toISOString();
    respond([visit({ startAt: soon, endAt: soon })]);
    await renderHome();
    expect(await screen.findByRole("region", { name: "Your next visit" })).not.toHaveTextContent("We will text you");
  });

  it("lists the other visits, and labels only what is not as planned", async () => {
    const on = (days: number) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();
    respond([
      visit(),
      visit({ appointmentId: "a-2", startAt: on(8), endAt: on(8) }),
      visit({ appointmentId: "a-3", startAt: on(9), endAt: on(9), state: "CLINIC_CANCELLED" }),
    ]);
    await renderHome();
    const list = await screen.findByRole("region", { name: "Coming up" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getByRole("link").getAttribute("href"))).toEqual(["/visits/a-2", "/visits/a-3"]);
    expect(rows[0]).not.toHaveTextContent("Confirmed");
    expect(rows[1]).toHaveTextContent("Cancelled by the hospital");
  });

  it("offers to find care when nothing is booked", async () => {
    respond([]);
    await renderHome();
    expect(await screen.findByText("Find a time that suits you.")).toBeInTheDocument();
    const coming = screen.getByRole("region", { name: "Coming up" });
    expect(coming).toHaveTextContent("Your visits will be listed here");
    expect(coming).toHaveTextContent("Who you are seeing, where and when");
  });

  it("suggests booking again only with someone who takes bookings, not a doctor of the day's queue", async () => {
    respond([
      visit({ appointmentId: "a-queue", clinicianProfileId: "s-gp", state: "COMPLETED", startAt: "2026-12-01T09:00:00Z" }),
      visit({ appointmentId: "a-old", state: "COMPLETED", startAt: "2026-11-01T09:00:00Z" }),
    ]);
    const one = api.getMockImplementation()!;
    api.mockImplementation(async (path: string) => {
      if (path === "/clinicians") {
        return {
          clinicians: [
            { ...MBARGA, clinicianProfileId: "s-gp", clinicId: "c-opd", familyName: "Tabi", specialty: "General practice" },
            MBARGA,
          ],
        };
      }
      if (path === "/appointment-types") {
        return {
          gridUnitMinutes: 10,
          appointmentTypes: [
            {
              appointmentTypeId: "at-1",
              name: "First specialist consultation",
              serviceLine: "SPECIALIST",
              bookableBy: "BOTH",
              durationUnits: 3,
              clinicIds: ["c-akwa"],
            },
          ],
        };
      }
      if (path.includes("/slots")) return { slots: [] };
      return one(path);
    });
    await renderHome();
    expect(await screen.findByRole("link", { name: /Mbarga/ })).toHaveAttribute("href", expect.stringContaining("s-mbarga"));
    expect(screen.queryByText(/Tabi/)).not.toBeInTheDocument();
  });

  it("keeps working when today's openings come back as something else", async () => {
    respond([visit({ state: "COMPLETED", startAt: "2026-11-01T09:00:00Z" })]);
    const one = api.getMockImplementation()!;
    let asked = 0;
    api.mockImplementation(async (path: string) => {
      if (path === "/clinicians") return { clinicians: [MBARGA] };
      if (path === "/appointment-types") {
        const type = { appointmentTypeId: "at-1", name: "First visit", serviceLine: "SPECIALIST", bookableBy: "BOTH", durationUnits: 3 };
        return { gridUnitMinutes: 10, appointmentTypes: [{ ...type, clinicIds: ["c-akwa"] }] };
      }
      if (path.includes("/slots")) {
        asked += 1;
        return {};
      }
      return one(path);
    });
    await renderHome();
    await waitFor(() => expect(asked).toBeGreaterThan(0));
    expect(screen.getByRole("region", { name: "Coming up" })).toBeInTheDocument();
  });

  describe("on a phone", () => {
    const width = window.innerWidth;
    beforeEach(() => Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true }));
    afterEach(() => Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true }));

    it("puts the next visit under its own heading while another waits for a new time", async () => {
      respond([visit({ state: "DISRUPTED" }), visit({ appointmentId: "a-2" })]);
      await renderHome();
      const next = await screen.findByRole("region", { name: "Your next visit" });
      expect(next).toHaveTextContent(/^Next visit/);
      expect(within(next).getByRole("link", { name: "View details" })).toHaveAttribute("href", "/visits/a-2");
      expect(within(next).getByRole("link", { name: "Directions" })).toBeInTheDocument();
    });

    it("says the places and the hours of a session in one line", async () => {
      queue = { sessions: [session(TODAY)] };
      respond([]);
      await renderHome();
      expect(await screen.findByRole("link", { name: /^See a doctor today/ })).toHaveTextContent("12 places left, open until 24:00");
    });

    it("names the first free time today, and shows who is free once all have answered", async () => {
      respond([]);
      const one = api.getMockImplementation()!;
      // Held from the start, so it can be let go whether or not the page has asked yet.
      let answer = () => {};
      const slow = new Promise((done) => {
        answer = () => done({ slots: [{ startAt: `${TODAY}T14:00:00Z` }] });
      });
      api.mockImplementation(async (path: string) => {
        if (path === "/clinicians") return { clinicians: [MBARGA, { ...MBARGA, clinicianProfileId: "s-bello", familyName: "Bello" }] };
        if (path === "/appointment-types") {
          const type = { appointmentTypeId: "at-1", name: "First visit", serviceLine: "SPECIALIST", bookableBy: "BOTH", durationUnits: 3 };
          return { gridUnitMinutes: 10, appointmentTypes: [{ ...type, clinicIds: ["c-akwa"] }] };
        }
        if (path.includes("s-mbarga/slots")) return { slots: [{ startAt: `${TODAY}T15:00:00Z` }] };
        if (path.includes("s-bello/slots")) return slow;
        return one(path);
      });
      await renderHome();
      expect(await screen.findByRole("link", { name: /^Choose a specialist/ })).toHaveTextContent("Pick a day and a time");
      expect(screen.queryByRole("region", { name: "Free today" })).not.toBeInTheDocument();
      answer();
      const free = await screen.findByRole("region", { name: "Free today" });
      expect(within(free).getAllByRole("listitem")[0]).toHaveTextContent("Bello15:00");
      expect(screen.getByRole("link", { name: /^Choose a specialist/ })).toHaveTextContent("Free today from 15:00");
    });
  });

  it("does not list a cancelled visit as upcoming", async () => {
    respond([visit({ state: "PATIENT_CANCELLED" })]);
    await renderHome();
    expect(await screen.findByText("Find a time that suits you.")).toBeInTheDocument();
    const coming = screen.getByRole("region", { name: "Coming up" });
    expect(coming).toHaveTextContent("Your visits will be listed here");
    expect(within(coming).queryByRole("link")).not.toBeInTheDocument();
  });

  // NFR-L10N-01: every Home string is offered in English, French and Pidgin.
  it.each([
    ["en", "Your next visit", "View details", "We will text you", "Find a time that suits you."],
    ["fr", "Votre prochaine visite", "Voir les détails", "Nous vous enverrons un SMS", "Trouvez un créneau qui vous convient."],
    ["pcm", "Yu next visit", "Look details", "We go text yu", "Find time wey fit yu."],
  ] as const)("NFR-L10N-01 reads in %s", async (lng, heroLabel, details, reminder, empty) => {
    respond([visit()]);
    const view = await renderHome(lng);
    const hero = await screen.findByRole("region", { name: heroLabel });
    expect(hero).toHaveTextContent("Dr Esther Mbarga");
    expect(screen.getByRole("link", { name: details })).toHaveAttribute("href", "/visits/a-1");
    expect(hero).toHaveTextContent(reminder);
    view.unmount();
    respond([]);
    await renderHome(lng);
    expect(await screen.findByText(empty)).toBeInTheDocument();
  });

  it("NFR-L10N-01 names the visit state in French and keeps the clock as it is", async () => {
    respond([visit()]);
    await renderHome("fr");
    const hero = await screen.findByRole("region", { name: "Votre prochaine visite" });
    expect(hero).toHaveTextContent("PROCHAINE VISITE · CONFIRMÉ");
    expect(hero).toHaveTextContent(/\d\d:\d\d/);
  });

  describe("a visit whose time no longer works", () => {
    it("comes first, with one action that opens it, and is not shown as going ahead", async () => {
      respond([visit({ state: "DISRUPTED" }), visit({ appointmentId: "a-2", reference: "APT-2" })]);
      await renderHome();
      const card = await screen.findByRole("region", { name: "Choose a new time" });
      expect(card).toHaveTextContent(/Dr Esther Mbarga can no longer see you on .+ at \d\d:\d\d\. Please do not come at that time\./);
      expect(within(card).getAllByRole("link")).toHaveLength(1);
      expect(within(card).getByRole("link", { name: "See free times" })).toHaveAttribute("href", "/visits/a-1");
      const hero = screen.getByRole("region", { name: "Your next visit" });
      expect(within(hero).getByRole("link", { name: "View details" })).toHaveAttribute("href", "/visits/a-2");
      expect(card.compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // One strong card at a time: the next visit gives its colour up until this is settled.
      expect(hero).toHaveClass("care-calm");
    });

    it("promises no choice of time for a procedure, which the unit places", async () => {
      respond([visit({ state: "DISRUPTED", appointmentTypeId: "at-proc" })]);
      await renderHome();
      const card = await screen.findByRole("region", { name: "Your visit needs a new time" });
      expect(within(card).getByRole("link", { name: "See what to do" })).toHaveAttribute("href", "/visits/a-1");
      expect(card).not.toHaveTextContent("Choose a new time");
    });

    it("does not also say nothing is booked when it is the only visit", async () => {
      respond([visit({ state: "DISRUPTED" })]);
      await renderHome();
      await screen.findByRole("region", { name: "Choose a new time" });
      expect(screen.queryByRole("region", { name: "Your next visit" })).not.toBeInTheDocument();
      expect(screen.queryByText(/We will text you/)).not.toBeInTheDocument();
    });

    it("still asks after the old time has gone by", async () => {
      const gone = new Date(Date.now() - 60000).toISOString();
      respond([visit({ state: "DISRUPTED", startAt: gone, endAt: gone })]);
      await renderHome();
      expect(await screen.findByRole("region", { name: "Choose a new time" })).toBeInTheDocument();
    });

    it("lists several soonest first, each opening its own visit, and leaves the rest to My visits", async () => {
      const on = (days: number) => new Date(Date.now() + days * 24 * 3600 * 1000).toISOString();
      respond([9, 3, 6, 12].map((d) => visit({ appointmentId: `a-${d}`, state: "DISRUPTED", startAt: on(d), endAt: on(d) })));
      await renderHome();
      const card = await screen.findByRole("region", { name: "4 visits need a new time" });
      const links = within(card).getAllByRole("link");
      expect(links.map((a) => a.getAttribute("href"))).toEqual(["/visits/a-3", "/visits/a-6", "/visits/a-9", "/visits"]);
    });
  });

  describe("seeing a doctor", () => {
    const card = (name: RegExp) => screen.findByRole("link", { name });

    it("offers today's session with the places left", async () => {
      queue = { sessions: [session(TODAY)] };
      respond([]);
      await renderHome();
      const link = await card(/^See a doctor today/);
      expect(link).toHaveAttribute("href", "/find-care/queue");
      expect(link).toHaveTextContent("Morning session, open until 24:00");
      expect(link).toHaveTextContent("12 places left");
    });

    it("does not say today when today is full, and names the next session", async () => {
      queue = { sessions: [session(TODAY, { remaining: 0 }), session(TOMORROW, { startTime: "07:30", endTime: "12:00" })] };
      respond([]);
      await renderHome();
      const link = await card(/Today is full\. Next: .+, 07:30 to 12:00/);
      expect(link).not.toHaveTextContent("See a doctor today");
      expect(link).toHaveAttribute("href", "/find-care/queue");
    });

    it("says no session is left today when today has none", async () => {
      queue = { sessions: [session(TOMORROW)] };
      respond([]);
      await renderHome();
      expect(await card(/No sessions left today\. Next: /)).toHaveAttribute("href", "/find-care/queue");
    });

    it("still opens the queue when the sessions cannot be read", async () => {
      queue = "failing";
      respond([]);
      await renderHome();
      expect(await card(/We could not check today's sessions/)).toHaveAttribute("href", "/find-care/queue");
    });

    it("opens the ticket of a patient who already has a place today", async () => {
      queue = { sessions: [session(TODAY)] };
      const now = new Date().toISOString();
      respond([visit({ appointmentId: "t-1", clinicianProfileId: null, sessionId: `se-${TODAY}`, position: 5, startAt: now, endAt: now })]);
      await renderHome();
      const link = await card(/^You have a place today/);
      expect(link).toHaveAttribute("href", "/visits/t-1");
      expect(link).toHaveTextContent("place 5");
    });

    it("is left out where no unit runs a queue", async () => {
      respond([]);
      await renderHome();
      await screen.findByText("Find a time that suits you.");
      expect(screen.queryByText(/See a doctor/)).not.toBeInTheDocument();
    });
  });

  it("NFR-L10N-01 has every string in all three languages", () => {
    const keys = (node: object, at = ""): string[] =>
      Object.entries(node).flatMap(([k, v]) => (typeof v === "object" ? keys(v as object, `${at}${k}.`) : [`${at}${k}`]));
    expect(keys(fr).sort()).toEqual(keys(en).sort());
    expect(
      keys(pcm)
        .filter((k) => k !== "_review")
        .sort(),
    ).toEqual(keys(en).sort());
  });
});
