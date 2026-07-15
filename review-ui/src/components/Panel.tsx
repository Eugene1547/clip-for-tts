import { useState, type RefObject } from 'react'
import type { Keyframe, ReviewStatus } from '../types'
import { formatTime } from '../api'
import { CheckIcon, XIcon } from '../icons'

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
  const source = keyframe.filename.includes('_scene') ? '场景检测'
    : keyframe.filename.includes('_interval') ? '间隔抽帧' : '—'

  const submitLabel = () => {
    onAddLabel(draft)
    setDraft('')
    newLabelRef.current?.blur()
  }

  return (
    <aside className="panel">
      {allDone && (
        <div className="donebanner" role="status">
          ✓ 全部复核完成 — 保留 {keptCount} 张，剔除 {total - keptCount} 张
          {consoleUrl && <a className="donebanner__link" href={consoleUrl}>返回任务台 →</a>}
        </div>
      )}

      <section className="panel__section">
        <h2 className="panel__heading">当前截图</h2>
        <dl className="meta">
          <dt>时间点</dt><dd>{formatTime(keyframe.timestamp)}</dd>
          <dt>来源</dt><dd>{source}</dd>
          <dt>pHash</dt><dd>{keyframe.phash}</dd>
        </dl>
      </section>

      <section className="panel__section">
        <h2 className="panel__heading">复核决策</h2>
        <div className="decisions">
          <button
            className={`decision decision--keep${review?.status === 'kept' ? ' decision--on' : ''}`}
            onClick={() => onStatus('kept', true)}
            aria-pressed={review?.status === 'kept'}
          >
            <CheckIcon /> 保留 <kbd>⏎</kbd>
          </button>
          <button
            className={`decision decision--reject${review?.status === 'rejected' ? ' decision--on' : ''}`}
            onClick={() => onStatus('rejected', true)}
            aria-pressed={review?.status === 'rejected'}
          >
            <XIcon /> 剔除 <kbd>X</kbd>
          </button>
          {review?.status != null && (
            <button className="decision__reset" onClick={() => onStatus(null, false)}>
              重置为未处理（U）
            </button>
          )}
        </div>
      </section>

      <section className="panel__section">
        <h2 className="panel__heading">页面标签</h2>
        <div className="chips" role="group" aria-label="页面类型标签">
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
            placeholder="新建标签，回车添加（N）"
            aria-label="新建标签"
            maxLength={20}
            onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLElement).blur() }}
          />
          <button type="submit" disabled={!draft.trim()}>添加</button>
        </form>
      </section>

      <footer className="panel__foot" aria-hidden>
        <span><kbd>⏎</kbd> 保留</span>
        <span><kbd>X</kbd> 剔除</span>
        <span><kbd>←</kbd><kbd>→</kbd> 切换</span>
        <span><kbd>1</kbd>–<kbd>9</kbd> 打标</span>
        <span><kbd>?</kbd> 全部快捷键</span>
      </footer>
    </aside>
  )
}
