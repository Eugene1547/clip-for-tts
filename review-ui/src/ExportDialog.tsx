// 导出弹层（任务台与复核页共用）：读取该任务复核保留的截图 -> 缩略图勾选 -> 导出 ->
// 成功后给「在 Finder 中打开」。自包含（内联 fetch），只依赖 Astryx + 一个 t() 翻译函数。

import { useEffect, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Banner } from '@astryxdesign/core/Banner'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Text } from '@astryxdesign/core/Text'
import { HStack, VStack } from '@astryxdesign/core/Layout'
import { useToast } from '@astryxdesign/core/Toast'
import './ExportDialog.css'

type T = (zh: string, en: string) => string

interface ManifestKeyframe {
  filename: string
  review?: { status: 'kept' | 'rejected' | null; labels: string[] }
}
interface ExportItem { filename: string; labels: string; selected: boolean }

async function postJson(url: string, body: unknown, fallback: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { detail?: string }).detail || fallback)
  return data
}

export default function ExportDialog({ taskId, taskName, t, onClose }: {
  taskId: string
  taskName: string
  t: T
  onClose: () => void
}) {
  const [items, setItems] = useState<ExportItem[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [doneDir, setDoneDir] = useState('')
  const toast = useToast()

  useEffect(() => {
    fetch(`/review/${taskId}/api/manifest`)
      .then((r) => r.json())
      .then((m: { keyframes?: ManifestKeyframe[] }) => setItems((m.keyframes ?? [])
        .filter((k) => k.review?.status === 'kept')
        .map((k) => ({
          filename: k.filename,
          labels: (k.review?.labels ?? []).join('、'),
          selected: true,
        }))))
      .catch(() => setError(t('读取复核结果失败，请稍后重试。', 'Failed to load review results, try again.')))
  }, [taskId, t])

  const selectedCount = items?.filter((i) => i.selected).length ?? 0
  const allSelected = !!items && items.length > 0 && selectedCount === items.length

  const doExport = async () => {
    if (!items) return
    setBusy(true)
    setError('')
    setDoneDir('')
    try {
      const data = await postJson(`/tasks/${taskId}/export`,
        { filenames: items.filter((i) => i.selected).map((i) => i.filename) },
        t('导出失败', 'Export failed'))
      setDoneDir(String(data.export_dir))
      toast({ body: t(`已导出 ${data.count} 张图片`, `Exported ${data.count} image(s)`) })
    } catch (err) {
      setError(String((err as Error).message || err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog isOpen onOpenChange={(open) => { if (!open) onClose() }} width={640}>
      <VStack gap={4}>
        <DialogHeader
          title={t('导出图片', 'Export images')}
          subtitle={t(`将导出「${taskName}」中复核保留的图片，并按当前顺序命名。`,
            `Kept screenshots of "${taskName}" will be exported, numbered in order.`)}
          onOpenChange={(open) => { if (!open) onClose() }}
        />
        {items === null ? (
          <Text color="secondary">{t('正在读取复核结果…', 'Loading review results…')}</Text>
        ) : items.length === 0 ? (
          <Text color="secondary">{t('没有复核保留的图片可导出。', 'No kept screenshots to export.')}</Text>
        ) : (
          <>
            <HStack gap={3} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <CheckboxInput
                label={t('全选', 'Select all')}
                value={allSelected ? true : selectedCount > 0 ? 'indeterminate' : false}
                onChange={(checked) =>
                  setItems((cur) => cur!.map((i) => ({ ...i, selected: checked })))}
              />
              <Text size="sm" color="secondary">
                {t(`${selectedCount} / ${items.length} 张已选择`, `${selectedCount} / ${items.length} selected`)}
              </Text>
            </HStack>
            <div className="exportgrid">
              {items.map((item, i) => (
                <div
                  key={item.filename}
                  className={`exportitem${item.selected ? '' : ' exportitem--off'}`}
                  onClick={() => setItems((cur) =>
                    cur!.map((x, j) => (j === i ? { ...x, selected: !x.selected } : x)))}
                  title={item.labels || t('未打标签', 'Unlabeled')}
                >
                  <img src={`/review/${taskId}/keyframes/${encodeURIComponent(item.filename)}`}
                    alt="" loading="lazy" />
                  <span className="exportitem__check">
                    <CheckboxInput label={item.filename} isLabelHidden value={item.selected}
                      onChange={(checked) => setItems((cur) =>
                        cur!.map((x, j) => (j === i ? { ...x, selected: checked } : x)))} />
                  </span>
                  <span className="exportitem__idx">{String(i + 1).padStart(3, '0')}</span>
                </div>
              ))}
            </div>
          </>
        )}
        {error && <Banner status="error" title={error} />}
        {doneDir && (
          <Banner
            status="success"
            title={t('导出完成', 'Export complete')}
            description={doneDir}
            endContent={<Button label={t('在 Finder 中打开', 'Show in Finder')} size="sm"
              onClick={() => postJson('/exports/open', { path: doneDir }, '').catch(() => {})} />}
          />
        )}
        <HStack gap={2} style={{ justifyContent: 'flex-end' }}>
          <Button label={t('取消', 'Cancel')} onClick={onClose} />
          <Button label={busy ? t('导出中…', 'Exporting…') : t('导出', 'Export')} variant="primary"
            onClick={doExport} isLoading={busy} isDisabled={busy || selectedCount === 0} />
        </HStack>
      </VStack>
    </Dialog>
  )
}
