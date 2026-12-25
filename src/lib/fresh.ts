/**
 * For a query with health data that others change: it is read on every visit and
 * focus, and nothing of it stays in the cache after the page is left.
 */
export const FRESH = { staleTime: 0, gcTime: 0, refetchOnWindowFocus: true } as const;
