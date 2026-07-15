import type { ReactNode } from 'react'

interface Props {
  icon: string
  title: string
  children?: ReactNode
}

export function FullState({ icon, title, children }: Props) {
  return (
    <div className="fullstate">
      <div className="fullstate__inner">
        <span className="fullstate__icon" aria-hidden>{icon}</span>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  )
}
