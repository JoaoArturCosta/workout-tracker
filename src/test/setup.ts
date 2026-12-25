import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";

import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

// The UI library also reads out a refusal or a toast: 100 ms after it shows, a copy of
// its text stays on `body` for seconds, also into the next test. Look at the page.
configure({ defaultIgnore: "script, style, [data-ui-sdk-announcer]" });

// No test may reach QStash. Without a token the alerts are off, whatever the shell has.
// `.env.local` is read later and does not replace what is set here, so the address holds
// even if it brings a token. Nothing listens there.
delete process.env.QSTASH_TOKEN;
Object.assign(process.env, {
  QSTASH_URL: "http://127.0.0.1:1",
  QSTASH_REGION: "",
  QSTASH_DEV: "",
});

afterEach(() => {
  cleanup();
});
