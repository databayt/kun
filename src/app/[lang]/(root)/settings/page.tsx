import SettingsContent from "@/components/root/settings/content"
import { type Locale } from "@/components/local/config"

export const metadata = {
  title: "Settings",
}

interface SettingsPageProps {
  params: Promise<{ lang: string }>
}

export default async function SettingsPage({ params }: SettingsPageProps) {
  const { lang } = await params

  return <SettingsContent lang={lang as Locale} />
}
