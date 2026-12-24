import { createFileRoute } from "@tanstack/react-router";

import HomePage from "@/pages/home";

// Pages depend on this device's storage and session, so only the browser
// renders them. The same holds for every page route.
export const Route = createFileRoute("/")({ ssr: false, component: HomePage });
