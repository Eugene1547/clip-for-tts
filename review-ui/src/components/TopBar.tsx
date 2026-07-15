import type { SaveState } from '../App'

interface Props {
  video: string
  processed: number
  total: number
  saveState: SaveState
  consoleUrl: string | null
  allDone: boolean
  onRetry: () => void
  onHelp: () => void
}

export default function TopBar({ video, processed, total, saveState, consoleUrl, allDone, onRetry, onHelp }: Props) {
  return (
    <header className="topbar">
      {consoleUrl && <a className="topbar__back" href={consoleUrl}>← 任务台</a>}
      <h1 className="topbar__title" title={video}>{video}</h1>
      <div className="topbar__progress">
        <span>{processed} / {total} 已处理</span>
        <div className="progressbar" role="progressbar" aria-valuenow={processed} aria-valuemax={total}>
          <div className="progressbar__fill" style={{ width: `${total ? (processed / total) * 100 : 0}%` }} />
        </div>
      </div>
      {saveState === 'error' ? (
        <span className="savestate savestate--error" role="alert">
          保存失败
          <button className="savestate__retry" onClick={onRetry}>重试</button>
        </span>
      ) : (
        <span className={`savestate savestate--${saveState}`} aria-live="polite">
          {saveState === 'saving' ? '保存中…' : '已保存'}
        </span>
      )}
      {consoleUrl && allDone && total > 0 && (
        <a className="topbar__done" href={consoleUrl}>完成复核</a>
      )}
      <button className="topbar__help" onClick={onHelp} aria-label="键盘快捷键" title="键盘快捷键（?）">?</button>
    </header>
  )
}
