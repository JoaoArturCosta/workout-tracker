import { createFileRoute } from "@tanstack/react-router";

import SessionPage from "@/pages/session";

export const Route = createFileRoute("/sessions/$sessionId")({
  ssr: false,
  component: function Session() {
    const { sessionId } = Route.useParams();
    return <SessionPage key={sessionId} sessionId={sessionId} />;
  },
});
