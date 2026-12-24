import { createFileRoute } from "@tanstack/react-router";

import ClientPage from "@/pages/client";

export const Route = createFileRoute("/coach/clients/$clientId/")({
  ssr: false,
  component: function Client() {
    const { clientId } = Route.useParams();
    return <ClientPage key={clientId} clientId={clientId} />;
  },
});
