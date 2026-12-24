import * as React from "react"
import {
  Dialog as DialogPrimitive,
  DialogBackdrop,
  DialogClose,
  DialogContent as DialogContentPrimitive,
  DialogDescription as DialogDescriptionPrimitive,
  DialogTitle as DialogTitlePrimitive,
  DialogTrigger,
} from "@ui-sdk/react/dialog"
import { XIcon } from "lucide-react"
import { useTranslations } from "use-intl"

import { cn } from "@/lib/utils"

/** Shared with the confirm question. */
const backdropClass =
  "fixed inset-0 z-50 bg-black/50 transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0"
const contentClass =
  "bg-background text-foreground fixed inset-0 z-50 m-auto grid h-fit max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] gap-4 overflow-y-auto rounded-lg border p-6 shadow-lg transition-[opacity,scale] duration-200 outline-none data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 sm:max-w-lg"

/**
 * Renders into the body, not in place: a dialog can hold a form while its
 * trigger sits in another form, and forms must not nest.
 */
function Dialog(props: React.ComponentProps<typeof DialogPrimitive>) {
  return (
    <DialogPrimitive
      container={typeof document === "undefined" ? undefined : document.body}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  ...props
}: Omit<
  React.ComponentProps<typeof DialogContentPrimitive>,
  "className" | "children"
> & { className?: string; children: React.ReactNode }) {
  const t = useTranslations("dialog")
  return (
    <>
      <DialogBackdrop className={backdropClass} />
      <DialogContentPrimitive className={cn(contentClass, className)} {...props}>
        {children}
        <DialogClose className="ring-offset-background focus:ring-ring absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4">
          <XIcon />
          <span className="sr-only">{t("close")}</span>
        </DialogClose>
      </DialogContentPrimitive>
    </>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <DialogTitlePrimitive
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  )
}

function DialogDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <DialogDescriptionPrimitive
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  )
}

export {
  backdropClass,
  contentClass,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
}
