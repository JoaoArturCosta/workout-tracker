import { createFileRoute } from "@tanstack/react-router";

import ClientsPage from "@/pages/clients";

export const Route = createFileRoute("/coach/clients/")({ ssr: false, component: ClientsPage });
