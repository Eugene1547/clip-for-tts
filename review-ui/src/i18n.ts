// 轻量双语：语言偏好由任务台写入 localStorage（clip.lang），同源共享。

export const lang: 'zh' | 'en' =
  (typeof localStorage !== 'undefined' && localStorage.getItem('clip.lang') === 'en') ? 'en' : 'zh'

export const t = (zh: string, en: string): string => (lang === 'en' ? en : zh)
