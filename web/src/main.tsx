import "./styles/tokens.css";
import "./styles/auth.css";
import "./styles/legal.css";
import "./styles/motion.css";
import "./styles/patient.css";
import "./styles/booking.css";
import "./styles/visits.css";
import "./styles/staff.css";
import "./styles/filters.css";
import "./styles/landing.css";
import "./styles/landing-more.css";
import "./styles/tiers.css";
import "./styles/care.css";
import "./styles/account.css";
import "./styles/desk.css";
import "./styles/people.css";
import "./styles/my-visits.css";
import "./styles/find-care.css";
import "./styles/settings-reports.css";
import "./styles/messages-audit.css";
import "./styles/week-visit.css";
import "./styles/page.css";
import "./styles/queue.css";
import "./styles/desk-booking.css";
import "./styles/roster.css";
import "./styles/availability.css";
import "./styles/entry.css";
import "./styles/pop-ups.css";
// Finishes a Google sign-in when Cognito returns the browser to the app.
import "aws-amplify/auth/enable-oauth-listener";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { SessionProvider } from "./auth/session";
import { fitToWindow } from "./layout/fit";
import { readIn } from "./i18n";
import { LanguageProvider, stored } from "./i18n/LanguageProvider";
import { installMotion } from "./motion/springs";
import { followTheme } from "./theme";

installMotion();
fitToWindow();
followTheme();

const root = createRoot(document.getElementById("root") as HTMLElement);

// The development preview (src/dev): the patient app against a stand-in API,
// for looking at screens without signing in. The condition is a build-time
// constant, so a production build drops this branch and src/dev with it.
if (import.meta.env.DEV && window.location.pathname.startsWith("/__preview")) {
  void Promise.all([import("./dev/mockApi"), import("./dev/Preview"), import("./i18n/all")]).then(([mock, preview]) => {
    mock.installMockApi();
    root.render(
      <StrictMode>
        <preview.default />
      </StrictMode>,
    );
  });
} else {
  // In the language this browser last read in, so nobody sees English first.
  void readIn(stored()).then(() =>
    root.render(
      <StrictMode>
        <BrowserRouter>
          <SessionProvider>
            <LanguageProvider>
              <App />
            </LanguageProvider>
          </SessionProvider>
        </BrowserRouter>
      </StrictMode>,
    ),
  );
}
