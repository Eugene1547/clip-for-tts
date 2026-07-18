import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchManifest, saveManifest, ManifestNotFound } from './api'
import type { Manifest, Review, ReviewStatus } from './types'
import { PRESET_LABELS } from './types'
import TopBar from './components/TopBar'
import Stage from './components/Stage'
import Filmstrip from './components/Filmstrip'
import Panel from './components/Panel'
import ShortcutHelp from './components/ShortcutHelp'
import { FullState } from './components/FullState'
import { t } from './i18n'

export type SaveState = 'saved' | 'saving' | 'error'
type LoadState =
  | { phase: 'loading' }
  | { phase: 'missing' }
  | { phase: 'error'; message: string }
  | { phase: 'ready' }

const emptyReview = (): Review => ({ status: null, labels: [] })

// 挂在任务台 /review/{task_id}/ 下时提供"返回任务台"导航；
// review.py 单目录模式（根路径）没有可返回的工作台，隐藏导航。
const CONSOLE_URL = /^\/review\/[^/]+\/?$/.test(window.location.pathname) ? '/' : null

export default function App() {
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [load, setLoad] = useState<LoadState>({ phase: 'loading' })
  const [idx, setIdx] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [helpOpen, setHelpOpen] = useState(false)
  const [exporting, setExporting] = useState(false)

  // 键盘事件可能在 React 重新渲染前连续到达，闭包状态会过期；
  // 当前索引与 manifest 以 ref 为权威值同步读写，state 只负责驱动渲染。
  const idxRef = useRef(0)
  const manifestRef = useRef<Manifest | null>(null)
  const dirty = useRef(false)
  const saveTimer = useRef<number | undefined>(undefined)
  const newLabelRef = useRef<HTMLInputElement>(null)

  // 初始加载：补全 review 字段、合并标签集
  useEffect(() => {
    fetchManifest()
      .then((m) => {
        m.keyframes.forEach((k) => { if (!k.review) k.review = emptyReview() })
        m.label_set = [...new Set([...PRESET_LABELS, ...(m.label_set ?? [])])]
        manifestRef.current = m
        setManifest(m)
        setLoad({ phase: 'ready' })
      })
      .catch((e) => {
        if (e instanceof ManifestNotFound) setLoad({ phase: 'missing' })
        else setLoad({ phase: 'error', message: String(e.message ?? e) })
      })
  }, [])

  const doSave = useCallback(() => {
    const m = manifestRef.current
    if (!m) return
    setSaveState('saving')
    saveManifest(m)
      .then(() => { dirty.current = false; setSaveState('saved') })
      .catch(() => setSaveState('error'))
  }, [])

  // 用户改动后自动保存（600ms 去抖）
  const mutate = useCallback((fn: (m: Manifest) => void) => {
    const prev = manifestRef.current
    if (!prev) return
    const next = structuredClone(prev)
    fn(next)
    manifestRef.current = next
    setManifest(next)
    dirty.current = true
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(doSave, 600)
  }, [doSave])

  // 导出当前已保留的截图（任务台模式下由宿主提供 api/export，成功后宿主自动打开导出目录）
  const doExport = useCallback(() => {
    setExporting(true)
    fetch('api/export', { method: 'POST' })
      .then(async (r) => {
        if (!r.ok) {
          const detail = (await r.json().catch(() => ({} as { detail?: string }))).detail
          throw new Error(detail || t(`导出失败（HTTP ${r.status}）`, `Export failed (HTTP ${r.status})`))
        }
      })
      .catch((e) => window.alert(String(e.message ?? e)))
      .finally(() => setExporting(false))
  }, [])

  const goto = useCallback((i: number) => {
    const total = manifestRef.current?.keyframes.length ?? 0
    idxRef.current = Math.max(0, Math.min(total - 1, i))
    setIdx(idxRef.current)
  }, [])

  const setStatus = useCallback((status: ReviewStatus | null, advance: boolean) => {
    const i = idxRef.current
    mutate((m) => { m.keyframes[i].review = { ...(m.keyframes[i].review ?? emptyReview()), status } })
    if (advance) goto(i + 1)
  }, [mutate, goto])

  const toggleLabel = useCallback((label: string) => {
    const i = idxRef.current
    mutate((m) => {
      const r = m.keyframes[i].review ?? (m.keyframes[i].review = emptyReview())
      r.labels = r.labels.includes(label) ? r.labels.filter((l) => l !== label) : [...r.labels, label]
    })
  }, [mutate])

  const addLabel = useCallback((name: string) => {
    const label = name.trim()
    if (!label) return
    const i = idxRef.current
    mutate((m) => {
      if (!m.label_set!.includes(label)) m.label_set = [...m.label_set!, label]
      const r = m.keyframes[i].review ?? (m.keyframes[i].review = emptyReview())
      if (!r.labels.includes(label)) r.labels = [...r.labels, label]
    })
  }, [mutate])

  // 键盘流：监听器只挂一次，全部通过 ref 读当前状态
  useEffect(() => {
    if (load.phase !== 'ready') return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (!manifestRef.current?.keyframes.length) return

      switch (e.key) {
        case 'ArrowRight': case 'j': case 'J': goto(idxRef.current + 1); break
        case 'ArrowLeft': case 'k': case 'K': goto(idxRef.current - 1); break
        case 'Enter': setStatus('kept', true); break
        case 'x': case 'X': case 'Backspace': setStatus('rejected', true); break
        case 'u': case 'U': setStatus(null, false); break
        case 'n': case 'N': e.preventDefault(); newLabelRef.current?.focus(); break
        case '?': setHelpOpen(true); break
        default: {
          const d = Number(e.key)
          if (d >= 1 && d <= 9) {
            const label = manifestRef.current?.label_set?.[d - 1]
            if (label) toggleLabel(label)
          }
          return
        }
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [load.phase, goto, setStatus, toggleLabel])

  const total = manifest?.keyframes.length ?? 0
  const current = manifest?.keyframes[idx]
  const processed = useMemo(
    () => manifest?.keyframes.filter((k) => k.review?.status != null).length ?? 0,
    [manifest],
  )
  const keptCount = useMemo(
    () => manifest?.keyframes.filter((k) => k.review?.status === 'kept').length ?? 0,
    [manifest],
  )

  if (load.phase === 'loading') {
    return <FullState icon="⏳" title={t('正在加载 manifest…', 'Loading manifest…')} />
  }
  if (load.phase === 'missing') {
    return (
      <FullState icon="🎬" title={t('还没有可复核的数据', 'Nothing to review yet')}>
        <p>{t('当前目录下没有找到 manifest.json。先运行拆解管线，再回来复核：',
          'No manifest.json found here. Run the extraction pipeline first, then come back:')}</p>
        <code>python extract.py {t('你的录屏', 'your-recording')}.mp4{'\n'}python review.py</code>
      </FullState>
    )
  }
  if (load.phase === 'error') {
    return <FullState icon="⚠️" title={t('加载失败', 'Failed to load')}><p>{load.message}</p></FullState>
  }
  if (!manifest || total === 0) {
    return (
      <FullState icon="🗂" title={t('manifest 里没有截图', 'No screenshots in manifest')}>
        <p>{t('keyframes 为空。检查录屏内容，或调小 --scene-threshold 后重跑 extract.py。',
          'keyframes is empty. Check the recording, or lower --scene-threshold and re-run extract.py.')}</p>
      </FullState>
    )
  }

  return (
    <div className="app">
      <TopBar
        video={manifest.source_video}
        processed={processed}
        total={total}
        saveState={saveState}
        consoleUrl={CONSOLE_URL}
        allDone={processed === total}
        keptCount={keptCount}
        exporting={exporting}
        onExport={doExport}
        onRetry={doSave}
        onHelp={() => setHelpOpen(true)}
      />
      <Stage keyframe={current!} />
      <Filmstrip keyframes={manifest.keyframes} currentIdx={idx} onSelect={goto} />
      <Panel
        keyframe={current!}
        labelSet={manifest.label_set!}
        allDone={processed === total}
        consoleUrl={CONSOLE_URL}
        keptCount={keptCount}
        total={total}
        onStatus={setStatus}
        onToggleLabel={toggleLabel}
        onAddLabel={addLabel}
        newLabelRef={newLabelRef}
      />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  )
}
