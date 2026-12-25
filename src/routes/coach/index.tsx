import { createFileRoute } from "@tanstack/react-router";

import InboxPage from "@/pages/inbox";

export const Route = createFileRoute("/coach/")({ ssr: false, component: InboxPage });
