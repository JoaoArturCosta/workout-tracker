import { createFileRoute } from "@tanstack/react-router";

import { db } from "@/lib/db";
import { acceptWorkerAck } from "@/server/alerts/ack-service";
import { pushAckSchema } from "@/server/alerts/contracts";

async function acknowledge(request: Request) {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = pushAckSchema.safeParse(value);
  if (!parsed.success) {
    return Response.json({ error: "Invalid acknowledgement" }, { status: 400 });
  }

  await acceptWorkerAck(db, parsed.data);
  return new Response(null, { status: 204 });
}

export const Route = createFileRoute("/api/push/ack")({
  server: {
    handlers: {
      POST: ({ request }) => acknowledge(request),
      ANY: () => new Response(null, { status: 405, headers: { Allow: "POST" } }),
    },
  },
});
