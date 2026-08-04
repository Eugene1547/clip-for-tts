// 任务服务：建任务 -> 串行队列后台拆解 -> 重试/删除/导出。对应 app.py 的任务接口层。

import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR, EXPORT_DIR } from './config'
import { runPipeline } from './pipeline/extract'
import { extractRange } from './pipeline/ffmpeg'
import { computeHash, hashToHex } from './pipeline/phash'
import {
  Task, getTask, insertTask, listTasks, removeTask, taskDirOf, updateTask,
} from './taskStore'

export const MARKETS = new Set(['GLOBAL', 'US', 'UK', 'EU', 'JP', 'DE'])
export const FLOWS = new Set(['下单流程', '售后流程', '搜索流程', '直播间流程', '未指定'])
export const ALLOWED_EXT = new Set(['.mp4', '.mov', '.gif'])

// 拆解参数。真实 App 录屏常有轮播 banner/滑动浏览，稳定帧阈值放宽到 28
// 多留候选给人工复核（见仓库 README「调参提示」）。
const EXTRACT_PARAMS = { stableDistance: 28 }

// GIF 通常只有几秒、帧率低：2s 的间隔兜底几乎抽不到帧，主要靠场景检测。
// 因此把间隔调小到 0.5s、场景阈值略降到 0.25 多抓候选，稳定帧阈值沿用 28（多留交人工）。
const GIF_EXTRACT_PARAMS = { stableDistance: 28, interval: 0.5, sceneThreshold: 0.25 }

// 按输入类型选拆解参数：GIF 用更激进的短片默认值，视频用常规值。
function extractParamsFor(videoPath: string) {
  return path.extname(videoPath).toLowerCase() === '.gif' ? GIF_EXTRACT_PARAMS : EXTRACT_PARAMS
}

export class TaskError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

// ---------- 后台拆解（串行队列，同一时间只跑一个管线） ----------

const queue: string[] = []
let running = false

function enqueue(taskId: string): void {
  queue.push(taskId)
  if (!running) void drainQueue()
}

async function drainQueue(): Promise<void> {
  running = true
  while (queue.length) {
    const taskId = queue.shift()!
    await processTask(taskId)
  }
  running = false
}

async function findVideo(taskDir: string): Promise<string | null> {
  for (const f of await fsp.readdir(taskDir)) {
    if (ALLOWED_EXT.has(path.extname(f).toLowerCase())) return path.join(taskDir, f)
  }
  return null
}

async function processTask(taskId: string): Promise<void> {
  if (!getTask(taskId)) return // 排队期间被删除
  const taskDir = taskDirOf(taskId)
  try {
    const video = await findVideo(taskDir)
    if (!video) throw new Error('找不到已上传的视频文件')
    const stats = await runPipeline(video, taskDir, {
      ...extractParamsFor(video),
      progress: (pct) => updateTask(taskId, { progress: pct }),
    })
    updateTask(taskId, {
      status: 'pending_review', progress: 100, error: null,
      frame_total: stats.total_extracted, frame_kept: stats.kept,
    })
  } catch (e) {
    updateTask(taskId, { status: 'failed', error: String((e as Error).message || e).slice(0, 500) })
  }
}

// ---------- 任务接口 ----------

export interface CreateTaskInput {
  filePath: string
  name?: string
  market?: string
  flow?: string
  version?: string
  figma_url?: string
}

