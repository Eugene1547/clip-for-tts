import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchManifest, saveManifest, promoteFrame, exportSingleImage, densifyRange, ManifestNotFound,
} from './api'
import { useToast } from '@astryxdesign/core/Toast'
import type { DroppedFrame, Manifest, Review, ReviewStatus } from './types'
import TopBar from './components/TopBar'
import Stage from './components/Stage'
import Filmstrip from './components/Filmstrip'
import Panel from './components/Panel'
import ShortcutHelp from './components/ShortcutHelp'
import { FullState } from './components/FullState'
import ExportDialog from './ExportDialog'
import { t } from './i18n'

export type SaveState = 'saved' | 'saving' | 'error'
type LoadState =
  | { phase: 'loading' }
  | { phase: 'missing' }
  | { phase: 'error'; message: string }
  | { phase: 'ready' }

const emptyReview = (): Review => ({ status: null })

// 挂在任务台 /review/{task_id}/ 下时提供"返回任务台"导航；
// review.py 单目录模式（根路径）没有可返回的工作台，隐藏导航。
const CONSOLE_URL = /^\/review\/[^/]+\/?$/.test(window.location.pathname) ? '/' : null
// 任务台模式下从 /review/{task_id}/ 解析任务 id，供导出弹层使用
const TASK_ID = window.location.pathname.match(/^\/review\/([^/]+)/)?.[1] ?? ''

