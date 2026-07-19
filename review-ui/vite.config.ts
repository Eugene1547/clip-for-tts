import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 开发模式下把数据请求代理到 review.py（python review.py --no-browser）
export default defineConfig({
  // 相对路径构建：同一份产物既可由 review.py 挂在根路径，也可由任务台挂在 /review/{id}/ 下
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: {
      // 双入口：index.html 复核页 + board.html 任务台（Electron 的 app:// 协议分别挂载）
      input: {
        review: 'index.html',
        board: 'board.html',
      },
    },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8765',
      '/keyframes': 'http://127.0.0.1:8765',
    },
  },
})
