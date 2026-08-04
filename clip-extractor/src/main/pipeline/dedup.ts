// 去重清洗模块：pHash 稳定帧过滤 + 相邻帧去重。与 Python 版 dedup.py 一一对应。

import { computeHash, hashDistance } from './phash'
import type { Frame } from './types'

export { computeHash }

/** 逐帧计算 pHash，与 frames 一一对应。 */
export async function computeHashes(frames: Frame[]): Promise<bigint[]> {
  const hashes: bigint[] = []
  for (const f of frames) hashes.push(await computeHash(f.path))
  return hashes
}

export interface StableResult {
  stableFrames: Frame[]
  stableHashes: bigint[]
  droppedFrames: Frame[]   // 被判为转场/加载中而丢弃的帧（快速动画帧多落在这里）
  droppedHashes: bigint[]
  droppedCount: number
  rescuedCount: number
}

/**
 * 稳定帧过滤：与前一帧或后一帧几乎无变化的才保留。
 *
 * 转场动画帧、半加载页面通常与前后采样帧都差异很大，会被过滤掉。
 * 但"只被采到一次的短停留页面"也符合这个特征，所以对嫌疑帧做二次验证：
 * probeHash(timestamp) 抽取该时刻附近的探针帧算哈希，画面短时间内没变
 * 就是真实页面（救回），还在变就是转场/加载中（丢弃）。
 * 首帧、尾帧无法双向验证时倾向保留。
 */
export async function filterStable(
  frames: Frame[], hashes: bigint[], stableDistance: number,
  probeHash?: (timestamp: number) => Promise<bigint | null>,
): Promise<StableResult> {
  const stableFrames: Frame[] = []
  const stableHashes: bigint[] = []
  const droppedFrames: Frame[] = []
  const droppedHashes: bigint[] = []
  let rescued = 0
  const n = frames.length

  for (let i = 0; i < n; i++) {
    const h = hashes[i]
    const prevD = i > 0 ? hashDistance(h, hashes[i - 1]) : null
    const nextD = i < n - 1 ? hashDistance(hashes[i + 1], h) : null

    let stable =
      (prevD !== null && prevD <= stableDistance) ||
      (nextD !== null && nextD <= stableDistance) ||
      prevD === null || // 首帧
      nextD === null    // 尾帧

    if (!stable && probeHash) {
      const ph = await probeHash(frames[i].timestamp)
      if (ph !== null && hashDistance(h, ph) <= stableDistance) {
        stable = true
        rescued++
      }
    }
    if (stable) {
      stableFrames.push(frames[i])
      stableHashes.push(h)
    } else {
      droppedFrames.push(frames[i])
      droppedHashes.push(h)
    }
  }
  return {
    stableFrames, stableHashes, droppedFrames, droppedHashes,
    droppedCount: n - stableFrames.length, rescuedCount: rescued,
  }
}

export interface DedupResult {
  keptFrames: Frame[]
  keptHashes: bigint[]
  droppedFrames: Frame[]   // 与上一张保留帧近似而丢弃的重复帧
  droppedHashes: bigint[]
  droppedCount: number
}

/** 相邻帧去重：与上一张保留帧的哈希距离小于等于阈值则丢弃。 */
export function dedupAdjacent(frames: Frame[], hashes: bigint[], hashDistanceMax: number): DedupResult {
  const keptFrames: Frame[] = []
  const keptHashes: bigint[] = []
  const droppedFrames: Frame[] = []
  const droppedHashes: bigint[] = []
  for (let i = 0; i < frames.length; i++) {
    const h = hashes[i]
    if (keptHashes.length && hashDistance(h, keptHashes[keptHashes.length - 1]) <= hashDistanceMax) {
      droppedFrames.push(frames[i])
      droppedHashes.push(h)
      continue
    }
    keptFrames.push(frames[i])
    keptHashes.push(h)
  }
  return {
    keptFrames, keptHashes, droppedFrames, droppedHashes,
    droppedCount: frames.length - keptFrames.length,
  }
}
