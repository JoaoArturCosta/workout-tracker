"use client";

import { SessionProvider, useSession } from "next-auth/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readLastAccount, writeLastAccount } from "@/hooks/use-account";
import { api, setRequestAccount, trpcClient } from "@/lib/trpc";
import { Toaster } from "@/components/ui/sonner";
import { ServiceWorkerRegistration } from "@/components/service-worker-registration";
import { useEffect, useState } from "react";
import { toast } from "sonner";

interface ProvidersProps {
  children: React.ReactNode;
}

export function Providers({ children }: ProvidersProps) {
  return (
    <SessionProvider>
      <ServiceWorkerRegistration />
      <AccountScope>{children}</AccountScope>
    </SessionProvider>
  );
}

/**
 * Remembers the last account on this device, whichever page it opened. Also
 * starts the app over, with an empty query cache, when another account signs
 * in. Signing out does not: a lost connection looks the same, and must not
 * interrupt a workout.
 */
export function AccountScope({ children }: ProvidersProps) {
  const userId = useSession().data?.user?.id;
  // Before the first answer, or if that request failed, the pages may already
  // hold data of the last account. Read once: another tab may replace it.
  const [scope, setScope] = useState(() => ({
    userId: userId ?? readLastAccount(),
    key: 0,
  }));
  if (userId && userId !== scope.userId) {
    setScope({ userId, key: scope.userId ? scope.key + 1 : scope.key });
  }
  // Set while rendering: the pages below send requests in their first effects.
  setRequestAccount(scope.userId);
  useEffect(() => {
    if (userId) writeLastAccount(userId);
  }, [userId]);
  return <QueryProvider key={scope.key}>{children}</QueryProvider>;
}

function QueryProvider({ children }: ProvidersProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000, // 5 minutes
            gcTime: 10 * 60 * 1000, // 10 minutes (formerly cacheTime)
            retry: (failureCount, error: unknown) => {
              // Don't retry on 4xx errors
              const errorWithData = error as { data?: { httpStatus?: number } };
              const httpStatus = errorWithData?.data?.httpStatus;
              if (
                httpStatus !== undefined &&
                httpStatus >= 400 &&
                httpStatus < 500
              ) {
                return false;
              }
              // Retry up to 3 times for other errors
              return failureCount < 3;
            },
            retryDelay: (attemptIndex) =>
              Math.min(1000 * 2 ** attemptIndex, 30000),
            refetchOnWindowFocus: false,
            refetchOnReconnect: true,
          },
          mutations: {
            retry: false,
            onError: (error: unknown) => {
              // Global error handling
              const message =
                (error as { message?: string })?.message ||
                "An unexpected error occurred";
              toast.error(message);
            },
          },
        },
      })
  );

  return (
    <api.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        {children}
        <Toaster
          position="top-right"
          expand={true}
          richColors={true}
          closeButton={true}
          toastOptions={{
            duration: 4000,
            className: "text-sm",
          }}
        />
      </QueryClientProvider>
    </api.Provider>
  );
}
