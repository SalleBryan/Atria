import { brandEnters, remember } from "./memory";

describe("how a screen arrives", () => {
  beforeEach(() => remember.reset());

  it("replays the brand pane only when what it shows changes", () => {
    expect(brandEnters("patient")).toBe(true);
    remember.screen("patient");
    expect(brandEnters("patient")).toBe(false);
    expect(brandEnters("verify")).toBe(true);
  });
});
