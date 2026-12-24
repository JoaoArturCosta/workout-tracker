import { useCallback, useEffect, useRef } from "react"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createConfirm,
} from "@ui-sdk/react/alert-dialog"
import { useTranslations } from "use-intl"

import { buttonVariants } from "@/components/ui/button"
import { backdropClass, contentClass, DialogHeader } from "@/components/ui/dialog"

interface Question {
  title: string
  description?: string
  confirmLabel: string
  destructive?: boolean
}

const ask = createConfirm<Question>()

/**
 * Asks before something that is hard to take back. The answer is no when the
 * component that asked goes away first, for example with the Back button.
 */
function useConfirm() {
  const asking = useRef(false)
  useEffect(
    () => () => {
      if (asking.current) ask.controller.close()
    },
    []
  )
  return useCallback(async (question: Question) => {
    asking.current = true
    try {
      return await ask(question)
    } finally {
      asking.current = false
    }
  }, [])
}

/** Shows the questions of `useConfirm`. Render it once, near the root. */
function ConfirmHost() {
  const t = useTranslations("confirm")
  return (
    <AlertDialog controller={ask.controller}>
      <AlertDialogBackdrop className={backdropClass} />
      <AlertDialogContent<Question> className={contentClass}>
        {({ payload }) => (
          <>
            <DialogHeader>
              <AlertDialogTitle className="text-lg leading-snug font-semibold">
                {payload?.title}
              </AlertDialogTitle>
              {payload?.description && (
                <AlertDialogDescription className="text-muted-foreground text-sm">
                  {payload.description}
                </AlertDialogDescription>
              )}
            </DialogHeader>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <AlertDialogClose className={buttonVariants({ variant: "outline" })}>
                {t("cancel")}
              </AlertDialogClose>
              <AlertDialogClose
                value="confirm"
                className={buttonVariants({
                  variant: payload?.destructive ? "destructive" : "default",
                })}
              >
                {payload?.confirmLabel}
              </AlertDialogClose>
            </div>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

export { ConfirmHost, useConfirm }
