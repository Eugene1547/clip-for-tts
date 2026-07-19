import { useEffect, useRef } from 'react'
import { t } from '../i18n'

const SHORTCUTS: Array<[string, string, string]> = [
  ['⏎ Enter', '保留并跳到下一张', 'Keep and go to next'],
  ['X / ⌫', '剔除并跳到下一张', 'Reject and go to next'],
  ['← / K', '上一张', 'Previous'],
  ['→ / J', '下一张', 'Next'],
  ['1 – 9', '给当前截图打/取消对应标签', 'Toggle the matching label'],
  ['U', '重置当前为未处理', 'Reset current to unprocessed'],
  ['N', '聚焦新建标签输入框', 'Focus the new-label input'],
  ['?', '打开本面板', 'Open this panel'],
  ['Esc', '关闭本面板', 'Close this panel'],
]

export default function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      className="help"
      ref={ref}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose() }}
    >
      <h2>{t('键盘快捷键', 'Keyboard shortcuts')}</h2>
      <table>
        <tbody>
          {SHORTCUTS.map(([key, zh, en]) => (
            <tr key={key}>
              <td><kbd>{key}</kbd></td>
              <td>{t(zh, en)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="help__close" onClick={onClose}>{t('关闭（Esc）', 'Close (Esc)')}</button>
    </dialog>
  )
}
