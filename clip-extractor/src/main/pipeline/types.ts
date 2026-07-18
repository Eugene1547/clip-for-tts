export interface Frame {
  timestamp: number // 视频时间戳（秒）
  path: string      // 当前落盘路径
  source: 'scene' | 'interval'
}
