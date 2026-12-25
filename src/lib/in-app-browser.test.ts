import { expect, it } from "vitest";

import { isInAppBrowser } from "./in-app-browser";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9";
const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko)";

it.each([
  ["Instagram on iPhone", `${IPHONE} Mobile/15E148 Instagram 361.0.0.35.82 (iPhone16,2; iOS 18_5)`],
  ["Facebook on iPhone", `${IPHONE} Mobile/15E148 [FBAN/FBIOS;FBAV/500.0.0.1;FBBV/1]`],
  ["another app on iPhone", `${IPHONE} Mobile/15E148`],
  ["another app on iPad", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"],
  ["Instagram on Android", `${ANDROID}; wv) ${CHROME} Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 Instagram 361.0.0`],
  ["another app on Android", `${ANDROID} Build/BP1A; wv) ${CHROME} Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36`],
])("knows %s", (_name, userAgent) => {
  expect(isInAppBrowser(userAgent, false)).toBe(true);
});

it.each([
  ["Safari on iPhone", `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`],
  ["Chrome on iPhone", `${IPHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`],
  ["Firefox on iPhone", `${IPHONE} FxiOS/140.0 Mobile/15E148 Safari/605.1.15`],
  ["Safari on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15"],
  ["Firefox on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0"],
  ["Chrome on Android", `${ANDROID}) ${CHROME} Chrome/140.0.0.0 Mobile Safari/537.36`],
  ["Chrome on Windows", `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME} Chrome/140.0.0.0 Safari/537.36`],
])("lets %s sign in", (_name, userAgent) => {
  expect(isInAppBrowser(userAgent, false)).toBe(false);
});

it("lets the installed app sign in, which names itself like an app's browser", () => {
  expect(isInAppBrowser(`${IPHONE} Mobile/15E148`, true)).toBe(false);
});
