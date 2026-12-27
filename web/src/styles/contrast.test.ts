/**
 * Every pair of colours a page puts together stays readable, in light and in
 * dark, for everyone and for an administrator. Worked out from tokens.css by
 * the rule of WCAG 2.2: 4.5 to 1 for words, 3 to 1 for a sign or a control.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles/tokens.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** What each rule with this selector sets, later ones last. */
function said(selector: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, on, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (on!.replace(/\s+/g, " ").trim() !== selector) continue;
    for (const [, name, value] of body!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) found[name!] = value!.trim();
  }
  return found;
}

const light = said(":root");
const dark = { ...light, ...said(':root[data-theme="dark"]') };
/** The violet: what takes the blues' place (the last block of the file). */
const violet = {
  "--next": "--admin-base",
  "--next-ink": "--admin-next-ink",
  "--next-over": "--admin-over",
  "--on-soft": "--admin-ink",
  "--soft": "--admin-soft",
  "--ground": "--admin-ground",
  "--busy-1": "--admin-busy-1",
  "--busy-2": "--admin-busy-2",
  "--busy-3": "--admin-busy-3",
  "--busy-4": "--admin-busy-4",
};
const forAdmin = (of: Record<string, string>) => ({
  ...of,
  ...Object.fromEntries(Object.entries(violet).map(([name, from]) => [name, of[from]!])),
});

function brightness(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(one: string, other: string): number {
  const [less, more] = [brightness(one), brightness(other)].sort((a, b) => a - b);
  return (more! + 0.05) / (less! + 0.05);
}

const GROUNDS = ["--card", "--ground", "--soft"];
const WORDS = [
  ...["--title", "--detail", "--on-soft", "--next-ink"].flatMap((ink) => GROUNDS.map((ground) => [ink, ground])),
  ...["--good", "--wait", "--bad"].flatMap((ink) => [
    [ink, `${ink}-soft`],
    [ink, "--card"],
  ]),
  ...["1", "2", "3", "4"].map((step) => ["--title", `--busy-${step}`]),
  ["--on-next", "--next"],
  ["--on-next", "--next-over"],
  ["--on-next", "--bad-mark"],
];
const SIGNS = [...["--next", "--edge", "--good-mark", "--bad-mark", "--navy"].map((sign) => [sign, "--card"]), ["--next", "--ground"]];

describe.each([
  ["light", light],
  ["light, for an administrator", forAdmin(light)],
  ["dark", dark],
  ["dark, for an administrator", forAdmin(dark)],
])("in %s", (_, theme) => {
  it.each(WORDS)("%s reads on %s", (ink, ground) => {
    expect(contrast(theme[ink!]!, theme[ground!]!)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SIGNS)("%s shows on %s", (sign, ground) => {
    expect(contrast(theme[sign!]!, theme[ground!]!)).toBeGreaterThanOrEqual(3);
  });
});

it("status keeps its colour in the dark: green, amber and red", () => {
  const hue = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
    const high = Math.max(r, g, b);
    const span = high - Math.min(r, g, b);
    const turn = high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
    return turn * 60;
  };
  const near = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  for (const name of ["--good", "--good-mark", "--wait", "--wait-mark", "--bad", "--bad-mark"]) {
    expect(near(hue(dark[name]!), hue(light[name]!)), name).toBeLessThan(15);
  }
});
