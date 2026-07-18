// 任务存储：tasks.json（单机单用户，替代 Python 版的 SQLite tasks.db）。
// 主进程单线程，内存数组 + 每次变更原子写盘。

import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './config'

export type TaskStatus = 'processing' | 'pending_review' | 'reviewed' | 'failed'

export interface Task {
  id: string
  name: string
  market: string
  flow: string
  version: string
  figma_url: string
  status: TaskStatus
  progress: number
  frame_total: number | null
  frame_kept: number | null
  error: string | null
  created_at: string
  result_dir: string
}

const TASKS_PATH = path.join(DATA_DIR, 'tasks.json')

let tasks: Task[] = []
let loaded = false

function load(): void {
  if (loaded) return
  loaded = true
  try {
    const data = JSON.parse(fs.readFileSync(TASKS_PATH, 'utf-8'))
    if (Array.isArray(data)) tasks = data
  } catch {
    tasks = [] // 首次运行或文件损坏都从空列表开始
  }
}

function save(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const tmp = TASKS_PATH + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(tasks, null, 2), 'utf-8')
  fs.renameSync(tmp, TASKS_PATH)
}

export function listTasks(): Task[] {
  load()
  return [...tasks].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export function getTask(id: string): Task | undefined {
  load()
  return tasks.find((t) => t.id === id)
}

export function insertTask(task: Task): void {
  load()
  tasks.push(task)
  save()
}

export function updateTask(id: string, fields: Partial<Task>): Task | undefined {
  load()
  const t = tasks.find((x) => x.id === id)
  if (!t) return undefined
  Object.assign(t, fields)
  save()
  return t
}

export function removeTask(id: string): boolean {
  load()
  const before = tasks.length
  tasks = tasks.filter((t) => t.id !== id)
  if (tasks.length !== before) save()
  return tasks.length !== before
}

export function taskDirOf(id: string): string {
  return path.join(DATA_DIR, id)
}

/** 启动时把上次进程中断遗留的"拆解中"任务标为失败，让前端出现重试按钮。 */
export function recoverOrphanTasks(): void {
  load()
  let changed = false
  for (const t of tasks) {
    if (t.status === 'processing') {
      t.status = 'failed'
      t.error = '应用重启导致拆解中断，请点击重试'
      changed = true
    }
  }
  if (changed) save()
}
