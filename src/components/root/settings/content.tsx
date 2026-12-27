import { localeConfig, type Locale } from "@/components/local/config"
import { ModeTabs } from "@/components/theme/mode-tabs"
import { PresetGallery } from "@/components/theme/preset-gallery"

import { getSettingsText } from "./dictionary"

export default function SettingsContent({ lang }: { lang: Locale }) {
  const t = getSettingsText(lang)

  return (
    <div className="mx-auto w-full max-w-4xl space-y-10 py-10">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">{t.title}</h1>
        <p className="text-muted-foreground">{t.description}</p>
      </header>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">{t.mode}</h2>
        <ModeTabs dir={localeConfig[lang].dir} labels={t.modes} />
      </section>

      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">{t.theme}</h2>
          <p className="text-muted-foreground text-sm">{t.themeDescription}</p>
        </div>
        <PresetGallery defaultLabel={t.defaultTheme} />
      </section>
    </div>
  )
}
