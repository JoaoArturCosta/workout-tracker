import { expect, it } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { English, Portuguese, render } from "@/test/locale";
import { ConsentText } from "./consent-text";

// People agreed to these words. Change `CONSENT_VERSION` with any change to them,
// unless nobody has accepted this version yet.
it.each([
  ["English", English],
  ["Portuguese", Portuguese],
])("is the text of this version in %s", (_name, wrapper) => {
  const { container } = render(
    <ConsentText coach="Rui Fictício" startDate="2027-02-01" returning />,
    { wrapper }
  );
  const text = [...container.querySelectorAll("p, li")].map(({ textContent }) => textContent);
  expect([CONSENT_VERSION, ...text]).toMatchSnapshot();
});

it("speaks of an earlier time only to someone who worked with this coach", () => {
  const { container } = render(
    <ConsentText coach="Rui Fictício" startDate="2027-02-01" returning={false} />
  );
  expect(container).not.toHaveTextContent("You worked with");
});
