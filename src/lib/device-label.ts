/** A name the athlete recognises, such as "iPhone · Safari". */
export function describeDevice({
  userAgent,
  maxTouchPoints,
}: {
  userAgent: string;
  maxTouchPoints: number;
}): string {
  const has = (pattern: RegExp) => pattern.test(userAgent);
  const device = has(/iPhone/)
    ? "iPhone"
    : // Safari on an iPad says it is a Mac.
      has(/iPad/) || (has(/Macintosh/) && maxTouchPoints > 1)
      ? "iPad"
      : has(/Android/)
        ? has(/Mobile/)
          ? "Android phone"
          : "Android tablet"
        : has(/Macintosh/)
          ? "Mac"
          : has(/Windows/)
            ? "Windows PC"
            : has(/Linux|CrOS/)
              ? "Computer"
              : "Device";
  // Most browsers also claim to be Chrome or Safari, so those come last.
  const browser = has(/Edg/)
    ? "Edge"
    : has(/Firefox|FxiOS/)
      ? "Firefox"
      : has(/Chrome|CriOS/)
        ? "Chrome"
        : has(/Safari/)
          ? "Safari"
          : null;
  return browser ? `${device} · ${browser}` : device;
}
