import { createFileRoute } from "@tanstack/react-router";

import ReviewPage from "@/pages/review";

export const Route = createFileRoute("/coach/clients/$clientId/weeks/$weekStart")({
  ssr: false,
  component: function Review() {
    const { clientId, weekStart } = Route.useParams();
    // Another client or another week is another page, so nothing of one is in the other.
    return (
      <ReviewPage key={`${clientId}/${weekStart}`} clientId={clientId} weekStart={weekStart} />
    );
  },
});
