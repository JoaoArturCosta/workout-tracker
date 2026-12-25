import { useState } from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";

import { render } from "@/test/locale";
import { DecimalInput } from "./decimal-input";

function Weight({ saved }: { saved: string }) {
  const [typed, setTyped] = useState<string>();
  return (
    <DecimalInput
      aria-label="weight"
      value={typed ?? saved}
      typed={typed !== undefined}
      onChange={(event) => setTyped(event.target.value)}
    />
  );
}
const field = () => screen.getByRole("textbox", { name: "weight" });

it("takes a comma, and asks for a keyboard that has one", async () => {
  render(<Weight saved="" />);
  await userEvent.type(field(), "72,35");
  expect(field()).toHaveValue("72,35");
  expect(field()).toHaveAttribute("inputmode", "decimal");
});

it("replaces a value nobody typed, also after another one arrived", async () => {
  const { rerender } = render(<Weight saved="8" />);
  await userEvent.click(field());
  rerender(<Weight saved="9" />);
  await userEvent.keyboard("10");
  expect(field()).toHaveValue("10");
});

it("places the caret once something is typed", async () => {
  render(<Weight saved="8" />);
  await userEvent.click(field());
  await userEvent.keyboard("10");
  await userEvent.click(field());
  await userEvent.keyboard("5");
  expect(field()).toHaveValue("105");
});
