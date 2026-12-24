import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { render } from "@/test/locale";
import { ConfirmHost, useConfirm } from "./confirm";

function Asker({ onAnswer }: { onAnswer: (yes: boolean) => void }) {
  const confirm = useConfirm();
  return (
    <button
      onClick={() =>
        void confirm({ title: "Sure?", confirmLabel: "Do it" }).then(onAnswer)
      }
    >
      Ask
    </button>
  );
}

const ask = async () => {
  const onAnswer = vi.fn();
  const view = render(<><Asker onAnswer={onAnswer} /><ConfirmHost /></>);
  await userEvent.click(screen.getByRole("button", { name: "Ask" }));
  await screen.findByRole("alertdialog", { name: "Sure?" });
  return { onAnswer, view };
};

it.each([
  ["Do it", true],
  ["Cancel", false],
])("answers %s with %s", async (name, answer) => {
  const { onAnswer } = await ask();
  await userEvent.click(screen.getByRole("button", { name }));
  await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(answer));
});

it("answers no to Escape", async () => {
  const { onAnswer } = await ask();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(false));
});

it("answers no when the page that asked goes away", async () => {
  const { onAnswer, view } = await ask();
  view.rerender(<ConfirmHost />);
  await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(false));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it("answers no when the whole app starts over, as for another account", async () => {
  const { onAnswer, view } = await ask();
  view.rerender(<main />);
  await waitFor(() => expect(onAnswer).toHaveBeenCalledExactlyOnceWith(false));
});