export async function createTask(input: CreateTaskInput): Promise<Task> {
  const ext = path.extname(input.filePath || '').toLowerCase()
  if (!ALLOWED_EXT.has(ext)) throw new TaskError(400, '只支持 mp4 / mov / gif 文件')
  try {
    await fsp.access(input.filePath, fs.constants.R_OK)
  } catch {
    throw new TaskError(400, '读取视频文件失败，请重新选择')
  }
  const market = (input.market || 'GLOBAL').trim().toUpperCase()
  if (!MARKETS.has(market)) throw new TaskError(400, `目标市场必须是 ${[...MARKETS].sort().join('/')} 之一`)
  const flow = input.flow || ''
  if (flow && !FLOWS.has(flow)) throw new TaskError(400, '所属路径不合法')

  const taskId = crypto.randomUUID().replaceAll('-', '').slice(0, 12)
  const taskDir = taskDirOf(taskId)
  await fsp.mkdir(taskDir, { recursive: true })
  await fsp.copyFile(input.filePath, path.join(taskDir, `source${ext}`))

  const stem = path.basename(input.filePath, ext)
  const now = new Date()
  const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const createdAt = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 19) // 本地时间，秒精度，与 Python isoformat 对齐
  const task: Task = {
    id: taskId,
    name: (input.name || '').trim() || `${market}-${stem}-${dateStr}`,
    market,
    flow: flow || '未指定',
    version: (input.version || '').trim(),
    figma_url: (input.figma_url || '').trim(),
    status: 'processing',
    progress: 0,
    frame_total: null,
    frame_kept: null,
    error: null,
    created_at: createdAt,
    result_dir: path.relative(DATA_DIR, taskDir),
  }
  insertTask(task)
  enqueue(taskId)
  return task
}

/**
 * 区间补抽（复核页「在这段再抽」）：在 [from, to) 内按 step 秒密集抽帧，
 * 落进任务的 frames/ 并算好 pHash 返回，供前端作为候选帧展示 / 救回。
 * 不改 keyframes/ 和 manifest（写 manifest 由前端统一做）。
 */
export async function densifyTaskRange(
  taskId: string, from: number, to: number, step = 0.2,
): Promise<Array<{ filename: string; timestamp: number; phash: string; reason: 'dense' }>> {
  requireTask(taskId)
  const taskDir = taskDirOf(taskId)
  const video = await findVideo(taskDir)
  if (!video) throw new TaskError(404, '找不到该任务的源视频')
  if (!(to > from)) throw new TaskError(400, '补抽区间不合法')

  const frames = await extractRange(video, path.join(taskDir, 'frames'), from, to, step)
  const out = []
  for (const f of frames) {
    out.push({
      filename: path.basename(f.path),
      timestamp: Number(f.timestamp.toFixed(3)),
      phash: hashToHex(await computeHash(f.path)),
      reason: 'dense' as const,
    })
  }
  return out
}

export function requireTask(taskId: string): Task {
  const t = getTask(taskId)
  if (!t) throw new TaskError(404, '任务不存在')
  return t
}

export function retryTask(taskId: string): Task {
  const task = requireTask(taskId)
  if (task.status !== 'failed') throw new TaskError(400, '只有失败的任务可以重试')
  updateTask(taskId, { status: 'processing', progress: 0, error: null })
  enqueue(taskId)
  return requireTask(taskId)
}

export async function deleteTask(taskId: string): Promise<{ ok: true; deleted: number }> {
  const deleted = removeTask(taskId) ? 1 : 0
  await fsp.rm(taskDirOf(taskId), { recursive: true, force: true })
  return { ok: true, deleted }
}

export { listTasks }

// ---------- 导出图片 ----------

function safeExportName(name: string): string {
  const cleaned = name.trim().replace(/[^\w一-鿿.-]+/gu, '-')
  return cleaned.replace(/^[.-]+|[.-]+$/g, '').slice(0, 80) || 'export'
}

async function uniqueDir(parent: string, name: string): Promise<string> {
  let candidate = path.join(parent, name)
  for (let i = 2; i < 1000; i++) {
    if (!fs.existsSync(candidate)) return candidate
    candidate = path.join(parent, `${name}-${i}`)
  }
  throw new TaskError(500, '无法创建唯一导出目录')
}

