import { useEffect, useRef, type RefObject } from "react";

/** The newest value, for work that can outlive the render that started it. */
export function useLatest<T>(value: T): RefObject<T> {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  return latest;
}
