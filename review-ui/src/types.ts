export type ReviewStatus = 'kept' | 'rejected'

export interface Review {
  status: ReviewStatus | null
}

export interface Keyframe {
  filename: string
  timestamp: number
  phash: string
  review?: Review
}

// 候选帧（图片都在任务 frames/ 目录）。
// unstable = 稳定帧过滤丢弃的（疑似快速动画/转场，含场景检测抓到的精确转场瞬间）
// dense    = 复核页「在这段再抽」按需补抽出来的（拆解时压根没采到的那些）
export type DropReason = 'unstable' | 'dense'
export interface DroppedFrame {
  filename: string
  timestamp: number
  phash: string
  reason: DropReason
}

export interface Manifest {
  manifest_version: string
  source_video: string
  generated_at?: string
  params?: Record<string, number>
  stats?: Record<string, number>
  keyframes: Keyframe[]
  dropped_frames?: DroppedFrame[]
}
