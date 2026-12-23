import { Button } from "@/components/ui/button";

interface ReadStatusProps {
  /** What is being read, as in "Loading templates…". */
  what: string;
  query: {
    data: unknown;
    isError: boolean;
    fetchStatus: "fetching" | "paused" | "idle";
    refetch: () => unknown;
  };
}

/**
 * Stands in for data that is not here, so that it never looks empty. Shows
 * nothing once there is data, even if a later refresh failed.
 */
export function ReadStatus({ what, query }: ReadStatusProps) {
  if (query.data !== undefined) return null;
  if (query.fetchStatus === "paused") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        You are offline. This device has no copy of your {what}.
      </p>
    );
  }
  if (!query.isError) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading {what}…
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      <p className="text-destructive">Could not load your {what}.</p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void query.refetch()}
      >
        Try again
      </Button>
    </div>
  );
}
