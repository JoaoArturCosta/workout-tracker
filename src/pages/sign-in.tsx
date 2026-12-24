import { Link } from "@tanstack/react-router";
import { LogIn } from "lucide-react";
import { useTranslations } from "use-intl";

import { LanguageSwitch } from "@/components/language-switch";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useSignIn } from "@/hooks/use-sign-in";
import { useSession } from "@/lib/session-client";

/**
 * Where a sign-in ends that did not work, such as one cancelled at Google.
 * Nobody knows here which page it started from.
 */
export default function SignInPage() {
  const t = useTranslations("signIn");
  const signIn = useSignIn();
  const signedIn = useSession().status === "authenticated";
  return (
    <div className="container mx-auto flex min-h-[400px] flex-col items-center justify-center gap-4 p-6">
      <Card className="w-full max-w-md">
        <CardContent className="space-y-4 pt-6 text-center">
          <LogIn className="mx-auto" />
          <h1 className="text-xl font-semibold">{t("failedTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("failedBody")}</p>
          <p className="text-sm text-muted-foreground">{t("failedInvite")}</p>
          {signedIn ? (
            <Link to="/" className={buttonVariants()}>
              {t("openApp")}
            </Link>
          ) : (
            <Button onClick={() => void signIn("/")}>{t("withGoogle")}</Button>
          )}
        </CardContent>
      </Card>
      {!signedIn && <LanguageSwitch />}
    </div>
  );
}
