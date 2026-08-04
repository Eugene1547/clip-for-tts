// 抽帧模块：ffmpeg 场景检测 + 固定间隔兜底，两路合并。
// 与 Python 版 frame_extract.py 一一对应，ffmpeg 命令保持一致。

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Frame } from './types'

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)

// showinfo 滤镜打印在 stderr 中的帧时间戳
const PTS_RE = /pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g

// 合并两路结果时，间隔小于该秒数的帧视为同一帧（优先保留 scene 帧）
const MERGE_MIN_GAP = 0.15

// showinfo 全量输出可能很大，放宽 stderr 缓冲
const MAX_BUFFER = 64 * 1024 * 1024

let cachedFfmpeg: string | null = null

/** 定位 ffmpeg：环境变量 FFMPEG_BIN > PATH > ffmpeg-static 自带二进制。 */
export function findFfmpeg(): string {
  if (cachedFfmpeg) return cachedFfmpeg
  const envBin = process.env.FFMPEG_BIN
  if (envBin) return (cachedFfmpeg = envBin)

  const pathDirs = (process.env.PATH ?? '').split(path.delimiter)
  for (const dir of pathDirs) {
    const candidate = path.join(dir, 'ffmpeg')
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return (cachedFfmpeg = candidate)
    } catch {
      /* 继续找 */
    }
  }

  try {
    const staticPath: string = require('ffmpeg-static')
    // 打包进 asar 后二进制在 app.asar.unpacked 里
    return (cachedFfmpeg = staticPath.replace('app.asar', 'app.asar.unpacked'))
  } catch {
    throw new Error('找不到 ffmpeg：请安装 ffmpeg 并加入 PATH，或设置环境变量 FFMPEG_BIN')
  }
}

async function runFfmpeg(ffmpeg: string, args: string[]): Promise<{ code: number; stderr: string }> {
  try {
    const { stderr } = await execFileAsync(ffmpeg, args, { maxBuffer: MAX_BUFFER })
    return { code: 0, stderr }
  } catch (err) {
    const e = err as { code?: number; stderr?: string }
    return { code: typeof e.code === 'number' ? e.code : 1, stderr: e.stderr ?? String(err) }
  }
}

/** 跑一遍 ffmpeg 抽帧，返回 [(timestamp, filepath), ...]。vf 中必须带 showinfo。 */
async function runPass(
  ffmpeg: string, videoPath: string, vf: string,
  outDir: string, prefix: string, jpegQuality: number,
): Promise<Array<[number, string]>> {
  const pattern = path.join(outDir, `${prefix}_%06d.jpg`)
  const { code, stderr } = await runFfmpeg(ffmpeg, [
    '-hide_banner', '-nostdin',
    '-i', videoPath,
    '-vf', vf,
    '-vsync', 'vfr',
    '-q:v', String(jpegQuality),
    pattern,
  ])
  if (code !== 0) {
    // 给用户可读的失败原因：常见解码失败给中文摘要，stderr 摘录去掉弃用警告等噪音行
    const meaningful = stderr.split('\n').map((s) => s.trim())
      .filter((s) => s && !/deprecated/i.test(s))
    const tail = meaningful.slice(-3).join('\n').slice(-600)
    const friendly = /Invalid data|moov atom|error reading header|Invalid argument|could not/i.test(stderr)
      ? '文件无法解码：可能已损坏，或不是有效的 mp4 / mov / gif。'
      : ''
    throw new Error(`${friendly}ffmpeg 抽帧失败（退出码 ${code}）：${tail}`)
  }

  const timestamps = [...stderr.matchAll(PTS_RE)].map((m) => parseFloat(m[1]))
  const files = (await fsp.readdir(outDir))
    .filter((f) => f.startsWith(prefix + '_') && f.endsWith('.jpg'))
    .sort()
  // 时间戳与文件数对不上时按最短对齐，避免整个流程中断
  const n = Math.min(files.length, timestamps.length)
  return timestamps.slice(0, n).map((ts, i) => [ts, path.join(outDir, files[i])])
}

/** 按时间戳合并两路帧；相距小于 MERGE_MIN_GAP 的只留一帧，scene 帧优先。 */
function merge(sceneFrames: Frame[], intervalFrames: Frame[]): Frame[] {
  const all = [...sceneFrames, ...intervalFrames].sort(
    (a, b) => a.timestamp - b.timestamp || (a.source === 'scene' ? 0 : 1) - (b.source === 'scene' ? 0 : 1),
  )
  const merged: Frame[] = []
  for (const f of all) {
    const last = merged[merged.length - 1]
    if (last && f.timestamp - last.timestamp < MERGE_MIN_GAP) {
      if (f.source === 'scene' && last.source === 'interval') merged[merged.length - 1] = f
      continue
    }
    merged.push(f)
  }
  return merged
}

/** 精确抽取指定时间点的单帧（用于稳定性验证的探针帧）。成功返回 true。 */
export async function extractProbe(
  videoPath: string, timestamp: number, outPath: string,
  ffmpeg?: string, jpegQuality = 2,
): Promise<boolean> {
  if (timestamp < 0) return false
  const bin = ffmpeg ?? findFfmpeg()
  const { code } = await runFfmpeg(bin, [
    '-hide_banner', '-nostdin',
    '-ss', timestamp.toFixed(3), '-i', videoPath,
    '-frames:v', '1', '-q:v', String(jpegQuality), '-y', outPath,
  ])
  if (code !== 0) return false
  try {
    return (await fsp.stat(outPath)).size > 0
  } catch {
    return false
  }
}

