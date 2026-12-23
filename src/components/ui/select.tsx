import * as React from "react"
import {
  Select as SelectPrimitive,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { CheckIcon, ChevronDownIcon } from "lucide-react"

import { cn } from "@/lib/utils"

interface SelectProps<Value extends string>
  extends Pick<
    React.ComponentProps<"button">,
    "id" | "aria-label" | "aria-labelledby" | "aria-invalid" | "className"
  > {
  options: readonly { value: Value; label: string }[]
  /** Null, or a value that is not an option, shows the placeholder. */
  value: Value | null
  onValueChange: (value: Value) => void
  placeholder?: string
}

function Select<Value extends string>({
  options,
  value,
  onValueChange,
  placeholder,
  className,
  ...trigger
}: SelectProps<Value>) {
  // One element for the parent to lay out: the parts add siblings of their own.
  return (
    <div>
      <SelectPrimitive
        items={[...options]}
        value={options.some((option) => option.value === value) ? value : null}
        onValueChange={(next: Value | null) => {
          if (next !== null) onValueChange(next)
        }}
        placeholder={placeholder}
      >
        <SelectTrigger
          className={cn(
            "border-input data-placeholder:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/50 flex h-9 w-fit items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
            className
          )}
          {...trigger}
        >
          <SelectValue className="line-clamp-1" />
          <ChevronDownIcon aria-hidden className="size-4 opacity-50" />
        </SelectTrigger>
        <SelectContent
          sideOffset={4}
          className="bg-popover text-popover-foreground z-50 max-h-(--available-height) min-w-[max(8rem,var(--anchor-width))] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-md outline-none transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0"
        >
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              className="data-highlighted:bg-accent data-highlighted:text-accent-foreground relative flex w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none"
            >
              {option.label}
              <SelectItemIndicator className="text-muted-foreground absolute right-2 flex size-3.5 items-center justify-center">
                <CheckIcon className="size-4" />
              </SelectItemIndicator>
            </SelectItem>
          ))}
        </SelectContent>
      </SelectPrimitive>
    </div>
  )
}

export { Select }
