// manifest 生成模块：与 Python 版 manifest.py 输出结构完全一致，manifest_version 固定 "1.0"。

import fsp from 'node:fs/promises'
import path from 'node:path'
import { hashToHex } from './phash'
import type { Frame } from './types'

export const MANIFEST_VERSION = '1.0'

// 候选帧。图片都在任务的 frames/ 目录，复核界面可展开查看、一键救回。
// unstable = 稳定帧过滤丢弃的（快速动画/转场帧多在此，含场景检测抓到的精确转场瞬间）
// dense    = 复核页「在这段再抽」按需补抽出来的
// 相邻去重丢弃的（近似重复）按定义是冗余，不记入候选，避免刷屏。
export type DropReason = 'unstable' | 'dense'
export interface DroppedFrame {
  filename: string
  timestamp: number
  phash: string
  reason: DropReason
}

// 传入 buildManifest 的被丢帧（连同其 pHash 与丢弃原因）
export interface DroppedInput {
  frame: Frame
  hash: bigint
  reason: DropReason
}

export interface Manifest {
  manifest_version: string
  source_video: string
  generated_at: string
  params: Record<string, number>
  stats: Record<string, number>
  keyframes: Array<{ filename: string; timestamp: number; phash: string }>
  dropped_frames: DroppedFrame[]
  [k: string]: unknown
}

export function buildManifest(
  videoPath: string, frames: Frame[], hashes: bigint[],
  params: Record<string, number>, stats: Record<string, number>,
  dropped: DroppedInput[] = [],
): Manifest {
  // 与 Python datetime.isoformat(timespec="seconds") 对齐：秒精度 + "+00:00" 后缀
  const generatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00')
  return {
    manifest_version: MANIFEST_VERSION,
    source_video: path.basename(videoPath),
    generated_at: generatedAt,
    params,
    stats,
    keyframes: frames.map((f, i) => ({
      filename: path.basename(f.path),
      timestamp: Math.round(f.timestamp * 1000) / 1000,
      phash: hashToHex(hashes[i]),
    })),
    // 按时间排序，方便前端按"当前关键帧 → 下一张之间"取窗口
    dropped_frames: dropped
      .map((d) => ({
        filename: path.basename(d.frame.path),
        timestamp: Math.round(d.frame.timestamp * 1000) / 1000,
        phash: hashToHex(d.hash),
        reason: d.reason,
      }))
      .sort((a, b) => a.timestamp - b.timestamp),
  }
}

/** 原子写入：先写临时文件再替换。 */
export async function writeManifest(manifest: Manifest, filePath: string): Promise<void> {
  const tmp = filePath + '.tmp'
  await fsp.writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf-8')
  await fsp.rename(tmp, filePath)
}
