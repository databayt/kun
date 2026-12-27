"use client"

import { Settings } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"

import { Button } from "@/components/ui/button"

export function SettingsLink({ onClick }: { onClick?: () => void }) {
  const lang = usePathname().startsWith("/ar") ? "ar" : "en"
  const label = lang === "ar" ? "الإعدادات" : "Settings"

  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className="extend-touch-target size-8"
      title={label}
    >
      <Link href={`/${lang}/settings`} onClick={onClick}>
        <Settings className="size-4" />
        <span className="sr-only">{label}</span>
      </Link>
    </Button>
  )
}
