// CLIP FOR TTS 品牌主题：基于 neutral 主题，accent 换成品牌红。
// 模式偏好存 localStorage（clip.theme），任务台与复核页同源共享；
// Astryx 的根 Theme 会自动把 data-theme 同步到 <html>，与入口 html 的
// 首帧防闪脚本使用同一属性，两者天然一致。

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Theme, defineTheme } from '@astryxdesign/core/theme'
import type { ThemeMode } from '@astryxdesign/core/theme'
import { neutralTheme } from '@astryxdesign/theme-neutral'

export const BRAND_GREEN = '#2CF5EC'

export const clipTheme = defineTheme({
  name: 'clip-for-tts',
  extends: neutralTheme,
  tokens: {
    // [light, dark]
    '--color-accent': ['#FE2954', '#FE2954'],
  },
})

const THEME_KEY = 'clip.theme'

/** 读取存储的模式；未设置过则跟随系统 */
export function storedMode(): ThemeMode {
  const s = localStorage.getItem(THEME_KEY)
  return s === 'dark' || s === 'light' ? s : 'system'
}

export function useThemeMode(): { mode: ThemeMode; resolved: 'light' | 'dark'; toggle: () => void } {
  const [mode, setMode] = useState<ThemeMode>(storedMode)
  const [systemDark, setSystemDark] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches)

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystemDark(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolved: 'light' | 'dark' =
    mode === 'system' ? (systemDark ? 'dark' : 'light') : mode

  const toggle = useCallback(() => {
    const next = resolved === 'dark' ? 'light' : 'dark'
    localStorage.setItem(THEME_KEY, next)
    setMode(next)
  }, [resolved])

  return { mode, resolved, toggle }
}

export function AppTheme({ mode, children }: { mode: ThemeMode; children: ReactNode }) {
  return <Theme theme={clipTheme} mode={mode}>{children}</Theme>
}
