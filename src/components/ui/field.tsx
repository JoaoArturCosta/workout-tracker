import * as React from "react"
import {
  Field as FieldPrimitive,
  FieldLabel as FieldLabelPrimitive,
} from "@ui-sdk/react/field"

import { cn } from "@/lib/utils"

/** One control with its label. `disabled` covers both. */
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

export { Field, FieldLabel }
