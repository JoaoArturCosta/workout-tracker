/**
 * Whether another app shows this page in a browser of its own, where Google often
 * refuses to sign anyone in. Known by name, by Android's mark for such a view, or
 * by the missing "Safari/" that every real browser on Apple's devices sends.
 */
export const isInAppBrowser = (userAgent: string, installed: boolean) =>
  !installed &&
  (/Instagram|FBAN|FBAV|FB_IAB/.test(userAgent) ||
    /Android.*; wv\)/.test(userAgent) ||
    (/iPhone|iPad|iPod|Macintosh/.test(userAgent) &&
      /AppleWebKit\//.test(userAgent) &&
      !/Safari\//.test(userAgent)));

/** The installed app on an iPhone looks like such a browser and is not one. */
const isInstalled = () =>
  (navigator as { standalone?: boolean }).standalone === true ||
  window.matchMedia("(display-mode: standalone)").matches;

export const openedInApp = () => isInAppBrowser(navigator.userAgent, isInstalled());
