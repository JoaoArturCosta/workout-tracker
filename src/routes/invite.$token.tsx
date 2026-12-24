import { createFileRoute } from "@tanstack/react-router";

import InvitePage from "@/pages/invite";

export const Route = createFileRoute("/invite/$token")({
  ssr: false,
  component: function Invite() {
    const { token } = Route.useParams();
    return <InvitePage key={token} token={token} />;
  },
});
