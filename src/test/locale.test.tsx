import { expect, it } from "vitest";

import { render, untranslatedText } from "./locale";

it("finds the words that are in no message", () => {
  render(<p title="Close">⟦Set 1⟧ of 3</p>);
  expect(untranslatedText()).toEqual(["of 3", "Close"]);
});

it("accepts a message inside another", () => {
  render(<p>{"⟦Unable to load: ⟦gone⟧ for now⟧"}</p>);
  expect(untranslatedText()).toEqual([]);
});