export async function loadTaskManifest(taskId: string): Promise<Record<string, unknown>> {
  requireTask(taskId)
  const p = path.join(taskDirOf(taskId), 'manifest.json')
  try {
    return JSON.parse(await fsp.readFile(p, 'utf-8'))
  } catch {
    throw new TaskError(404, 'manifest_not_found')
  }
}

export async function exportTaskImages(
  taskId: string, filenames: string[],
): Promise<{ ok: true; count: number; export_dir: string; files: string[] }> {
  const task = requireTask(taskId)
  // 复核中也允许导出已保留的部分（复核页"导出已选"），拆解中/失败不行
  if (task.status !== 'reviewed' && task.status !== 'pending_review') {
    throw new TaskError(400, '拆解完成后才能导出图片')
  }

  const selected = new Set(filenames || [])
  const manifest = await loadTaskManifest(taskId)
  const keyframes = (manifest.keyframes as Array<Record<string, unknown>> | undefined) ?? []
  const ordered = keyframes.filter((k) => {
    const review = (k.review ?? {}) as Record<string, unknown>
    return review.status === 'kept' && (!selected.size || selected.has(k.filename as string))
  })
  if (!ordered.length) throw new TaskError(400, '没有可导出的图片')

  await fsp.mkdir(EXPORT_DIR, { recursive: true })
  // 本地时间拼时间戳（与 Python 版一致；toISOString 是 UTC，深夜导出会落到"昨天"）
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const exportDir = await uniqueDir(EXPORT_DIR, safeExportName(`${task.name}-${stamp}`))
  await fsp.mkdir(exportDir)

  const keyframesDir = path.join(taskDirOf(taskId), 'keyframes')
  const exported: string[] = []
  for (const [i, keyframe] of ordered.entries()) {
    const filename = String(keyframe.filename || '')
    if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) continue
    const src = path.join(keyframesDir, filename)
    if (!fs.existsSync(src)) continue
    const ext = path.extname(filename).toLowerCase() || '.jpg'
    const destName = `${String(i + 1).padStart(3, '0')}${ext}`
    await fsp.copyFile(src, path.join(exportDir, destName))
    exported.push(destName)
  }

  if (!exported.length) {
    await fsp.rm(exportDir, { recursive: true, force: true })
    throw new TaskError(400, '选中的图片文件不存在')
  }
  return { ok: true, count: exported.length, export_dir: exportDir, files: exported }
}

async function uniqueFile(parent: string, stem: string, ext: string): Promise<string> {
  let candidate = path.join(parent, `${stem}${ext}`)
  for (let i = 2; i < 1000; i++) {
    if (!fs.existsSync(candidate)) return candidate
    candidate = path.join(parent, `${stem}-${i}${ext}`)
  }
  throw new TaskError(500, '无法创建唯一导出文件名')
}

// 导出单张截图：任意复核状态都可导（复核页「导出本张」），直接从任务 keyframes/
// 复制一个文件到导出目录，不另建子文件夹。文件名用「任务名-原文件名」，重名自动加序号。
export async function exportSingleImage(
  taskId: string, filename: string,
): Promise<{ ok: true; export_dir: string; file: string }> {
  const task = requireTask(taskId)
  if (task.status !== 'reviewed' && task.status !== 'pending_review') {
    throw new TaskError(400, '拆解完成后才能导出图片')
  }
  if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    throw new TaskError(400, '文件名不合法')
  }
  const src = path.join(taskDirOf(taskId), 'keyframes', filename)
  if (!fs.existsSync(src)) throw new TaskError(404, '图片不存在')

  await fsp.mkdir(EXPORT_DIR, { recursive: true })
  const ext = path.extname(filename).toLowerCase() || '.jpg'
  const stem = safeExportName(`${task.name}-${path.basename(filename, path.extname(filename))}`)
  const dest = await uniqueFile(EXPORT_DIR, stem, ext)
  await fsp.copyFile(src, dest)
  return { ok: true, export_dir: EXPORT_DIR, file: path.basename(dest) }
}
