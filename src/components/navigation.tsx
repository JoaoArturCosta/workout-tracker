import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { BarChart3, Dumbbell, Play, TrendingUp } from "lucide-react";
import { useTranslations } from "use-intl";

import { AccountMenu } from "@/components/account-menu";
import { buttonVariants } from "@/components/ui/button";

const LINKS = [
  { to: "/templates", label: "templates", Icon: TrendingUp },
  { to: "/sessions", label: "sessions", Icon: Play },
  { to: "/progress", label: "progress", Icon: BarChart3 },
] as const;

/**
 * The bar with only the brand. The server renders it so, because it cannot
 * know the language, and the links then fill it without moving anything.
 */
export function NavigationBar({ children }: { children?: ReactNode }) {
  return (
    <nav className="border-b bg-white sticky top-0 z-50">
      <div className="container mx-auto px-4">
        <div className="flex items-center justify-between h-16">
          <Link to="/" className="flex items-center gap-2 font-bold text-lg">
            <Dumbbell className="h-6 w-6" />
            {/* Leaves room for the icons on the narrowest phones. */}
            {/* eslint-disable-next-line no-restricted-syntax -- the brand */}
            <span className="whitespace-nowrap max-[380px]:sr-only">
              Workout Tracker
            </span>
          </Link>
          {children}
        </div>
      </div>
    </nav>
  );
}

export function Navigation() {
  const t = useTranslations("nav");
  return (
    <NavigationBar>
      <div className="flex min-w-0 items-center gap-2 md:gap-4">
        <div className="flex min-w-0 items-center gap-2 md:gap-4 overflow-x-auto">
          {LINKS.map(({ to, label, Icon }) => (
            <Link
              key={to}
              to={to}
              className={buttonVariants({
                variant: "ghost",
                size: "sm",
                className: "shrink-0 flex items-center gap-2",
              })}
            >
              <Icon className="h-4 w-4" />
              <span className="max-sm:sr-only">{t(label)}</span>
            </Link>
          ))}
        </div>
        <AccountMenu />
      </div>
    </NavigationBar>
  );
}
