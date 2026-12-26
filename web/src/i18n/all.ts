/** Every word in every language at once, for the tests and the development preview. */

import { hold, LANGUAGES, openStaffWords } from "./index";

const files = import.meta.glob("./locales/*/*.json", { eager: true, import: "default" });

for (const language of LANGUAGES) {
  const own = Object.fromEntries(Object.entries(files).filter(([path]) => path.includes(`/${language}/`)));
  hold("shared", language, own);
  hold("staff", language, own);
}
void openStaffWords();
