import "@testing-library/jest-dom/vitest";

import { configure } from "@testing-library/react";

import "../i18n/all";

// How long a test waits for something to appear. The default of one second is
// too short for the larger pages when the whole suite shares a busy machine.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no layout, so window.scrollTo only logs "not implemented". Screens
// scroll to the top on navigation (layout/scrollTop.ts); a no-op keeps tests quiet.
window.scrollTo = (() => {}) as typeof window.scrollTo;