/** 跨设备安全的移动（临时目录和目标目录可能不在同一卷）。 */
async function moveFile(src: string, dest: string): Promise<void> {
  try {
    await fsp.rename(src, dest)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    await fsp.copyFile(src, dest)
    await fsp.unlink(src)
  }
}

export interface ExtractCounts {
  scene: number
  interval: number
  merged: number
}

// 按需补抽的上限：一次最多补这么多帧，超了就自动放大步长（避免长区间抽爆磁盘/内存）
const DENSE_MAX_FRAMES = 120

// 补抽时与已有帧相距小于该秒数的视为同一时刻，跳过（区间端点通常已是关键帧）
const DENSE_MIN_GAP = 0.1

/**
 * 区间密集补抽（复核页「在这段再抽」）：在 [from, to) 内按 step 秒抽帧。
 *
 * 拆解时的场景检测 + 间隔兜底会漏掉快速动画（几百毫秒的礼盒动效等），
 * 这里按需把某一段抽密，补出来的帧作为候选交人工挑。
 * 已存在同名文件（同一时间点已抽过）的会跳过，重复点不会产生重复帧。
 */
export async function extractRange(
  videoPath: string, framesDir: string, from: number, to: number,
  step = 0.2, jpegQuality = 2,
): Promise<Frame[]> {
  const ffmpeg = findFfmpeg()
  await fsp.mkdir(framesDir, { recursive: true })

  const start = Math.max(0, from)
  const span = Math.max(0, to - start)
  if (span <= 0) return []
  // 帧数超上限时放大步长，保证一次补抽的规模可控
  const realStep = Math.max(step, span / DENSE_MAX_FRAMES)

  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'extract_dense_'))
  try {
    // -ss/-t 放在 -i 前是输入快速定位；此时 showinfo 的 pts 从 0 重新计时，
    // 因此真实时间戳 = start + pts。
    const pattern = path.join(tmp, 'dense_%06d.jpg')
    const { code, stderr } = await runFfmpeg(ffmpeg, [
      '-hide_banner', '-nostdin',
      '-ss', start.toFixed(3), '-t', span.toFixed(3),
      '-i', videoPath,
      '-vf', `fps=1/${realStep},showinfo`,
      '-vsync', 'vfr',
      '-q:v', String(jpegQuality),
      pattern,
    ])
    if (code !== 0) {
      const tail = stderr.split('\n').map((s) => s.trim())
        .filter((s) => s && !/deprecated/i.test(s)).slice(-3).join('\n').slice(-600)
      throw new Error(`补抽失败（退出码 ${code}）：${tail}`)
    }

    const timestamps = [...stderr.matchAll(PTS_RE)].map((m) => parseFloat(m[1]))
    const files = (await fsp.readdir(tmp))
      .filter((f) => f.startsWith('dense_') && f.endsWith('.jpg')).sort()
    const n = Math.min(files.length, timestamps.length)

    // 已有帧的时间戳（含 scene/interval/之前补过的 dense）：区间端点往往已是关键帧，
    // 不去重就会补出一张和关键帧一模一样的图。
    const existing = (await fsp.readdir(framesDir))
      .map((f) => /^frame_(\d+\.\d+)s_/.exec(f))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => parseFloat(m[1]))

    const out: Frame[] = []
    for (let i = 0; i < n; i++) {
      const ts = start + timestamps[i]
      if (existing.some((e) => Math.abs(e - ts) < DENSE_MIN_GAP)) continue
      const secs = ts.toFixed(3).padStart(9, '0')
      const dest = path.join(framesDir, `frame_${secs}s_dense.jpg`)
      if (fs.existsSync(dest)) continue
      await moveFile(path.join(tmp, files[i]), dest)
      existing.push(ts)
      out.push({ timestamp: ts, path: dest, source: 'dense' })
    }
    return out
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true })
  }
}

/** 抽帧主流程：返回合并后的 Frame 列表（已落盘到 framesDir，文件名带时间戳）与计数。 */
export async function extractFrames(
  videoPath: string, framesDir: string,
  sceneThreshold: number, interval: number, jpegQuality = 2,
): Promise<{ frames: Frame[]; counts: ExtractCounts }> {
  const ffmpeg = findFfmpeg()
  await fsp.mkdir(framesDir, { recursive: true })

  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'extract_raw_'))
  try {
    const sceneRaw = await runPass(
      ffmpeg, videoPath, `select='gt(scene,${sceneThreshold})',showinfo`, tmp, 'scene', jpegQuality)
    const intervalRaw = await runPass(
      ffmpeg, videoPath, `fps=1/${interval},showinfo`, tmp, 'interval', jpegQuality)

    const sceneFrames: Frame[] = sceneRaw.map(([ts, p]) => ({ timestamp: ts, path: p, source: 'scene' }))
    const intervalFrames: Frame[] = intervalRaw.map(([ts, p]) => ({ timestamp: ts, path: p, source: 'interval' }))
    const merged = merge(sceneFrames, intervalFrames)

    // 从临时目录移入 frames/，文件名带视频时间戳（与 Python 版 09.3f 格式一致）
    for (const f of merged) {
      const secs = f.timestamp.toFixed(3).padStart(9, '0')
      const dest = path.join(framesDir, `frame_${secs}s_${f.source}.jpg`)
      await moveFile(f.path, dest)
      f.path = dest
    }

    return {
      frames: merged,
      counts: { scene: sceneFrames.length, interval: intervalFrames.length, merged: merged.length },
    }
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true })
  }
}
