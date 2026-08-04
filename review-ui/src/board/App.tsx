// 拆解任务台（Astryx 版）：选择录屏 -> 弹层建任务 -> 列表轮询 -> 进入复核 / 导出。
// 视觉来自 Astryx 组件与 clip 主题；业务逻辑与原生版一一对应。

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Badge, type BadgeVariant } from '@astryxdesign/core/Badge'
import { Card } from '@astryxdesign/core/Card'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { AlertDialog } from '@astryxdesign/core/AlertDialog'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { FileInput } from '@astryxdesign/core/FileInput'
import { Spinner } from '@astryxdesign/core/Spinner'
import { Selector } from '@astryxdesign/core/Selector'
import { TextInput } from '@astryxdesign/core/TextInput'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { Banner } from '@astryxdesign/core/Banner'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { ToastViewport, useToast } from '@astryxdesign/core/Toast'
import { AppTheme, useThemeMode } from '../theme'
import { LangProvider, useLang, type T } from './i18n'
import { api, type Task, type TaskStatus } from './api'
import ExportDialog from '../ExportDialog'

const VIDEO_RE = /\.(mp4|mov|gif)$/i

// 首页右下角展示的版本号，与 package.json 保持一致
const APP_VERSION = '0.2.0'

// Astryx 没有内置日/月图标，这里用与其线性风格一致的 20px 线图标
const iconSvg = {
  width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none',
  stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
}
const MoonIcon = () => (
  <svg {...iconSvg}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
)
const SunIcon = () => (
  <svg {...iconSvg}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
)

const STATUS_META: Record<TaskStatus, { variant: BadgeVariant; zh: string; en: string }> = {
  processing: { variant: 'info', zh: '拆解中', en: 'Extracting' },
  pending_review: { variant: 'warning', zh: '待复核', en: 'To review' },
  reviewed: { variant: 'success', zh: '复核完成', en: 'Reviewed' },
  failed: { variant: 'error', zh: '失败', en: 'Failed' },
}

function defaultName(file: File): string {
  const stem = file.name.replace(/\.[^.]+$/, '')
  const d = new Date()
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  return `${stem}-${date}`
}

/* ---------- 任务卡 ---------- */

function TaskCard({ task, t, onRetry, onDelete, onExport }: {
  task: Task
  t: T
  onRetry: (id: string) => void
  onDelete: (task: Task) => void
  onExport: (task: Task) => void
}) {
  const meta = STATUS_META[task.status]
  const time = (task.created_at || '').replace('T', ' ').slice(0, 16)
  const metaText = time + (task.frame_total != null
    ? ` · ${t(`抽帧 ${task.frame_total} → 保留 ${task.frame_kept}`,
              `${task.frame_total} frames → ${task.frame_kept} kept`)}`
    : '')

  const actions =
    task.status === 'pending_review' ? (
      <Button label={t('进入复核', 'Start review')} variant="primary" href={`/review/${task.id}/`} />
    ) : task.status === 'reviewed' ? (
      <>
        <Button label={t('查看复核', 'View review')} href={`/review/${task.id}/`} />
        <Button label={t('导出图片', 'Export images')} variant="primary" onClick={() => onExport(task)} />
      </>
    ) : task.status === 'failed' ? (
      <Button label={t('重试', 'Retry')} onClick={() => onRetry(task.id)} />
    ) : null

  return (
    <Card style={{ padding: '18px 22px' }}>
      <VStack gap={3}>
        <HStack gap={3} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <HStack gap={3} style={{ alignItems: 'center', minWidth: 0 }}>
            <Heading level={2} wordBreak="break-word">{task.name}</Heading>
            {task.status === 'processing' ? (
              <Badge variant="info" icon={<Spinner size="sm" shade="onMedia" />}
                label={t(`拆解中 ${task.progress ?? 0}%`, `Extracting ${task.progress ?? 0}%`)} />
            ) : (
              <Badge variant={meta.variant} label={t(meta.zh, meta.en)} />
            )}
          </HStack>
          <MoreMenu
            label={t('更多操作', 'More actions')}
            variant="ghost"
            items={[{ label: t('删除任务', 'Delete task'), onClick: () => onDelete(task) }]}
          />
        </HStack>

        {task.status === 'failed' && task.error && (
          <Text size="sm" color="secondary" wordBreak="break-word">{task.error}</Text>
        )}

        <HStack gap={3} style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Text size="sm" color="secondary">{metaText}</Text>
          {actions && <HStack gap={2} style={{ flexShrink: 0 }}>{actions}</HStack>}
        </HStack>
      </VStack>
    </Card>
  )
}

/* ---------- 上传弹层 ---------- */

interface PendingFile { file: File; name: string }

