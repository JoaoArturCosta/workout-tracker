import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";

import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

// The UI library also reads out a refusal or a toast: 100 ms after it shows, a copy of
// its text stays on `body` for seconds, also into the next test. Look at the page.
configure({ defaultIgnore: "script, style, [data-ui-sdk-announcer]" });

afterEach(() => {
  cleanup();
});
