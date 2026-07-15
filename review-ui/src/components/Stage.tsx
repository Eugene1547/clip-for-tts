import { useEffect, useState } from 'react'
import type { Keyframe } from '../types'
import { CheckIcon, XIcon, ImageOffIcon } from '../icons'

export default function Stage({ keyframe }: { keyframe: Keyframe }) {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  const status = keyframe.review?.status

  useEffect(() => { setState('loading') }, [keyframe.filename])

  return (
    <main className={`stage${status === 'rejected' ? ' stage--rejected' : ''}`}>
      {status === 'kept' && (
        <span className="stage__status stage__status--kept"><CheckIcon /> 保留</span>
      )}
      {status === 'rejected' && (
        <span className="stage__status stage__status--rejected"><XIcon /> 已剔除</span>
      )}
      {state === 'error' ? (
        <div className="stage__broken">
          <ImageOffIcon />
          <span>图片加载失败：{keyframe.filename}</span>
        </div>
      ) : (
        <>
          {state === 'loading' && <div className="stage__skeleton" aria-hidden />}
          <img
            className="stage__img"
            style={state === 'loading' ? { display: 'none' } : undefined}
            src={`keyframes/${encodeURIComponent(keyframe.filename)}`}
            alt={`视频 ${keyframe.timestamp.toFixed(2)} 秒处的页面截图`}
            onLoad={() => setState('ok')}
            onError={() => setState('error')}
          />
        </>
      )}
    </main>
  )
}
