import { ref, watch } from 'vue'
import { translateText } from './translations.js'

const THEME_KEY = 'cleanroom.display.theme'
const LANGUAGE_KEY = 'cleanroom.display.language'
const themes = ['dark', 'light']
const languages = ['zh-TW', 'en', 'vi']

function readPreference(key, allowed, fallback) {
  try {
    const value = globalThis.localStorage?.getItem(key)
    return allowed.includes(value) ? value : fallback
  } catch {
    return fallback
  }
}

export const theme = ref(readPreference(THEME_KEY, themes, 'dark'))
export const language = ref(readPreference(LANGUAGE_KEY, languages, 'zh-TW'))

watch([theme, language], ([currentTheme, currentLanguage]) => {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = currentTheme
    document.documentElement.lang = currentLanguage
  }
  try {
    globalThis.localStorage?.setItem(THEME_KEY, currentTheme)
    globalThis.localStorage?.setItem(LANGUAGE_KEY, currentLanguage)
  } catch {
    // The current session still works when storage is unavailable.
  }
}, { immediate: true, flush: 'sync' })

export function translate(value) {
  return translateText(value, language.value)
}
