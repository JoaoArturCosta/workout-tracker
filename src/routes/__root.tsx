import { type ReactNode } from "react";
import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
} from "@tanstack/react-router";
import { BarChart3, Dumbbell, Play, TrendingUp } from "lucide-react";

import { AccountMenu } from "@/components/account-menu";
import { ErrorBoundary } from "@/components/error-boundary";
import { Providers } from "@/components/providers";
import { RouteAnnouncer } from "@/components/route-announcer";
import { buttonVariants } from "@/components/ui/button";
import styles from "@/styles/globals.css?url";

const TITLE = "Workout Tracker";
const DESCRIPTION = "Plan workouts, track progress, achieve your goals";

/**
 * The service worker shows this document, made for another address, for every
 * page. So nothing here may depend on the address: no loader and no
 * `beforeLoad`.
 */
export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { name: "author", content: "Workout Tracker Team" },
      {
        name: "keywords",
        content: "workout,fitness,tracker,exercise,progress,health",
      },
      { name: "creator", content: TITLE },
      { name: "publisher", content: TITLE },
      { name: "theme-color", content: "#000000" },
      { name: "background-color", content: "#ffffff" },
      {
        name: "format-detection",
        content: "telephone=no, address=no, email=no",
      },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: TITLE },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:url", content: __SITE_URL__ },
      { property: "og:site_name", content: TITLE },
      { property: "og:locale", content: "en_US" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: DESCRIPTION },
    ],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "manifest", href: "/manifest.json" },
      { rel: "apple-touch-icon", href: "/icons/icon-192x192.png" },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon", sizes: "16x16" },
    ],
  }),
  shellComponent: Document,
  component: Layout,
});

function Document({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function Layout() {
  return (
    <ErrorBoundary>
      <Providers>
        <div className="min-h-screen bg-background">
          <Navigation />
          <main className="flex-1 pb-safe">
            <Outlet />
          </main>
        </div>
        <RouteAnnouncer />
      </Providers>
    </ErrorBoundary>
  );
}

function Navigation() {
  return (
    <nav className="border-b bg-white sticky top-0 z-50">
                <div className="container mx-auto px-4">
                  <div className="flex items-center justify-between h-16">
                    <Link
                      to="/"
                      className="flex items-center gap-2 font-bold text-lg"
                    >
                      <Dumbbell className="h-6 w-6" />
                      {/* Leaves room for the icons on the narrowest phones. */}
                      <span className="whitespace-nowrap max-[380px]:sr-only">Workout Tracker</span>
                    </Link>

                    <div className="flex min-w-0 items-center gap-2 md:gap-4">
                    <div className="flex min-w-0 items-center gap-2 md:gap-4 overflow-x-auto">
                      <Link
                          to="/templates" className={buttonVariants({ variant: "ghost", size: "sm", className: "shrink-0 flex items-center gap-2" })}>
                          <TrendingUp className="h-4 w-4" />
                          <span className="max-sm:sr-only">Templates</span>
                        </Link>
                      <Link
                          to="/sessions" className={buttonVariants({ variant: "ghost", size: "sm", className: "shrink-0 flex items-center gap-2" })}>
                          <Play className="h-4 w-4" />
                          <span className="max-sm:sr-only">Sessions</span>
                        </Link>
                      <Link
                          to="/progress" className={buttonVariants({ variant: "ghost", size: "sm", className: "shrink-0 flex items-center gap-2" })}>
                          <BarChart3 className="h-4 w-4" />
                          <span className="max-sm:sr-only">Progress</span>
                        </Link>
                    </div>
                    <AccountMenu />
                    </div>
                  </div>
                </div>
              </nav>
  );
}
