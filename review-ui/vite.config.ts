import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // 相对路径构建：产物由 Electron 的 app:// 协议挂在根路径或 /review/{id}/ 下都能工作
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: {
      // 双入口：index.html 复核页 + board.html 任务台
      input: {
        review: 'index.html',
        board: 'board.html',
      },
    },
  },
})
