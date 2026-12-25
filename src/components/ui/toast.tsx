import {
  createToaster,
  Toast,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast"
import {
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
  XIcon,
} from "lucide-react"
import { useTranslations } from "use-intl"

const toast = createToaster({ duration: 4000 })

/** Shows what `toast` is given. Render it once, near the root. */
function Toaster() {
  const t = useTranslations("toast")
  return (
    <ToastRegion
      toaster={toast}
      side="top"
      align="end"
      expanded
      aria-label={t("region")}
      className="toast-region"
    >
      {() => (
        <Toast className="toast">
          <CircleCheck aria-hidden data-icon="success" />
          <Info aria-hidden data-icon="info" />
          <TriangleAlert aria-hidden data-icon="warning" />
          <CircleAlert aria-hidden data-icon="error" />
          <div>
            <ToastTitle />
            <ToastDescription />
          </div>
          <ToastClose className="toast-close" aria-label={t("close")}>
            <XIcon aria-hidden />
          </ToastClose>
        </Toast>
      )}
    </ToastRegion>
  )
}

export { toast, Toaster }
