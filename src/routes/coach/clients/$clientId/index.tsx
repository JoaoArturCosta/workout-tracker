import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import ClientPage from "@/pages/client";

/** Where a link to this page leads. Anything else in the address opens it as usual. */
const SearchSchema = z.object({
  tab: z.string().optional().catch(undefined),
  /** The first day of the week whose targets the coach came to set. */
  targets: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/coach/clients/$clientId/")({
  ssr: false,
  validateSearch: SearchSchema,
  component: function Client() {
    const { clientId } = Route.useParams();
    const { tab, targets } = Route.useSearch();
    return <ClientPage key={clientId} clientId={clientId} tab={tab} targetsWeek={targets} />;
  },
});
