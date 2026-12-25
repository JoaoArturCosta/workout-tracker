import { useCallback, useEffect, useRef } from "react";

/**
 * Runs something now or, while the mouse is down, once its click is over. A
 * press takes focus first and clicks on release: anything that moves the page
 * in between makes the click miss. A tap is a quick press.
 */
export function useAfterClick(): (run: () => void) => void {
  const pressed = useRef(false);

  useEffect(() => {
    const press = () => { pressed.current = true; };
    const release = () => { pressed.current = false; };
    document.addEventListener("mousedown", press, true);
    document.addEventListener("mouseup", release, true);
    return () => {
      document.removeEventListener("mousedown", press, true);
      document.removeEventListener("mouseup", release, true);
    };
  }, []);

  return useCallback((run) => {
    if (!pressed.current) return run();
    // The click follows the release at once, before any timer.
    document.addEventListener("mouseup", () => window.setTimeout(run, 0), { capture: true, once: true });
  }, []);
}
