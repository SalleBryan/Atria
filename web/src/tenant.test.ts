import { HOSPITAL } from "./generated/hospital";

describe("the hospital a deployment is for", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllEnvs());

  it("is named by its own setting, given when the site is published", async () => {
    vi.stubEnv("VITE_HOSPITAL_NAME", "Hillside District Hospital");
    expect((await import("./tenant")).TENANT.name).toBe("Hillside District Hospital");
  });

  it("is the invented demonstration hospital where none is given", async () => {
    vi.stubEnv("VITE_HOSPITAL_NAME", "");
    expect((await import("./tenant")).TENANT.name).toBe(HOSPITAL.name);
  });
});
