/**
 * A colour is written down once, in tokens.css, under the name of its job.
 * The front page alone keeps the colours it was drawn with. Another theme only
 * has to answer in that one file, as long as this holds.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const files = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => join(folder, name));

const plain = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const styles = files("src/styles")
  .filter((file) => file.endsWith(".css"))
  .map((file) => ({ file, css: plain(readFileSync(file, "utf8")) }));

describe("the colours", () => {
  it("are read from the real files", () => expect(styles.length).toBeGreaterThan(20));

  it("are written down in tokens.css and nowhere else", () => {
    const strays = styles
      .filter(({ file }) => !file.includes("landing") && !file.endsWith("tokens.css"))
      .flatMap(({ file, css }) => (css.match(/#[0-9a-fA-F]{3,8}\b(?![\w-]*\s*\{)/g) ?? []).map((value) => `${file} ${value}`));
    expect(strays).toEqual([]);
  });

  it("are seen through by name too, but for white on a strong card", () => {
    const strays = styles
      .filter(({ file }) => !file.includes("landing"))
      .flatMap(({ file, css }) =>
        (css.match(/rgba?\(\s*\d+[^)]*\)/g) ?? [])
          .filter((value) => !/^rgba\(255, 255, 255/.test(value))
          .map((value) => `${file} ${value}`),
      );
    expect(strays).toEqual([]);
  });

  // The solid blue is too deep for words in the dark, so words ask for its ink.
  it("write in the accent's ink, not in the accent", () => {
    const strays = styles
      .filter(({ file }) => !file.includes("landing"))
      .flatMap(({ file, css }) =>
        (css.match(/(?:^|[;{\s])(?:color|fill|stroke|caret-color):[^;}]*var\(--next\)/g) ?? []).map((at) => `${file} ${at.trim()}`),
      );
    expect(strays).toEqual([]);
  });

  it("are asked for by their job, not by the front page's own names", () => {
    const old = /var\(--(?:blue-\d+|ink-(?:primary|650|inverse)|surface-ground|care-ground|care-tint)\)/g;
    const strays = styles
      .filter(({ file }) => !file.includes("landing"))
      .flatMap(({ file, css }) => (css.match(old) ?? []).map((name) => `${file} ${name}`));
    expect(strays).toEqual([]);
  });

  it("are never asked for by a name nobody set", () => {
    const code = files("src")
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    const set = new Set([
      ...styles.flatMap(({ css }) => [...css.matchAll(/(--[\w-]+)\s*:/g)].map((found) => found[1])),
      ...[...code.matchAll(/["'`](--[\w-]+)/g)].map((found) => found[1]),
    ]);
    const missing = [...styles, { file: "the parts", css: code }].flatMap(({ file, css }) =>
      [...css.matchAll(/var\((--[\w-]+)\)/g)].filter((found) => !set.has(found[1])).map((found) => `${file} ${found[1]}`),
    );
    expect(missing).toEqual([]);
  });
});
