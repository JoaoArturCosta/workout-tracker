import { useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";

/** Whether the signed-in person is a coach, and who coaches them. */
export const useCoachingStatus = () =>
  api.coaching.status.useQuery(undefined, {
    enabled: useSession().status === "authenticated",
  });
