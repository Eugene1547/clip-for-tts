// app:// 协议路由器：在主进程里复刻 app.py 的路由表。
// 任务台页面、/tasks 接口、/review/{id}/ 复核界面全在 app://ui 一个 origin 下，
// 前端（board + review-ui）的相对路径请求与页面跳转因此原样工作。

import { app, protocol, shell } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { EXPORT_DIR } from './config'
import {
  TaskError, createTask, deleteTask, densifyTaskRange, exportSingleImage, exportTaskImages,
  listTasks, loadTaskManifest, requireTask, retryTask,
} from './tasks'
import { taskDirOf, updateTask } from './taskStore'

export const APP_ORIGIN = 'app://ui'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

// 打包后静态资源在 resources/ 下；开发时直接读仓库源文件。
// 任务台与复核页同为 review-ui 双入口构建产物（board.html / index.html）。
function uiDist(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'ui')
    : path.join(import.meta.dirname, '../../../review-ui/dist')
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

async function file(filePath: string, status = 200): Promise<Response> {
  const ext = path.extname(filePath).toLowerCase()
  try {
    const body = await fsp.readFile(filePath)
    return new Response(new Uint8Array(body), {
      status,
      headers: { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-store' },
    })
  } catch {
    return json({ detail: 'not found' }, 404)
  }
}

/** 防目录穿越：规范化后必须仍在 root 内。 */
function safeJoin(root: string, rel: string): string | null {
  const p = path.normalize(path.join(root, rel))
  return p.startsWith(path.resolve(root) + path.sep) || p === path.resolve(root) ? p : null
}

// ---------- 复核界面（复用 review-ui 构建产物，按任务隔离数据） ----------

function manifestPathOf(taskId: string): string {
  requireTask(taskId) // 不存在则 404
  return path.join(taskDirOf(taskId), 'manifest.json')
}

async function putManifest(taskId: string, request: Request): Promise<Response> {
  const manifestPath = manifestPathOf(taskId)
  let data: Record<string, unknown>
  try {
    data = await request.json()
  } catch {
    return json({ detail: 'invalid json' }, 400)
  }
  // 原子写入，避免写一半损坏
  const tmp = manifestPath + '.tmp'
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf-8')
  await fsp.rename(tmp, manifestPath)

  // 状态流转：全部截图处理完 -> 复核完成；否则回到待复核
  const keyframes = (data.keyframes as Array<Record<string, unknown>> | undefined) ?? []
  const done = keyframes.length > 0 && keyframes.every(
    (k) => ((k.review ?? {}) as Record<string, unknown>).status != null)
  const task = requireTask(taskId)
  if (task.status === 'pending_review' || task.status === 'reviewed') {
    updateTask(taskId, { status: done ? 'reviewed' : 'pending_review' })
  }
  return json({ ok: true })
}

/** 把 frames/ 里被丢弃的候选帧复制进 keyframes/，使其成为正式关键帧。前端随后把它写进 manifest。 */
async function promoteFrame(taskId: string, request: Request): Promise<Response> {
  requireTask(taskId)
  let body: { filename?: string }
  try {
    body = await request.json()
  } catch {
    return json({ detail: 'invalid json' }, 400)
  }
  const name = decodeURIComponent(body.filename || '')
  const src = safeJoin(path.join(taskDirOf(taskId), 'frames'), name)
  const dest = safeJoin(path.join(taskDirOf(taskId), 'keyframes'), name)
  if (!src || !dest) return json({ detail: 'invalid filename' }, 400)
  try {
    await fsp.mkdir(path.dirname(dest), { recursive: true })
    await fsp.copyFile(src, dest)
  } catch {
    return json({ detail: '候选帧文件不存在，无法保留' }, 404)
  }
  return json({ ok: true })
}

async function handleReview(taskId: string, rest: string, request: Request): Promise<Response> {
  if (rest === 'api/manifest') {
    if (request.method === 'PUT') return putManifest(taskId, request)
    const manifest = await loadTaskManifest(taskId)
    return json(manifest)
  }
  // 救回被丢弃的候选帧：把 frames/ 里的图复制进 keyframes/，之后它与普通关键帧无异（可复核、可导出）
  if (rest === 'api/promote' && request.method === 'POST') {
    return promoteFrame(taskId, request)
  }
  // 区间补抽：拆解时的稀疏采样会漏掉快速动画，这里对指定区间即时密集抽帧补候选
  if (rest === 'api/densify' && request.method === 'POST') {
    let body: { from?: number; to?: number; step?: number }
    try {
      body = await request.json()
    } catch {
      return json({ detail: 'invalid json' }, 400)
    }
    const frames = await densifyTaskRange(taskId, Number(body.from), Number(body.to), body.step)
    return json({ ok: true, frames })
  }
  if (rest.startsWith('keyframes/')) {
    const p = safeJoin(path.join(taskDirOf(taskId), 'keyframes'), decodeURIComponent(rest.slice('keyframes/'.length)))
    return p ? file(p) : json({ detail: 'not found' }, 404)
  }
  // 被丢弃的候选帧图片（复核界面「更多候选帧」展开区读这里）
  if (rest.startsWith('frames/')) {
    const p = safeJoin(path.join(taskDirOf(taskId), 'frames'), decodeURIComponent(rest.slice('frames/'.length)))
    return p ? file(p) : json({ detail: 'not found' }, 404)
  }
  if (rest.startsWith('assets/')) {
    const p = safeJoin(path.join(uiDist(), 'assets'), rest.slice('assets/'.length))
    return p ? file(p) : json({ detail: 'not found' }, 404)
  }
  requireTask(taskId)
  // 主题与语言由前端自己从 localStorage 读取（同源共享），无需注入
  return file(path.join(uiDist(), 'index.html'))
}

// ---------- 路由分发 ----------

async function route(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const p = decodeURI(url.pathname)
  const method = request.method

  // 任务台页面与共享静态资源（board.html 的相对引用会落在 /assets/ 下）
  if (p === '/' || p === '/index.html' || p === '/board.html') {
    return file(path.join(uiDist(), 'board.html'))
  }
  if (p.startsWith('/assets/')) {
    const sp = safeJoin(path.join(uiDist(), 'assets'), p.slice('/assets/'.length))
    return sp ? file(sp) : json({ detail: 'not found' }, 404)
  }

  // 任务接口（建任务走 IPC，不在这里）
  if (p === '/tasks' && method === 'GET') return json(listTasks())
  let m = p.match(/^\/tasks\/([^/]+)$/)
  if (m && method === 'GET') return json(requireTask(m[1]))
  if (m && method === 'DELETE') return json(await deleteTask(m[1]))
  m = p.match(/^\/tasks\/([^/]+)\/retry$/)
  if (m && method === 'POST') return json(retryTask(m[1]))
  m = p.match(/^\/tasks\/([^/]+)\/export$/)
  if (m && method === 'POST') {
    let body: { filenames?: string[] }
    try {
      body = await request.json()
    } catch {
      return json({ detail: 'invalid json' }, 400)
    }
    return json(await exportTaskImages(m[1], body.filenames ?? []))
  }
  m = p.match(/^\/tasks\/([^/]+)\/export-one$/)
  if (m && method === 'POST') {
    let body: { filename?: string }
    try {
      body = await request.json()
    } catch {
      return json({ detail: 'invalid json' }, 400)
    }
    return json(await exportSingleImage(m[1], body.filename ?? ''))
  }

  // 打开导出目录
  if (p === '/exports/open' && method === 'POST') {
    let body: { path?: string }
    try {
      body = await request.json()
    } catch {
      return json({ detail: 'invalid json' }, 400)
    }
    const target = path.resolve(body.path || '')
    if (!target.startsWith(path.resolve(EXPORT_DIR) + path.sep) || !fs.existsSync(target)) {
      return json({ detail: '导出目录不合法' }, 400)
    }
    await shell.openPath(target)
    return json({ ok: true })
  }

  // 复核界面
  m = p.match(/^\/review\/([^/]+)\/?(.*)$/)
  if (m) return handleReview(m[1], m[2], request)

  return json({ detail: 'not found' }, 404)
}

export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ])
}

export function installAppProtocol(): void {
  protocol.handle('app', async (request) => {
    try {
      return await route(request)
    } catch (err) {
      if (err instanceof TaskError) return json({ detail: err.message }, err.status)
      console.error('[app://] 未处理错误：', err)
      return json({ detail: `${(err as Error).name}: ${(err as Error).message}` }, 500)
    }
  })
}