export default function App() {
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [load, setLoad] = useState<LoadState>({ phase: 'loading' })
  const [idx, setIdx] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [helpOpen, setHelpOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [promoting, setPromoting] = useState<string | null>(null)
  const [exportingOne, setExportingOne] = useState(false)
  const [densifying, setDensifying] = useState(false)
  // 本次会话补抽过的区间（按当前关键帧文件名记）：补抽结果为空时也算补过，按钮不再重复出现
  const [densifiedKeys, setDensifiedKeys] = useState<Set<string>>(() => new Set())
  const toast = useToast()

  // 键盘事件可能在 React 重新渲染前连续到达，闭包状态会过期；
  // 当前索引与 manifest 以 ref 为权威值同步读写，state 只负责驱动渲染。
  const idxRef = useRef(0)
  const manifestRef = useRef<Manifest | null>(null)
  const dirty = useRef(false)
  const saveTimer = useRef<number | undefined>(undefined)

  // 初始加载：补全 review 字段
  useEffect(() => {
    fetchManifest()
      .then((m) => {
        m.keyframes.forEach((k) => { if (!k.review) k.review = emptyReview() })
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

  // 导出当前单张截图：任意状态都可导，后端直接从任务 keyframes/ 复制到导出目录
  const exportSingle = useCallback(() => {
    const file = manifestRef.current?.keyframes[idxRef.current]?.filename
    if (!TASK_ID || !file) return
    setExportingOne(true)
    exportSingleImage(TASK_ID, file)
      .then((r) => toast({ body: t(`已导出 ${r.file}`, `Exported ${r.file}`) }))
      .catch((e) => toast({ body: String(e.message ?? e), type: 'error' }))
      .finally(() => setExportingOne(false))
  }, [toast])

  // 在当前截图与下一张之间按需密集补抽（拆解时的稀疏采样漏掉的快速动画帧在这里补回来）
  const densify = useCallback(() => {
    const m = manifestRef.current
    const cur = m?.keyframes[idxRef.current]
    if (!m || !cur) return
    const next = m.keyframes[idxRef.current + 1]
    // 末尾一张没有"下一张"作右边界，往后取 15 秒，ffmpeg 到片尾自然停
    const to = next ? next.timestamp : cur.timestamp + 15
    setDensifying(true)
    densifyRange(cur.timestamp, to)
      .then((frames) => {
        setDensifiedKeys((prev) => new Set(prev).add(cur.filename))
        let added = 0
        mutate((mm) => {
          const seen = new Set([
            ...mm.keyframes.map((k) => k.filename),
            ...(mm.dropped_frames ?? []).map((d) => d.filename),
          ])
          const fresh = frames.filter((f) => !seen.has(f.filename))
          added = fresh.length
          mm.dropped_frames = [...(mm.dropped_frames ?? []), ...fresh]
            .sort((a, b) => a.timestamp - b.timestamp)
        })
        toast({
          body: added
            ? t(`补抽到 ${added} 帧候选`, `Added ${added} candidate frames`)
            : t('这一段已经没有更多可补的帧了', 'No more frames to add in this range'),
        })
      })
      .catch((e) => toast({ body: String(e.message ?? e), type: 'error' }))
      .finally(() => setDensifying(false))
  }, [mutate, toast])

  // 救回被丢弃的候选帧：后端复制进 keyframes/，成功后把它作为"保留"关键帧插入 manifest（按时间排序）
  const promote = useCallback((d: DroppedFrame) => {
    const curFile = manifestRef.current?.keyframes[idxRef.current]?.filename
    setPromoting(d.filename)
    promoteFrame(d.filename)
      .then(() => {
        mutate((m) => {
          if (m.keyframes.some((k) => k.filename === d.filename)) return
          m.keyframes.push({
            filename: d.filename, timestamp: d.timestamp, phash: d.phash,
            review: { status: 'kept' },
          })
          m.keyframes.sort((a, b) => a.timestamp - b.timestamp)
          m.dropped_frames = (m.dropped_frames ?? []).filter((x) => x.filename !== d.filename)
        })
        // 救回后保持停在原来这张（插入排序会改变下标）
        const ni = manifestRef.current?.keyframes.findIndex((k) => k.filename === curFile) ?? -1
        if (ni >= 0) goto(ni)
      })
      .catch((e) => window.alert(String(e.message ?? e)))
      .finally(() => setPromoting(null))
  }, [mutate, goto])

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
        case '?': setHelpOpen(true); break
        default: return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [load.phase, goto, setStatus])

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
  // 当前关键帧与下一张之间被丢弃的候选帧（首张额外纳入它之前被丢的帧）
  const candidates = useMemo<DroppedFrame[]>(() => {
    const dropped = manifest?.dropped_frames
    const cur = manifest?.keyframes[idx]
    if (!dropped?.length || !cur) return []
    const next = manifest!.keyframes[idx + 1]
    const lower = idx === 0 ? -Infinity : cur.timestamp
    const upper = next ? next.timestamp : Infinity
    return dropped.filter((d) => d.timestamp >= lower && d.timestamp < upper)
  }, [manifest, idx])
  // 这一段已经补抽过：本次点过，或区间里已有 dense 帧（刷新后仍然准）
  const densified = useMemo(
    () => candidates.some((d) => d.reason === 'dense')
      || (current != null && densifiedKeys.has(current.filename)),
    [candidates, current, densifiedKeys],
  )

  if (load.phase === 'loading') {
    return <FullState icon="⏳" title={t('正在加载 manifest…', 'Loading manifest…')} />
  }
  if (load.phase === 'missing') {
    return (
      <FullState icon="🎬" title={t('还没有可复核的数据', 'Nothing to review yet')}>
        <p>{t('没有找到 manifest.json。请先在任务台上传录屏、完成拆解，再回来复核。',
          'No manifest.json found. Upload a recording on the board and let extraction finish, then come back.')}</p>
      </FullState>
    )
  }
  if (load.phase === 'error') {
    return <FullState icon="⚠️" title={t('加载失败', 'Failed to load')}><p>{load.message}</p></FullState>
  }
  if (!manifest || total === 0) {
    return (
      <FullState icon="🗂" title={t('manifest 里没有截图', 'No screenshots in manifest')}>
        <p>{t('keyframes 为空。检查录屏内容，或调低场景阈值后重新拆解该任务。',
          'keyframes is empty. Check the recording, or lower the scene threshold and re-extract the task.')}</p>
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
        keptCount={keptCount}
        allDone={processed === total}
        onExport={() => setExportOpen(true)}
        onRetry={doSave}
        onHelp={() => setHelpOpen(true)}
      />
      <Stage keyframe={current!} />
      <Filmstrip keyframes={manifest.keyframes} currentIdx={idx} onSelect={goto} />
      <Panel
        keyframe={current!}
        allDone={processed === total}
        consoleUrl={CONSOLE_URL}
        keptCount={keptCount}
        total={total}
        candidates={candidates}
        promoting={promoting}
        exportingOne={exportingOne}
        densifying={densifying}
        densified={densified}
        rangeTo={manifest.keyframes[idx + 1]?.timestamp ?? null}
        onStatus={setStatus}
        onPromote={promote}
        onExportSingle={TASK_ID ? exportSingle : undefined}
        onDensify={TASK_ID ? densify : undefined}
      />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
      {exportOpen && TASK_ID && (
        <ExportDialog taskId={TASK_ID} taskName={manifest.source_video} t={t}
          onClose={() => setExportOpen(false)} />
      )}
    </div>
  )
}
