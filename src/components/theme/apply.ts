// Theme presets, applied as one <style> that overrides the tokens in globals.css.
//
// Hogwarts writes the tokens inline on <html> from an effect, which flashes the
// default palette on every load and has to run again when the mode changes. Here
// the light and dark rules sit side by side, so the mode switch needs nothing,
// and the resolved CSS is what gets stored, so a blocking script can restore it
// before the first paint without shipping the preset list to every page.

export const THEME_TOKENS = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "border",
  "input",
  "ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "sidebar",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  "sidebar-ring",
  "radius",
] as const

export type ThemeToken = (typeof THEME_TOKENS)[number]
export type ThemeStyles = Partial<Record<ThemeToken, string>>

export interface ThemePreset {
  name: string
  label: string
  light: ThemeStyles
  dark: ThemeStyles
}

export const DEFAULT_PRESET = "default"

// next-themes owns the "theme" key (light / dark / system).
const STORAGE_KEY = "kun-theme-preset"
const STYLE_ID = "kun-theme-preset"
const CHANGE_EVENT = "kun-theme-preset-change"

// Tokens only kun has. No preset knows them, so they follow the ones it does.
const DERIVED = [
  "--surface: color-mix(in oklab, var(--muted) 50%, var(--background));",
  "--surface-foreground: var(--foreground);",
  "--code-highlight: var(--muted);",
  "--code-number: var(--muted-foreground);",
].join(" ")

function declarations(styles: ThemeStyles): string {
  return THEME_TOKENS.flatMap((token) =>
    styles[token] ? [`--${token}: ${styles[token]};`] : [],
  ).join(" ")
}

/** `html:root` outranks globals.css's `:root` and `.dark` whatever the load order. */
export function presetCss(preset: ThemePreset): string {
  return [
    `html:root { ${declarations(preset.light)} ${DERIVED} }`,
    `html.dark:root { ${declarations(preset.dark)} ${DERIVED} }`,
  ].join("\n")
}

/** Runs in the root layout while the HTML is parsed, before anything is painted. */
export const themeScript = `try{var t=JSON.parse(localStorage.getItem("${STORAGE_KEY}"));if(t&&t.css){var s=document.createElement("style");s.id="${STYLE_ID}";s.textContent=t.css;document.head.appendChild(s)}}catch(e){}`

function readStored(): { name: string; css: string } | null {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")
    return stored?.name && stored?.css ? stored : null
  } catch {
    return null
  }
}

function injectCss(css: string | undefined) {
  let style = document.getElementById(STYLE_ID)
  if (!css) {
    style?.remove()
    return
  }
  if (!style) {
    style = document.createElement("style")
    style.id = STYLE_ID
    document.head.appendChild(style)
  }
  style.textContent = css
}

/** Apply a preset and remember it. `null` goes back to kun's own palette. */
export function applyPreset(preset: ThemePreset | null) {
  const css = preset ? presetCss(preset) : undefined
  injectCss(css)
  try {
    if (preset) {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ name: preset.name, css }),
      )
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // Storage blocked: the theme still holds until the next full load.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function getActivePreset(): string {
  return readStored()?.name ?? DEFAULT_PRESET
}

/** For useSyncExternalStore. Also follows a change made in another tab. */
export function subscribeToPreset(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return
    injectCss(readStored()?.css)
    onChange()
  }
  window.addEventListener(CHANGE_EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}
