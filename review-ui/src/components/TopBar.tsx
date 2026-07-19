import { Button } from '@astryxdesign/core/Button'
import type { SaveState } from '../App'
import { t } from '../i18n'

interface Props {
  video: string
  processed: number
  total: number
  saveState: SaveState
  consoleUrl: string | null
  keptCount: number
  allDone: boolean
  onExport: () => void
  onRetry: () => void
  onHelp: () => void
}

export default function TopBar({ video, processed, total, saveState, consoleUrl, keptCount, allDone, onExport, onRetry, onHelp }: Props) {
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
        // 点击打开导出弹层；复核未完成时用浅色 secondary，全部复核完用深色 primary；没保留则禁用
        <Button
          label={t('导出已选', 'Export selected')}
          variant={allDone && keptCount > 0 ? 'primary' : 'secondary'}
          size="sm"
          isDisabled={keptCount === 0}
          onClick={onExport}
        />
      )}
      <button className="topbar__help" onClick={onHelp} aria-label={t('键盘快捷键', 'Keyboard shortcuts')}
        title={t('键盘快捷键（?）', 'Keyboard shortcuts (?)')}>?</button>
    </header>
  )
}
