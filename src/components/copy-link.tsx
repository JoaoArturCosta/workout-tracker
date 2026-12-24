import { useId, useRef } from "react";
import { Copy } from "lucide-react";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";

/** The link stays selectable, because some browsers inside apps cannot copy. */
export function CopyLink({ url }: { url: string }) {
  const t = useTranslations("copyLink");
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("copied"));
    } catch {
      field.current?.select();
      toast.error(t("failed"));
    }
  };
  return (
    <div className="space-y-2 text-left">
      <Label htmlFor={id}>{t("label")}</Label>
      <div className="flex gap-2">
        <Input
          ref={field}
          id={id}
          readOnly
          value={url}
          onFocus={(event) => event.target.select()}
          className="min-w-0 flex-1"
        />
        <Button type="button" onClick={() => void copy()}>
          <Copy className="h-4 w-4" />
          {t("copy")}
        </Button>
      </div>
    </div>
  );
}
