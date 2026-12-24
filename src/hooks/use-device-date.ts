import { useCallback, useEffect, useState } from "react";

import { plainDateOf } from "@/lib/i18n/format";

const read = () => plainDateOf(new Date());

/**
 * The date on this device, and a function that reads it again. It is read again
 * when the page is back in view: a phone is left open overnight.
 */
export function useDeviceDate(): [date: string, readAgain: () => string] {
  const [date, setDate] = useState(read);
  const readAgain = useCallback(() => {
    const now = read();
    setDate(now);
    return now;
  }, []);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") readAgain();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [readAgain]);
  return [date, readAgain];
}
