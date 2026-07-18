import { app, BrowserWindow, shell } from 'electron'
import path from 'node:path'
import { DATA_DIR, EXPORT_DIR } from './config'
import { registerIpc } from './ipc'
import { APP_ORIGIN, installAppProtocol, registerAppScheme } from './protocol'
import { recoverOrphanTasks } from './taskStore'

registerAppScheme() // 必须在 app ready 之前

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: 'CLIP FOR TTS',
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // ESM 格式的 preload（.mjs）只在非 sandbox 渲染进程可用；
      // 渲染层只跑本地静态页面，关 sandbox 风险可控
      sandbox: false,
    },
  })

  // 外部链接（如 Figma）一律交给系统浏览器；app:// 内部导航正常放行
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(APP_ORIGIN)) {
      e.preventDefault()
      shell.openExternal(url)
    }
  })

  win.loadURL(APP_ORIGIN + '/')
}

app.whenReady().then(() => {
  console.log(`本地存储区：${DATA_DIR}`)
  console.log(`默认导出区：${EXPORT_DIR}`)
  installAppProtocol()
  registerIpc()
  recoverOrphanTasks()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})