function UploadDialog({ files, onClose, onDone, t }: {
  files: File[]
  onClose: () => void
  onDone: () => void
  t: T
}) {
  const [pending, setPending] = useState<PendingFile[]>(
    () => files.map((f) => ({ file: f, name: defaultName(f) })))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const totalMb = (pending.reduce((s, p) => s + p.file.size, 0) / 1024 / 1024).toFixed(1)

  const submit = async () => {
    setBusy(true)
    setError('')
    // 逐个建任务；失败时保留剩余文件在弹层里，已成功的任务已进列表
    let rest = [...pending]
    while (rest.length) {
      const p = rest[0]
      try {
        await api.createTask(p.file, p.name.trim())
      } catch (err) {
        setError(t(
          `「${p.file.name}」${String((err as Error).message || err)}；其余文件未处理，可修改后重试`,
          `"${p.file.name}" ${String((err as Error).message || err)}; remaining files untouched, fix and retry`))
        setPending(rest)
        setBusy(false)
        onDone()
        return
      }
      rest = rest.slice(1)
      onDone()
    }
    setBusy(false)
    onClose()
  }

  return (
    <Dialog isOpen onOpenChange={(open) => { if (!open && !busy) onClose() }} width={520}>
      <VStack gap={4}>
        <DialogHeader
          title={t('新建拆解任务', 'New extraction task')}
          subtitle={pending.length === 1
            ? `${pending[0].file.name}（${totalMb} MB）`
            : t(`共 ${pending.length} 个文件（合计 ${totalMb} MB）`,
                `${pending.length} files (${totalMb} MB total)`)}
          onOpenChange={(open) => { if (!open && !busy) onClose() }}
        />
        <VStack gap={3} style={{ maxHeight: 300, overflowY: 'auto' }}>
          {pending.map((p, i) => (
            <TextInput
              key={p.file.name + i}
              label={`${t('项目名', 'Project name')}${pending.length > 1 ? ` ${i + 1}` : ''}`}
              description={`${p.file.name}（${(p.file.size / 1024 / 1024).toFixed(1)} MB）`}
              value={p.name}
              onChange={(v) => setPending((cur) => cur.map((x, j) => (j === i ? { ...x, name: v } : x)))}
              isRequired
            />
          ))}
        </VStack>
        {error && <Banner status="error" title={error} />}
        <HStack gap={2} style={{ justifyContent: 'flex-end' }}>
          <Button label={t('取消', 'Cancel')} onClick={onClose} isDisabled={busy} />
          <Button
            label={busy
              ? t(`建立任务中（还剩 ${pending.length} 个）…`, `Creating tasks (${pending.length} left)…`)
              : t('开始拆解', 'Start extraction')}
            variant="primary"
            onClick={submit}
            isLoading={busy}
            isDisabled={busy || pending.some((p) => !p.name.trim())}
          />
        </HStack>
      </VStack>
    </Dialog>
  )
}

/* ---------- 主页面 ---------- */

