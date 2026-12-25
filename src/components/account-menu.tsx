import { useState } from "react";
import { CircleUserRound } from "lucide-react";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { message } from "@/components/message";
import { WorkoutAlertSetup } from "@/components/push/workout-alert-setup";
import { buttonVariants } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { useDeviceId } from "@/hooks/use-device-id";
import { LOCALE_NAMES, LOCALES } from "@/lib/i18n/locale";
import { listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { signOut, useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";
import type { Session } from "@/server/auth/session-cookie";

/** What belongs to the account and not to a page. Hidden while signed out. */
export function AccountMenu() {
  const { data } = useSession();
  return data && <SignedInMenu user={data.user} />;
}

function SignedInMenu({ user: { id, name, email } }: { user: Session["user"] }) {
  const t = useTranslations("account");
  const confirm = useConfirm();
  const deviceId = useDeviceId();
  const [alertsOpen, setAlertsOpen] = useState(false);
  const language = useLanguagePick();

  const leave = async () => {
    // Without local storage there is nothing unsynced to warn about.
    const unsynced = await listUnsyncedWorkouts(id).catch(() => []);
    if (
      unsynced.length > 0 &&
      !(await confirm({
        title: t("unsyncedTitle"),
        description: t("unsyncedBody"),
        confirmLabel: t("signOut"),
      }))
    ) {
      return;
    }
    if (!(await signOut())) {
      toast.error(message("account.signOutFailed"));
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("label")}
          className={buttonVariants({ variant: "ghost", size: "sm", className: "shrink-0" })}
        >
          <CircleUserRound className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-64">
          <p className="truncate px-2 py-1.5 text-xs text-muted-foreground">
            {name ?? email}
          </p>
          <DropdownMenuItem onSelect={() => setAlertsOpen(true)}>
            {t("restAlerts")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <LanguageGroup language={language} />
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void leave()}>
            {t("signOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={alertsOpen} onOpenChange={setAlertsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("restAlerts")}</DialogTitle>
            <DialogDescription>{t("restAlertsBody")}</DialogDescription>
          </DialogHeader>
          {deviceId && (
            <WorkoutAlertSetup
              deviceId={deviceId}
              onSkip={() => setAlertsOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Lives outside the menu, which closes before the server has answered. */
function useLanguagePick() {
  const { locale, adopt } = useLocaleChoice();
  const { preferences } = api.useUtils();
  const { mutate, isPending } = api.preferences.setLocale.useMutation({
    // Offline a pick fails at once instead of waiting for a connection.
    networkMode: "always",
    // An older read must not undo the pick, whenever it started.
    onMutate: () => preferences.get.cancel(),
    onSuccess: async (saved) => {
      await preferences.get.cancel();
      preferences.get.setData(undefined, saved);
      // The cache may already hold this answer while the screen, following
      // another tab, does not.
      adopt(saved.locale);
    },
    onError: () => {
      toast.error(message("account.languageFailed"));
      void preferences.get.invalidate();
    },
  });
  return { locale, isPending, pick: mutate };
}

function LanguageGroup({
  language: { locale, isPending, pick },
}: {
  language: ReturnType<typeof useLanguagePick>;
}) {
  const t = useTranslations("account");
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{t("language")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={locale}
        onValueChange={(next) => pick({ locale: next })}
      >
        {LOCALES.map((option) => (
          <DropdownMenuRadioItem
            key={option}
            value={option}
            disabled={isPending}
            closeOnSelect
          >
            <span lang={option}>{LOCALE_NAMES[option]}</span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
}
