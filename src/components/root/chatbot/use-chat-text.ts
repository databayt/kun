"use client"

import { usePathname } from "next/navigation"

import { CHAT_DICTIONARY, type ChatDict, type ChatLang } from "./dictionary"

/** The block's own strings for the page's locale (the first path segment; English is the site default). */
export function useChatText(): { t: ChatDict; locale: ChatLang; dir: "rtl" | "ltr" } {
  const locale: ChatLang = /^\/ar(\/|$)/.test(usePathname() ?? "") ? "ar" : "en"
  return { t: CHAT_DICTIONARY[locale], locale, dir: locale === "ar" ? "rtl" : "ltr" }
}
