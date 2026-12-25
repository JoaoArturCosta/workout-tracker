import { createFileRoute } from "@tanstack/react-router";

import CoachPage from "@/pages/coach";

export const Route = createFileRoute("/coach/")({ ssr: false, component: CoachPage });
