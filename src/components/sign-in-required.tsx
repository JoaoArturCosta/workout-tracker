import type { ReactNode } from "react";
import { LogIn, WifiOff } from "lucide-react";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { signIn, useSession } from "@/lib/session-client";

/** Shown in place of a page. The children say what signing in is for. */
export function SignInRequired({ children }: { children: ReactNode }) {
  const t = useTranslations("signIn");
  const session = useSession();
  // The sign-in page needs the server too, and an installed app that opens it
  // without a connection has no way back.
  const unreachable =
    session.status === "unauthenticated" && session.reason === "unreachable";
  return (
    <div className="container mx-auto flex min-h-[400px] items-center justify-center p-6">
      <Card className="max-w-md">
        <CardContent className="space-y-4 pt-6 text-center">
          {unreachable ? (
            <WifiOff className="mx-auto" />
          ) : (
            <LogIn className="mx-auto" />
          )}
          <h2 className="text-xl font-semibold">
            {unreachable ? t("unreachableTitle") : t("title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {unreachable ? t("unreachableBody") : children}
          </p>
          {!unreachable && (
            <Button onClick={() => signIn()}>{t("signIn")}</Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
