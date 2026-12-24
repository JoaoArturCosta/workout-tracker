import * as React from "react"
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuTrigger,
} from "@ui-sdk/react/menu"

import { cn } from "@/lib/utils"

function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...props
}: Omit<React.ComponentProps<typeof MenuContent>, "className"> & {
  className?: string
}) {
  return (
    <MenuContent
      sideOffset={sideOffset}
      className={cn(
        "bg-popover text-popover-foreground z-50 max-h-(--available-height) min-w-[8rem] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-md outline-none transition-[opacity,scale] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuItem({
  className,
  ...props
}: Omit<React.ComponentProps<typeof MenuItem>, "className"> & {
  className?: string
}) {
  return (
    <MenuItem
      className={cn(
        "data-highlighted:bg-accent data-highlighted:text-accent-foreground data-destructive:text-destructive data-destructive:data-highlighted:bg-destructive/10 dark:data-destructive:data-highlighted:bg-destructive/20 data-destructive:data-highlighted:text-destructive [&_svg:not([class*='text-'])]:text-muted-foreground relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

export {
  Menu as DropdownMenu,
  DropdownMenuContent,
  MenuGroup as DropdownMenuGroup,
  DropdownMenuItem,
  MenuTrigger as DropdownMenuTrigger,
}
