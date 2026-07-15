import { useEffect, useRef } from 'react'
import type { Keyframe } from '../types'
import { formatTime } from '../api'

interface Props {
  keyframes: Keyframe[]
  currentIdx: number
  onSelect: (i: number) => void
}

export default function Filmstrip({ keyframes, currentIdx, onSelect }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>(`[data-idx="${currentIdx}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
  }, [currentIdx])

  return (
    <nav className="strip" ref={ref} aria-label="全部截图">
      {keyframes.map((k, i) => {
        const status = k.review?.status
        const cls = [
          'thumb',
          i === currentIdx && 'thumb--current',
          status === 'rejected' && 'thumb--rejected',
        ].filter(Boolean).join(' ')
        return (
          <button
            key={k.filename}
            className={cls}
            data-idx={i}
            onClick={() => onSelect(i)}
            aria-label={`第 ${i + 1} 张，${formatTime(k.timestamp)}${
              status === 'kept' ? '，已保留' : status === 'rejected' ? '，已剔除' : '，未处理'
            }`}
            aria-current={i === currentIdx || undefined}
            tabIndex={-1}
          >
            <img
              className="thumb__img"
              src={`keyframes/${encodeURIComponent(k.filename)}`}
              alt=""
              loading="lazy"
            />
            <span className="thumb__time">{formatTime(k.timestamp)}</span>
            <span
              className={`thumb__badge thumb__badge--${status ?? 'pending'}`}
              aria-hidden
            >
              {status === 'kept' ? '✓' : status === 'rejected' ? '✕' : ''}
            </span>
          </button>
        )
      })}
    </nav>
  )
}
