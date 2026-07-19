// 任务台的双语支持：与复核页共用 localStorage 的 clip.lang 约定，
// 但任务台支持运行时切换，所以做成 React 状态 + Context。

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

const LANG_KEY = 'clip.lang'

export type Lang = 'zh' | 'en'
export type T = (zh: string, en: string) => string

interface LangContextValue {
  lang: Lang
  t: T
  setLang: (l: Lang) => void
}

const LangContext = createContext<LangContextValue | null>(null)

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(
    () => (localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'zh'))

  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(LANG_KEY, l)
    document.documentElement.lang = l === 'en' ? 'en' : 'zh-CN'
    setLangState(l)
  }, [])

  const t = useCallback<T>((zh, en) => (lang === 'en' ? en : zh), [lang])
  const value = useMemo(() => ({ lang, t, setLang }), [lang, t, setLang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

export function useLang(): LangContextValue {
  const v = useContext(LangContext)
  if (!v) throw new Error('useLang must be used within LangProvider')
  return v
}
