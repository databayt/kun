"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Minus, Plus } from "lucide-react"

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import type { DocGroup, DocItem } from "./docs-groups"

const STORAGE_KEY = "docs-sidebar-open"

/** Remembered open/closed choices; unreadable storage just means defaults. */
function readStored(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")
  } catch {
    return {}
  }
}

export function DocsSidebar({
  groups,
  lang,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  groups: DocGroup[]
  lang?: string
}) {
  const pathname = usePathname()
  const prefix = lang ? `/${lang}` : ""

  const isActive = (url: string) =>
    pathname === `${prefix}${url}` || pathname === url
  const defaultOpen = (g: DocGroup) => g.items.some((i) => isActive(i.url))

  const [stored, setStored] = React.useState<Record<string, boolean>>({})
  const setOpen = React.useCallback((id: string, open: boolean) => {
    setStored((prev) => {
      const next = { ...prev, [id]: open }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])
  // Landing on a page reopens its group, even one the visitor had closed.
  const activeId = groups.find((g) => g.items.some((i) => isActive(i.url)))?.id
  React.useEffect(() => {
    setStored((prev) => {
      const base = Object.keys(prev).length ? prev : readStored()
      return activeId && base[activeId] === false
        ? { ...base, [activeId]: true }
        : base
    })
  }, [activeId])

  const menu = (items: DocItem[]) => (
    <SidebarMenu>
      {items.map((item) => (
        <SidebarMenuItem key={item.url}>
          <SidebarMenuButton
            asChild
            isActive={isActive(item.url)}
            className="data-[active=true]:border-accent data-[active=true]:bg-accent relative h-9 border border-transparent text-[15px] font-medium"
          >
            <Link href={`${prefix}${item.url}`}>{item.name}</Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )

  return (
    <Sidebar
      className="sticky top-[calc(var(--header-height)+2rem)] z-30 hidden h-[calc(100svh-var(--footer-height)-4rem)] overscroll-none bg-transparent lg:flex"
      collapsible="none"
      {...props}
    >
      <SidebarContent className="no-scrollbar overflow-x-hidden">
        <div className="ps-0 pt-2 pb-4">
          {groups.map((group) =>
            group.label ? (
              <Collapsible
                key={group.id}
                // The visitor's last choice wins over the default.
                open={stored[group.id] ?? defaultOpen(group)}
                onOpenChange={(open) => setOpen(group.id, open)}
                className="group/collapsible"
              >
                <SidebarGroup className="p-0">
                  <SidebarGroupLabel
                    asChild
                    className="text-muted-foreground hover:text-foreground h-9 text-[15px] font-medium"
                  >
                    <CollapsibleTrigger className="w-full justify-start gap-2">
                      <Plus className="group-data-[state=open]/collapsible:hidden" />
                      <Minus className="group-data-[state=closed]/collapsible:hidden" />
                      {group.label}
                    </CollapsibleTrigger>
                  </SidebarGroupLabel>
                  <CollapsibleContent>
                    {/* The vertical line drops from the +/− icon's center. */}
                    <SidebarGroupContent className="border-sidebar-border ms-4 w-auto border-s ps-1">
                      {menu(group.items)}
                    </SidebarGroupContent>
                  </CollapsibleContent>
                </SidebarGroup>
              </Collapsible>
            ) : (
              <SidebarGroup key={group.id} className="p-0">
                <SidebarGroupContent>{menu(group.items)}</SidebarGroupContent>
              </SidebarGroup>
            )
          )}
        </div>
      </SidebarContent>
    </Sidebar>
  )
}
