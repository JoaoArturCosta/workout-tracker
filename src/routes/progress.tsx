import { createFileRoute } from "@tanstack/react-router";

import ProgressPage from "@/pages/progress";

export const Route = createFileRoute("/progress")({ ssr: false, component: ProgressPage });
