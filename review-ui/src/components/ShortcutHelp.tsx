import { useEffect, useRef } from 'react'

const SHORTCUTS: Array<[string, string]> = [
  ['⏎ Enter', '保留并跳到下一张'],
  ['X / ⌫', '剔除并跳到下一张'],
  ['← / K', '上一张'],
  ['→ / J', '下一张'],
  ['1 – 9', '给当前截图打/取消对应标签'],
  ['U', '重置当前为未处理'],
  ['N', '聚焦新建标签输入框'],
  ['?', '打开本面板'],
  ['Esc', '关闭本面板'],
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
    <dialog className="help" ref={ref} onClose={onClose}>
      <h2>键盘快捷键</h2>
      <table>
        <tbody>
          {SHORTCUTS.map(([key, desc]) => (
            <tr key={key}>
              <td><kbd>{key}</kbd></td>
              <td>{desc}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="help__close" onClick={onClose}>关闭（Esc）</button>
    </dialog>
  )
}
