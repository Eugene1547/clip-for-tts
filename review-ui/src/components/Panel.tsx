import { Icon } from '@astryxdesign/core/Icon'
import type { DroppedFrame, Keyframe, ReviewStatus } from '../types'
import { formatTime } from '../api'
import { CheckIcon, XIcon } from '../icons'
import { t } from '../i18n'
import Candidates from './Candidates'

interface Props {
  keyframe: Keyframe
  allDone: boolean
  consoleUrl: string | null
  keptCount: number
  total: number
  candidates: DroppedFrame[]
  promoting: string | null
  exportingOne: boolean
  densifying: boolean
  densified: boolean
  rangeTo: number | null
  onStatus: (s: ReviewStatus | null, advance: boolean) => void
  onPromote: (d: DroppedFrame) => void
  onExportSingle?: () => void
  onDensify?: () => void
}

export default function Panel({
  keyframe, allDone, consoleUrl, keptCount, total,
  candidates, promoting, exportingOne, densifying, densified, rangeTo,
  onStatus, onPromote, onExportSingle, onDensify,
}: Props) {
  const review = keyframe.review
  const source = keyframe.filename.includes('_scene') ? t('场景检测', 'Scene change')
    : keyframe.filename.includes('_interval') ? t('间隔抽帧', 'Interval') : '—'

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
        <div className="panel__headrow">
          <h2 className="panel__heading">{t('当前截图', 'Current screenshot')}</h2>
          {onExportSingle && (
            <button className="panel__export1" onClick={onExportSingle} disabled={exportingOne}>
              <Icon icon="arrowDown" size="xsm" color="inherit" />
              {exportingOne ? t('导出中…', 'Exporting…') : t('导出本张', 'Export this')}
            </button>
          )}
        </div>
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

      <Candidates
        items={candidates}
        promoting={promoting}
        densifying={densifying}
        densified={densified}
        rangeFrom={keyframe.timestamp}
        rangeTo={rangeTo}
        onPromote={onPromote}
        onDensify={onDensify}
      />

      <footer className="panel__foot" aria-hidden>
        <span><kbd>⏎</kbd> {t('保留', 'Keep')}</span>
        <span><kbd>X</kbd> {t('剔除', 'Reject')}</span>
        <span><kbd>←</kbd><kbd>→</kbd> {t('切换', 'Navigate')}</span>
        <span><kbd>?</kbd> {t('全部快捷键', 'All shortcuts')}</span>
      </footer>
    </aside>
  )
}
