import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";

import { render } from "@/test/locale";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./dialog";
import { Select } from "./select";

const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
] as const;

function Letters({ initial }: { initial: "a" | "b" | null }) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      aria-label="Letter"
      placeholder="Pick one"
      options={options}
      value={value}
      onValueChange={setValue}
    />
  );
}

const letter = () => screen.getByRole("combobox", { name: "Letter" });

it("shows the placeholder until something is chosen", async () => {
  render(<Letters initial={null} />);
  expect(letter()).toHaveTextContent("Pick one");
  await userEvent.click(letter());
  await userEvent.click(await screen.findByRole("option", { name: "Beta" }));
  expect(letter()).toHaveTextContent("Beta");
});

it("keeps its value when a form library resets the form element", async () => {
  render(<form data-testid="form"><Letters initial="a" /></form>);
  await userEvent.click(letter());
  await userEvent.click(await screen.findByRole("option", { name: "Beta" }));
  screen.getByTestId<HTMLFormElement>("form").reset();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(letter()).toHaveTextContent("Beta");
});

it("works in a dialog, whose form is not inside the form of its trigger", async () => {
  render(
    <form aria-label="outer">
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogTitle>Letters</DialogTitle>
          <form aria-label="inner"><Letters initial="a" /></form>
        </DialogContent>
      </Dialog>
    </form>
  );
  await userEvent.click(screen.getByRole("button", { name: "Open" }));
  const dialog = await screen.findByRole("dialog", { name: "Letters" });
  await userEvent.click(within(dialog).getByRole("combobox"));
  await userEvent.click(await screen.findByRole("option", { name: "Beta" }));
  expect(dialog).toBeInTheDocument();
  expect(within(dialog).getByRole("combobox")).toHaveTextContent("Beta");
  expect(dialog.closest('form[aria-label="outer"]')).toBeNull();
});
