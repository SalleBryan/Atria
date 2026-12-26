import { csvText } from "./csv";

describe("a CSV opened in a spreadsheet", () => {
  it.each(["=HYPERLINK(1)", "+cmd|x", "-1+A1", "@SUM(A1)"])("holds typed text %s as text, never a formula", (typed) => {
    expect(csvText(["Reason"], [[typed]])).toBe(`Reason\r\n'${typed}`);
  });

  it.each([-3, "-12.5", "+237 670 00 00 00", "Called away"])("leaves %s as it is", (value) => {
    expect(csvText(["Value"], [[value]])).toBe(`Value\r\n${value}`);
  });
});
