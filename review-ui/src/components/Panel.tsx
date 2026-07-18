import { useState, type RefObject } from 'react'
import type { Keyframe, ReviewStatus } from '../types'
import { formatTime } from '../api'
import { CheckIcon, XIcon } from '../icons'
import { t } from '../i18n'

interface Props {
  keyframe: Keyframe
  labelSet: string[]
  allDone: boolean
  consoleUrl: string | null
  keptCount: number
  total: number
  onStatus: (s: ReviewStatus | null, advance: boolean) => void
  onToggleLabel: (label: string) => void
  onAddLabel: (label: string) => void
  newLabelRef: RefObject<HTMLInputElement | null>
}

export default function Panel({
  keyframe, labelSet, allDone, consoleUrl, keptCount, total,
  onStatus, onToggleLabel, onAddLabel, newLabelRef,
}: Props) {
  const [draft, setDraft] = useState('')
  const review = keyframe.review
  const source = keyframe.filename.includes('_scene') ? t('场景检测', 'Scene change')
    : keyframe.filename.includes('_interval') ? t('间隔抽帧', 'Interval') : '—'

  const submitLabel = () => {
    onAddLabel(draft)
    setDraft('')
    newLabelRef.current?.blur()
  }

  return (
    <aside className="panel">
      {allDone && (
        <div className="donebanner" role="status">
          {t(`✓ 全部复核完成 — 保留 ${keptCount} 张，剔除 ${total - keptCount} 张`,
             `✓ Review complete — ${keptCount} kept, ${total - keptCount} rejected`)}
          {consoleUrl && <a className="donebanner__link" href={consoleUrl}>{t('返回任务台 →', 'Back to board →')}</a>}
        </div>
      )}

      <section className="panel__section">
        <h2 className="panel__heading">{t('当前截图', 'Current screenshot')}</h2>
        <dl className="meta">
          <dt>{t('时间点', 'Timestamp')}</dt><dd>{formatTime(keyframe.timestamp)}</dd>
          <dt>{t('来源', 'Source')}</dt><dd>{source}</dd>
          <dt>pHash</dt><dd>{keyframe.phash}</dd>
        </dl>
      </section>

      <section className="panel__section">
        <h2 className="panel__heading">{t('复核决策', 'Decision')}</h2>
        <div className="decisions">
          <button
            className={`decision decision--keep${review?.status === 'kept' ? ' decision--on' : ''}`}
            onClick={() => onStatus('kept', true)}
            aria-pressed={review?.status === 'kept'}
          >
            <CheckIcon /> {t('保留', 'Keep')} <kbd>⏎</kbd>
          </button>
          <button
            className={`decision decision--reject${review?.status === 'rejected' ? ' decision--on' : ''}`}
            onClick={() => onStatus('rejected', true)}
            aria-pressed={review?.status === 'rejected'}
          >
            <XIcon /> {t('剔除', 'Reject')} <kbd>X</kbd>
          </button>
          {review?.status != null && (
            <button className="decision__reset" onClick={() => onStatus(null, false)}>
              {t('重置为未处理（U）', 'Reset to unprocessed (U)')}
            </button>
          )}
        </div>
      </section>

      <section className="panel__section">
        <h2 className="panel__heading">{t('页面标签', 'Page labels')}</h2>
        <div className="chips" role="group" aria-label={t('页面类型标签', 'Page type labels')}>
          {labelSet.map((label, i) => {
            const on = review?.labels.includes(label) ?? false
            return (
              <button
                key={label}
                className={`chip${on ? ' chip--on' : ''}`}
                onClick={() => onToggleLabel(label)}
                aria-pressed={on}
              >
                {i < 9 && <span className="chip__num" aria-hidden>{i + 1}</span>}
                {label}
              </button>
            )
          })}
        </div>
        <form className="newlabel" onSubmit={(e) => { e.preventDefault(); submitLabel() }}>
          <input
            ref={newLabelRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('新建标签，回车添加（N）', 'New label, Enter to add (N)')}
            aria-label={t('新建标签', 'New label')}
            maxLength={20}
            onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLElement).blur() }}
          />
          <button type="submit" disabled={!draft.trim()}>{t('添加', 'Add')}</button>
        </form>
      </section>

      <footer className="panel__foot" aria-hidden>
        <span><kbd>⏎</kbd> {t('保留', 'Keep')}</span>
        <span><kbd>X</kbd> {t('剔除', 'Reject')}</span>
        <span><kbd>←</kbd><kbd>→</kbd> {t('切换', 'Navigate')}</span>
        <span><kbd>1</kbd>–<kbd>9</kbd> {t('打标', 'Label')}</span>
        <span><kbd>?</kbd> {t('全部快捷键', 'All shortcuts')}</span>
      </footer>
    </aside>
  )
}
