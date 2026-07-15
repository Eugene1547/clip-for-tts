export type ReviewStatus = 'kept' | 'rejected'

export interface Review {
  status: ReviewStatus | null
  labels: string[]
}

export interface Keyframe {
  filename: string
  timestamp: number
  phash: string
  review?: Review
}

export interface Manifest {
  manifest_version: string
  source_video: string
  generated_at?: string
  params?: Record<string, number>
  stats?: Record<string, number>
  label_set?: string[]
  keyframes: Keyframe[]
}

/** 预置页面类型标签；manifest.label_set 里的自定义标签会合并进来 */
export const PRESET_LABELS = [
  '首页',
  '搜索',
  '商品列表',
  '商品详情',
  '购物车',
  '结算支付',
  '订单',
  '登录注册',
  '个人中心',
  '弹窗浮层',
]
