import { createFileRoute } from "@tanstack/react-router";

import FeedbackPage from "@/pages/feedback";

export const Route = createFileRoute("/feedback")({ ssr: false, component: FeedbackPage });
