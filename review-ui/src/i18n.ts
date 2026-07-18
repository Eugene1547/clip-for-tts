// 轻量双语：语言偏好由任务台写入 localStorage（clip.lang），同源共享。
// 页面标签（PRESET_LABELS / manifest.label_set）是用户数据，不参与翻译。

export const lang: 'zh' | 'en' =
  (typeof localStorage !== 'undefined' && localStorage.getItem('clip.lang') === 'en') ? 'en' : 'zh'

export const t = (zh: string, en: string): string => (lang === 'en' ? en : zh)
