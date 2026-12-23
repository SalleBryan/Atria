import { readFileSync } from "node:fs";

// Read from disk: the test runner empties a stylesheet that is imported.
const tokens = readFileSync("src/styles/tokens.css", "utf8");

/** The tones of tokens.css, held to what their comment promises. */
const tone = (name: string) => tokens.match(new RegExp(`--tone-${name}: (#[0-9a-f]{6});`))?.[1] ?? "";

function light(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

describe("the app's tones", () => {
  it.each(["good", "ask", "stop"])("%s reads at 7:1 on its container, and its mark at 3:1 on white", (name) => {
    expect(contrast(tone(`${name}-ink`), tone(`${name}-container`))).toBeGreaterThanOrEqual(7);
    expect(contrast(tone(`${name}-solid`), "#ffffff")).toBeGreaterThanOrEqual(3);
  });

  it("gives every container about the same lightness, so none shouts over another", () => {
    const all = ["good", "ask", "stop"].map((name) => light(tone(`${name}-container`)));
    expect(Math.max(...all) - Math.min(...all)).toBeLessThan(0.06);
  });
});
