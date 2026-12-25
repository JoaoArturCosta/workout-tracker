import { expect, it } from "vitest";

import { pageText, render, untranslatedText } from "./locale";

it("finds the words that are in no message", () => {
  render(<p title="Close">⟦Set 1⟧ of 3</p>);
  expect(untranslatedText()).toEqual(["of 3", "Close"]);
});

it("accepts a message inside another", () => {
  render(<p>{"⟦Unable to load: ⟦gone⟧ for now⟧"}</p>);
  expect(untranslatedText()).toEqual([]);
});

it("leaves out what an earlier test had read out", () => {
  const announcer = document.createElement("div");
  announcer.dataset.uiSdkAnnouncer = "";
  announcer.innerHTML = "<p>This coaching has ended.</p>";
  document.body.append(announcer);
  try {
    render(<p>⟦Set 1⟧</p>);
    expect(pageText()).toBe("⟦Set 1⟧");
    expect(untranslatedText()).toEqual([]);
  } finally {
    announcer.remove();
  }
});
