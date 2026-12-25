import { createFileRoute } from "@tanstack/react-router";

import DeleteAccountPage from "@/pages/delete-account";

export const Route = createFileRoute("/delete-account")({
  ssr: false,
  component: DeleteAccountPage,
});
