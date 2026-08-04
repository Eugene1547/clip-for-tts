import { useEffect, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { Lightbox } from '@astryxdesign/core/Lightbox'
import type { DroppedFrame } from '../types'
import { formatTime } from '../api'
import { t } from '../i18n'

const INFO_TEXT = t(
  '拆解时是「场景检测 + 每 2 秒兜底」的稀疏采样，几百毫秒的动画会整段漏掉。点「在这段再抽」把当前截图到下一张之间按每 0.2 秒抽密，找回漏掉的帧。',
  'Extraction samples sparsely (scene detection + every 2s), so sub-second animations are missed entirely. Re-scan samples this range every 0.2s to recover them.',
)

const frameSrc = (filename: string) => `frames/${encodeURIComponent(filename)}`

interface Props {
  items: DroppedFrame[]
  promoting: string | null
  densifying: boolean
  densified: boolean
  rangeFrom: number
  rangeTo: number | null
  onPromote: (d: DroppedFrame) => void
  onDensify?: () => void
}

export default function Candidates({
  items, promoting, densifying, densified, rangeFrom, rangeTo, onPromote, onDensify,
}: Props) {
  const [open, setOpen] = useState(false)
  // 放大查看（黑灯页）：记住看的是第几张，可在候选之间左右切换
  const [viewIdx, setViewIdx] = useState<number | null>(null)

  // 补抽完成后直接把结果摊开，省得用户再点一次
  useEffect(() => { if (densified) setOpen(true) }, [densified])

  const showDensify = !!onDensify && !densified
  const showCandidates = items.length > 0
  if (!showDensify && !showCandidates) return null

  // 不再按丢弃原因分组展示，统一按时间排序，读起来就是这一段的时间线
  const sorted = [...items].sort((a, b) => a.timestamp - b.timestamp)
  const viewing = viewIdx != null ? sorted[viewIdx] : undefined

  const rangeText = rangeTo != null
    ? `${formatTime(rangeFrom)} – ${formatTime(rangeTo)}`
    : t(`${formatTime(rangeFrom)} 起`, `from ${formatTime(rangeFrom)}`)

  const keepLabel = (d: DroppedFrame) =>
    promoting === d.filename ? t('保留中…', 'Keeping…') : t('保留', 'Keep')

  return (
    <section className="panel__section candidates">
      {showDensify && (
        <div className="densify">
          <Button
            label={densifying ? t('补抽中…', 'Re-scanning…') : t('在这段再抽', 'Re-scan this range')}
            variant="secondary"
            size="sm"
            isLoading={densifying}
            onClick={onDensify}
          />
          <span className="densify__range">{rangeText}</span>
          <Button
            isIconOnly
            icon={<Icon icon="info" size="sm" color="inherit" />}
            label={t('这是什么', 'What is this')}
            variant="ghost"
            size="sm"
            tooltip={INFO_TEXT}
          />
        </div>
      )}

      {showCandidates && (
        <>
          <button
            className="candidates__toggle"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <span className="candidates__title">
              {t('更多候选帧', 'More candidates')}
              <span className="candidates__count">{items.length}</span>
            </span>
            <Icon icon={open ? 'chevronDown' : 'chevronRight'} size="sm" color="secondary" />
          </button>

          {open && (
            <div className="candidates__grid">
              {sorted.map((d, i) => (
                <figure key={d.filename} className="candidate">
                  <button
                    className="candidate__open"
                    onClick={() => setViewIdx(i)}
                    aria-label={t(`放大查看 ${formatTime(d.timestamp)} 的候选帧`,
                      `Enlarge candidate at ${formatTime(d.timestamp)}`)}
                  >
                    <img
                      className="candidate__img"
                      src={frameSrc(d.filename)}
                      alt=""
                      loading="lazy"
                    />
                  </button>
                  <figcaption className="candidate__time">{formatTime(d.timestamp)}</figcaption>
                  <button
                    className="candidate__keep"
                    onClick={() => onPromote(d)}
                    disabled={promoting === d.filename}
                  >
                    {keepLabel(d)}
                  </button>
                </figure>
              ))}
            </div>
          )}
        </>
      )}

      {viewing && (
        <Lightbox
          isOpen
          onOpenChange={(o) => { if (!o) setViewIdx(null) }}
          index={viewIdx ?? 0}
          onIndexChange={setViewIdx}
          hasZoom
          media={sorted.map((d) => ({
            src: frameSrc(d.filename),
            alt: t(`${d.timestamp.toFixed(2)} 秒处的候选帧`, `Candidate frame at ${d.timestamp.toFixed(2)}s`),
            caption: (
              <span className="lightcap">
                <span className="lightcap__time">{formatTime(d.timestamp)}</span>
                <Button
                  label={keepLabel(d)}
                  variant="primary"
                  size="sm"
                  isDisabled={promoting === d.filename}
                  // 救回后这张会从候选里移除，留在黑灯页会错位，直接关掉
                  onClick={() => { onPromote(d); setViewIdx(null) }}
                />
              </span>
            ),
          }))}
        />
      )}
    </section>
  )
}
