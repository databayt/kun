import type { Locale } from "@/components/local/config"

const en = {
  title: "Settings",
  description: "How Kun looks in this browser.",
  mode: "Mode",
  modes: { light: "Light", dark: "Dark", system: "System" },
  theme: "Theme",
  themeDescription: "Pick one and it applies at once, in light and dark.",
  defaultTheme: "Default",
}

const ar: typeof en = {
  title: "الإعدادات",
  description: "مظهر كن في هذا المتصفح.",
  mode: "الوضع",
  modes: { light: "فاتح", dark: "داكن", system: "النظام" },
  theme: "السمة",
  themeDescription: "اختر سمة فتُطبَّق فورًا، في الوضعين الفاتح والداكن.",
  defaultTheme: "الافتراضية",
}

export function getSettingsText(lang: Locale) {
  return lang === "ar" ? ar : en
}
