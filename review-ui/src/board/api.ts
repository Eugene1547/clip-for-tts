// 任务台数据层：REST 走 app:// 协议的 fetch；建任务走 Electron preload 桥
// （本地文件路径直接交主进程复制，不经内存上传）。

export type TaskStatus = 'processing' | 'pending_review' | 'reviewed' | 'failed'

export interface Task {
  id: string
  name: string
  status: TaskStatus
  progress: number
  frame_total: number | null
  frame_kept: number | null
  error: string | null
  created_at: string
}

declare global {
  interface Window {
    clipApp?: {
      pathForFile(file: File): string
      createTask(input: { filePath: string; name?: string }): Promise<{ ok: boolean; error?: string }>
    }
  }
}

async function jsonOrThrow(res: Response, fallback: string): Promise<unknown> {
  const data: { detail?: string } = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || fallback)
  return data
}

export const api = {
  listTasks: async (): Promise<Task[]> => (await fetch('/tasks')).json(),

  createTask: async (file: File, name: string): Promise<void> => {
    if (!window.clipApp) throw new Error('clipApp bridge unavailable')
    const res = await window.clipApp.createTask({
      filePath: window.clipApp.pathForFile(file),
      name,
    })
    if (!res.ok) throw new Error(res.error || 'create failed')
  },

  retryTask: async (id: string): Promise<void> => {
    await fetch(`/tasks/${id}/retry`, { method: 'POST' })
  },

  deleteTask: async (id: string, fallback: string): Promise<void> => {
    await jsonOrThrow(await fetch(`/tasks/${id}`, { method: 'DELETE' }), fallback)
  },
}
