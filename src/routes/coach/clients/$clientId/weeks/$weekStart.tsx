import { createFileRoute } from "@tanstack/react-router";

import ReviewPage from "@/pages/review";

export const Route = createFileRoute("/coach/clients/$clientId/weeks/$weekStart")({
  ssr: false,
  component: function Review() {
    const { clientId, weekStart } = Route.useParams();
    return <ReviewPage clientId={clientId} weekStart={weekStart} />;
  },
});
