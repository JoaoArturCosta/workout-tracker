import { describe, expect, it } from "vitest";

import { describeDevice } from "./device-label";

const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

describe("describeDevice", () => {
  it.each([
    ["iPhone · Safari", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", 5],
    // An installed app has no browser name.
    ["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", 5],
    ["Mac · Safari", MAC_SAFARI, 0],
    ["iPad · Safari", MAC_SAFARI, 5],
    ["Android phone · Chrome", "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36", 5],
    ["Windows PC · Edge", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0", 0],
    ["Device", "", 0],
  ])("names %s", (name, userAgent, maxTouchPoints) => {
    expect(describeDevice({ userAgent, maxTouchPoints })).toBe(name);
  });
});
