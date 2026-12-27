"use client"

import * as React from "react"
import { Monitor, Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

const MODES = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Monitor },
] as const

const noop = () => () => {}

export function ModeTabs({
  dir,
  labels,
}: {
  dir: "ltr" | "rtl"
  labels: Record<(typeof MODES)[number]["value"], string>
}) {
  const { theme, setTheme } = useTheme()
  // The stored mode is unknown on the server, so nothing is selected until hydration.
  const hydrated = React.useSyncExternalStore(
    noop,
    () => true,
    () => false,
  )

  return (
    <Tabs
      dir={dir}
      value={hydrated ? (theme ?? "system") : ""}
      onValueChange={setTheme}
    >
      <TabsList>
        {MODES.map(({ value, icon: Icon }) => (
          <TabsTrigger key={value} value={value} className="gap-2">
            <Icon className="size-4" />
            {labels[value]}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
