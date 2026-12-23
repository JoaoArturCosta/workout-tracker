import * as React from "react"
import {
  Tabs as TabsPrimitive,
  TabsList as TabsListPrimitive,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs"

import { cn } from "@/lib/utils"

type Styled<Part extends React.ElementType> = Omit<
  React.ComponentProps<Part>,
  "className"
> & { className?: string }

function Tabs({ className, ...props }: Styled<typeof TabsPrimitive>) {
  return (
    <TabsPrimitive className={cn("flex flex-col gap-2", className)} {...props} />
  )
}

function TabsList({ className, ...props }: Styled<typeof TabsListPrimitive>) {
  return (
    <TabsListPrimitive
      className={cn(
        "bg-muted text-muted-foreground inline-flex h-9 w-fit items-center justify-center rounded-lg p-[3px]",
        className
      )}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: Styled<typeof TabsTab>) {
  return (
    <TabsTab
      className={cn(
        "data-selected:bg-background dark:data-selected:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring dark:data-selected:border-input dark:data-selected:bg-input/30 text-foreground dark:text-muted-foreground inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-sm font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:ring-[3px] focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 data-selected:shadow-sm [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: Styled<typeof TabsPanel>) {
  return <TabsPanel className={cn("flex-1 outline-none", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
