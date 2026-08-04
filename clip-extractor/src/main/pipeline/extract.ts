// 完整管线：抽帧 -> 稳定帧过滤 -> 相邻去重 -> manifest。与 Python 版 extract.py 一一对应。

import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { extractFrames, extractProbe } from './ffmpeg'
import { computeHash, computeHashes, filterStable, dedupAdjacent } from './dedup'
import { buildManifest, writeManifest, type DroppedInput } from './manifest'

// 嫌疑帧二次验证：抽取 t + PROBE_DELTA 秒的探针帧比对（视频末尾则向前取）
const PROBE_DELTA = 0.5

export interface PipelineOptions {
  sceneThreshold?: number
  interval?: number
  hashDistance?: number
  stableDistance?: number
  progress?: (pct: number) => void
  log?: (msg: string) => void
}

export interface PipelineStats {
  total_extracted: number
  scene_frames: number
  interval_frames: number
  unstable_dropped: number
  probe_rescued: number
  duplicate_dropped: number
  kept: number
}

function makeProbeHash(videoPath: string, tmpdir: string) {
  return async (timestamp: number): Promise<bigint | null> => {
    for (const t of [timestamp + PROBE_DELTA, timestamp - PROBE_DELTA]) {
      const out = path.join(tmpdir, `probe_${t.toFixed(3)}.jpg`)
      if (await extractProbe(videoPath, t, out)) return computeHash(out)
    }
    return null
  }
}

/** 清掉目录里上一次运行产出的帧文件，避免多次运行结果混在一起。 */
async function cleanDir(dir: string): Promise<void> {
  await fsp.mkdir(dir, { recursive: true })
  for (const f of await fsp.readdir(dir)) {
    if (f.startsWith('frame_') && f.endsWith('.jpg')) await fsp.unlink(path.join(dir, f))
  }
}

export async function runPipeline(
  videoPath: string, outputDir: string, options: PipelineOptions = {},
): Promise<PipelineStats> {
  const {
    sceneThreshold = 0.3, interval = 2.0, hashDistance = 8, stableDistance = 10,
    progress, log = () => {},
  } = options
  const report = (pct: number) => progress?.(pct)

  try {
    await fsp.access(videoPath)
  } catch {
    throw new Error(`找不到输入文件 ${videoPath}`)
  }

  const framesDir = path.join(outputDir, 'frames')
  const keyframesDir = path.join(outputDir, 'keyframes')
  const manifestPath = path.join(outputDir, 'manifest.json')
  await cleanDir(framesDir)
  await cleanDir(keyframesDir)
  report(5)

  // 1. 抽帧：场景检测 + 固定间隔兜底，合并
  log(`[1/4] 抽帧中（场景阈值 ${sceneThreshold}，间隔 ${interval}s）...`)
  const { frames, counts } = await extractFrames(videoPath, framesDir, sceneThreshold, interval)
  log(`      场景检测 ${counts.scene} 帧 + 间隔兜底 ${counts.interval} 帧，合并后 ${counts.merged} 帧`)
  if (!frames.length) throw new Error('没有抽到任何帧，请检查输入视频')
  report(45)

  // 2. 稳定帧过滤：去掉转场动画和半加载页面
  log(`[2/4] 稳定帧过滤中（阈值 ${stableDistance}）...`)
  const hashes = await computeHashes(frames)
  const probeTmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'extract_probe_'))
  let stableResult
  try {
    stableResult = await filterStable(frames, hashes, stableDistance, makeProbeHash(videoPath, probeTmp))
  } finally {
    await fsp.rm(probeTmp, { recursive: true, force: true })
  }
  const {
    stableFrames, stableHashes,
    droppedFrames: unstableFrames, droppedHashes: unstableHashes,
    droppedCount: unstableDropped, rescuedCount: rescued,
  } = stableResult
  log(`      丢弃不稳定帧 ${unstableDropped} 张（探针验证救回 ${rescued} 张），剩 ${stableFrames.length} 张`)
  report(85)

  // 3. 相邻帧去重
  log(`[3/4] 相邻帧去重中（pHash 距离阈值 ${hashDistance}）...`)
  // 去重丢弃的帧不进候选（近似重复，冗余），只取计数写 stats
  const {
    keptFrames, keptHashes, droppedCount: dupDropped,
  } = dedupAdjacent(stableFrames, stableHashes, hashDistance)
  for (const f of keptFrames) {
    await fsp.copyFile(f.path, path.join(keyframesDir, path.basename(f.path)))
  }
  log(`      丢弃重复帧 ${dupDropped} 张，保留 ${keptFrames.length} 张`)
  report(95)

  // 4. 生成 manifest.json
  log('[4/4] 生成 manifest.json ...')
  const params = {
    scene_threshold: sceneThreshold,
    interval,
    hash_distance: hashDistance,
    stable_distance: stableDistance,
  }
  const stats: PipelineStats = {
    total_extracted: counts.merged,
    scene_frames: counts.scene,
    interval_frames: counts.interval,
    unstable_dropped: unstableDropped,
    probe_rescued: rescued,
    duplicate_dropped: dupDropped,
    kept: keptFrames.length,
  }
  // 候选帧（图片仍在 frames/）：只记稳定帧过滤丢弃的那批——它们是疑似快速动画/转场，
  // 正是最容易被误删、又最该交人工看的。相邻去重丢弃的是近似重复，冗余不记。
  const dropped: DroppedInput[] = unstableFrames.map(
    (frame, i) => ({ frame, hash: unstableHashes[i], reason: 'unstable' as const }))
  const manifest = buildManifest(
    videoPath, keptFrames, keptHashes, params, stats as unknown as Record<string, number>, dropped)
  await writeManifest(manifest, manifestPath)
  report(100)

  log('')
  log(`完成。总抽帧 ${stats.total_extracted}，丢弃 ${unstableDropped + dupDropped}，保留 ${stats.kept}`)
  return stats
}
