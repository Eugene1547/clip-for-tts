import type { SaveState } from '../App'
import { t } from '../i18n'

interface Props {
  video: string
  processed: number
  total: number
  saveState: SaveState
  consoleUrl: string | null
  allDone: boolean
  keptCount: number
  exporting: boolean
  onExport: () => void
  onRetry: () => void
  onHelp: () => void
}

export default function TopBar({ video, processed, total, saveState, consoleUrl, allDone, keptCount, exporting, onExport, onRetry, onHelp }: Props) {
  return (
    <header className="topbar">
      {consoleUrl && <a className="topbar__back" href={consoleUrl}>{t('← 任务台', '← Board')}</a>}
      <h1 className="topbar__title" title={video}>{video}</h1>
      <div className="topbar__progress">
        <span>{t(`${processed} / ${total} 已处理`, `${processed} / ${total} reviewed`)}</span>
        <div className="progressbar" role="progressbar" aria-valuenow={processed} aria-valuemax={total}>
          <div className="progressbar__fill" style={{ width: `${total ? (processed / total) * 100 : 0}%` }} />
        </div>
      </div>
      {saveState === 'error' ? (
        <span className="savestate savestate--error" role="alert">
          {t('保存失败', 'Save failed')}
          <button className="savestate__retry" onClick={onRetry}>{t('重试', 'Retry')}</button>
        </span>
      ) : (
        <span className={`savestate savestate--${saveState}`} aria-live="polite">
          {saveState === 'saving' ? t('保存中…', 'Saving…') : t('已保存', 'Saved')}
        </span>
      )}
      {consoleUrl && total > 0 && (
        // 三态：没保留一张置灰；保留至少一张描边；全部处理完实色
        <button
          className={`topbar__export${allDone && keptCount > 0 ? ' topbar__export--solid' : ''}`}
          disabled={keptCount === 0 || exporting}
          onClick={onExport}
        >
          {exporting ? t('导出中…', 'Exporting…') : t('导出已选', 'Export selected')}
        </button>
      )}
      <button className="topbar__help" onClick={onHelp} aria-label={t('键盘快捷键', 'Keyboard shortcuts')}
        title={t('键盘快捷键（?）', 'Keyboard shortcuts (?)')}>?</button>
    </header>
  )
}
