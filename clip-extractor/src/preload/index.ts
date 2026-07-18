import { contextBridge, ipcRenderer, webUtils } from 'electron'

// 任务台前端需要的最小桥：拿拖入文件的本地路径 + 按路径建任务。
// 其余接口（任务列表/重试/删除/导出/manifest）走 app:// 协议的 fetch，无需桥接。
contextBridge.exposeInMainWorld('clipApp', {
  /** 拖拽/选择的 File 对象 -> 本地绝对路径 */
  pathForFile(file: File): string {
    return webUtils.getPathForFile(file)
  },
  /** 按本地路径建任务（主进程直接复制文件，不经内存上传） */
  createTask(input: {
    filePath: string
    name?: string
    market?: string
    flow?: string
    version?: string
    figma_url?: string
  }): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke('tasks:create', input)
  },
})