function Board({ resolved, toggle }: { resolved: 'light' | 'dark'; toggle: () => void }) {
  const { lang, t, setLang } = useLang()
  const toast = useToast()

  const [tasks, setTasks] = useState<Task[]>([])
  const [stageFilter, setStageFilter] = useState('')
  const [query, setQuery] = useState('')
  const [uploadFiles, setUploadFiles] = useState<File[] | null>(null)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [exporting, setExporting] = useState<Task | null>(null)
  const uploadOpen = useRef(false)
  uploadOpen.current = uploadFiles !== null

  const refresh = useCallback(async () => {
    try {
      setTasks(await api.listTasks())
    } catch {
      /* 服务暂不可达时跳过本次，下个周期再试 */
    }
  }, [])

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 3000)
    return () => clearInterval(timer)
  }, [refresh])

  // 多文件入口统一收口：过滤非视频文件并明确告知，绝不静默丢弃
  const pickFiles = useCallback((incoming: File[]) => {
    const valid = incoming.filter((f) => VIDEO_RE.test(f.name))
    const skipped = incoming.length - valid.length
    if (skipped > 0) {
      toast({
        body: t(`已忽略 ${skipped} 个不支持的文件（只支持 mp4 / mov / gif）`,
          `Ignored ${skipped} unsupported file(s) (mp4/mov/gif only)`),
        type: 'error',
      })
    }
    if (valid.length) setUploadFiles(valid)
  }, [t, toast])

  // 拖放脱靶保护：文件落在 dropzone 外时不触发窗口导航，而是当作正常投递
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length && !uploadOpen.current) pickFiles(files)
    }
    document.addEventListener('dragover', over)
    document.addEventListener('drop', drop)
    return () => {
      document.removeEventListener('dragover', over)
      document.removeEventListener('drop', drop)
    }
  }, [pickFiles])

  const doDelete = async () => {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await api.deleteTask(deleting.id, t('删除失败', 'Delete failed'))
      toast({ body: t('任务已删除', 'Task deleted') })
      setDeleting(null)
      refresh()
    } catch (err) {
      toast({ body: String((err as Error).message || err), type: 'error' })
      setDeleting(null)
    } finally {
      setDeleteBusy(false)
    }
  }

  const visible = tasks.filter((task) =>
    (!stageFilter || task.status === stageFilter) &&
    (!query || task.name.toLowerCase().includes(query.trim().toLowerCase())))

  const stageOptions = [
    { value: '', label: t('全部阶段', 'All stages') },
    { value: 'processing', label: t('拆解中', 'Extracting') },
    { value: 'pending_review', label: t('待复核', 'To review') },
    { value: 'reviewed', label: t('复核完成', 'Reviewed') },
    { value: 'failed', label: t('失败', 'Failed') },
  ]

  return (
    <div className="board-page">
      <VStack gap={5}>
        <HStack gap={4} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <VStack gap={1}>
            <Heading level={1} className="brand-title">
              <span className="brand-c">C</span>L<span className="brand-i">I</span>P FOR TTS
            </Heading>
            <Text color="secondary">
              By @Qun Liu ｜ {t('上传 App 操作录屏，自动拆解页面截图，人工复核',
                'Upload an app screen recording, auto-split it into page screenshots, then review')}
            </Text>
          </VStack>
          <HStack gap={2} style={{ flexShrink: 0 }}>
            <Button
              icon={resolved === 'dark' ? <SunIcon /> : <MoonIcon />}
              isIconOnly
              label={resolved === 'dark'
                ? t('切换为浅色模式', 'Switch to light mode')
                : t('切换为深色模式', 'Switch to dark mode')}
              variant="ghost"
              onClick={toggle}
            />
            <Button
              label={lang === 'zh' ? '中' : 'EN'}
              variant="ghost"
              onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
              tooltip={t('切换为英文', 'Switch to Chinese')}
            />
          </HStack>
        </HStack>

        <FileInput
          label={t('上传录屏', 'Upload recording')}
          isLabelHidden
          mode="dropzone"
          isMultiple
          accept=".mp4,.mov,.gif,video/mp4,video/quicktime,image/gif"
          value={null}
          placeholder={t('拖拽录屏到这里，或点击选择文件（支持 mp4 / mov / gif）',
            'Drop a recording here, or click to choose (mp4 / mov / gif)')}
          onChange={(files) => {
            if (!files) return
            pickFiles(Array.isArray(files) ? files : [files])
          }}
        />

        <HStack gap={3}>
          <Selector label={t('按阶段筛选', 'Filter by stage')} isLabelHidden
            options={stageOptions} value={stageFilter} onChange={(v) => setStageFilter(v)}
            width={160} />
          <TextInput label={t('按项目名搜索', 'Search by project name')} isLabelHidden
            placeholder={t('搜索项目名…', 'Search projects…')}
            value={query} onChange={setQuery} hasClear width="100%" />
        </HStack>

        {tasks.length === 0 ? (
          <EmptyState
            title={t('还没有任务', 'No tasks yet')}
            description={t('把一段录屏拖进上面的虚线框，开始第一次拆解。',
              'Drop a recording into the box above to start.')}
          />
        ) : visible.length === 0 ? (
          <EmptyState title={t('没有符合筛选条件的任务', 'No tasks match the filters')} isCompact />
        ) : (
          <VStack gap={3}>
            {visible.map((task) => (
              <TaskCard key={task.id} task={task} t={t}
                onRetry={(id) => { api.retryTask(id).then(refresh) }}
                onDelete={setDeleting}
                onExport={setExporting} />
            ))}
          </VStack>
        )}
      </VStack>

      {uploadFiles && (
        <UploadDialog files={uploadFiles} t={t}
          onClose={() => setUploadFiles(null)} onDone={refresh} />
      )}
      {deleting && (
        <AlertDialog
          isOpen
          onOpenChange={(open) => { if (!open) setDeleting(null) }}
          title={t(`删除任务「${deleting.name}」？`, `Delete task "${deleting.name}"?`)}
          description={t('将删除该任务的视频、截图、manifest 和任务记录。此操作不可撤销。',
            'This removes its video, screenshots, manifest and record. This cannot be undone.')}
          cancelLabel={t('取消', 'Cancel')}
          actionLabel={t('删除', 'Delete')}
          actionVariant="destructive"
          isActionLoading={deleteBusy}
          onAction={doDelete}
        />
      )}
      {exporting && (
        <ExportDialog taskId={exporting.id} taskName={exporting.name} t={t}
          onClose={() => setExporting(null)} />
      )}

      <span className="board-version">v{APP_VERSION}</span>
    </div>
  )
}

export default function BoardApp() {
  return (
    <LangProvider>
      <ThemedBoard />
    </LangProvider>
  )
}

function ThemedBoard() {
  const { mode, resolved, toggle } = useThemeMode()
  return (
    <AppTheme mode={mode}>
      <ToastViewport>
        <Board resolved={resolved} toggle={toggle} />
      </ToastViewport>
    </AppTheme>
  )
}
