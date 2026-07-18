// IPC：只承担协议路由不适合做的事——按本地路径建任务（不经内存上传，直接磁盘复制）。

import { ipcMain } from 'electron'
import { TaskError, createTask, CreateTaskInput } from './tasks'

export function registerIpc(): void {
  ipcMain.handle('tasks:create', async (_e, input: CreateTaskInput) => {
    try {
      return { ok: true, task: await createTask(input) }
    } catch (err) {
      if (err instanceof TaskError) return { ok: false, error: err.message }
      return { ok: false, error: `建任务失败：${(err as Error).message}` }
    }
  })
}
