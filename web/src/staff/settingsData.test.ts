import { PERMISSIONS } from "../generated/permissions";
import {
  changesOf,
  feeSurprise,
  feeTyped,
  MAX_FEE,
  permissionGroups,
  type TenantSettings,
  typesInOrder,
  type VisitType,
} from "./settingsData";

describe("Hospital settings, the rules", () => {
  it("sends only what differs, and never what a person cannot change", () => {
    const saved = { name: "A", smsDailyCapXaf: 5000, languages: ["en"], regionPackCode: "CM" } as TenantSettings;
    expect(changesOf({ ...saved, languages: ["en"] }, saved)).toEqual({});
    expect(changesOf({ ...saved, name: "B", regionPackCode: "FR" }, saved)).toEqual({ name: "B" });
  });

  it("reads an amount as typed, and refuses what the server would", () => {
    expect(feeTyped("5 000")).toBe(5000);
    expect(feeTyped("5,000")).toBe(5000);
    expect(feeTyped("0")).toBe(0);
    for (const wrong of ["", "  ", "12.5", "-1", "five", String(MAX_FEE + 1)]) expect(feeTyped(wrong)).toBeNull();
  });

  it("asks for a second look from three times more, a third or less, or free", () => {
    expect(feeSurprise(5000, 5000)).toBeNull();
    expect(feeSurprise(14_999, 5000)).toBeNull();
    expect(feeSurprise(15_000, 5000)).toBe("more");
    expect(feeSurprise(1700, 5000)).toBeNull();
    expect(feeSurprise(1666, 5000)).toBe("less");
    expect(feeSurprise(0, 5000)).toBe("free");
    expect(feeSurprise(5000, 0)).toBeNull();
  });

  it("lists offered types before retired ones", () => {
    const types = [
      { name: "B", active: true },
      { name: "A", active: false },
      { name: "C", active: null },
    ] as VisitType[];
    expect(typesInOrder(types).map((type) => type.name)).toEqual(["B", "C", "A"]);
  });

  it("puts every permission in exactly one group, and an unknown one under other", () => {
    const groups = permissionGroups(PERMISSIONS);
    expect(groups.flatMap((g) => g.permissions).sort()).toEqual([...PERMISSIONS].sort());
    expect(groups.some((g) => g.id === "other")).toBe(false);
    expect(permissionGroups(["new_thing.read"])).toEqual([{ id: "other", permissions: ["new_thing.read"] }]);
  });
});
