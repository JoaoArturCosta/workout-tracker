import * as React from "react"
import {
  Field as FieldPrimitive,
  FieldDescription as FieldDescriptionPrimitive,
  FieldError as FieldErrorPrimitive,
  FieldLabel as FieldLabelPrimitive,
} from "@ui-sdk/react/field"

import { cn } from "@/lib/utils"

/** One control with its label and error. `disabled` covers them all. */
function Field({
  className,
  ...props
}: Omit<React.ComponentProps<typeof FieldPrimitive>, "className"> & {
  className?: string
}) {
  return (
    <FieldPrimitive
      role="group"
      className={cn(
        "group/field flex w-full flex-col gap-3 *:w-full data-invalid:text-destructive",
        className
      )}
      {...props}
    />
  )
}

function FieldLabel({
  className,
  ...props
}: Omit<React.ComponentProps<typeof FieldLabelPrimitive>, "className"> & {
  className?: string
}) {
  return (
    <FieldLabelPrimitive
      className={cn(
        "flex w-fit items-center gap-2 text-sm leading-snug font-medium select-none data-disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

/** Describes the control. */
function FieldDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof FieldDescriptionPrimitive>, "className"> & {
  className?: string
}) {
  return (
    <FieldDescriptionPrimitive
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

/** Shows, and describes the control, while its Field is `invalid`. */
function FieldError({
  className,
  ...props
}: Omit<React.ComponentProps<typeof FieldErrorPrimitive>, "className"> & {
  className?: string
}) {
  return (
    <FieldErrorPrimitive
      className={cn("text-sm text-destructive", className)}
      {...props}
    />
  )
}

export { Field, FieldDescription, FieldError, FieldLabel }
