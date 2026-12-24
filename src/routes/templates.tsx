import { createFileRoute } from "@tanstack/react-router";

import TemplatesPage from "@/pages/templates";

export const Route = createFileRoute("/templates")({ ssr: false, component: TemplatesPage });
