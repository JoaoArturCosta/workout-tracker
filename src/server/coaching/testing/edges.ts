import type { Limit } from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";

/** The last values a limit allows, and the first ones it refuses. */
export const edgesOf = (limit: Limit): { inside: unknown[]; outside: unknown[] } => {
  if ("maxLength" in limit) {
    const text = "x".repeat(limit.maxLength);
    return { inside: [text], outside: [`${text}x`] };
  }
  const { min, max } = limit;
  if (typeof min === "string" || typeof max === "string") {
    return {
      inside: [min, max],
      outside: [addDays(String(min), -1), addDays(String(max), 1)],
    };
  }
  const { decimals } = limit as { decimals: number };
  const by = (value: number, step: number) =>
    Number((value + step / 10 ** decimals).toFixed(decimals));
  return { inside: [min, max], outside: [by(min, -1), by(max, 1)] };
};
