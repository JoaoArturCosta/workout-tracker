import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { BarChart3, Dumbbell, Play, TrendingUp, Users } from "lucide-react";
import { useTranslations } from "use-intl";

import { AccountMenu } from "@/components/account-menu";
import { buttonVariants } from "@/components/ui/button";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { useSession } from "@/lib/session-client";
import { cn } from "@/lib/utils";

const LINKS = [
  { to: "/templates", label: "templates", Icon: TrendingUp },
  { to: "/sessions", label: "sessions", Icon: Play },
  { to: "/progress", label: "progress", Icon: BarChart3 },
] as const;
const COACH_LINK = { to: "/coach", label: "clients", Icon: Users } as const;

/**
 * The bar with only the brand. The server renders it so, because it cannot
 * know the language, and the links then fill it without moving anything.
 */
export function NavigationBar({
  crowded = false,
  children,
}: {
  /** A coach has one icon more, and phones have no room for it and the brand. */
  crowded?: boolean;
  children?: ReactNode;
}) {
  const brand = crowded ? "max-sm:sr-only" : "max-[380px]:sr-only";
  return (
    <nav className="border-b bg-white sticky top-0 z-50">
      <div className="container mx-auto px-4">
        <div className="flex items-center justify-between h-16">
          <Link to="/" className="flex items-center gap-2 font-bold text-lg">
            <Dumbbell className="h-6 w-6" />
            {/* Leaves room for the icons on the narrowest phones. */}
            {/* eslint-disable-next-line no-restricted-syntax -- the brand */}
            <span className={cn("whitespace-nowrap", brand)}>Workout Tracker</span>
          </Link>
          {children}
        </div>
      </div>
    </nav>
  );
}

export function Navigation() {
  const signedIn = useSession().status === "authenticated";
  return signedIn ? <SignedInNavigation /> : <Links coach={false} />;
}

/** Until the server answers, and if it does not, a coach sees what others see. */
function SignedInNavigation() {
  return <Links coach={useCoachingStatus().data?.coach != null} />;
}

function Links({ coach }: { coach: boolean }) {
  const t = useTranslations("nav");
  const links = coach ? [...LINKS, COACH_LINK] : LINKS;
  return (
    <NavigationBar crowded={coach}>
      <div className="flex min-w-0 items-center gap-2 md:gap-4">
        <div className="flex min-w-0 items-center gap-2 md:gap-4 overflow-x-auto">
          {links.map(({ to, label, Icon }) => (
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
