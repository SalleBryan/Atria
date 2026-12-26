/**
 * How much compressed JavaScript a person downloads before a page works
 * (NFR-PERF-03: under 200 KB for the first one, on a slow connection).
 *
 *     npx vite build && node tools/first-page.mjs [dist]
 *
 * Follows the build's own manifest from the entry through everything it
 * imports at once. What is fetched later, when somebody opens it, is not
 * counted for the pages before it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const dist = process.argv[2] ?? "dist";
const manifest = JSON.parse(readFileSync(join(dist, ".vite", "manifest.json"), "utf8"));

/** The page, the parts it opens with, and the most it may weigh in KB. */
const PAGES = [
  ["The front page", ["index.html"], 200],
  ["Signing in", ["index.html", "src/pages/Entry.tsx"], 260],
  ["A patient's home", ["index.html", "src/patient/PatientApp.tsx"], 240],
];

function files(parts) {
  const seen = new Set();
  const follow = (key) => {
    if (seen.has(key)) return;
    if (!manifest[key]) throw new Error(`${key} is not in the build; has the file moved?`);
    seen.add(key);
    (manifest[key].imports ?? []).forEach(follow);
  };
  parts.forEach(follow);
  return [...seen].map((key) => manifest[key].file).filter((file) => file.endsWith(".js"));
}

let over = false;
for (const [name, parts, most] of PAGES) {
  const kb = files(parts).reduce((sum, file) => sum + gzipSync(readFileSync(join(dist, file))).length, 0) / 1000;
  if (kb > most) over = true;
  console.log(`${name}: ${kb.toFixed(0)} KB of ${most} KB${kb > most ? ", too heavy" : ""}`);
}
if (over) {
  console.error("Fetch the new part when it is opened (components/LaterPage.tsx) rather than raising the limit.");
  process.exit(1);
}
