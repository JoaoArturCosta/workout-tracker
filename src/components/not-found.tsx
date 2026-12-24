import { useTranslations } from "use-intl";

export function NotFound() {
  const t = useTranslations("notFound");
  return (
    <div className="flex min-h-[400px] items-center justify-center p-6">
      <h1 className="mr-5 border-r pr-6 text-2xl font-medium">404</h1>
      <p className="text-sm">{t("body")}</p>
    </div>
  );
}
