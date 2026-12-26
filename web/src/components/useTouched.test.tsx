import { fireEvent, render, screen } from "@testing-library/react";

import { useTouched } from "./useTouched";

function Form() {
  const fields = useTouched<"name" | "town">();
  return (
    <form ref={fields.form}>
      <input aria-label="Name" aria-invalid />
      <input aria-label="Town" />
      <button type="button" onClick={() => fields.refuse(["name"])}>
        Save
      </button>
    </form>
  );
}

describe("a refused form", () => {
  let frame: FrameRequestCallback;
  beforeEach(() => void vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => ((frame = run), 1)));
  afterEach(() => vi.restoreAllMocks());

  function refuse() {
    render(<Form />);
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);
  }

  it("puts the cursor in the first wrong field", () => {
    refuse();
    frame(0);
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("leaves the cursor with someone who is already in another field", () => {
    refuse();
    screen.getByLabelText("Town").focus();
    frame(0);
    expect(screen.getByLabelText("Town")).toHaveFocus();
  });
});
