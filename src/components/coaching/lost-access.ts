/**
 * The server refused this client to this person. That wins over an earlier
 * answer: nothing of the client stays on the screen.
 */
export const lostAccess = ({
  error,
}: {
  error: { data?: { httpStatus?: number } | null } | null;
}) => [400, 403, 404].includes(error?.data?.httpStatus ?? 0);
