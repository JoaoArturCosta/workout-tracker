import { type ReactNode } from "react";
import {
  ClientOnly,
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
} from "@tanstack/react-router";

import { AppLoading } from "@/components/app-loading";
import { ErrorBoundary } from "@/components/error-boundary";
import { LocaleProvider } from "@/components/locale-provider";
import { Navigation, NavigationBar } from "@/components/navigation";
import { Providers } from "@/components/providers";
import { RouteAnnouncer } from "@/components/route-announcer";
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

/**
 * The server cannot know the language, and its document serves every address
 * and every user. So it holds no translated text, and only the browser renders
 * the rest.
 */
function Layout() {
  return (
    <ClientOnly
      fallback={
        <Page navigation={<NavigationBar />}>
          <AppLoading />
        </Page>
      }
    >
      <LocaleProvider>
        <ErrorBoundary>
          <Providers>
            <Page navigation={<Navigation />}>
              <Outlet />
            </Page>
            <RouteAnnouncer />
          </Providers>
        </ErrorBoundary>
      </LocaleProvider>
    </ClientOnly>
  );
}

function Page({
  navigation,
  children,
}: {
  navigation: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background">
      {navigation}
      <main className="flex-1 pb-safe">{children}</main>
    </div>
  );
}
