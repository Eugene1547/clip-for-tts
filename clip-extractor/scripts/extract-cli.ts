// 命令行入口：与 Python 版 extract.py 行为对齐，用于对照验证与调试。
// 用法：npx tsx scripts/extract-cli.ts input.mp4 --output-dir out/ [--scene-threshold 0.3 ...]

import { parseArgs } from 'node:util'
import { runPipeline } from '../src/main/pipeline/extract'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'scene-threshold': { type: 'string', default: '0.3' },
    'interval': { type: 'string', default: '2' },
    'hash-distance': { type: 'string', default: '8' },
    'stable-distance': { type: 'string', default: '10' },
    'output-dir': { type: 'string', default: '.' },
  },
})

const video = positionals[0]
if (!video) {
  console.error('用法：npx tsx scripts/extract-cli.ts input.mp4 [--output-dir out/]')
  process.exit(1)
}

runPipeline(video, values['output-dir']!, {
  sceneThreshold: parseFloat(values['scene-threshold']!),
  interval: parseFloat(values['interval']!),
  hashDistance: parseInt(values['hash-distance']!),
  stableDistance: parseInt(values['stable-distance']!),
  log: console.log,
}).catch((err) => {
  console.error(`错误：${err.message}`)
  process.exit(1)
})
