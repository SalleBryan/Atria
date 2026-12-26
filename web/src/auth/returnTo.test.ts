import { returnTo } from "./returnTo";

describe("the page a person asked for before signing in", () => {
  beforeEach(() => sessionStorage.clear());

  it("is where they go once signed in", () => {
    returnTo.keep("/visits/a-1?cancel=1");
    expect(returnTo.path("patient")).toBe("/visits/a-1?cancel=1");
  });

  it("is never another site", () => {
    for (const path of ["//elsewhere.example", "/\\elsewhere.example", "https://elsewhere.example"]) {
      returnTo.keep(path);
      expect(returnTo.path("patient")).toBe("/home");
    }
  });

  it("is not used by the other kind of account", () => {
    returnTo.keep("/console/patients");
    expect(returnTo.path("patient")).toBe("/home");
    expect(returnTo.path("staff")).toBe("/console/patients");
    returnTo.keep("/visits");
    expect(returnTo.path("staff")).toBe("/console");
  });

  it("is forgotten when cleared", () => {
    returnTo.keep("/visits");
    returnTo.clear();
    expect(returnTo.path("patient")).toBe("/home");
  });
});
