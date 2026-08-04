export interface Frame {
  timestamp: number // 视频时间戳（秒）
  path: string      // 当前落盘路径
  // dense = 复核页「在这段再抽」按需补抽出来的帧
  source: 'scene' | 'interval' | 'dense'
}
