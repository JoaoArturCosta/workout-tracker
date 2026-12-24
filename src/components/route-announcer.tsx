import { useEffect, useState } from "react";
import { useRouter } from "@tanstack/react-router";

/** Tells screen readers which page opened, as a full page load would. */
export function RouteAnnouncer() {
  const router = useRouter();
  const [message, setMessage] = useState("");
  useEffect(
    () =>
      router.subscribe("onResolved", ({ fromLocation, pathChanged }) => {
        if (!fromLocation || !pathChanged) return;
        const heading = document.querySelector("h1")?.textContent;
        setMessage(heading || document.title);
      }),
    [router]
  );
  return (
    <p role="alert" aria-live="assertive" className="sr-only">
      {message}
    </p>
  );
}
