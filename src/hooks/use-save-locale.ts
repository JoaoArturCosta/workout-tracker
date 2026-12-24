import { useLocaleChoice } from "@/components/locale-provider";
import { writePendingLocale } from "@/lib/i18n/pending-locale";
import { api } from "@/lib/trpc";

/** Stores a language in the account, and then shows it here. */
export function useSaveLocale(options: { onError?: () => void } = {}) {
  const { adopt } = useLocaleChoice();
  const { preferences } = api.useUtils();
  return api.preferences.setLocale.useMutation({
    // Offline a pick fails at once instead of waiting for a connection.
    networkMode: "always",
    // An older read must not undo the pick, whenever it started.
    onMutate: () => preferences.get.cancel(),
    onSuccess: async (saved) => {
      await preferences.get.cancel();
      writePendingLocale(null);
      preferences.get.setData(undefined, saved);
      // The cache may already hold this answer while the screen, following
      // another tab, does not.
      adopt(saved.locale);
    },
    onError: options.onError,
  });
}
