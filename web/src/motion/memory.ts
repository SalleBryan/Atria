/**
 * What the last sign-in screen's brand pane showed. Every such screen renders
 * its own layout, so moving between two of them mounts a fresh one; the pane
 * replays its entrance only when what it shows changes.
 *
 * Read while rendering, written after: a render may run twice, a commit once.
 */

let lastBrand: string | null = null;

export function brandEnters(brand: string): boolean {
  return brand !== lastBrand;
}

export const remember = {
  screen(brand: string) {
    lastBrand = brand;
  },
  /** For tests, which render screens in isolation. */
  reset() {
    lastBrand = null;
  },
};
