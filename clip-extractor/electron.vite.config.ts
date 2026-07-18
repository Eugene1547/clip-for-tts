import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
  },
  // 渲染层是纯静态文件（src/board + review-ui/dist），由主进程 app:// 协议直接服务，
  // 不经 vite 构建。
})
